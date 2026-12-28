const fs = require('fs')
const path = require('path')
const { DATA_DIR, HERO_DATA_DIR, writeJsonSync } = require('../src/shared')
const { STATIC_DATASETS, createUpstreamService } = require('../src/services/upstream')

const writeData = (filePath, data) => writeJsonSync(filePath, { code: 0, data }, { pretty: true })

async function main({
  upstream = createUpstreamService(),
  dataDir = DATA_DIR,
  heroDataDir = HERO_DATA_DIR,
} = {}) {
  fs.mkdirSync(heroDataDir, { recursive: true })

  await Promise.all(
    STATIC_DATASETS.map(async (ds) => {
      try {
        writeData(path.join(dataDir, `${ds.name}.json`), await upstream.fetchDataset(ds))
      } catch (error) {
        console.warn(`✗ ${ds.name} 抓取失败,保留旧文件: ${error.message}`)
      }
    }),
  )

  let leagues
  try {
    leagues = await upstream.fetchLeagues()
    writeData(path.join(dataDir, 'leagues.json'), leagues)
  } catch (error) {
    console.warn(`✗ leagues 抓取失败,跳过 hero-data: ${error.message}`)
    return
  }

  let ok = 0
  for (const { league_id: id } of leagues) {
    if (!id) continue
    try {
      writeData(path.join(heroDataDir, `${id}.json`), await upstream.fetchHeroData(id))
      ok += 1
    } catch (error) {
      console.warn(`✗ hero-data ${id} 抓取失败,保留旧文件: ${error.message}`)
    }
  }
  console.log(`hero-data 完成:${ok}/${leagues.length}`)
}

if (require.main === module) {
  main().catch((error) => {
    console.error('抓取任务异常退出:', error)
    process.exit(1)
  })
}

module.exports = { main }
