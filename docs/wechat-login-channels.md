# 微信扫码渠道现状

微信扫码取码走 `core/src/services/wx-login/channels/` 的渠道层：一个渠道负责「生成扫码入口 → 用 code 换 loginBuffer → 滚动长效凭据」三段，注册表在 `registry.ts`，默认渠道由 `WX_SCAN_CHANNEL` 环境变量覆盖。扫码弹窗里会列出全部渠道（`GET /api/wx-login/channels`），可直接单选切换，切换即按新渠道重新出码。渠道优先级（也是弹窗展示顺序与自动回退顺序）为：电脑管家 → QQ 浏览器 → 雷电模拟器 → 应用宝 → 腾讯手游助手；应用宝与腾讯手游助手的授权入口不稳（易 403/-107），排在最后。

| 渠道 | 当前状态 | 关键协议点 |
| --- | --- | --- |
| `appstore`（应用宝） | 备用（优先级最后），12-15 复验扫通 | 扫码前必须先在 `wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe` 发一帧 TEXT `{"guid":"<guid>","type":2}` 登记该 guid，OAuth `state`/回调 Cookie `guid` 用同一个 UUID v4（32 位十六进制）；回调只需官方 CefView UA、Referer 与 `guid`/`qimei36` 两个 Cookie（`YYBAppClient/5.10.7600.6722`）|
| `gameassist`（腾讯手游助手） | 备用（优先级最后）；**不可用**（2026-12-15 起 `syzs_oauth` 403/-107） | OAuth appid `wxef99873dbfab493c`，回调 `/syzslogin/syzs_oauth`，`state` 必须为数字；换票据走 `/v3/syzs_get_wx_login_buffer_auth`（业务号 `syzslogin_auth`、签名口令 `b33c215aeed11ecafdd81f1aaafee732`、`user_type=1`），续期与 `check_login` 用 `/v3/syzs_*` 并以 `syzslogin` 作签名口令；回包 `extInfo/listS/login_buffer` 会 snake/camel 混用 |
| `pcmgr`（电脑管家） | 可用，支持原生续期 | OAuth appid `wx5cd60c5d4817a188`、回调 `https://security.guanjia.qq.com/login`、`state` 固定 `233`；每次出码另生成 32 位 `clientGuid`；`POST https://jprx.m.qq.com/data/3078/forward` 用 code 换 `accountId/loginkey/renewalTime`；loginBuffer 与续期走 `http://conna.gj.qq.com/` 原生协议（cmd 395 引导 RSA+AES-GCM、20138 取票据、20042 续期）；`wxLoginData` 存 `accountId/clientGuid/renewInterval` |
| `qbbrowser`（QQ 浏览器） | 可用，支持微信续期 | OAuth appid `wx0dbc1ae97f156c38`、回调 `https://go.browser.qq.com/wx-login.html`、`state` 随机 32 位十六进制；code 走 PBProxy `trpc.mtt.wx_auth.wx_auth/WXAuth`（protobuf）换 openid/accessToken/refreshToken，再向 `kde.qq.com/.../GetWxLoginBuffer` 换 loginBuffer；续期走同服务 `RefreshToken` |
| `ldplayer`（雷电模拟器） | 可用但一次性 | 票据直接由雷电服务端签发，无 openid/token，也没有续期能力，掉线必须重扫 |

## 2026-12-14 排查记录

- 12-13 20:18 之前 `appstore` 能出码；12-14 起稳定 `403 / -107`。
- 对照实验：把 12-13 能用的旧镜像 `local-5297a29-wx1` 切回线上，同样 `403 / -107` ⇒ 不是本仓库回归。
- 逐字节比对：`a24106cc`（可用期实现）与渠道层的回调请求完全一致（`state`=guid、`qimei36`、Referer、官方 UA）仍然失败。
- 补齐真实客户端抓包（`yiyihuohuo/wx-dump` 的 `pcyyb_oauth`）里的全部身份项——`yybClient-id`、`appid`、`login_from`、`login_method`、`channel=2100100012`、`wx_sdk_version`、`androws_version`、CefView UA、`Sec-Fetch-*` 导航头——依旧 `403 / -107`。
- 结论：应用宝 OAuth 授权入口对该 appid 已关闭（`li` 在 12-11 的提交里也记录过同样现象），继续调参没有意义；扫码成功率来自渠道切换。

## 2026-12-15 复发与根因

