const fs = require('fs')
const path = require('path')
const axios = require('axios')

const REFRESH_URL = 'https://kohcamp.qq.com/sso/refreshqrlogin'
const RANKLIST_URL = 'https://kohcamp.qq.com/honor/ranklist'
const NATIONAL_ADCODE = '156' // 全国榜(含国服最强前十与国服百强)
const DEFAULT_AREAS = ['1', '2', '3', '4'] // 1=QQ安卓, 2=QQ iOS, 3=微信安卓, 4=微信 iOS

const DATA_DIR = path.join(__dirname, '..', 'data')
const HERO_POWER_DIR = path.join(DATA_DIR, 'hero-power')
const HEROS_FILE = path.join(DATA_DIR, 'heros.json')

const SSO_OPENID = process.env.KOHCAMP_SSO_OPENID
const REFRESH_TOKEN = process.env.KOHCAMP_REFRESH_TOKEN
const ROLE_ID = process.env.KOHCAMP_ROLE_ID

const DELAY_MS = Number(process.env.HERO_POWER_DELAY_MS) || 1200
const AREA_COOLDOWN_MS = Number(process.env.HERO_POWER_AREA_COOLDOWN_MS) || 15000
const RATE_LIMIT_RETRY_DELAY_MS =
  Number(process.env.HERO_POWER_RATE_LIMIT_DELAY_MS) || 60000
const HERO_LIMIT = Number(process.env.HERO_POWER_LIMIT) || 0
const TARGET_AREAS = (process.env.HERO_POWER_AREAS || DEFAULT_AREAS.join(','))
  .split(',')
  .map((s) => s.trim())
  .filter((s) => DEFAULT_AREAS.includes(s))

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// 紧凑 JSON 写入,减小单英雄明细与大区汇总文件体积
const writeJson = (filePath, payload, silent = false) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(payload))
  if (!silent) {
    console.log(`✓ 写入 ${path.relative(path.join(__dirname, '..'), filePath)}`)
  }
}

// 读取大区已有汇总记录用于增量合并,剥离旧版内联榜单字段以保持汇总文件轻量
const loadExistingAreaSummary = (filePath) => {
  const recordMap = new Map()
  let latestUpdateTime = ''
  if (!fs.existsSync(filePath)) {
    return { recordMap, latestUpdateTime }
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    if (parsed?.update_time) {
      latestUpdateTime = String(parsed.update_time)
    }
    const list = Array.isArray(parsed?.data) ? parsed.data : []
    for (const item of list) {
      const heroId = Number(item?.hero_id)
      if (!heroId) continue
      const { top10_list: _old10, top100_list: _old100, ...summary } = item
      recordMap.set(heroId, summary)
    }
  } catch (error) {
    console.warn(`读取已有汇总文件失败(${filePath}),将重新生成: ${error.message}`)
  }
  return { recordMap, latestUpdateTime }
}

const sortSummaryRecords = (recordMap) =>
  Array.from(recordMap.values()).sort(
    (a, b) => b.top10_score - a.top10_score || b.top1_score - a.top1_score,
  )

const normalizePlayer = (item) => ({
  rank_no: Number(item.rankNo) || 0,
  role_id: String(item.roleId ?? ''),
  role_name: String(item.roleName ?? ''),
  role_icon: String(item.roleIcon ?? ''),
  role_job_name: String(item.roleJobName ?? ''),
  rank_value: Number(item.rankValue) || 0,
  rank_change: Number(item.rankChange) || 0,
  rank_val_change: Number(item.rankValChange) || 0,
  server_id: Number(item.serverId) || 0,
  is_hide: Boolean(item.isHide),
})

const buildSsoHeaders = (ssoToken = '') => ({
  'Content-Type': 'application/json',
  Accept: '*/*',
  ssoOpenId: SSO_OPENID,
  ssoToken,
  ssoAppId: 'campPc',
  ssoBusinessId: 'pc',
  noencrypt: '1',
})

