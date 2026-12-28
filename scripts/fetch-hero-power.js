const fs = require('fs')
const path = require('path')
const {
  HERO_POWER_DIR,
  HEROS_FILE,
  ALL_AREA_IDS,
  isValidAreaId,
} = require('../src/constants')
const { sleep } = require('../src/utils/common')
const { writeJsonSync, readJsonSync } = require('../src/utils/file')
const { createKohcampClient } = require('../src/services/kohcamp')

const DEFAULT_DELAY_MS = 1200
const DEFAULT_JITTER_MS = 400
const DEFAULT_AREA_COOLDOWN_MS = 15000
const DEFAULT_RATE_LIMIT_DELAY_MS = 60000
const MAX_CONSECUTIVE_FAILURES = 3

/**
 * @typedef {object} HeroPowerConfig
 * @property {string} ssoOpenId 营地网页版 ssoOpenId
 * @property {string} refreshToken 营地网页版 refreshToken
 * @property {string} roleId 游戏角色 ID
 * @property {string[]} targetAreas 要同步的大区列表
 * @property {number} delayMs 单英雄请求基础间隔(ms)
 * @property {number} areaCooldownMs 切换大区前的冷却时间(ms)
 * @property {number} rateLimitRetryDelayMs 触发限流后的冷却时间(ms)
 * @property {number} heroLimit 抓取英雄数量上限(0 表示全量)
 */

/**
 * @typedef {object} HeroSummaryRecord
 * @property {number} hero_id 英雄 ID
 * @property {string} hero_name 英雄名称
 * @property {number} top1_score 国服第一战力
 * @property {number} top10_score 国服前十战力门槛
 * @property {number} top100_score 国服百强战力门槛
 * @property {Record<string, any> | undefined} top1_player 国服第一玩家原始信息
 * @property {string} update_time 榜单更新时间戳
 */

const parseNumberEnv = (value, fallback) => Number(value) || fallback

/**
 * 从环境变量解析并校验国服战力抓取配置
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {HeroPowerConfig}
 */
const loadConfig = (env = process.env) => {
  const ssoOpenId = env.KOHCAMP_SSO_OPENID
  const refreshToken = env.KOHCAMP_REFRESH_TOKEN
  const roleId = env.KOHCAMP_ROLE_ID

  if (!ssoOpenId || !refreshToken || !roleId) {
    throw new Error(
      '缺少必需环境变量: KOHCAMP_SSO_OPENID / KOHCAMP_REFRESH_TOKEN / KOHCAMP_ROLE_ID',
    )
  }

  const targetAreas = (env.HERO_POWER_AREAS || ALL_AREA_IDS.join(','))
    .split(',')
    .map((item) => item.trim())
    .filter(isValidAreaId)

  if (!targetAreas.length) {
    throw new Error(
      `HERO_POWER_AREAS 无有效大区,可选值: ${ALL_AREA_IDS.join(',')}`,
    )
  }

  return {
    ssoOpenId,
    refreshToken,
    roleId,
    targetAreas,
    delayMs: parseNumberEnv(env.HERO_POWER_DELAY_MS, DEFAULT_DELAY_MS),
    areaCooldownMs: parseNumberEnv(
      env.HERO_POWER_AREA_COOLDOWN_MS,
      DEFAULT_AREA_COOLDOWN_MS,
    ),
    rateLimitRetryDelayMs: parseNumberEnv(
      env.HERO_POWER_RATE_LIMIT_DELAY_MS,
      DEFAULT_RATE_LIMIT_DELAY_MS,
    ),
    heroLimit: parseNumberEnv(env.HERO_POWER_LIMIT, 0),
  }
}

/**
 * 加载英雄基础列表并按上限截取
 * @param {string} filePath `heros.json` 路径
 * @param {number} [limit=0] 限制条数,0 表示不限制
 * @returns {Array<{ ename: number, cname: string }>}
 */
const loadHeroList = (filePath, limit = 0) => {
  const herosJson = readJsonSync(filePath)
  const allHeros = Array.isArray(herosJson?.data) ? herosJson.data : []
  if (!allHeros.length) {
    throw new Error('data/heros.json 为空,请先运行 scripts/fetch-data.js')
  }
  return limit > 0 ? allHeros.slice(0, limit) : allHeros
}

