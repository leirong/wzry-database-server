const fs = require('fs')
const path = require('path')
const {
  HERO_POWER_DIR,
  HEROS_FILE,
  ALL_AREA_IDS,
  isValidAreaId,
  sleep,
  writeJsonSync,
  readJsonSync,
} = require('../src/shared')
const { createKohcampClient } = require('../src/services/kohcamp')

const loadConfig = (env = process.env) => {
  const { KOHCAMP_SSO_OPENID: ssoOpenId, KOHCAMP_REFRESH_TOKEN: refreshToken, KOHCAMP_ROLE_ID: roleId } = env
  if (!ssoOpenId || !refreshToken || !roleId) {
    throw new Error('缺少必需环境变量: KOHCAMP_SSO_OPENID / KOHCAMP_REFRESH_TOKEN / KOHCAMP_ROLE_ID')
  }
  const targetAreas = (env.HERO_POWER_AREAS || ALL_AREA_IDS.join(','))
    .split(',')
    .map((s) => s.trim())
    .filter(isValidAreaId)
  if (!targetAreas.length) {
    throw new Error(`HERO_POWER_AREAS 无有效大区,可选值: ${ALL_AREA_IDS.join(',')}`)
  }
  return {
    ssoOpenId,
    refreshToken,
    roleId,
    targetAreas,
    delayMs: Number(env.HERO_POWER_DELAY_MS) || 1200,
    areaCooldownMs: Number(env.HERO_POWER_AREA_COOLDOWN_MS) || 15000,
    rateLimitRetryDelayMs: Number(env.HERO_POWER_RATE_LIMIT_DELAY_MS) || 60000,
    heroLimit: Number(env.HERO_POWER_LIMIT) || 0,
  }
}

const loadExistingAreaSummary = (filePath) => {
  const recordMap = new Map()
  let latestUpdateTime = ''
  if (!fs.existsSync(filePath)) return { recordMap, latestUpdateTime }
  try {
    const parsed = readJsonSync(filePath)
    if (parsed?.update_time) latestUpdateTime = String(parsed.update_time)
    for (const item of Array.isArray(parsed?.data) ? parsed.data : []) {
      const heroId = Number(item?.hero_id)
      if (heroId) recordMap.set(heroId, item)
    }
  } catch (error) {
    console.warn(`读取已有汇总文件失败(${filePath}),将重新生成: ${error.message}`)
  }
  return { recordMap, latestUpdateTime }
}

const sortSummaryRecords = (recordMap) =>
  Array.from(recordMap.values()).sort((a, b) => b.top10_score - a.top10_score || b.top1_score - a.top1_score)

const buildHeroSummaryRecord = (hero, rawData) => {
  const list = Array.isArray(rawData?.list) ? rawData.list : []
  const top1 = list[0]
  const updateTime = rawData?.updateTime ? String(rawData.updateTime) : ''
  return {
    listLength: list.length,
    updateTime,
    summaryRecord: {
      hero_id: hero.ename,
      hero_name: hero.cname,
      top1_score: Number(top1?.rankValue) || 0,
      top10_score: Number((list[9] || list[list.length - 1])?.rankValue) || 0,
      top100_score: Number((list[99] || list[list.length - 1])?.rankValue) || 0,
      top1_player: top1,
      update_time: updateTime,
    },
  }
}

const syncArea = async ({
  client,
  areaId,
  heros,
  heroPowerDir = HERO_POWER_DIR,
  delayMs = 1200,
  jitterMs = 400,
  maxConsecutiveFailures = 3,
  sleepFn = sleep,
  logger = console,
}) => {
  logger.log(`开始抓取大区 areaId=${areaId},共 ${heros.length} 位英雄...`)
  const areaSummaryPath = path.join(heroPowerDir, `${areaId}.json`)
  const areaDetailDir = path.join(heroPowerDir, String(areaId))
  fs.mkdirSync(areaDetailDir, { recursive: true })

  const { recordMap, latestUpdateTime: existingUpdateTime } = loadExistingAreaSummary(areaSummaryPath)
  let latestUpdateTime = existingUpdateTime
  let consecutiveFail = 0
  let fetchedValidCount = 0

  for (let i = 0; i < heros.length; i += 1) {
    const hero = heros[i]
    try {
      const rawData = await client.fetchRankList(areaId, hero.ename)
      const { listLength, updateTime, summaryRecord } = buildHeroSummaryRecord(hero, rawData)
      if (updateTime && updateTime > latestUpdateTime) latestUpdateTime = updateTime

      const heroDetailPath = path.join(areaDetailDir, `${hero.ename}.json`)
      const hasValid = summaryRecord.top1_score > 0
      if (hasValid || !fs.existsSync(heroDetailPath)) {
        writeJsonSync(heroDetailPath, { code: 0, area_id: areaId, ...summaryRecord, data: rawData }, { silent: true })
      }
      if (hasValid || !recordMap.has(hero.ename)) {
        recordMap.set(hero.ename, summaryRecord)
        writeJsonSync(
          areaSummaryPath,
          {
            code: 0,
            area_id: areaId,
            update_time: latestUpdateTime || String(Math.floor(Date.now() / 1000)),
            data: sortSummaryRecords(recordMap),
          },
          { silent: true },
        )
      }

      if (hasValid) fetchedValidCount += 1
      consecutiveFail = 0
      logger.log(`✓ [area=${areaId}] (${i + 1}/${heros.length}) ${hero.cname}(${hero.ename}) 国一=${summaryRecord.top1_score} 国十=${summaryRecord.top10_score} 共${listLength}人`)
    } catch (error) {
      consecutiveFail += 1
      logger.warn(`✗ [area=${areaId}] ${hero.cname}(${hero.ename}) 抓取失败: ${error.message}`)
      if (consecutiveFail >= maxConsecutiveFailures) {
        throw new Error(`大区 ${areaId} 连续失败 ${consecutiveFail} 次,终止任务(已保留已完成英雄数据): ${error.message}`)
      }
    }
    await sleepFn(delayMs + Math.floor(Math.random() * jitterMs))
  }

  logger.log(`✓ 大区 ${areaId} 完成: 本轮有效更新 ${fetchedValidCount}/${heros.length} 位英雄,汇总文件共 ${recordMap.size} 位英雄`)
  return { fetchedValidCount, totalSummaryCount: recordMap.size }
}

async function main() {
  const config = loadConfig(process.env)
  const allHeros = readJsonSync(HEROS_FILE)?.data
  if (!Array.isArray(allHeros) || !allHeros.length) {
    throw new Error('data/heros.json 为空,请先运行 scripts/fetch-data.js')
  }
  const heros = config.heroLimit > 0 ? allHeros.slice(0, config.heroLimit) : allHeros
  const client = createKohcampClient(config)

  console.log('正在通过 refreshToken 获取最新 ssoToken...')
  await client.refreshSsoToken()
  console.log('✓ ssoToken 获取成功')
  fs.mkdirSync(HERO_POWER_DIR, { recursive: true })

  for (let idx = 0; idx < config.targetAreas.length; idx += 1) {
    const areaId = config.targetAreas[idx]
    await syncArea({ client, areaId, heros, delayMs: config.delayMs })
    if (idx < config.targetAreas.length - 1) {
      console.log(`大区 ${areaId} 完成,冷却 ${config.areaCooldownMs / 1000}s 后继续下一大区...`)
      await sleep(config.areaCooldownMs)
    }
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('国服战力抓取任务异常退出:', error.message || error)
    process.exit(1)
  })
}

module.exports = { loadConfig, loadExistingAreaSummary, sortSummaryRecords, buildHeroSummaryRecord, syncArea }
