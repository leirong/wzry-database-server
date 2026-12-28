const path = require('path')

const ROOT_DIR = path.resolve(__dirname, '..')
const DATA_DIR = path.join(ROOT_DIR, 'data')
const HERO_DATA_DIR = path.join(DATA_DIR, 'hero-data')
const HERO_POWER_DIR = path.join(DATA_DIR, 'hero-power')
const HEROS_FILE = path.join(DATA_DIR, 'heros.json')

/**
 * 国服战力大区编号枚举
 * @readonly
 * @enum {string}
 */
const AREA_ID = Object.freeze({
  /** QQ 安卓 */
  QQ_ANDROID: '1',
  /** QQ iOS */
  QQ_IOS: '2',
  /** 微信安卓 */
  WECHAT_ANDROID: '3',
  /** 微信 iOS */
  WECHAT_IOS: '4',
})

/** @type {readonly string[]} */
const ALL_AREA_IDS = Object.freeze(Object.values(AREA_ID))
const DEFAULT_AREA_ID = AREA_ID.QQ_ANDROID
const DEFAULT_PORT = 3001
const DEFAULT_HTTP_TIMEOUT_MS = 30000

/**
 * 校验大区编号是否合法
 * @param {string | number} areaId
 * @returns {boolean}
 */
const isValidAreaId = (areaId) => ALL_AREA_IDS.includes(String(areaId))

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
}