/**
 * 读取大区已有汇总记录用于增量合并
 * @param {string} filePath 大区汇总 JSON 路径
 * @returns {{ recordMap: Map<number, HeroSummaryRecord>, latestUpdateTime: string }}
 */
const loadExistingAreaSummary = (filePath) => {
  const recordMap = new Map()
  let latestUpdateTime = ''
  if (!fs.existsSync(filePath)) {
    return { recordMap, latestUpdateTime }
  }

  try {
    const parsed = readJsonSync(filePath)
    if (parsed?.update_time) {
      latestUpdateTime = String(parsed.update_time)
    }
    const list = Array.isArray(parsed?.data) ? parsed.data : []
    for (const item of list) {
      const heroId = Number(item?.hero_id)
      if (!heroId) continue
      recordMap.set(heroId, item)
    }
  } catch (error) {
    console.warn(`读取已有汇总文件失败(${filePath}),将重新生成: ${error.message}`)
  }

  return { recordMap, latestUpdateTime }
}

/**
 * 按国十战力降序、国一战力降序排列汇总记录
 * @param {Map<number, HeroSummaryRecord>} recordMap
 * @returns {HeroSummaryRecord[]}
 */
const sortSummaryRecords = (recordMap) =>
  Array.from(recordMap.values()).sort(
    (a, b) => b.top10_score - a.top10_score || b.top1_score - a.top1_score,
  )

/**
 * 从营地原始荣耀榜数据提取单英雄战力汇总记录
 * @param {{ ename: number, cname: string }} hero
 * @param {Record<string, any>} rawData
 * @returns {{ listLength: number, updateTime: string, summaryRecord: HeroSummaryRecord }}
 */
const buildHeroSummaryRecord = (hero, rawData) => {
  const list = Array.isArray(rawData?.list) ? rawData.list : []
  const top1 = list[0]
  const top10 = list[9] || list[list.length - 1]
  const top100 = list[99] || list[list.length - 1]
  const updateTime = rawData?.updateTime ? String(rawData.updateTime) : ''
  const top1Score = Number(top1?.rankValue) || 0

  return {
    listLength: list.length,
    updateTime,
    summaryRecord: {
      hero_id: hero.ename,
      hero_name: hero.cname,
      top1_score: top1Score,
      top10_score: Number(top10?.rankValue) || 0,
      top100_score: Number(top100?.rankValue) || 0,
      top1_player: top1,
      update_time: updateTime,
    },
  }
}

/**
 * 持久化单英雄原始榜单明细文件,并增量合并写回大区汇总文件
 * @param {{
 *   areaId: string,
 *   hero: { ename: number, cname: string },
 *   rawData: Record<string, any>,
 *   summaryRecord: HeroSummaryRecord,
 *   areaDetailDir: string,
 *   areaSummaryPath: string,
 *   recordMap: Map<number, HeroSummaryRecord>,
 *   latestUpdateTime: string,
 * }} params
 */
const persistHeroResult = ({
  areaId,
  hero,
  rawData,
  summaryRecord,
  areaDetailDir,
  areaSummaryPath,
  recordMap,
  latestUpdateTime,
}) => {
  const heroDetailPath = path.join(areaDetailDir, `${hero.ename}.json`)
  const hasValidScore = summaryRecord.top1_score > 0
  const shouldWriteDetail = hasValidScore || !fs.existsSync(heroDetailPath)
  const shouldUpdateSummary = hasValidScore || !recordMap.has(hero.ename)

  if (shouldWriteDetail) {
    writeJsonSync(
      heroDetailPath,
      {
        code: 0,
        area_id: areaId,
        ...summaryRecord,
        data: rawData,
      },
      { silent: true },
    )
  }

  if (shouldUpdateSummary) {
    recordMap.set(hero.ename, summaryRecord)
    writeJsonSync(
      areaSummaryPath,
      {
        code: 0,
        area_id: areaId,
        update_time:
          latestUpdateTime || String(Math.floor(Date.now() / 1000)),
        data: sortSummaryRecords(recordMap),
      },
      { silent: true },
    )
  }
}

/**
 * 同步单个大区下全部英雄的国服战力数据
 * @param {{
 *   client: ReturnType<typeof createKohcampClient>,
 *   areaId: string,
 *   heros: Array<{ ename: number, cname: string }>,
 *   heroPowerDir?: string,
 *   delayMs?: number,
 *   jitterMs?: number,
 *   maxConsecutiveFailures?: number,
 *   sleepFn?: (ms: number) => Promise<void>,
 *   logger?: { log: Function, warn: Function },
 * }} options
 * @returns {Promise<{ fetchedValidCount: number, totalSummaryCount: number }>}
 */
