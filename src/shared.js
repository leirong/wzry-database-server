const fs = require('fs')
const path = require('path')

const ROOT_DIR = path.resolve(__dirname, '..')
const DATA_DIR = path.join(ROOT_DIR, 'data')
const HERO_DATA_DIR = path.join(DATA_DIR, 'hero-data')
const HERO_POWER_DIR = path.join(DATA_DIR, 'hero-power')
const HEROS_FILE = path.join(DATA_DIR, 'heros.json')

const ALL_AREA_IDS = Object.freeze(['1', '2', '3', '4'])
const DEFAULT_AREA_ID = '1'
const DEFAULT_PORT = 3001
const DEFAULT_HTTP_TIMEOUT_MS = 30000

const isValidAreaId = (areaId) => ALL_AREA_IDS.includes(String(areaId))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const writeJsonSync = (filePath, payload, { pretty = false, silent = false } = {}) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, pretty ? JSON.stringify(payload, null, 2) : JSON.stringify(payload))
  if (!silent) console.log(`✓ 写入 ${path.relative(ROOT_DIR, filePath)}`)
}

const readJsonSync = (filePath) => JSON.parse(fs.readFileSync(filePath, 'utf8'))
const readJsonAsync = async (filePath) => JSON.parse(await fs.promises.readFile(filePath, 'utf8'))

module.exports = {
  ROOT_DIR,
  DATA_DIR,
  HERO_DATA_DIR,
  HERO_POWER_DIR,
  HEROS_FILE,
  ALL_AREA_IDS,
  DEFAULT_AREA_ID,
  DEFAULT_PORT,
  DEFAULT_HTTP_TIMEOUT_MS,
  isValidAreaId,
  sleep,
  writeJsonSync,
  readJsonSync,
  readJsonAsync,
}