// 使用网页版 refreshToken 换取最新 ssoToken
const refreshSsoToken = async () => {
  const res = await axios.post(
    REFRESH_URL,
    {
      grant_type: 'refresh_token',
      refresh_token: REFRESH_TOKEN,
    },
    {
      timeout: 20000,
      headers: buildSsoHeaders(),
    },
  )

  const body = res.data || {}
  const ssoToken =
    body.session?.ssoToken || body.data?.session?.ssoToken || ''
  if (!ssoToken) {
    const err = new Error(
      `刷新 ssoToken 失败(可能是 KOHCAMP_REFRESH_TOKEN 已失效,请重新登录 yingdi.qq.com 更新): returnCode=${body.returnCode}, returnMsg=${body.returnMsg || ''}`,
    )
    err.isAuthOrBizError = true
    throw err
  }
  return ssoToken
}

let currentSsoToken = ''

// 调用王者营地荣耀榜接口:网络异常重试一次;遇 -30107 限流固定 60s 冷却无限重试;遇 -30003 自动刷新 ssoToken
const fetchRankList = async (areaId, heroId) => {
  let networkAttempt = 1
  let refreshed = false
  let rateLimitRetry = 0

  while (true) {
    try {
      const res = await axios.post(
        RANKLIST_URL,
        {
          recommendPrivacy: '0',
          areaId: String(areaId),
          adcode: NATIONAL_ADCODE,
          roleId: String(ROLE_ID),
          heroId: String(heroId),
        },
        {
          timeout: 20000,
          headers: buildSsoHeaders(currentSsoToken),
        },
      )
      networkAttempt = 1

      const body = res.data || {}
      if (String(body.returnCode) === '-30003' && !refreshed) {
        console.log('检测到 ssoToken 失效,尝试自动刷新...')
        currentSsoToken = await refreshSsoToken()
        refreshed = true
        continue
      }

      if (String(body.returnCode) === '-30107') {
        rateLimitRetry += 1
        console.warn(
          `⏳ [area=${areaId}] hero=${heroId} 触发营地限流(-30107),冷却 ${RATE_LIMIT_RETRY_DELAY_MS / 1000}s 后重试(第 ${rateLimitRetry} 次)...`,
        )
        await sleep(RATE_LIMIT_RETRY_DELAY_MS)
        // 长时间限流等待后 token 可能过期,允许再次自动刷新
        refreshed = false
        continue
      }

      if (body.result !== 0 || body.returnCode !== 0) {
        const err = new Error(
          `营地接口返回异常: result=${body.result}, returnCode=${body.returnCode}, returnMsg=${body.returnMsg || ''}`,
        )
        err.isAuthOrBizError = true
        throw err
      }

      return body.data || { list: [] }
    } catch (error) {
      if (!error.isAuthOrBizError && networkAttempt < 2) {
        networkAttempt += 1
        await sleep(1500)
        continue
      }
      throw error
    }
  }
}

