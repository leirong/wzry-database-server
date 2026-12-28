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
- 查询国服战力汇总:`https://leirong.github.io/wzry-database-server/data/hero-power/{area_id}.json`(`1`=QQ安卓、`2`=QQ iOS、`3`=微信安卓、`4`=微信 iOS,`top1_player` 透传营地 `/honor/ranklist` 原始玩家字段)
- 查询单英雄国服前 100 明细:`https://leirong.github.io/wzry-database-server/data/hero-power/{area_id}/{hero_id}.json`(`data` 透传营地 `/honor/ranklist` 原始 `data` 对象,榜单数组位于 `data.list`)

所有响应保持 `{ "code": 0, "data": ... }` 结构。

## 数据更新

- 基础数据抓取:`scripts/fetch-data.js`(可本地 `node scripts/fetch-data.js` 手动跑一次),由 `.github/workflows/update-data.yml` 每天自动抓取。
- 国服战力抓取:`scripts/fetch-hero-power.js`,由 `.github/workflows/update-hero-power.yml` 每天一次(北京时间 `03:23`)依次抓取四大区全英雄前 100 榜单:
  - 每抓完 1 位英雄立即写入 `data/hero-power/{area_id}/{hero_id}.json` 并增量更新大区汇总 `data/hero-power/{area_id}.json`;
  - 遇营地限流 `-30107` 时固定冷却 60s 持续重试直至完成,并与 `update-data.yml` 共享串行 `concurrency` 避免推送冲突;
  - 脚本启动时自动通过 `refreshToken` 刷新 `ssoToken`。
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

Settings → Pages → Source 选 `GitHub Actions`,由 `.github/workflows/deploy-pages.yml` 自动发布 `data/` 静态目录(`update-data.yml` 和 `update-hero-power.yml` 推送新数据后也会自动触发部署)。

## 目录结构

```text
├── server.js                  # Express 本地调试服务入口
├── src/
│   ├── constants.js           # 目录路径、大区枚举与默认常量
│   ├── utils/
│   │   ├── common.js          # 通用响应包装与 sleep 工具
│   │   └── file.js            # JSON 读写工具
│   └── services/
│       ├── upstream.js        # 腾讯上游基础数据接口与数据转换
│       └── kohcamp.js         # 王者营地荣耀榜客户端(Token 刷新与限流重试)
├── scripts/
│   ├── fetch-data.js          # 基础数据抓取脚本
│   └── fetch-hero-power.js    # 国服战力榜单抓取脚本
├── test/                      # Node 原生单元测试(node --test)
└── data/                      # 自动抓取生成的静态 JSON 数据
```

## 常用命令

- `yarn start`: 启动本地开发服务(nodemon 热重载)
- `yarn serve`: 直接启动服务(`node server.js`)
- `yarn fetch:data`: 手动抓取基础静态数据与各赛季英雄数据
- `yarn fetch:hero-power`: 手动抓取国服战力数据(需配置营地环境变量)
- `yarn test`: 运行单元测试