const syncArea = async ({
  client,
  areaId,
  heros,
  heroPowerDir = HERO_POWER_DIR,
  delayMs = DEFAULT_DELAY_MS,
  jitterMs = DEFAULT_JITTER_MS,
  maxConsecutiveFailures = MAX_CONSECUTIVE_FAILURES,
  sleepFn = sleep,
  logger = console,
}) => {
  logger.log(`开始抓取大区 areaId=${areaId},共 ${heros.length} 位英雄...`)
  const areaSummaryPath = path.join(heroPowerDir, `${areaId}.json`)
  const areaDetailDir = path.join(heroPowerDir, String(areaId))
  fs.mkdirSync(areaDetailDir, { recursive: true })

  const { recordMap, latestUpdateTime: existingUpdateTime } =
    loadExistingAreaSummary(areaSummaryPath)
  let latestUpdateTime = existingUpdateTime
  let consecutiveFail = 0
  let fetchedValidCount = 0

  for (let i = 0; i < heros.length; i += 1) {
    const hero = heros[i]
    try {
      const rawData = await client.fetchRankList(areaId, hero.ename)
      const { listLength, updateTime, summaryRecord } = buildHeroSummaryRecord(
        hero,
        rawData,
      )

      if (updateTime && updateTime > latestUpdateTime) {
        latestUpdateTime = updateTime
      }

      persistHeroResult({
        areaId,
        hero,
        rawData,
        summaryRecord,
        areaDetailDir,
        areaSummaryPath,
        recordMap,
        latestUpdateTime,
      })

      if (summaryRecord.top1_score > 0) {
        fetchedValidCount += 1
      }
      consecutiveFail = 0
      logger.log(
        `✓ [area=${areaId}] (${i + 1}/${heros.length}) ${hero.cname}(${hero.ename}) 国一=${summaryRecord.top1_score} 国十=${summaryRecord.top10_score} 共${listLength}人`,
      )
    } catch (error) {
      consecutiveFail += 1
      logger.warn(
        `✗ [area=${areaId}] ${hero.cname}(${hero.ename}) 抓取失败: ${error.message}`,
      )
      // 连续多次非限流异常中断任务,此前已落盘的英雄文件与汇总均保留
      if (consecutiveFail >= maxConsecutiveFailures) {
        throw new Error(
          `大区 ${areaId} 连续失败 ${consecutiveFail} 次,终止任务(已保留已完成英雄数据): ${error.message}`,
        )
      }
    }

    // 基础延迟 + 随机抖动,降低触发风控概率
    await sleepFn(delayMs + Math.floor(Math.random() * jitterMs))
  }

  logger.log(
    `✓ 大区 ${areaId} 完成: 本轮有效更新 ${fetchedValidCount}/${heros.length} 位英雄,汇总文件共 ${recordMap.size} 位英雄`,
  )

  return {
    fetchedValidCount,
    totalSummaryCount: recordMap.size,
  }
}

async function main() {
  const config = loadConfig(process.env)
  const heros = loadHeroList(HEROS_FILE, config.heroLimit)

  const client = createKohcampClient({
    ssoOpenId: config.ssoOpenId,
    refreshToken: config.refreshToken,
    roleId: config.roleId,
    rateLimitRetryDelayMs: config.rateLimitRetryDelayMs,
  })

  console.log('正在通过 refreshToken 获取最新 ssoToken...')
  await client.refreshSsoToken()
  console.log('✓ ssoToken 获取成功')

  fs.mkdirSync(HERO_POWER_DIR, { recursive: true })

  for (let idx = 0; idx < config.targetAreas.length; idx += 1) {
    const areaId = config.targetAreas[idx]
    await syncArea({
      client,
      areaId,
      heros,
      delayMs: config.delayMs,
    })

    // 切换下一个大区前主动冷却
    if (idx < config.targetAreas.length - 1) {
      console.log(
        `大区 ${areaId} 完成,冷却 ${config.areaCooldownMs / 1000}s 后继续下一大区...`,
      )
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

module.exports = {
  loadConfig,
  loadExistingAreaSummary,
  sortSummaryRecords,
  buildHeroSummaryRecord,
  syncArea,
}
