const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { createApp } = require('../server')
const { UPSTREAM_URLS, createUpstreamService } = require('../src/services/upstream')

const startEphemeralServer = (app) =>
  new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${port}`,
      })
    })
  })

describe('Express server routes', () => {
  let tmpDir
  let server
  let baseUrl
  let shouldFailUpstream = false
  let lastRequestedUrl = ''

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wzry-server-test-'))
    const heroPowerDir = path.join(tmpDir, 'hero-power')
    fs.mkdirSync(path.join(heroPowerDir, '1'), { recursive: true })

    fs.writeFileSync(
      path.join(heroPowerDir, '1.json'),
      JSON.stringify({ code: 0, area_id: '1', data: [{ hero_id: 518 }] }),
    )
    fs.writeFileSync(
      path.join(heroPowerDir, '2.json'),
      '{ invalid json',
    )
    fs.writeFileSync(
      path.join(heroPowerDir, '1', '518.json'),
      JSON.stringify({ code: 0, area_id: '1', hero_id: 518, data: { list: [] } }),
    )

    const mockHttpClient = {
      async get(url) {
        lastRequestedUrl = url
        if (shouldFailUpstream) {
          throw new Error('upstream boom')
        }
        if (url === UPSTREAM_URLS.heros) return { data: [{ ename: 518, cname: '马超' }] }
        if (url === UPSTREAM_URLS.items) return { data: [{ item_id: 1 }] }
        if (url === UPSTREAM_URLS.bjtwItems) return { data: { bjtwzbsy_ba: [{ id: 10 }] } }
        if (url === UPSTREAM_URLS.summoners) return { data: [{ summoner_id: 80115 }] }
        if (url === UPSTREAM_URLS.leagues) {
          return { data: { results: [{ league_id: '1' }, { league_id: '2' }] } }
        }
        if (url.startsWith(UPSTREAM_URLS.heroData(''))) {
          return { data: { data: [{ hero_id: 518, pick_num: 12 }] } }
        }
        throw new Error(`unexpected url: ${url}`)
      },
    }

    const app = createApp({
      upstream: createUpstreamService({ httpClient: mockHttpClient }),
      dataDir: tmpDir,
    })
    ;({ server, baseUrl } = await startEphemeralServer(app))
  })

  after(async () => {
    await new Promise((resolve) => server.close(resolve))
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('GET /health returns ok', async () => {
    const res = await fetch(`${baseUrl}/health`)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { code: 0, data: 'ok' })
  })

  it('proxies static upstream endpoints with expected transforms', async () => {
    shouldFailUpstream = false

    const herosRes = await fetch(`${baseUrl}/heros`)
    assert.deepEqual(await herosRes.json(), {
      code: 0,
      data: [{ ename: 518, cname: '马超' }],
    })

    const bjtwRes = await fetch(`${baseUrl}/bjtw-items`)
    assert.deepEqual(await bjtwRes.json(), {
      code: 0,
      data: [{ id: 10 }],
    })

    const leaguesRes = await fetch(`${baseUrl}/leagues`)
    assert.deepEqual(await leaguesRes.json(), {
      code: 0,
      data: [{ league_id: '2' }, { league_id: '1' }],
    })

    const heroDataRes = await fetch(`${baseUrl}/hero-data?league_id=20240001`)
    assert.equal(lastRequestedUrl, UPSTREAM_URLS.heroData('20240001'))
    assert.deepEqual(await heroDataRes.json(), {
      code: 0,
      data: [{ hero_id: 518, pick_num: 12 }],
    })
  })

  it('returns 500 with expected Chinese errorMessage on upstream failure', async () => {
    shouldFailUpstream = true
    try {
      const checks = [
        ['/heros', '英雄查询失败'],
        ['/items', '局内道具查询失败'],
        ['/bjtw-items', '边境突围局内道具查询失败'],
        ['/summoners', '召唤师技能查询失败'],
        ['/leagues', '联赛查询失败'],
        ['/hero-data?league_id=1', '英雄数据查询失败'],
      ]
      for (const [route, expectedMessage] of checks) {
        const res = await fetch(`${baseUrl}${route}`)
        assert.equal(res.status, 500)
        assert.deepEqual(await res.json(), {
          code: 500,
          errorMessage: expectedMessage,
        })
      }
    } finally {
      shouldFailUpstream = false
    }
  })

  it('handles /hero-power summary validation, 200, 404, and 500', async () => {
    const okRes = await fetch(`${baseUrl}/hero-power`)
    assert.equal(okRes.status, 200)
    assert.deepEqual(await okRes.json(), {
      code: 0,
      area_id: '1',
      data: [{ hero_id: 518 }],
    })

    const badAreaRes = await fetch(`${baseUrl}/hero-power?area_id=9`)
    assert.equal(badAreaRes.status, 400)
    assert.deepEqual(await badAreaRes.json(), {
      code: 400,
      errorMessage: '无效的 area_id,可选值: 1/2/3/4',
    })

    const missingRes = await fetch(`${baseUrl}/hero-power?area_id=3`)
    assert.equal(missingRes.status, 404)
    assert.equal((await missingRes.json()).code, 404)

    const corruptedRes = await fetch(`${baseUrl}/hero-power?area_id=2`)
    assert.equal(corruptedRes.status, 500)
    assert.deepEqual(await corruptedRes.json(), {
      code: 500,
      errorMessage: '国服战力数据读取失败',
    })
  })

  it('handles /hero-power/:areaId/:heroId validation, 200, and 404', async () => {
    const okRes = await fetch(`${baseUrl}/hero-power/1/518`)
    assert.equal(okRes.status, 200)
    assert.deepEqual(await okRes.json(), {
      code: 0,
      area_id: '1',
      hero_id: 518,
      data: { list: [] },
    })

    const badAreaRes = await fetch(`${baseUrl}/hero-power/5/518`)
    assert.equal(badAreaRes.status, 400)
    assert.equal((await badAreaRes.json()).errorMessage, '无效的 area_id,可选值: 1/2/3/4')

    const badHeroRes = await fetch(`${baseUrl}/hero-power/1/abc`)
    assert.equal(badHeroRes.status, 400)
    assert.equal((await badHeroRes.json()).errorMessage, '无效的 hero_id')

    const missingRes = await fetch(`${baseUrl}/hero-power/1/999`)
    assert.equal(missingRes.status, 404)
    assert.equal((await missingRes.json()).code, 404)
  })
})
