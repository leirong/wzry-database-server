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
} = require('./src/constants')
const { buildSuccessPayload, buildErrorPayload } = require('./src/utils/common')
const { readJsonAsync } = require('./src/utils/file')
const { STATIC_DATASETS, createUpstreamService } = require('./src/services/upstream')

const INVALID_AREA_ID_MESSAGE = `无效的 area_id,可选值: ${ALL_AREA_IDS.join('/')}`
const HERO_ID_PATTERN = /^\d+$/

const sendSuccess = (response, data) => {
  response.json(buildSuccessPayload(data))
}

const sendError = (response, code, errorMessage) => {
  response.status(code).json(buildErrorPayload(code, errorMessage))
}

/**
 * 包装上游代理接口处理器,统一处理成功响应与 500 错误兜底
 * @param {(request: import('express').Request) => Promise<unknown>} fetcher
 * @param {string} errorMessage
 * @returns {import('express').RequestHandler}
 */
const createProxyHandler = (fetcher, errorMessage) => async (request, response) => {
  try {
    const data = await fetcher(request)
    sendSuccess(response, data)
  } catch (_error) {
    sendError(response, 500, errorMessage)
  }
}

/**
 * 读取本地 JSON 文件并直接返回,区分 404(文件未生成)与 500(读取/解析失败)
 * @param {import('express').Response} response
 * @param {string} filePath
 * @param {{ notFoundMessage: string, readErrorMessage: string }} messages
 */
const sendJsonFile = async (
  response,
  filePath,
  { notFoundMessage, readErrorMessage },
) => {
  try {
    const payload = await readJsonAsync(filePath)
    response.json(payload)
  } catch (error) {
    if (error.code === 'ENOENT') {
      return sendError(response, 404, notFoundMessage)
    }
    sendError(response, 500, readErrorMessage)
  }
}

/**
 * 创建 Express 应用实例(支持依赖注入以方便单元测试)
 * @param {{
 *   upstream?: import('./src/services/upstream').UpstreamService,
 *   dataDir?: string,
 *   publicDir?: string,
 * }} [options]
 * @returns {import('express').Express}
 */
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

  app.get('/health', (_request, response) => {
    sendSuccess(response, 'ok')
  })

  for (const dataset of STATIC_DATASETS) {
    app.get(
      dataset.route,
      createProxyHandler(() => upstream.fetchDataset(dataset), dataset.errorMessage),
    )
  }

  app.get(
    '/leagues',
    createProxyHandler(() => upstream.fetchLeagues(), '联赛查询失败'),
  )

  app.get(
    '/hero-data',
    createProxyHandler(
      (request) => upstream.fetchHeroData(request.query.league_id),
      '英雄数据查询失败',
    ),
  )

  app.get('/hero-power', async (request, response) => {
    const areaId = String(request.query.area_id || DEFAULT_AREA_ID)
    if (!isValidAreaId(areaId)) {
      return sendError(response, 400, INVALID_AREA_ID_MESSAGE)
    }

    const filePath = path.join(heroPowerDir, `${areaId}.json`)
    await sendJsonFile(response, filePath, {
      notFoundMessage: '国服战力数据尚未生成,请先运行 node scripts/fetch-hero-power.js',
      readErrorMessage: '国服战力数据读取失败',
    })
  })

  app.get('/hero-power/:areaId/:heroId', async (request, response) => {
    const areaId = String(request.params.areaId || '')
    const heroId = String(request.params.heroId || '')
    if (!isValidAreaId(areaId)) {
      return sendError(response, 400, INVALID_AREA_ID_MESSAGE)
    }
    if (!HERO_ID_PATTERN.test(heroId)) {
      return sendError(response, 400, '无效的 hero_id')
    }

    const filePath = path.join(heroPowerDir, areaId, `${heroId}.json`)
    await sendJsonFile(response, filePath, {
      notFoundMessage:
        '该英雄国服前 100 数据尚未生成,请先运行 node scripts/fetch-hero-power.js',
      readErrorMessage: '英雄国服前 100 数据读取失败',
    })
  })

  return app
}

if (require.main === module) {
  const port = Number(process.env.PORT) || DEFAULT_PORT
  createApp().listen(port, () => {
    console.log(`Server is listening at http://localhost:${port}`)
  })
}

module.exports = {
  createApp,
}
