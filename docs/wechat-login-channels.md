# 微信扫码渠道现状

微信扫码取码走 `core/src/services/wx-login/channels/` 的渠道层：一个渠道负责「生成扫码入口 → 用 code 换 loginBuffer → 滚动长效凭据」三段，注册表在 `registry.ts`，默认渠道由 `WX_SCAN_CHANNEL` 环境变量覆盖。

| 渠道 | 当前状态 | 关键协议点 |
| --- | --- | --- |
| `gameassist`（腾讯手游助手） | 可用，当前默认 | OAuth appid `wxef99873dbfab493c`，回调 `/syzslogin/syzs_oauth`，`state` 必须为数字；换票据走 `/v3/syzs_get_wx_login_buffer_auth`（业务号 `syzslogin_auth`、签名口令 `b33c215aeed11ecafdd81f1aaafee732`、`user_type=1`），续期与 `check_login` 用 `/v3/syzs_*` 并以 `syzslogin` 作签名口令；回包 `extInfo/listS/login_buffer` 会 snake/camel 混用 |
| `appstore`（应用宝） | **不可用** | `pcyyb_oauth` 对任何 code 都回 `HTTP 403 + -107 RC_NO_AUTH_ERR`，与请求形态无关（详见下方排查记录）；`pcyyb_get_wx_login_buffer_auth` 本身仍正常 |
| `ldplayer`（雷电模拟器） | 可用但一次性 | 票据直接由雷电服务端签发，无 openid/token，也没有续期能力，掉线必须重扫 |

## 2026-12-14 排查记录

- 12-13 20:18 之前 `appstore` 能出码；12-14 起稳定 `403 / -107`。
- 对照实验：把 12-13 能用的旧镜像 `local-5297a29-wx1` 切回线上，同样 `403 / -107` ⇒ 不是本仓库回归。
- 逐字节比对：`a24106cc`（可用期实现）与渠道层的回调请求完全一致（`state`=guid、`qimei36`、Referer、官方 UA）仍然失败。
- 补齐真实客户端抓包（`yiyihuohuo/wx-dump` 的 `pcyyb_oauth`）里的全部身份项——`yybClient-id`、`appid`、`login_from`、`login_method`、`channel=2100100012`、`wx_sdk_version`、`androws_version`、CefView UA、`Sec-Fetch-*` 导航头——依旧 `403 / -107`。
- 结论：应用宝 OAuth 授权入口对该 appid 已关闭（`li` 在 12-11 的提交里也记录过同样现象），继续调参没有意义；扫码成功率来自渠道切换。

## 已知坑

- 换 loginBuffer 的回包形状跟着业务号走，`pc_yyb_auth` 是纯 snake，`syzs` 会混用，解析必须四种组合都试，否则表现为「网关 code=0 但取不到 buffer」。
- `pcyyb_oauth` 不属于 `Ual-Access-*` 签名接口，回调不要带 `Ual-Access-Guid`；该头只用于 userinfo 等签名请求。
- 扫码拿到的续期凭据（`refreshtoken`/`loginBuffer`/`wxLoginProvider`）必须落库，否则保活与自动续期都用不上，Code 一过期就得重扫：重新登录走 `/api/wx-login/tasks/:id/code` 时带 `account_id`，新账号则随 `/api/accounts` 一并提交。
