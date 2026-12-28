const fs = require('fs')
const path = require('path')
const express = require('express')
const axios = require('axios')
const cors = require('cors')

// set up express web server
const app = express()
app.use(cors())

// set up static content
app.use(express.static('public'))
app.use('/data', express.static(path.join(__dirname, 'data')))

const handleRequestError = (response, code, errorMessage) => {
  response.status(code).json({
    code,
    errorMessage,
  })
}

app.get('/health', (_request, response) => {
  response.json({
    code: 0,
    data: 'ok',
  })
})

app.get('/heros', async (_request, response) => {
  try {
    const res = await axios.get('https://pvp.qq.com/web201605/js/herolist.json')
    response.json({
      code: 0,
      data: res.data,
    })
  } catch (error) {
    handleRequestError(response, 500, '英雄查询失败')
  }
})

app.get('/items', async (_request, response) => {
  try {
    const res = await axios.get('https://pvp.qq.com/web201605/js/item.json')
    response.json({
      code: 0,
      data: res.data,
    })
  } catch (error) {
    handleRequestError(response, 500, '局内道具查询失败')
  }
})

app.get('/bjtw-items', async (_request, response) => {
  try {
    const res = await axios.get('https://pvp.qq.com/zlkdatasys/data_zlk_bjtwitem.json')
    response.json({
      code: 0,
      data: res.data?.bjtwzbsy_ba || [],
    })
  } catch (error) {
    handleRequestError(response, 500, '边境突围局内道具查询失败')
  }
})

app.get('/summoners', async (_request, response) => {
  try {
    const res = await axios.get('https://pvp.qq.com/web201605/js/summoner.json')
    response.json({
      code: 0,
      data: res.data,
    })
  } catch (error) {
    handleRequestError(response, 500, '召唤师技能查询失败')
  }
})

app.get('/leagues', async (_request, response) => {
  try {
    const res = await axios.get('https://prod.comp.smoba.qq.com/leaguesite/leagues/open')
    response.json({
      code: 0,
      data: res.data.results.reverse(),
    })
  } catch (error) {
    handleRequestError(response, 500, '联赛查询失败')
  }
})

app.get('/hero-data', async (_request, response) => {
  try {
    const { league_id } = _request.query
    const res = await axios.get(
      `https://prod.comp.smoba.qq.com/leaguesite/league/hero/settle_list/open?league_id=${league_id}`,
    )
    response.json({
      code: 0,
      data: res.data.data,
    })
  } catch (error) {
    handleRequestError(response, 500, '英雄数据查询失败')
  }
})

app.get('/hero-power', async (_request, response) => {
  const areaId = String(_request.query.area_id || '1')
  if (!['1', '2', '3', '4'].includes(areaId)) {
    return handleRequestError(response, 400, '无效的 area_id,可选值: 1/2/3/4')
  }
  const filePath = path.join(__dirname, 'data', 'hero-power', `${areaId}.json`)
  try {
    const raw = await fs.promises.readFile(filePath, 'utf8')
    response.json(JSON.parse(raw))
  } catch (error) {
    if (error.code === 'ENOENT') {
      return handleRequestError(
        response,
        404,
        '国服战力数据尚未生成,请先运行 node scripts/fetch-hero-power.js',
      )
    }
    handleRequestError(response, 500, '国服战力数据读取失败')
  }
})

app.get('/hero-power/:areaId/:heroId', async (_request, response) => {
  const areaId = String(_request.params.areaId || '')
  const heroId = String(_request.params.heroId || '')
  if (!['1', '2', '3', '4'].includes(areaId)) {
    return handleRequestError(response, 400, '无效的 area_id,可选值: 1/2/3/4')
  }
  if (!/^\d+$/.test(heroId)) {
    return handleRequestError(response, 400, '无效的 hero_id')
  }
  const filePath = path.join(
    __dirname,
    'data',
    'hero-power',
    areaId,
    `${heroId}.json`,
  )
  try {
    const raw = await fs.promises.readFile(filePath, 'utf8')
    response.json(JSON.parse(raw))
  } catch (error) {
    if (error.code === 'ENOENT') {
      return handleRequestError(
        response,
        404,
        '该英雄国服前 100 数据尚未生成,请先运行 node scripts/fetch-hero-power.js',
      )
    }
    handleRequestError(response, 500, '英雄国服前 100 数据读取失败')
  }
})

// Start web server on port 3001
app.listen(3001, () => {
  console.log(`Server is listening at http://localhost:3001`)
})
