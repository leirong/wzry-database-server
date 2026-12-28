/**
 * 异步等待指定毫秒数
 * @param {number} ms
 * @returns {Promise<void>}
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 构造统一成功响应体
 * @template T
 * @param {T} data
 * @returns {{ code: 0, data: T }}
 */
const buildSuccessPayload = (data) => ({
  code: 0,
  data,
})

/**
 * 构造统一错误响应体
 * @param {number} code HTTP / 业务错误码
 * @param {string} errorMessage 错误提示
 * @returns {{ code: number, errorMessage: string }}
 */
const buildErrorPayload = (code, errorMessage) => ({
  code,
  errorMessage,
})

module.exports = {
  sleep,
  buildSuccessPayload,
  buildErrorPayload,
}
