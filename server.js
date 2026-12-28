const path = require('path')
const express = require('express')
const cors = require('cors')
const {
  ROOT_DIR,
  DATA_DIR,
  ALL_AREA_IDS,
  DEFAULT_AREA_ID,
  DEFAULT_PORT,
  isValidAreaId,
  readJsonAsync,
} = require('./src/shared')
const { STATIC_DATASETS, createUpstreamService } = require('./src/services/upstream')

const INVALID_AREA_MSG = `无效的 area_id,可选值: ${ALL_AREA_IDS.join('/')}`

const sendError = (res, code, errorMessage) => res.status(code).json({ code, errorMessage })

const proxy = (fetcher, errorMessage) => async (req, res) => {
  try {
    res.json({ code: 0, data: await fetcher(req) })
  } catch {
    sendError(res, 500, errorMessage)
  }
}

const sendJsonFile = async (res, filePath, notFoundMessage, readErrorMessage) => {
  try {
    res.json(await readJsonAsync(filePath))
  } catch (error) {
    sendError(res, error.code === 'ENOENT' ? 404 : 500, error.code === 'ENOENT' ? notFoundMessage : readErrorMessage)
  }
}

const createApp = ({
  upstream = createUpstreamService(),
  dataDir = DATA_DIR,
  publicDir = path.join(ROOT_DIR, 'public'),
} = {}) => {
  const app = express()
  const heroPowerDir = path.join(dataDir, 'hero-power')

  app.use(cors())
  app.use(express.static(publicDir))
  app.use('/data', express.static(dataDir))

  app.get('/health', (_req, res) => res.json({ code: 0, data: 'ok' }))
  for (const ds of STATIC_DATASETS) {
    app.get(ds.route, proxy(() => upstream.fetchDataset(ds), ds.errorMessage))
  }
  app.get('/leagues', proxy(() => upstream.fetchLeagues(), '联赛查询失败'))
  app.get('/hero-data', proxy((req) => upstream.fetchHeroData(req.query.league_id), '英雄数据查询失败'))

  app.get('/hero-power', (req, res) => {
    const areaId = String(req.query.area_id || DEFAULT_AREA_ID)
    if (!isValidAreaId(areaId)) return sendError(res, 400, INVALID_AREA_MSG)
    return sendJsonFile(
      res,
      path.join(heroPowerDir, `${areaId}.json`),
      '国服战力数据尚未生成,请先运行 node scripts/fetch-hero-power.js',
      '国服战力数据读取失败',
    )
  })

  app.get('/hero-power/:areaId/:heroId', (req, res) => {
    const { areaId = '', heroId = '' } = req.params
    if (!isValidAreaId(areaId)) return sendError(res, 400, INVALID_AREA_MSG)
    if (!/^\d+$/.test(heroId)) return sendError(res, 400, '无效的 hero_id')
    return sendJsonFile(
      res,
      path.join(heroPowerDir, areaId, `${heroId}.json`),
      '该英雄国服前 100 数据尚未生成,请先运行 node scripts/fetch-hero-power.js',
      '英雄国服前 100 数据读取失败',
    )
  })

  return app
}

if (require.main === module) {
  const port = Number(process.env.PORT) || DEFAULT_PORT
  createApp().listen(port, () => console.log(`Server is listening at http://localhost:${port}`))
}

module.exports = { createApp }
