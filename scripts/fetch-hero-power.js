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
const HERO_LIMIT = Number(process.env.HERO_POWER_LIMIT) || 0
const TARGET_AREAS = (process.env.HERO_POWER_AREAS || DEFAULT_AREAS.join(','))
  .split(',')
  .map((s) => s.trim())
  .filter((s) => DEFAULT_AREAS.includes(s))

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const writeJson = (filePath, payload) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2))
  console.log(`✓ 写入 ${path.relative(path.join(__dirname, '..'), filePath)}`)
}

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

const RATE_LIMIT_BACKOFF_MS = [10000, 25000, 60000]

// 调用王者营地荣耀榜接口:网络异常重试一次;遇 -30107 限流自动退避冷却重试;遇 -30003 自动刷新 ssoToken
const fetchRankList = async (
  areaId,
  heroId,
  attempt = 1,
  refreshed = false,
  rateLimitRetry = 0,
) => {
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

    const body = res.data || {}
    if (String(body.returnCode) === '-30003' && !refreshed) {
      console.log('检测到 ssoToken 失效,尝试自动刷新...')
      currentSsoToken = await refreshSsoToken()
      return fetchRankList(areaId, heroId, attempt, true, rateLimitRetry)
    }

    if (
      String(body.returnCode) === '-30107' &&
      rateLimitRetry < RATE_LIMIT_BACKOFF_MS.length
    ) {
      const waitMs = RATE_LIMIT_BACKOFF_MS[rateLimitRetry]
      console.warn(
        `⏳ [area=${areaId}] hero=${heroId} 触发营地限流(-30107),冷却 ${waitMs / 1000}s 后重试(${rateLimitRetry + 1}/${RATE_LIMIT_BACKOFF_MS.length})...`,
      )
      await sleep(waitMs)
      return fetchRankList(areaId, heroId, attempt, refreshed, rateLimitRetry + 1)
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
    if (!error.isAuthOrBizError && attempt < 2) {
      await sleep(1500)
      return fetchRankList(
        areaId,
        heroId,
        attempt + 1,
        refreshed,
        rateLimitRetry,
      )
    }
    throw error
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
    const records = []
    let consecutiveFail = 0
    let latestUpdateTime = ''

    for (const hero of heros) {
      try {
        const data = await fetchRankList(areaId, hero.ename)
        const list = Array.isArray(data.list)
          ? data.list.map(normalizePlayer)
          : []
        const top1 = list[0]
        const top10 = list[9] || list[list.length - 1]
        const top100 = list[99] || list[list.length - 1]
        const updateTime = data.updateTime ? String(data.updateTime) : ''

        if (updateTime && updateTime > latestUpdateTime) {
          latestUpdateTime = updateTime
        }

        records.push({
          hero_id: hero.ename,
          hero_name: hero.cname,
          top1_score: top1?.rank_value || 0,
          top10_score: top10?.rank_value || 0,
          top100_score: top100?.rank_value || 0,
          top1_player: top1,
          top10_list: list.slice(0, 10),
          update_time: updateTime,
        })
        consecutiveFail = 0
      } catch (error) {
        consecutiveFail += 1
        console.warn(
          `✗ [area=${areaId}] ${hero.cname}(${hero.ename}) 抓取失败: ${error.message}`,
        )
        // 连续 3 次失败直接中断,避免无效刷请求且绝不覆盖旧文件
        if (consecutiveFail >= 3) {
          throw new Error(
            `大区 ${areaId} 连续失败 ${consecutiveFail} 次,终止任务(保留已有静态数据): ${error.message}`,
          )
        }
      }

      // 基础延迟 + 0~400ms 抖动,降低触发风控概率
      await sleep(DELAY_MS + Math.floor(Math.random() * 400))
    }

    const validCount = records.filter((item) => item.top1_score > 0).length
    const minRequired = HERO_LIMIT > 0 ? 1 : Math.ceil(heros.length * 0.8)
    if (validCount < minRequired) {
      throw new Error(
        `大区 ${areaId} 有效战力英雄数不足(${validCount}/${heros.length}),跳过覆盖以保护旧数据`,
      )
    }

    records.sort(
      (a, b) => b.top10_score - a.top10_score || b.top1_score - a.top1_score,
    )

    writeJson(path.join(HERO_POWER_DIR, `${areaId}.json`), {
      code: 0,
      area_id: areaId,
      update_time: latestUpdateTime || String(Math.floor(Date.now() / 1000)),
      data: records,
    })

    // 切换下一个大区前主动冷却,避免连续高频触发 -30107 限流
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
