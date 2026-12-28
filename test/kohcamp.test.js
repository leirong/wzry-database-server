const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const {
  KOHCAMP_URLS,
  KOHCAMP_RETURN_CODE,
  createKohcampClient,
} = require('../src/services/kohcamp')

const silentLogger = { log: () => {}, warn: () => {} }

describe('src/services/kohcamp', () => {
  it('refreshes ssoToken and attaches it to subsequent ranklist requests', async () => {
    const calls = []
    const httpClient = {
      async post(url, body, config) {
        calls.push({ url, body, headers: config.headers })
        if (url === KOHCAMP_URLS.refreshToken) {
          return { data: { session: { ssoToken: 'tok-1' } } }
        }
        return { data: { result: 0, returnCode: 0, data: { list: [{ rankValue: 20000 }] } } }
      },
    }

    const client = createKohcampClient({
      ssoOpenId: 'open-1',
      refreshToken: 'ref-1',
      roleId: 'role-1',
      httpClient,
      sleepFn: async () => {},
      logger: silentLogger,
    })

    const token = await client.refreshSsoToken()
    assert.equal(token, 'tok-1')

    const data = await client.fetchRankList('1', 518)
    assert.deepEqual(data, { list: [{ rankValue: 20000 }] })
    assert.equal(calls[1].headers.ssoToken, 'tok-1')
    assert.equal(calls[1].body.areaId, '1')
    assert.equal(calls[1].body.heroId, '518')
  })

  it('auto-refreshes token once on -30003 and retries ranklist request', async () => {
    let rankCalls = 0
    let refreshCalls = 0
    const httpClient = {
      async post(url) {
        if (url === KOHCAMP_URLS.refreshToken) {
          refreshCalls += 1
          return { data: { data: { session: { ssoToken: `tok-${refreshCalls}` } } } }
        }
        rankCalls += 1
        if (rankCalls === 1) {
          return { data: { result: -1, returnCode: Number(KOHCAMP_RETURN_CODE.TOKEN_EXPIRED) } }
        }
        return { data: { result: 0, returnCode: 0, data: { list: [] } } }
      },
    }

    const client = createKohcampClient({
      ssoOpenId: 'open-1',
      refreshToken: 'ref-1',
      roleId: 'role-1',
      httpClient,
      sleepFn: async () => {},
      logger: silentLogger,
    })

    const data = await client.fetchRankList('1', 518)
    assert.deepEqual(data, { list: [] })
    assert.equal(refreshCalls, 1)
    assert.equal(rankCalls, 2)
  })

  it('waits and retries on -30107 rate limit and resets token refresh eligibility', async () => {
    const sleepCalls = []
    const responses = [
      { result: -1, returnCode: Number(KOHCAMP_RETURN_CODE.TOKEN_EXPIRED) },
      { result: -1, returnCode: Number(KOHCAMP_RETURN_CODE.RATE_LIMITED) },
      { result: -1, returnCode: Number(KOHCAMP_RETURN_CODE.TOKEN_EXPIRED) },
      { result: 0, returnCode: 0, data: { list: [{ rankValue: 18000 }] } },
    ]
    let refreshCalls = 0
    const httpClient = {
      async post(url) {
        if (url === KOHCAMP_URLS.refreshToken) {
          refreshCalls += 1
          return { data: { session: { ssoToken: `tok-${refreshCalls}` } } }
        }
        return { data: responses.shift() }
      },
    }

    const client = createKohcampClient({
      ssoOpenId: 'open-1',
      refreshToken: 'ref-1',
      roleId: 'role-1',
      rateLimitRetryDelayMs: 60000,
      httpClient,
      sleepFn: async (ms) => sleepCalls.push(ms),
      logger: silentLogger,
    })

    const data = await client.fetchRankList('2', 105)
    assert.deepEqual(data, { list: [{ rankValue: 18000 }] })
    assert.equal(refreshCalls, 2)
    assert.deepEqual(sleepCalls, [60000])
  })

  it('retries once on transient network error and does not retry business errors', async () => {
    const sleepCalls = []
    let attempt = 0
    const httpClient = {
      async post() {
        attempt += 1
        if (attempt === 1) {
          throw new Error('ECONNRESET')
        }
        return { data: { result: 0, returnCode: 0, data: { list: [] } } }
      },
    }

    const client = createKohcampClient({
      ssoOpenId: 'open-1',
      refreshToken: 'ref-1',
      roleId: 'role-1',
      httpClient,
      sleepFn: async (ms) => sleepCalls.push(ms),
      logger: silentLogger,
    })

    await client.fetchRankList('1', 518)
    assert.equal(attempt, 2)
    assert.deepEqual(sleepCalls, [1500])

    const bizFailClient = createKohcampClient({
      ssoOpenId: 'open-1',
      refreshToken: 'ref-1',
      roleId: 'role-1',
      httpClient: {
        async post() {
          return { data: { result: 1, returnCode: -999, returnMsg: 'unknown' } }
        },
      },
      sleepFn: async () => {
        throw new Error('should not sleep on biz error')
      },
      logger: silentLogger,
    })

    await assert.rejects(
      () => bizFailClient.fetchRankList('1', 518),
      (err) => err.isAuthOrBizError === true && /returnCode=-999/.test(err.message),
    )
  })

  it('does not loop infinitely when refreshSsoToken keeps failing with network errors', async () => {
    let refreshCalls = 0
    const sleepCalls = []
    const httpClient = {
      async post(url) {
        if (url === KOHCAMP_URLS.refreshToken) {
          refreshCalls += 1
          throw new Error('ETIMEDOUT')
        }
        return { data: { result: -1, returnCode: Number(KOHCAMP_RETURN_CODE.TOKEN_EXPIRED) } }
      },
    }

    const client = createKohcampClient({
      ssoOpenId: 'open-1',
      refreshToken: 'ref-1',
      roleId: 'role-1',
      httpClient,
      sleepFn: async (ms) => sleepCalls.push(ms),
      logger: silentLogger,
    })

    await assert.rejects(() => client.fetchRankList('1', 518), /ETIMEDOUT/)
    assert.equal(refreshCalls, 2)
    assert.deepEqual(sleepCalls, [1500])
  })
})
