const axios = require('axios')
const { sleep } = require('../shared')

const KOHCAMP_URLS = Object.freeze({
  refreshToken: 'https://kohcamp.qq.com/sso/refreshqrlogin',
  rankList: 'https://kohcamp.qq.com/honor/ranklist',
})

const KOHCAMP_RETURN_CODE = Object.freeze({
  TOKEN_EXPIRED: '-30003',
  RATE_LIMITED: '-30107',
})

const createBizError = (message) => Object.assign(new Error(message), { isAuthOrBizError: true })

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
  const headers = (ssoToken = '') => ({
    'Content-Type': 'application/json',
    Accept: '*/*',
    ssoOpenId,
    ssoToken,
    ssoAppId: 'campPc',
    ssoBusinessId: 'pc',
    noencrypt: '1',
  })

  const refreshSsoToken = async () => {
    const res = await httpClient.post(
      KOHCAMP_URLS.refreshToken,
      { grant_type: 'refresh_token', refresh_token: refreshToken },
      { timeout: 20000, headers: headers() },
    )
    const body = res.data || {}
    const ssoToken = body.session?.ssoToken || body.data?.session?.ssoToken || ''
    if (!ssoToken) {
      throw createBizError(
        `刷新 ssoToken 失败(可能是 KOHCAMP_REFRESH_TOKEN 已失效,请重新登录 yingdi.qq.com 更新): returnCode=${body.returnCode}, returnMsg=${body.returnMsg || ''}`,
      )
    }
    return (currentSsoToken = ssoToken)
  }

  const fetchRankList = async (areaId, heroId) => {
    let networkAttempt = 1
    let refreshed = false
    let rateLimitRetry = 0

    while (true) {
      try {
        const res = await httpClient.post(
          KOHCAMP_URLS.rankList,
          { recommendPrivacy: '0', areaId: String(areaId), adcode: '156', roleId: String(roleId), heroId: String(heroId) },
          { timeout: 20000, headers: headers(currentSsoToken) },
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
          logger.warn(`⏳ [area=${areaId}] hero=${heroId} 触发营地限流(-30107),冷却 ${rateLimitRetryDelayMs / 1000}s 后重试(第 ${rateLimitRetry} 次)...`)
          await sleepFn(rateLimitRetryDelayMs)
          networkAttempt = 1
          refreshed = false
          continue
        }

        if (body.result !== 0 || body.returnCode !== 0) {
          throw createBizError(`营地接口返回异常: result=${body.result}, returnCode=${body.returnCode}, returnMsg=${body.returnMsg || ''}`)
        }

        return body.data || { list: [] }
      } catch (error) {
        if (!error.isAuthOrBizError && networkAttempt < 2) {
          networkAttempt += 1
          await sleepFn(1500)
          continue
        }
        throw error
      }
    }
  }

  return { refreshSsoToken, fetchRankList }
}

module.exports = { KOHCAMP_URLS, KOHCAMP_RETURN_CODE, createKohcampClient }
