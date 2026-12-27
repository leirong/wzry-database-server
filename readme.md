# 王者荣耀英雄资料库数据

## 项目介绍

王者荣耀英雄资料库数据源。数据由 GitHub Actions 每天定时抓取腾讯上游接口,生成静态 JSON 并托管在 GitHub Pages,前端可直接请求(同源/带 CORS 头,无跨域问题),无需服务器。

本地调试仍可用 `express` 起服务(`yarn start`,见 `server.js`)。

## 静态数据接口(GitHub Pages)

基础地址:`https://leirong.github.io/wzry-database-server/data`

- [查询英雄](https://leirong.github.io/wzry-database-server/data/heros.json)
- [查询局内道具](https://leirong.github.io/wzry-database-server/data/items.json)
- [查询边境突围局内道具](https://leirong.github.io/wzry-database-server/data/bjtw-items.json)
- [查询召唤师技能](https://leirong.github.io/wzry-database-server/data/summoners.json)
- [查询赛季列表](https://leirong.github.io/wzry-database-server/data/leagues.json)
- 查询英雄数据排行:`https://leirong.github.io/wzry-database-server/data/hero-data/{league_id}.json`(如 [20240001](https://leirong.github.io/wzry-database-server/data/hero-data/20240001.json))
- 查询国服战力榜:`https://leirong.github.io/wzry-database-server/data/hero-power/{area_id}.json`(`1`=QQ安卓、`2`=QQ iOS、`3`=微信安卓、`4`=微信 iOS)

所有响应保持 `{ "code": 0, "data": ... }` 结构。

## 数据更新

- 基础数据抓取:`scripts/fetch-data.js`(可本地 `node scripts/fetch-data.js` 手动跑一次),由 `.github/workflows/update-data.yml` 每天自动抓取。
- 国服战力抓取:`scripts/fetch-hero-power.js`,由 `.github/workflows/update-hero-power.yml` 每天分 4 个时段错峰抓取(每次抓取 1 个大区 140 位英雄,间隔 1 小时避开营地 ~200 次窗口配额限流;脚本启动时自动通过 `refreshToken` 刷新 `ssoToken`)。
  - 需在仓库 Settings → Secrets and variables → Actions 中配置 3 个 Secrets:`KOHCAMP_SSO_OPENID`、`KOHCAMP_REFRESH_TOKEN`、`KOHCAMP_ROLE_ID`。
  - 获取方式:浏览器登录王者营地网页版(`https://yingdi.qq.com/#/index`),按 F12 在 Console 运行:
    ```js
    (() => {
      const l = JSON.parse(localStorage.loginInfo || '{}')
      const u = JSON.parse(localStorage.userInfo || '{}')
      console.log({
        KOHCAMP_SSO_OPENID: l?.session?.ssoOpenId,
        KOHCAMP_REFRESH_TOKEN: l?.refreshToken,
        KOHCAMP_ROLE_ID: String(u?.roleCard?.roleId || u?.profile?.roleId || ''),
      })
    })()
    ```
  - 本地验证可用性(仅拉取 1 个区前 3 位英雄):
    ```bash
    KOHCAMP_SSO_OPENID=xxx KOHCAMP_REFRESH_TOKEN=xxx KOHCAMP_ROLE_ID=xxx HERO_POWER_AREAS=1 HERO_POWER_LIMIT=3 node scripts/fetch-hero-power.js
    ```

## 启用 GitHub Pages

Settings → Pages → Source 选 `Deploy from a branch`,分支 `main`、目录 `/ (root)`。
