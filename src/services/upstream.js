const axios = require('axios')
const { DEFAULT_HTTP_TIMEOUT_MS } = require('../shared')

const UPSTREAM_URLS = Object.freeze({
  heros: 'https://pvp.qq.com/web201605/js/herolist.json',
  items: 'https://pvp.qq.com/web201605/js/item.json',
  bjtwItems: 'https://pvp.qq.com/zlkdatasys/data_zlk_bjtwitem.json',
  summoners: 'https://pvp.qq.com/web201605/js/summoner.json',
  leagues: 'https://prod.comp.smoba.qq.com/leaguesite/leagues/open',
  heroData: (leagueId) =>
    `https://prod.comp.smoba.qq.com/leaguesite/league/hero/settle_list/open?league_id=${leagueId}`,
})

const identity = (raw) => raw
const STATIC_DATASETS = Object.freeze([
  { name: 'heros', route: '/heros', url: UPSTREAM_URLS.heros, errorMessage: '英雄查询失败', transform: identity },
  { name: 'items', route: '/items', url: UPSTREAM_URLS.items, errorMessage: '局内道具查询失败', transform: identity },
  { name: 'bjtw-items', route: '/bjtw-items', url: UPSTREAM_URLS.bjtwItems, errorMessage: '边境突围局内道具查询失败', transform: (raw) => raw?.bjtwzbsy_ba || [] },
  { name: 'summoners', route: '/summoners', url: UPSTREAM_URLS.summoners, errorMessage: '召唤师技能查询失败', transform: identity },
])

const createUpstreamService = ({ httpClient = axios, timeout = DEFAULT_HTTP_TIMEOUT_MS } = {}) => {
  const getJson = (url) => httpClient.get(url, { timeout }).then((res) => res.data)
  return {
    fetchDataset: async (dataset) => dataset.transform(await getJson(dataset.url)),
    fetchLeagues: async () => ((await getJson(UPSTREAM_URLS.leagues))?.results || []).slice().reverse(),
    fetchHeroData: async (leagueId) => (await getJson(UPSTREAM_URLS.heroData(leagueId))).data,
  }
}

module.exports = { UPSTREAM_URLS, STATIC_DATASETS, createUpstreamService }
