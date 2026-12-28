const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { createApp } = require('../server')
const { UPSTREAM_URLS, createUpstreamService } = require('../src/services/upstream')
const { KOHCAMP_URLS, KOHCAMP_RETURN_CODE, createKohcampClient } = require('../src/services/kohcamp')
const { main: runFetchData } = require('../scripts/fetch-data')
const {
  loadConfig,
  loadExistingAreaSummary,
  sortSummaryRecords,
  buildHeroSummaryRecord,
  syncArea,
} = require('../scripts/fetch-hero-power')

const silentLogger = { log: () => {}, warn: () => {} }
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
const writeJson = (p, data) => {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, typeof data === 'string' ? data : JSON.stringify(data))
}
const withTempDir = async (prefix, fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

describe('Express server routes', () => {
  let tmpDir, server, baseUrl, shouldFail = false, lastUrl = ''

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wzry-server-test-'))
    const hpDir = path.join(tmpDir, 'hero-power')
    writeJson(path.join(hpDir, '1.json'), { code: 0, area_id: '1', data: [{ hero_id: 518 }] })
    writeJson(path.join(hpDir, '2.json'), '{ invalid json')
    writeJson(path.join(hpDir, '1', '518.json'), { code: 0, area_id: '1', hero_id: 518, data: { list: [] } })

    const fixtures = {
      [UPSTREAM_URLS.heros]: [{ ename: 518, cname: '马超' }],
      [UPSTREAM_URLS.items]: [{ item_id: 1 }],
      [UPSTREAM_URLS.bjtwItems]: { bjtwzbsy_ba: [{ id: 10 }] },
      [UPSTREAM_URLS.summoners]: [{ summoner_id: 80115 }],
      [UPSTREAM_URLS.leagues]: { results: [{ league_id: '1' }, { league_id: '2' }] },
    }
    const httpClient = {
      async get(url) {
        lastUrl = url
        if (shouldFail) throw new Error('upstream boom')
        if (url in fixtures) return { data: fixtures[url] }
        if (url.startsWith(UPSTREAM_URLS.heroData(''))) return { data: { data: [{ hero_id: 518, pick_num: 12 }] } }
        throw new Error(`unexpected url: ${url}`)
      },
    }

    const app = createApp({ upstream: createUpstreamService({ httpClient }), dataDir: tmpDir })
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`
        resolve()
      })
    })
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
    assert.deepEqual(await (await fetch(`${baseUrl}/heros`)).json(), { code: 0, data: [{ ename: 518, cname: '马超' }] })
    assert.deepEqual(await (await fetch(`${baseUrl}/bjtw-items`)).json(), { code: 0, data: [{ id: 10 }] })
    assert.deepEqual(await (await fetch(`${baseUrl}/leagues`)).json(), { code: 0, data: [{ league_id: '2' }, { league_id: '1' }] })
    const heroData = await (await fetch(`${baseUrl}/hero-data?league_id=20240001`)).json()
    assert.equal(lastUrl, UPSTREAM_URLS.heroData('20240001'))
    assert.deepEqual(heroData, { code: 0, data: [{ hero_id: 518, pick_num: 12 }] })
  })

  it('returns 500 with expected Chinese errorMessage on upstream failure', async () => {
    shouldFail = true
    try {
      for (const [route, errorMessage] of [
        ['/heros', '英雄查询失败'],
        ['/items', '局内道具查询失败'],
        ['/bjtw-items', '边境突围局内道具查询失败'],
        ['/summoners', '召唤师技能查询失败'],
        ['/leagues', '联赛查询失败'],
        ['/hero-data?league_id=1', '英雄数据查询失败'],
      ]) {
        const res = await fetch(`${baseUrl}${route}`)
        assert.equal(res.status, 500)
        assert.deepEqual(await res.json(), { code: 500, errorMessage })
      }
    } finally {
      shouldFail = false
    }
  })

  it('handles /hero-power summary validation, 200, 404, and 500', async () => {
    assert.deepEqual(await (await fetch(`${baseUrl}/hero-power`)).json(), { code: 0, area_id: '1', data: [{ hero_id: 518 }] })
    const bad = await fetch(`${baseUrl}/hero-power?area_id=9`)
    assert.equal(bad.status, 400)
    assert.deepEqual(await bad.json(), { code: 400, errorMessage: '无效的 area_id,可选值: 1/2/3/4' })
    assert.equal((await fetch(`${baseUrl}/hero-power?area_id=3`)).status, 404)
    const broken = await fetch(`${baseUrl}/hero-power?area_id=2`)
    assert.equal(broken.status, 500)
    assert.deepEqual(await broken.json(), { code: 500, errorMessage: '国服战力数据读取失败' })
  })

  it('handles /hero-power/:areaId/:heroId validation, 200, and 404', async () => {
    assert.deepEqual(await (await fetch(`${baseUrl}/hero-power/1/518`)).json(), { code: 0, area_id: '1', hero_id: 518, data: { list: [] } })
    const badArea = await fetch(`${baseUrl}/hero-power/5/518`)
    assert.equal(badArea.status, 400)
    assert.equal((await badArea.json()).errorMessage, '无效的 area_id,可选值: 1/2/3/4')
    const badHero = await fetch(`${baseUrl}/hero-power/1/abc`)
    assert.equal(badHero.status, 400)
    assert.equal((await badHero.json()).errorMessage, '无效的 hero_id')
    assert.equal((await fetch(`${baseUrl}/hero-power/1/999`)).status, 404)
  })
})

describe('scripts/fetch-data', () => {
  it('writes static datasets, reversed leagues, and hero-data while keeping old files on partial failure', () =>
    withTempDir('wzry-fetch-data-test-', async (tmpDir) => {
      const heroDataDir = path.join(tmpDir, 'hero-data')
      writeJson(path.join(tmpDir, 'items.json'), { code: 0, data: ['old-item'] })
      const httpClient = {
        async get(url) {
          if (url === UPSTREAM_URLS.heros) return { data: [{ ename: 105 }] }
          if (url === UPSTREAM_URLS.items) throw new Error('network error')
          if (url === UPSTREAM_URLS.bjtwItems) return { data: { bjtwzbsy_ba: [{ id: 1 }] } }
          if (url === UPSTREAM_URLS.summoners) return { data: [{ id: 2 }] }
          if (url === UPSTREAM_URLS.leagues) return { data: { results: [{ league_id: '20240001' }, { league_id: '20250001' }] } }
          if (url === UPSTREAM_URLS.heroData('20250001')) return { data: { data: [{ hero: 'a' }] } }
          throw new Error('single league error')
        },
      }
      await runFetchData({ upstream: createUpstreamService({ httpClient }), dataDir: tmpDir, heroDataDir })
      assert.deepEqual(readJson(path.join(tmpDir, 'heros.json')), { code: 0, data: [{ ename: 105 }] })
      assert.deepEqual(readJson(path.join(tmpDir, 'items.json')), { code: 0, data: ['old-item'] })
      assert.deepEqual(readJson(path.join(tmpDir, 'bjtw-items.json')), { code: 0, data: [{ id: 1 }] })
      assert.deepEqual(readJson(path.join(tmpDir, 'leagues.json')), { code: 0, data: [{ league_id: '20250001' }, { league_id: '20240001' }] })
      assert.deepEqual(readJson(path.join(heroDataDir, '20250001.json')), { code: 0, data: [{ hero: 'a' }] })
      assert.equal(fs.existsSync(path.join(heroDataDir, '20240001.json')), false)
    }))
})

describe('src/services/kohcamp', () => {
  const mkClient = (post, extra = {}) =>
    createKohcampClient({ ssoOpenId: 'open-1', refreshToken: 'ref-1', roleId: 'role-1', httpClient: { post }, sleepFn: async () => {}, logger: silentLogger, ...extra })

  it('refreshes ssoToken and attaches it to subsequent ranklist requests', async () => {
    const calls = []
    const client = mkClient(async (url, body, cfg) => {
      calls.push({ url, body, headers: cfg.headers })
      return url === KOHCAMP_URLS.refreshToken
        ? { data: { session: { ssoToken: 'tok-1' } } }
        : { data: { result: 0, returnCode: 0, data: { list: [{ rankValue: 20000 }] } } }
    })
    assert.equal(await client.refreshSsoToken(), 'tok-1')
    assert.deepEqual(await client.fetchRankList('1', 518), { list: [{ rankValue: 20000 }] })
    assert.equal(calls[1].headers.ssoToken, 'tok-1')
    assert.equal(calls[1].body.areaId, '1')
    assert.equal(calls[1].body.heroId, '518')
  })

  it('auto-refreshes token once on -30003 and retries ranklist request', async () => {
    let rankCalls = 0, refreshCalls = 0
    const client = mkClient(async (url) => {
      if (url === KOHCAMP_URLS.refreshToken) return { data: { data: { session: { ssoToken: `tok-${++refreshCalls}` } } } }
      return ++rankCalls === 1
        ? { data: { result: -1, returnCode: Number(KOHCAMP_RETURN_CODE.TOKEN_EXPIRED) } }
        : { data: { result: 0, returnCode: 0, data: { list: [] } } }
    })
    assert.deepEqual(await client.fetchRankList('1', 518), { list: [] })
    assert.equal(refreshCalls, 1)
    assert.equal(rankCalls, 2)
  })

  it('waits and retries on -30107 rate limit and resets token refresh eligibility', async () => {
    const sleepCalls = []
    let refreshCalls = 0
    const responses = [
      { result: -1, returnCode: Number(KOHCAMP_RETURN_CODE.TOKEN_EXPIRED) },
      { result: -1, returnCode: Number(KOHCAMP_RETURN_CODE.RATE_LIMITED) },
      { result: -1, returnCode: Number(KOHCAMP_RETURN_CODE.TOKEN_EXPIRED) },
      { result: 0, returnCode: 0, data: { list: [{ rankValue: 18000 }] } },
    ]
    const client = mkClient(
      async (url) => (url === KOHCAMP_URLS.refreshToken ? { data: { session: { ssoToken: `tok-${++refreshCalls}` } } } : { data: responses.shift() }),
      { sleepFn: async (ms) => sleepCalls.push(ms) },
    )
    assert.deepEqual(await client.fetchRankList('2', 105), { list: [{ rankValue: 18000 }] })
    assert.equal(refreshCalls, 2)
    assert.deepEqual(sleepCalls, [60000])
  })

  it('retries once on transient network error and does not retry business errors', async () => {
    const sleepCalls = []
    let attempt = 0
    const client = mkClient(
      async () => {
        if (++attempt === 1) throw new Error('ECONNRESET')
        return { data: { result: 0, returnCode: 0, data: { list: [] } } }
      },
      { sleepFn: async (ms) => sleepCalls.push(ms) },
    )
    await client.fetchRankList('1', 518)
    assert.equal(attempt, 2)
    assert.deepEqual(sleepCalls, [1500])

    const bizFail = mkClient(async () => ({ data: { result: 1, returnCode: -999, returnMsg: 'unknown' } }), {
      sleepFn: async () => { throw new Error('should not sleep') },
    })
    await assert.rejects(() => bizFail.fetchRankList('1', 518), (err) => err.isAuthOrBizError && /returnCode=-999/.test(err.message))
  })

  it('does not loop infinitely when refreshSsoToken keeps failing with network errors', async () => {
    let refreshCalls = 0
    const sleepCalls = []
    const client = mkClient(
      async (url) => {
        if (url === KOHCAMP_URLS.refreshToken) {
          refreshCalls += 1
          throw new Error('ETIMEDOUT')
        }
        return { data: { result: -1, returnCode: Number(KOHCAMP_RETURN_CODE.TOKEN_EXPIRED) } }
      },
      { sleepFn: async (ms) => sleepCalls.push(ms) },
    )
    await assert.rejects(() => client.fetchRankList('1', 518), /ETIMEDOUT/)
    assert.equal(refreshCalls, 2)
    assert.deepEqual(sleepCalls, [1500])
  })
})

describe('scripts/fetch-hero-power', () => {
  it('loadConfig validates env vars and parses defaults & overrides', () => {
    assert.throws(() => loadConfig({}), /缺少必需环境变量/)
    assert.throws(() => loadConfig({ KOHCAMP_SSO_OPENID: 'id', KOHCAMP_REFRESH_TOKEN: 'rt', KOHCAMP_ROLE_ID: 'role', HERO_POWER_AREAS: '9,10' }), /无有效大区/)
    const cfg = loadConfig({ KOHCAMP_SSO_OPENID: 'id', KOHCAMP_REFRESH_TOKEN: 'rt', KOHCAMP_ROLE_ID: 'role', HERO_POWER_AREAS: ' 1, 3 , invalid ', HERO_POWER_LIMIT: '5' })
    assert.deepEqual(cfg.targetAreas, ['1', '3'])
    assert.equal(cfg.heroLimit, 5)
    assert.equal(cfg.delayMs, 1200)
    assert.equal(cfg.areaCooldownMs, 15000)
    assert.equal(cfg.rateLimitRetryDelayMs, 60000)
  })

  it('buildHeroSummaryRecord extracts scores and raw top1_player', () => {
    const res = buildHeroSummaryRecord({ ename: 518, cname: '马超' }, {
      updateTime: 1798419596,
      list: [{ rankNo: 1, roleName: 'P1', rankValue: '22000' }, { rankNo: 2, roleName: 'P2', rankValue: '19000' }],
    })
    assert.equal(res.listLength, 2)
    assert.equal(res.updateTime, '1798419596')
    assert.deepEqual(res.summaryRecord, {
      hero_id: 518, hero_name: '马超', top1_score: 22000, top10_score: 19000, top100_score: 19000,
      top1_player: { rankNo: 1, roleName: 'P1', rankValue: '22000' }, update_time: '1798419596',
    })
  })

  it('sortSummaryRecords sorts by top10_score desc then top1_score desc', () => {
    const map = new Map([
      [1, { hero_id: 1, top10_score: 15000, top1_score: 20000 }],
      [2, { hero_id: 2, top10_score: 18000, top1_score: 21000 }],
      [3, { hero_id: 3, top10_score: 15000, top1_score: 22000 }],
    ])
    assert.deepEqual(sortSummaryRecords(map).map((r) => r.hero_id), [2, 3, 1])
  })

  it('loadExistingAreaSummary loads existing summary records and latestUpdateTime', () =>
    withTempDir('wzry-hp-summary-', (tmpDir) => {
      const p = path.join(tmpDir, '1.json')
      writeJson(p, {
        code: 0, area_id: '1', update_time: '1700000000',
        data: [{ hero_id: 518, hero_name: '马超', top1_score: 20000, top10_score: 18000, top1_player: { rankNo: 1, roleId: '10001', roleName: 'P1', rankValue: '20000' } }],
      })
      const { recordMap, latestUpdateTime } = loadExistingAreaSummary(p)
      assert.equal(latestUpdateTime, '1700000000')
      assert.equal(recordMap.size, 1)
      assert.equal(recordMap.get(518).top1_score, 20000)
      assert.deepEqual(recordMap.get(518).top1_player, { rankNo: 1, roleId: '10001', roleName: 'P1', rankValue: '20000' })
    }))

  it('syncArea writes raw detail JSON, merges summary incrementally, and preserves existing score on empty response', () =>
    withTempDir('wzry-hp-sync-', async (tmpDir) => {
      const summaryPath = path.join(tmpDir, '1.json')
      writeJson(summaryPath, { code: 0, area_id: '1', update_time: '1700000000', data: [{ hero_id: 105, hero_name: '廉颇', top1_score: 16000, top10_score: 14000, top100_score: 12000, update_time: '1700000000' }] })
      const client = {
        async fetchRankList(_a, heroId) {
          return heroId === 518
            ? { updateTime: '1799000000', list: [{ rankNo: 1, roleName: 'Ace', rankValue: 22000 }] }
            : { updateTime: '', list: [] }
        },
      }
      const res = await syncArea({ client, areaId: '1', heros: [{ ename: 518, cname: '马超' }, { ename: 105, cname: '廉颇' }], heroPowerDir: tmpDir, delayMs: 0, jitterMs: 1, sleepFn: async () => {}, logger: silentLogger })
      assert.deepEqual(res, { fetchedValidCount: 1, totalSummaryCount: 2 })
      const detail = readJson(path.join(tmpDir, '1', '518.json'))
      assert.equal(detail.code, 0)
      assert.equal(detail.hero_id, 518)
      assert.deepEqual(detail.data, { updateTime: '1799000000', list: [{ rankNo: 1, roleName: 'Ace', rankValue: 22000 }] })
      const summary = readJson(summaryPath)
      assert.equal(summary.update_time, '1799000000')
      assert.deepEqual(summary.data.map((r) => [r.hero_id, r.top1_score]), [[518, 22000], [105, 16000]])
    }))

  it('syncArea aborts after 3 consecutive failures while preserving already written heroes', () =>
    withTempDir('wzry-hp-fail-', async (tmpDir) => {
      const client = {
        async fetchRankList(_a, heroId) {
          if (heroId === 518) return { updateTime: '1799000000', list: [{ rankNo: 1, rankValue: 21000 }] }
          throw new Error('biz error')
        },
      }
      await assert.rejects(
        () => syncArea({ client, areaId: '1', heros: [{ ename: 518, cname: '马超' }, { ename: 1, cname: 'A' }, { ename: 2, cname: 'B' }, { ename: 3, cname: 'C' }], heroPowerDir: tmpDir, delayMs: 0, jitterMs: 1, sleepFn: async () => {}, logger: silentLogger }),
        /连续失败 3 次/,
      )
      assert.equal(fs.existsSync(path.join(tmpDir, '1', '518.json')), true)
      assert.equal(fs.existsSync(path.join(tmpDir, '1.json')), true)
    }))
})
