const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { UPSTREAM_URLS, createUpstreamService } = require('../src/services/upstream')
const { main: runFetchData } = require('../scripts/fetch-data')

describe('scripts/fetch-data', () => {
  it('writes static datasets, reversed leagues, and hero-data while keeping old files on partial failure', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wzry-fetch-data-test-'))
    const heroDataDir = path.join(tmpDir, 'hero-data')
    fs.mkdirSync(heroDataDir, { recursive: true })

    // 预置旧文件,验证失败时不覆盖旧数据
    const oldItemsPath = path.join(tmpDir, 'items.json')
    fs.writeFileSync(oldItemsPath, JSON.stringify({ code: 0, data: ['old-item'] }))

    const mockHttpClient = {
      async get(url) {
        if (url === UPSTREAM_URLS.heros) return { data: [{ ename: 105 }] }
        if (url === UPSTREAM_URLS.items) throw new Error('network error')
        if (url === UPSTREAM_URLS.bjtwItems) return { data: { bjtwzbsy_ba: [{ id: 1 }] } }
        if (url === UPSTREAM_URLS.summoners) return { data: [{ id: 2 }] }
        if (url === UPSTREAM_URLS.leagues) {
          return {
            data: {
              results: [{ league_id: '20240001' }, { league_id: '20250001' }],
            },
          }
        }
        if (url === UPSTREAM_URLS.heroData('20250001')) {
          return { data: { data: [{ hero: 'a' }] } }
        }
        if (url === UPSTREAM_URLS.heroData('20240001')) {
          throw new Error('single league error')
        }
        throw new Error(`unexpected url: ${url}`)
      },
    }

    try {
      await runFetchData({
        upstream: createUpstreamService({ httpClient: mockHttpClient }),
        dataDir: tmpDir,
        heroDataDir,
      })

      assert.deepEqual(
        JSON.parse(fs.readFileSync(path.join(tmpDir, 'heros.json'), 'utf8')),
        { code: 0, data: [{ ename: 105 }] },
      )
      assert.deepEqual(
        JSON.parse(fs.readFileSync(oldItemsPath, 'utf8')),
        { code: 0, data: ['old-item'] },
      )
      assert.deepEqual(
        JSON.parse(fs.readFileSync(path.join(tmpDir, 'bjtw-items.json'), 'utf8')),
        { code: 0, data: [{ id: 1 }] },
      )
      assert.deepEqual(
        JSON.parse(fs.readFileSync(path.join(tmpDir, 'leagues.json'), 'utf8')),
        {
          code: 0,
          data: [{ league_id: '20250001' }, { league_id: '20240001' }],
        },
      )
      assert.deepEqual(
        JSON.parse(fs.readFileSync(path.join(heroDataDir, '20250001.json'), 'utf8')),
        { code: 0, data: [{ hero: 'a' }] },
      )
      assert.equal(fs.existsSync(path.join(heroDataDir, '20240001.json')), false)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
