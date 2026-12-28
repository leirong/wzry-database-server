const axios = require('axios')
const { DEFAULT_HTTP_TIMEOUT_MS } = require('../constants')

/**
 * @typedef {object} StaticDataset
 * @property {string} name 输出文件名(不含扩展名)
 * @property {string} route Express 代理路由路径
 * @property {string} url 上游数据源地址
 * @property {string} errorMessage 接口失败时的错误提示
 * @property {(raw: any) => any} transform 原始响应数据转换函数
 */

/**
 * @typedef {object} UpstreamService
 * @property {(dataset: StaticDataset) => Promise<any>} fetchDataset 抓取并转换单个静态数据集
 * @property {() => Promise<Array<Record<string, any>>>} fetchLeagues 抓取赛季列表(按时间倒序)
 * @property {(leagueId: string | number) => Promise<any>} fetchHeroData 抓取指定赛季的英雄数据
 */

/** 腾讯上游基础数据接口地址集合 */
const UPSTREAM_URLS = Object.freeze({
  heros: 'https://pvp.qq.com/web201605/js/herolist.json',
  items: 'https://pvp.qq.com/web201605/js/item.json',
  bjtwItems: 'https://pvp.qq.com/zlkdatasys/data_zlk_bjtwitem.json',
  summoners: 'https://pvp.qq.com/web201605/js/summoner.json',
  leagues: 'https://prod.comp.smoba.qq.com/leaguesite/leagues/open',
  /**
   * 构造指定赛季英雄数据接口地址
   * @param {string | number} leagueId 赛季 ID
   * @returns {string}
   */
  heroData: (leagueId) =>
    `https://prod.comp.smoba.qq.com/leaguesite/league/hero/settle_list/open?league_id=${leagueId}`,
})

/**
 * 基础静态数据集定义,供 Express 接口与定时抓取脚本共享,保证地址与转换规则一致
 * @type {readonly StaticDataset[]}
 */
const STATIC_DATASETS = Object.freeze([
  {
    name: 'heros',
    route: '/heros',
    url: UPSTREAM_URLS.heros,
    errorMessage: '英雄查询失败',
    transform: (raw) => raw,
  },
  {
    name: 'items',
    route: '/items',
    url: UPSTREAM_URLS.items,
    errorMessage: '局内道具查询失败',
    transform: (raw) => raw,
  },
  {
    name: 'bjtw-items',
    route: '/bjtw-items',
    url: UPSTREAM_URLS.bjtwItems,
    errorMessage: '边境突围局内道具查询失败',
    transform: (raw) => raw?.bjtwzbsy_ba || [],
  },
  {
    name: 'summoners',
    route: '/summoners',
    url: UPSTREAM_URLS.summoners,
    errorMessage: '召唤师技能查询失败',
    transform: (raw) => raw,
  },
])

/**
 * 创建上游基础数据抓取服务
 * @param {{ httpClient?: { get: Function }, timeout?: number }} [options]
 * @returns {UpstreamService}
 */
const createUpstreamService = ({
  httpClient = axios,
  timeout = DEFAULT_HTTP_TIMEOUT_MS,
} = {}) => {
  const getJson = (url) =>
    httpClient.get(url, { timeout }).then((res) => res.data)

  const fetchDataset = async (dataset) => {
    const raw = await getJson(dataset.url)
    return dataset.transform(raw)
  }

  const fetchLeagues = async () => {
    const raw = await getJson(UPSTREAM_URLS.leagues)
    return (raw?.results || []).slice().reverse()
  }

  const fetchHeroData = async (leagueId) => {
    const raw = await getJson(UPSTREAM_URLS.heroData(leagueId))
    return raw.data
  }

  return {
    fetchDataset,
    fetchLeagues,
    fetchHeroData,
  }
}

module.exports = {
  UPSTREAM_URLS,
  STATIC_DATASETS,
  createUpstreamService,
}
