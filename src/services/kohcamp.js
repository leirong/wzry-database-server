const axios = require('axios')
const { sleep } = require('../utils/common')

const KOHCAMP_URLS = Object.freeze({
  refreshToken: 'https://kohcamp.qq.com/sso/refreshqrlogin',
  rankList: 'https://kohcamp.qq.com/honor/ranklist',
})

/**
 * 王者营地接口返回码枚举
 * @readonly
 * @enum {string}
 */
const KOHCAMP_RETURN_CODE = Object.freeze({
  /** ssoToken 已失效,需重新刷新 */
  TOKEN_EXPIRED: '-30003',
  /** 触发营地频控限流,需冷却后重试 */
  RATE_LIMITED: '-30107',
})

/** 全国榜行政区划代码(含国服最强前十与国服百强) */
const NATIONAL_ADCODE = '156'
const REQUEST_TIMEOUT_MS = 20000
const MAX_NETWORK_ATTEMPTS = 2
const NETWORK_RETRY_DELAY_MS = 1500

/**
 * 创建标记为鉴权/业务异常的错误(不触发网络层重试)
 * @param {string} message
 * @returns {Error & { isAuthOrBizError: boolean }}
 */
const createBizError = (message) => {
  const error = new Error(message)
  error.isAuthOrBizError = true
  return error
}

/**
 * @typedef {object} KohcampClientOptions
 * @property {string} ssoOpenId 营地网页版 ssoOpenId
 * @property {string} refreshToken 营地网页版 refreshToken
 * @property {string} roleId 游戏角色 ID
 * @property {number} [rateLimitRetryDelayMs=60000] 触发限流后的等待毫秒数
 * @property {{ post: Function }} [httpClient] 自定义 HTTP 客户端(便于测试注入)
 * @property {(ms: number) => Promise<void>} [sleepFn] 自定义等待函数
 * @property {{ log: Function, warn: Function }} [logger] 日志输出器
 */

/**
 * 创建王者营地荣耀榜客户端(内部维护当前 ssoToken 状态)
 * @param {KohcampClientOptions} options
 */
const createKohcampClient = ({
  ssoOpenId,
  refreshToken,
  roleId,
  rateLimitRetryDelayMs = 60000,
  httpClient = axios,
  sleepFn = sleep,
  logger = console,
}) => {
  let currentSsoToken = ''

  const buildSsoHeaders = (ssoToken = '') => ({
    'Content-Type': 'application/json',
    Accept: '*/*',
    ssoOpenId,
    ssoToken,
    ssoAppId: 'campPc',
    ssoBusinessId: 'pc',
    noencrypt: '1',
  })

  /**
   * 使用网页版 refreshToken 换取最新 ssoToken 并更新内部状态
   * @returns {Promise<string>}
   */
  const refreshSsoToken = async () => {
    const res = await httpClient.post(
      KOHCAMP_URLS.refreshToken,
      {
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      },
      {
        timeout: REQUEST_TIMEOUT_MS,
        headers: buildSsoHeaders(),
      },
    )

    const body = res.data || {}
    const ssoToken =
      body.session?.ssoToken || body.data?.session?.ssoToken || ''
    if (!ssoToken) {
      throw createBizError(
        `刷新 ssoToken 失败(可能是 KOHCAMP_REFRESH_TOKEN 已失效,请重新登录 yingdi.qq.com 更新): returnCode=${body.returnCode}, returnMsg=${body.returnMsg || ''}`,
      )
    }

    currentSsoToken = ssoToken
    return ssoToken
  }

  /**
   * 调用王者营地荣耀榜接口:
   * - 网络异常重试一次
   * - 遇 `-30003` 自动刷新 ssoToken 并重试
   * - 遇 `-30107` 限流固定冷却后持续重试
   * @param {string} areaId 大区编号(参见 `ALL_AREA_IDS`)
   * @param {string | number} heroId 英雄 ID
   * @returns {Promise<Record<string, any>>}
   */
  const fetchRankList = async (areaId, heroId) => {
    let networkAttempt = 1
    let refreshed = false
    let rateLimitRetry = 0

    while (true) {
      try {
        const res = await httpClient.post(
          KOHCAMP_URLS.rankList,
          {
            recommendPrivacy: '0',
            areaId: String(areaId),
            adcode: NATIONAL_ADCODE,
            roleId: String(roleId),
            heroId: String(heroId),
          },
          {
            timeout: REQUEST_TIMEOUT_MS,
            headers: buildSsoHeaders(currentSsoToken),
          },
        )
        const body = res.data || {}
        const returnCode = String(body.returnCode)

        if (returnCode === KOHCAMP_RETURN_CODE.TOKEN_EXPIRED && !refreshed) {
          logger.log('检测到 ssoToken 失效,尝试自动刷新...')
          await refreshSsoToken()
          networkAttempt = 1
          refreshed = true
          continue
        }

        if (returnCode === KOHCAMP_RETURN_CODE.RATE_LIMITED) {
          rateLimitRetry += 1
          logger.warn(
            `⏳ [area=${areaId}] hero=${heroId} 触发营地限流(-30107),冷却 ${rateLimitRetryDelayMs / 1000}s 后重试(第 ${rateLimitRetry} 次)...`,
          )
          await sleepFn(rateLimitRetryDelayMs)
          networkAttempt = 1
          // 长时间限流等待后 token 可能过期,允许再次自动刷新
          refreshed = false
          continue
        }

        if (body.result !== 0 || body.returnCode !== 0) {
          throw createBizError(
            `营地接口返回异常: result=${body.result}, returnCode=${body.returnCode}, returnMsg=${body.returnMsg || ''}`,
          )
        }

        return body.data || { list: [] }
      } catch (error) {
        if (!error.isAuthOrBizError && networkAttempt < MAX_NETWORK_ATTEMPTS) {
          networkAttempt += 1
          await sleepFn(NETWORK_RETRY_DELAY_MS)
          continue
        }
        throw error
      }
    }
  }

  return {
    refreshSsoToken,
    fetchRankList,
  }
}

module.exports = {
  KOHCAMP_URLS,
  KOHCAMP_RETURN_CODE,
  createKohcampClient,
}
