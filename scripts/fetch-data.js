const fs = require('fs')
const path = require('path')
const { DATA_DIR, HERO_DATA_DIR } = require('../src/constants')
const { writeDataEnvelopeSync } = require('../src/utils/file')
const {
  STATIC_DATASETS,
  createUpstreamService,
} = require('../src/services/upstream')

/**
 * 抓取单个静态接口,失败时保留旧文件,不中断整体任务
 * @param {import('../src/services/upstream').UpstreamService} upstream
 * @param {import('../src/services/upstream').StaticDataset} dataset
 * @param {string} dataDir
 * @returns {Promise<boolean>}
 */
const fetchStaticDataset = async (upstream, dataset, dataDir) => {
  try {
    const data = await upstream.fetchDataset(dataset)
    writeDataEnvelopeSync(path.join(dataDir, `${dataset.name}.json`), data)
    return true
  } catch (error) {
    console.warn(`✗ ${dataset.name} 抓取失败,保留旧文件: ${error.message}`)
    return false
  }
}

/**
 * 抓取赛季列表并写入 `leagues.json`
 * @param {import('../src/services/upstream').UpstreamService} upstream
 * @param {string} dataDir
 * @returns {Promise<Array<Record<string, any>> | null>} 失败返回 null
 */
const fetchLeagues = async (upstream, dataDir) => {
  try {
    const leagues = await upstream.fetchLeagues()
    writeDataEnvelopeSync(path.join(dataDir, 'leagues.json'), leagues)
    return leagues
  } catch (error) {
    console.warn(`✗ leagues 抓取失败,跳过 hero-data: ${error.message}`)
    return null
  }
}

/**
 * 遍历赛季列表依次抓取各赛季英雄统计数据
 * @param {import('../src/services/upstream').UpstreamService} upstream
 * @param {Array<Record<string, any>>} leagues
 * @param {string} heroDataDir
 * @returns {Promise<number>} 成功抓取的赛季数量
 */
const fetchHeroDataForLeagues = async (upstream, leagues, heroDataDir) => {
  let ok = 0
  for (const league of leagues) {
    const id = league.league_id
    if (!id) continue
    try {
      const data = await upstream.fetchHeroData(id)
      writeDataEnvelopeSync(path.join(heroDataDir, `${id}.json`), data)
      ok += 1
    } catch (error) {
      console.warn(`✗ hero-data ${id} 抓取失败,保留旧文件: ${error.message}`)
    }
  }
  console.log(`hero-data 完成:${ok}/${leagues.length}`)
  return ok
}

/**
 * 基础数据抓取主入口
 * @param {{
 *   upstream?: import('../src/services/upstream').UpstreamService,
 *   dataDir?: string,
 *   heroDataDir?: string,
 * }} [options]
 * @returns {Promise<void>}
 */
async function main({
  upstream = createUpstreamService(),
  dataDir = DATA_DIR,
  heroDataDir = HERO_DATA_DIR,
} = {}) {
  fs.mkdirSync(heroDataDir, { recursive: true })

  // 1. 并行抓取 heros / items / bjtw-items / summoners
  await Promise.all(
    STATIC_DATASETS.map((dataset) =>
      fetchStaticDataset(upstream, dataset, dataDir),
    ),
  )

  // 2. 抓取赛季列表(与 server.js 一致: results 逆序)
  const leagues = await fetchLeagues(upstream, dataDir)
  if (!leagues) return

  // 3. 遍历全部赛季,逐个抓取 hero-data(单个失败仅告警,保留旧文件)
  await fetchHeroDataForLeagues(upstream, leagues, heroDataDir)
}

if (require.main === module) {
  main().catch((error) => {
    console.error('抓取任务异常退出:', error)
    process.exit(1)
  })
}

module.exports = {
  main,
}