- 12-15 上午 `gameassist` 的 `syzs_oauth` 返回 `HTTP 403 code=-107 msg=RC_NO_AUTH_ERR`（同一个真实 code 12-14 17:26 还能换票），与应用宝同一套 `RC_NO_AUTH_ERR`，说明腾讯把这条入口也关了。
- 参考实现（`525815266/YYB-Go-Enhanced` v0.3.22 / `yiyihuohuo/wx-dump` `d005cad2`）12-14 晚给出应用宝的修复：在出码前用 WebSocket **TEXT 帧**把 guid 登记到 subscribe 网关，并复用同一个设备 `guid`/`qimei36`。
- 本仓库此前把 guid 注册默认关掉，且注册用的是 **PING 控制帧**并等待 PONG——网关确实回 PONG，但不会登记 guid，所以当时「带注册也 403」。改成 TEXT 帧、发出即断开、guid 用 UUID v4 后，注册才算真正生效。
- 同日 13:42 实扫应用宝回调仍是 `403 / -107`：本仓库回调塞了 17 个身份 Cookie + 导航头 + UA 版本 `8200.6949`，而参考实现回调**只带 `guid` 与 `qimei36` 两个 Cookie**、UA 也固定为 `5.10.7600.6722`。已按参考实现收敛。

## 2026-12-15 渠道切换补齐

- 12-15 上午 `gameassist` 也回 `403 / -107` 后，把参考实现里的 **电脑管家（`pcmgr`）** 与 **QQ 浏览器（`qbbrowser`）** 两个渠道接进渠道层（协议来自 `yiyihuohuo/wx-dump` `channel/pcmgr.rs`、`channel/qbbrowser.rs` 与 `YYB-Go-Enhanced v0.3.22` 的 `internal/pcmgr`、`internal/qbbrowser`），并支持各自的续期接口。
- 扫码弹窗（`AccountModal.vue`）新增渠道单选，点选即用该渠道重新出码；渠道清单与默认渠道仍由后端 `/api/wx-login/channels` 下发。
- 会话新增 `channelData` 承载 `buildOAuth` 阶段生成的渠道私有数据（电脑管家的 `clientGuid`），`confirm` 时原样交给 `exchange`；账号新增 `wxLoginData`（JSON）承载渠道专属续期数据。

## 扫码稳定性措施

- **渠道健康度与冷却**：`channel-health.ts` 把「授权回调被微信拒绝（403/-107/-109）」记为渠道级失效，冷却 30 分钟并落盘 `data/wx-channel-health.json`；冷却期内默认渠道会跳过它，`/api/wx-login/channels` 下发 `healthy`/`unhealthy_reason`/`retry_at`，弹窗把该渠道标成「暂时不可用」并默认选健康渠道。成功扫码一次立即解除冷却。
- **出码自动回退**：`POST /api/wx-login/tasks` 在当前渠道创建二维码失败时，自动尝试下一个健康渠道并把实际渠道与提示（`switched_from`/`switch_message`）返回给前端，不再只回一个 502。
- **确认失败自动换码**：扫码确认被渠道拒绝时，后端把旧任务销毁、立刻用下一个健康渠道建新任务，返回 `{ ok:false, error, data:{ fallback } }`；前端自动换上「新渠道二维码」并提示原因，用户只需再扫一次，不用重新打开弹窗或手工切渠道。
- **错误文案可读**：`getApiErrorMessage` 不再把 axios 的英文 `Request failed with status code 502` 直接抛给用户；后端失败统一带中文原因，扫码状态查询失败也转成可操作提示。
- 自动回退只处理渠道级拒绝；网络超时、参数错误等按原逻辑提示，避免把一次性 code 浪费在无意义的自动重放上。

## 已知坑

- 换 loginBuffer 的回包形状跟着业务号走，`pc_yyb_auth` 是纯 snake，`syzs` 会混用，解析必须四种组合都试，否则表现为「网关 code=0 但取不到 buffer」。
- `pcyyb_oauth` 不属于 `Ual-Access-*` 签名接口，回调不要带 `Ual-Access-Guid`；该头只用于 userinfo 等签名请求。回调 Cookie 只带 `guid` 与 `qimei36`，多塞其它身份 Cookie 反而被拒。
- subscribe 网关的 guid 注册必须发 TEXT（opcode 0x1）帧并立即断开，网关不回包；发 PING 会收到 PONG 但 guid 未登记。`WX_APPSTORE_GUID_REGISTER=0` 可跳过注册仅用于排查 WSS 链路。
- 扫码拿到的续期凭据（`refreshtoken`/`loginBuffer`/`wxLoginProvider`/`wxLoginData`）必须落库，否则保活与自动续期都用不上，Code 一过期就得重扫：重新登录走 `/api/wx-login/tasks/:id/code` 时带 `account_id`，新账号则随 `/api/accounts` 一并提交。
- 电脑管家的续期间隔按官方策略换算：`renewalTime` 缺失或为 0 时每日复查，小于 15 天时 60 秒后复查，否则取一半；续期命令会轮换 `loginkey`，取票据失败时新 key 必须随错误一起落盘。
- `pcmgr` / `qbbrowser` 的 `refresh` 支持 `tokenOnly`：后台保活只滚令牌不取 loginBuffer；只有真需要换 Code 时才取票据。
