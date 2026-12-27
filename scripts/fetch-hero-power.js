const fs = require('fs')
const path = require('path')
const axios = require('axios')

const RANKLIST_URL = 'https://kohcamp.qq.com/honor/ranklist'
const NATIONAL_ADCODE = '156' // 全国榜(含国服最强前十与国服百强)
const DEFAULT_AREAS = ['1', '2', '3', '4'] // 1=QQ安卓, 2=QQ iOS, 3=微信安卓, 4=微信 iOS

const DATA_DIR = path.join(__dirname, '..', 'data')
const HERO_POWER_DIR = path.join(DATA_DIR, 'hero-power')
const HEROS_FILE = path.join(DATA_DIR, 'heros.json')

const TOKEN = process.env.KOHCAMP_TOKEN
const USER_ID = process.env.KOHCAMP_USER_ID
const ROLE_ID = process.env.KOHCAMP_ROLE_ID

const DELAY_MS = Number(process.env.HERO_POWER_DELAY_MS) || 600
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

// 调用王者营地荣耀榜接口,偶发网络超时自动重试一次;业务码非 0 视为鉴权或风控异常
const fetchRankList = async (areaId, heroId, attempt = 1) => {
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
        headers: {
          token: TOKEN,
          userId: USER_ID,
          'User-Agent':
            'Mozilla/5.0 (Linux; Android 14; PLR110 Build/UKQ1.230917.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/121.0.6167.178 Mobile Safari/537.36',
          'Content-Type': 'application/json',
          Accept: '*/*',
          Host: 'kohcamp.qq.com',
          Connection: 'keep-alive',
        },
      },
    )

    const body = res.data || {}
    if (body.result !== 0 || body.returnCode !== 0) {
      const err = new Error(
        `营地接口返回异常(可能是 Token 已失效): result=${body.result}, returnCode=${body.returnCode}, returnMsg=${body.returnMsg || ''}`,
      )
      err.isAuthOrBizError = true
      throw err
    }

    return body.data || { list: [] }
  } catch (error) {
    if (!error.isAuthOrBizError && attempt < 2) {
      await sleep(1200)
      return fetchRankList(areaId, heroId, attempt + 1)
    }
    throw error
  }
}

async function main() {
  if (!TOKEN || !USER_ID || !ROLE_ID) {
    throw new Error(
      '缺少必需环境变量: KOHCAMP_TOKEN / KOHCAMP_USER_ID / KOHCAMP_ROLE_ID',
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
        // 连续 3 次失败直接中断,避免 Token 失效时刷完整个列表且绝不覆盖旧文件
        if (consecutiveFail >= 3) {
          throw new Error(
            `大区 ${areaId} 连续失败 ${consecutiveFail} 次,终止任务(保留已有静态数据): ${error.message}`,
          )
        }
      }

      // 基础延迟 + 0~200ms 抖动,降低触发风控概率
      await sleep(DELAY_MS + Math.floor(Math.random() * 200))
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
  }
}

main().catch((error) => {
  console.error('国服战力抓取任务异常退出:', error.message || error)
  process.exit(1)
})
