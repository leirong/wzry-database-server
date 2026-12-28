const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const {
  loadConfig,
  loadExistingAreaSummary,
  sortSummaryRecords,
  buildHeroSummaryRecord,
  syncArea,
} = require('../scripts/fetch-hero-power')

const silentLogger = { log: () => {}, warn: () => {} }

describe('scripts/fetch-hero-power', () => {
  it('loadConfig validates env vars and parses defaults & overrides', () => {
    assert.throws(() => loadConfig({}), /缺少必需环境变量/)

    assert.throws(
      () =>
        loadConfig({
          KOHCAMP_SSO_OPENID: 'id',
          KOHCAMP_REFRESH_TOKEN: 'rt',
          KOHCAMP_ROLE_ID: 'role',
          HERO_POWER_AREAS: '9,10',
        }),
      /无有效大区/,
    )

    const config = loadConfig({
      KOHCAMP_SSO_OPENID: 'id',
      KOHCAMP_REFRESH_TOKEN: 'rt',
      KOHCAMP_ROLE_ID: 'role',
      HERO_POWER_AREAS: ' 1, 3 , invalid ',
      HERO_POWER_LIMIT: '5',
    })

    assert.deepEqual(config.targetAreas, ['1', '3'])
    assert.equal(config.heroLimit, 5)
    assert.equal(config.delayMs, 1200)
    assert.equal(config.areaCooldownMs, 15000)
    assert.equal(config.rateLimitRetryDelayMs, 60000)
  })

  it('buildHeroSummaryRecord extracts scores and raw top1_player', () => {
    const hero = { ename: 518, cname: '马超' }
    const rawData = {
      updateTime: 1798419596,
      list: [
        { rankNo: 1, roleName: 'P1', rankValue: '22000' },
        { rankNo: 2, roleName: 'P2', rankValue: '19000' },
      ],
    }

    const { listLength, updateTime, summaryRecord } = buildHeroSummaryRecord(
      hero,
      rawData,
    )
    assert.equal(listLength, 2)
    assert.equal(updateTime, '1798419596')
    assert.deepEqual(summaryRecord, {
      hero_id: 518,
      hero_name: '马超',
      top1_score: 22000,
      top10_score: 19000,
      top100_score: 19000,
      top1_player: { rankNo: 1, roleName: 'P1', rankValue: '22000' },
      update_time: '1798419596',
    })
  })

  it('sortSummaryRecords sorts by top10_score desc then top1_score desc', () => {
    const map = new Map([
      [1, { hero_id: 1, top10_score: 15000, top1_score: 20000 }],
      [2, { hero_id: 2, top10_score: 18000, top1_score: 21000 }],
      [3, { hero_id: 3, top10_score: 15000, top1_score: 22000 }],
    ])

    assert.deepEqual(
      sortSummaryRecords(map).map((r) => r.hero_id),
      [2, 3, 1],
    )
  })

  it('loadExistingAreaSummary loads existing summary records and latestUpdateTime', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wzry-hp-summary-'))
    const summaryPath = path.join(tmpDir, '1.json')
    fs.writeFileSync(
      summaryPath,
      JSON.stringify({
        code: 0,
        area_id: '1',
        update_time: '1700000000',
        data: [
          {
            hero_id: 518,
            hero_name: '马超',
            top1_score: 20000,
            top10_score: 18000,
            top1_player: {
              rankNo: 1,
              roleId: '10001',
              roleName: 'P1',
              rankValue: '20000',
            },
          },
        ],
      }),
    )

    try {
      const { recordMap, latestUpdateTime } = loadExistingAreaSummary(summaryPath)
      assert.equal(latestUpdateTime, '1700000000')
      assert.equal(recordMap.size, 1)
      const item = recordMap.get(518)
      assert.equal(item.top1_score, 20000)
      assert.deepEqual(item.top1_player, {
        rankNo: 1,
        roleId: '10001',
        roleName: 'P1',
        rankValue: '20000',
      })
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('syncArea writes raw detail JSON, merges summary incrementally, and preserves existing score on empty response', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wzry-hp-sync-'))
    const summaryPath = path.join(tmpDir, '1.json')
    fs.writeFileSync(
      summaryPath,
      JSON.stringify({
        code: 0,
        area_id: '1',
        update_time: '1700000000',
        data: [
          {
            hero_id: 105,
            hero_name: '廉颇',
            top1_score: 16000,
            top10_score: 14000,
            top100_score: 12000,
            update_time: '1700000000',
          },
        ],
      }),
    )

    const mockClient = {
      async fetchRankList(_areaId, heroId) {
        if (heroId === 518) {
          return {
            updateTime: '1799000000',
            list: [{ rankNo: 1, roleName: 'Ace', rankValue: 22000 }],
          }
        }
        // 廉颇返回空榜,不应覆盖已有有效汇总记录
        return { updateTime: '', list: [] }
      },
    }

    try {
      const result = await syncArea({
        client: mockClient,
        areaId: '1',
        heros: [
          { ename: 518, cname: '马超' },
          { ename: 105, cname: '廉颇' },
        ],
        heroPowerDir: tmpDir,
        delayMs: 0,
        jitterMs: 1,
        sleepFn: async () => {},
        logger: silentLogger,
      })

      assert.deepEqual(result, { fetchedValidCount: 1, totalSummaryCount: 2 })

      const detail = JSON.parse(
        fs.readFileSync(path.join(tmpDir, '1', '518.json'), 'utf8'),
      )
      assert.equal(detail.code, 0)
      assert.equal(detail.hero_id, 518)
      assert.deepEqual(detail.data, {
        updateTime: '1799000000',
        list: [{ rankNo: 1, roleName: 'Ace', rankValue: 22000 }],
      })

      const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'))
      assert.equal(summary.update_time, '1799000000')
      assert.deepEqual(
        summary.data.map((r) => [r.hero_id, r.top1_score]),
        [
          [518, 22000],
          [105, 16000],
        ],
      )
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('syncArea aborts after 3 consecutive failures while preserving already written heroes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wzry-hp-fail-'))
    const mockClient = {
      async fetchRankList(_areaId, heroId) {
        if (heroId === 518) {
          return {
            updateTime: '1799000000',
            list: [{ rankNo: 1, rankValue: 21000 }],
          }
        }
        throw new Error('biz error')
      },
    }

    try {
      await assert.rejects(
        () =>
          syncArea({
            client: mockClient,
            areaId: '1',
            heros: [
              { ename: 518, cname: '马超' },
              { ename: 1, cname: 'A' },
              { ename: 2, cname: 'B' },
              { ename: 3, cname: 'C' },
            ],
            heroPowerDir: tmpDir,
            delayMs: 0,
            jitterMs: 1,
            sleepFn: async () => {},
            logger: silentLogger,
          }),
        /连续失败 3 次/,
      )

      assert.equal(fs.existsSync(path.join(tmpDir, '1', '518.json')), true)
      assert.equal(fs.existsSync(path.join(tmpDir, '1.json')), true)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