async function main() {
  if (!SSO_OPENID || !REFRESH_TOKEN || !ROLE_ID) {
    throw new Error(
      '缺少必需环境变量: KOHCAMP_SSO_OPENID / KOHCAMP_REFRESH_TOKEN / KOHCAMP_ROLE_ID',
    )
  }
  if (!TARGET_AREAS.length) {
    throw new Error(
      `HERO_POWER_AREAS 无有效大区,可选值: ${DEFAULT_AREAS.join(',')}`,
    )
  }

  const herosJson = JSON.parse(fs.readFileSync(HEROS_FILE, 'utf8'))
  const allHeros = Array.isArray(herosJson.data) ? herosJson.data : []
  if (!allHeros.length) {
    throw new Error('data/heros.json 为空,请先运行 scripts/fetch-data.js')
  }

  console.log('正在通过 refreshToken 获取最新 ssoToken...')
  currentSsoToken = await refreshSsoToken()
  console.log('✓ ssoToken 获取成功')

  const heros = HERO_LIMIT > 0 ? allHeros.slice(0, HERO_LIMIT) : allHeros
  fs.mkdirSync(HERO_POWER_DIR, { recursive: true })

  for (const areaId of TARGET_AREAS) {
    console.log(`开始抓取大区 areaId=${areaId},共 ${heros.length} 位英雄...`)
    const areaSummaryPath = path.join(HERO_POWER_DIR, `${areaId}.json`)
    const areaDetailDir = path.join(HERO_POWER_DIR, String(areaId))
    fs.mkdirSync(areaDetailDir, { recursive: true })

    const { recordMap, latestUpdateTime: existingUpdateTime } =
      loadExistingAreaSummary(areaSummaryPath)
    let latestUpdateTime = existingUpdateTime
    let consecutiveFail = 0
    let fetchedValidCount = 0

    for (let i = 0; i < heros.length; i += 1) {
      const hero = heros[i]
      try {
        const data = await fetchRankList(areaId, hero.ename)
        const list = Array.isArray(data.list)
          ? data.list.map(normalizePlayer)
          : []
        const top100List = list.slice(0, 100)
        const top1 = top100List[0]
        const top10 = top100List[9] || top100List[top100List.length - 1]
        const top100 = top100List[99] || top100List[top100List.length - 1]
        const updateTime = data.updateTime ? String(data.updateTime) : ''
        const top1Score = top1?.rank_value || 0

        if (updateTime && updateTime > latestUpdateTime) {
          latestUpdateTime = updateTime
        }

        const summaryRecord = {
          hero_id: hero.ename,
          hero_name: hero.cname,
          top1_score: top1Score,
          top10_score: top10?.rank_value || 0,
          top100_score: top100?.rank_value || 0,
          top1_player: top1,
          update_time: updateTime,
        }

        const heroDetailPath = path.join(areaDetailDir, `${hero.ename}.json`)
        const shouldWriteDetail =
          top1Score > 0 || !fs.existsSync(heroDetailPath)
        const shouldUpdateSummary =
          top1Score > 0 || !recordMap.has(hero.ename)

        // 每抓完 1 个英雄立刻写入单英雄前 100 文件,并增量合并写回大区汇总文件
        if (shouldWriteDetail) {
          writeJson(
            heroDetailPath,
            {
              code: 0,
              area_id: areaId,
              ...summaryRecord,
              data: top100List,
            },
            true,
          )
        }

        if (shouldUpdateSummary) {
          recordMap.set(hero.ename, summaryRecord)
          writeJson(
            areaSummaryPath,
            {
              code: 0,
              area_id: areaId,
              update_time:
                latestUpdateTime || String(Math.floor(Date.now() / 1000)),
              data: sortSummaryRecords(recordMap),
            },
            true,
          )
        }

        if (top1Score > 0) {
          fetchedValidCount += 1
        }
        consecutiveFail = 0
        console.log(
          `✓ [area=${areaId}] (${i + 1}/${heros.length}) ${hero.cname}(${hero.ename}) 国一=${top1Score} 国十=${summaryRecord.top10_score} 共${top100List.length}人`,
        )
      } catch (error) {
        consecutiveFail += 1
        console.warn(
          `✗ [area=${areaId}] ${hero.cname}(${hero.ename}) 抓取失败: ${error.message}`,
        )
        // 连续 3 次非限流异常中断任务,此前已落盘的英雄文件与汇总均保留
        if (consecutiveFail >= 3) {
          throw new Error(
            `大区 ${areaId} 连续失败 ${consecutiveFail} 次,终止任务(已保留已完成英雄数据): ${error.message}`,
          )
        }
      }

      // 基础延迟 + 0~400ms 抖动,降低触发风控概率
      await sleep(DELAY_MS + Math.floor(Math.random() * 400))
    }

    console.log(
      `✓ 大区 ${areaId} 完成: 本轮有效更新 ${fetchedValidCount}/${heros.length} 位英雄,汇总文件共 ${recordMap.size} 位英雄`,
    )

    // 切换下一个大区前主动冷却
    if (areaId !== TARGET_AREAS[TARGET_AREAS.length - 1]) {
      console.log(`大区 ${areaId} 完成,冷却 ${AREA_COOLDOWN_MS / 1000}s 后继续下一大区...`)
      await sleep(AREA_COOLDOWN_MS)
    }
  }
}

main().catch((error) => {
  console.error('国服战力抓取任务异常退出:', error.message || error)
  process.exit(1)
})
