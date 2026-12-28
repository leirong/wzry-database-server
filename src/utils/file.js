const fs = require('fs')
const path = require('path')
const { ROOT_DIR } = require('../constants')
const { buildSuccessPayload } = require('./common')

/**
 * 同步写入 JSON 文件(自动创建父目录)
 * @param {string} filePath 目标文件路径
 * @param {unknown} payload 待序列化的数据
 * @param {{ pretty?: boolean, silent?: boolean }} [options]
 */
const writeJsonSync = (filePath, payload, { pretty = false, silent = false } = {}) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const content = pretty
    ? JSON.stringify(payload, null, 2)
    : JSON.stringify(payload)
  fs.writeFileSync(filePath, content)
  if (!silent) {
    console.log(`✓ 写入 ${path.relative(ROOT_DIR, filePath)}`)
  }
}

/**
 * 以 `{ code: 0, data }` 包装格式同步写入格式化 JSON 文件
 * @param {string} filePath 目标文件路径
 * @param {unknown} data 业务数据
 * @param {{ pretty?: boolean, silent?: boolean }} [options]
 */
const writeDataEnvelopeSync = (filePath, data, options = {}) =>
  writeJsonSync(filePath, buildSuccessPayload(data), { pretty: true, ...options })

/**
 * 同步读取并解析 JSON 文件
 * @param {string} filePath
 * @returns {any}
 */
const readJsonSync = (filePath) =>
  JSON.parse(fs.readFileSync(filePath, 'utf8'))

/**
 * 异步读取并解析 JSON 文件
 * @param {string} filePath
 * @returns {Promise<any>}
 */
const readJsonAsync = async (filePath) => {
  const raw = await fs.promises.readFile(filePath, 'utf8')
  return JSON.parse(raw)
}

module.exports = {
  writeJsonSync,
  writeDataEnvelopeSync,
  readJsonSync,
  readJsonAsync,
}
