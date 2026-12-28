# 王者荣耀英雄资料库数据

数据由 GitHub Actions 每天定时抓取腾讯上游接口，生成静态 JSON 并托管在 GitHub Pages，前端可直接请求；本地调试可用 `yarn start` 启动 Express 服务。

## 静态数据接口

基础地址：`https://leirong.github.io/wzry-database-server/data`（所有响应保持 `{ "code": 0, "data": ... }`）

- `/heros.json` · `/items.json` · `/bjtw-items.json` · `/summoners.json` · `/leagues.json`
- `/hero-data/{league_id}.json`
- `/hero-power/{area_id}.json`（`1`=QQ安卓 `2`=QQ iOS `3`=微信安卓 `4`=微信 iOS）
- `/hero-power/{area_id}/{hero_id}.json`（单英雄国服前 100 明细，榜单数组位于 `data.list`）

## 数据更新与 Secrets

- 基础数据：`scripts/fetch-data.js`（`.github/workflows/update-data.yml` 每日定时抓取）
- 国服战力：`scripts/fetch-hero-power.js`（`.github/workflows/update-hero-power.yml` 每日北京时间 `03:23` 抓取，每英雄增量落盘、遇 `-30107` 冷却 60s 重试）
- 需配置仓库 Secrets：`KOHCAMP_SSO_OPENID`、`KOHCAMP_REFRESH_TOKEN`、`KOHCAMP_ROLE_ID`（登录 `https://yingdi.qq.com/#/index` 后从 `localStorage.loginInfo` / `localStorage.userInfo` 读取）
- 本地验证：`KOHCAMP_SSO_OPENID=xxx KOHCAMP_REFRESH_TOKEN=xxx KOHCAMP_ROLE_ID=xxx HERO_POWER_AREAS=1 HERO_POWER_LIMIT=3 node scripts/fetch-hero-power.js`

## 常用命令

- `yarn start` / `yarn serve`：启动本地 Express 服务
- `yarn fetch:data` / `yarn fetch:hero-power`：手动抓取数据
- `yarn test`：运行单元测试
