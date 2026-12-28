# 候选上游仓库与合并记录

原上游 [liyangpengs/qq-farm-bot](https://github.com/liyangpengs/qq-farm-bot) 已于 **2026-11-25** 停更（最后提交 `5049f69`）。当前仓库（`2568176665/qq-farm-bot`）已关闭定时自动合并，改由本地按需审查并手动合入来自活跃维护分支的更新。

## 已记录的仓库与 Git Remote

| Remote 名称 | 仓库地址 | 默认分支 | 定位与特点 |
| --- | --- | --- | --- |
| `origin` | `https://github.com/2568176665/qq-farm-bot.git` | `master` | 本仓库推送目标 |
| `upstream` | `https://github.com/liyangpengs/qq-farm-bot.git` | `master` | 原上游（已停更于 `5049f69`），仅作历史参考 |
| `ccpopy` | `https://github.com/ccpopy/qq-farm-bot-upstream.git` | `master` | 原上游 PR #112–#188 主要贡献者维护；侧重协议版本对齐、双端 TSDK/WASM 更新、完整游戏配置与贴图资源、基础活动接口 |
| `shufflewzc` | `https://github.com/shufflewzc/qq-farm-bot.git` | `master` | 基于旧上游最后版本 `5049f69` 继续维护；侧重「以薯换福」好友比价与自动挂机、回归测试修复、专题文档与个人自用部署脚本 |

## 其他值得跟踪的项目

这些仓库未配置为 Git remote；比较前先确认默认分支、提交与许可证，按功能审查后再决定是否复用代码。

| 仓库 | 默认分支 | 关注方向 |
| --- | --- | --- |
| [muyuewang/qq-farm-bot-404](https://github.com/muyuewang/qq-farm-bot-404) | `main` | 本仓库同源镜像（每次发布重写历史）；牧场、活动、操作流水、微信登录恢复与网络稳定性 |
| [muyuewang/qq-farm-bot-li](https://github.com/muyuewang/qq-farm-bot-li) | `main` | 与本仓库共用 `session-contract` 架构基座的开发主线；功能最全，是首选移植来源 |
| [BUGDey/qq-farm-bot](https://github.com/BUGDey/qq-farm-bot) | `main` | 独立 JS 实现（等级预估、背包防护、HAR 登录），技术栈不同，仅作思路参考 |
| [rainnight6/qq-farm-copilot](https://github.com/rainnight6/qq-farm-copilot) | `master` | 图像模板识别方案（GPL-3.0），与本仓库协议实现路线不同，不可直接复用代码 |
| `qq-farm-bot-404` 的活跃 fork | `main` | 12 月一批小改：节令答题 UI、变异作物动画、偷菜冷却、不偷名单（详见下节） |

## 2026-11-27 组合合并清单

### 合自 `ccpopy/qq-farm-bot-upstream`（基线 `2563ff9` / `d6a3b25`）

- **协议与运行时**：`core/src/config/config.ts`（QQ 与微信版本同步至 `1.17.1.12_20261117`）、`core/src/utils/tsdk-runtime.ts`、`core/src/utils/tsdk.wasm`（`v3.9.0.1795598781`）、`core/src/utils/tsdk-wx.wasm`（`v3.9.0.1795598186`）、`docs/tsdk-runtime.md`、`core/tests/tsdk-runtime.test.js`、`core/tests/wechat-connection.test.js`
- **游戏配置与贴图**：`core/src/activity-data/pending-content.json`、`core/src/gameConfig/ItemInfo.json`、`core/src/gameConfig/Plant.json`、`core/src/gameConfig/Illustrated.json`，以及 `core/src/gameConfig/seed_images_named/seed_images/` 下的 9 张以薯换福相关 PNG 贴图
- **通用能力**：`core/src/services/share.ts`（导出 `checkCanShare` 并改用 `sendMsgAsync` 返回 `ReportShareReply`）、`web/src/components/commerce/PurchaseDialog.vue` 与 `web/src/stores/commerce.ts`（支持自定义动作文案 `verb` 与商品 `description`）
- **未合入部分**：`maple-market`（与 `shufflewzc` 的 `yishuhuanfu` 互斥，二者同属活动组 `2026111707` / 主活动 `2026111708`）

### 合自 `shufflewzc/qq-farm-bot`（基线 `bd76e15`）

- **以薯换福活动与自动化**：`core/src/services/activity-center/yishuhuanfu.ts`、`core/src/services/yishuhuanfu-auto.ts`、`core/src/config/yishuhuanfu-window.ts`、协议与路由接入、前端面板 `YishuHuanfuActivityPanel.vue`、活动静态图与设置表单，以及对应前后端测试（含红薯背包优先种植回归测试）
- **核心测试修复**：`592b8cd` 中对原有 9 个核心测试文件的断言与桩数据修复（`tsdk-runtime.test.js` / `wechat-connection.test.js` 保持 `ccpopy` 最新版，`network-keepalive.test.js` 版本断言对齐至 `1.17.1.12_20261117`）
- **专题文档**：`docs/code-architecture.md`、`docs/ranch-automation-20261116.md`
- **未合入部分**：个人 fork 专属的 `README.md` / `Sidebar.vue` 仓库链接、`docs/fork-sync.md` / `docs/local-changes.md` / `docs/local-change-guide.md`，以及 VPS 部署脚本 `deploy/`、`scripts/deploy/`、`redeploy.bat`（如后续改用自建 VPS 非 GHCR 部署，可按需从 `shufflewzc/master` 提取）

## 2026-12-11 复查结论

四个已配置 remote 与两个候选仓库的最新状态：

| 来源 | 最新提交 | 相对本仓库 | 结论 |
| --- | --- | --- | --- |
| `muyuewang/qq-farm-bot-404` | `690ba7e2` | 30 个新提交（12-07～12-11） | 内容最贴近本仓库，但该仓库已重写历史且基座缺 `packages/session-contract`、`core/src/session`、`turbo`，只能按文件移植，不能整树合并 |
| `muyuewang/qq-farm-bot-li` | `57975afb` | 约 290 个新提交 | 与本仓库同架构基座，功能最多，是首选移植来源 |
| `ccpopy/qq-farm-bot-upstream` | `edb155c` | 4 个新提交 | 口令码、资源热同步、协议版本、神秘商人回包核对均已有等价或更严格实现；仅 SMTP 邮件推送是净增量（`li` 版更完整）；`maple-market` 与 `yishuhuanfu` 同活动组互斥 |
| `shufflewzc/qq-farm-bot` | `bd76e15` | 无 | 已全部合入 |
| `liyangpengs/qq-farm-bot` | `5049f69` | 无 | 已停更 |

`li/main` 中本仓库完全缺失的功能模块（纯新增文件，合计约 3.3k 行 core 代码，另有对应前端）：

- `services/qq-bot-push.ts`、`config/qq-bot-push.ts`、`web/components/settings/QQBotPushSettings.vue`、`docs/qq-bot-push.md`
- `services/email-push.ts`、`config/email.ts`、`controllers/admin/smtp-routes.ts`、`web/components/settings/SmtpSettings.vue`
- `services/wx-keepalive.ts`、`wx-credential.ts`、`wx-login/{httpdns,login-budget,recovery-policy,session-cache}.ts`、`services/code-watch.ts`、`services/preflight-stats.ts`
- `services/solar-calendar-auto.ts`、`services/illustrated-automation.ts`、`services/close-friend-auto.ts`
- `services/realtime-log-batcher.ts`、`utils/log-throttle.ts`、`web/utils/log-buffer.ts`、`services/account-runtime-state.ts`
- `services/plant-images-bootstrap.ts`、`services/debug-proto.ts`、`controllers/admin/debug-routes.ts`、`tools/updater/`（systemd 自更新）
- 文档：`docs/{giftcode-20261201,qq-bot-push,updater,version-update-sop,new-activity-playbook,yishuhuanfu-20261125}.md`

`404` 的 30 个新提交中值得移植的部分：节令答题（服务端手工提交 + 卡片就地展开 + 已领取按 V2 日历校准）、好友不偷名单与成熟延迟、偷菜错误码 `1001040` 短冷却、神秘商人读取单飞与短 TTL、牧场每日免费礼盒识别、货币流水归因、网关静默断写自愈取证、网关诊断日志单行化、全站设计令牌 UI 重做（约 282 个前端文件，属大改动）。

活跃 fork 中 `404`/`li` 都没有的独立改动，目前只有 [ZEEYOOJUU](https://github.com/ZEEYOOJUU/qq-farm-bot-404) 的变异作物动画（雾团 + 三层错峰烟团，`MutantAnimationOverlay.vue` 与 `docs/mutant-animation-overlay.md`）。其余 fork 的提交基本是上述 30 个提交的下游或针对其它基座的修补。

## 2026-12-11 本轮合入记录

从 `muyuewang/qq-farm-bot-li`（`57975afb`）与 `muyuewang/qq-farm-bot-404`（`690ba7e2`）按文件移植，逐项适配本仓库的目录结构与既有实现：

| 合入项 | 来源 | 适配说明 |
| --- | --- | --- |
| 日志重复抑制 + 实时日志批量下发 | `li` `log-throttle` / `realtime-log-batcher` / `log-buffer` | 新增 `core/src/utils/log-throttle.ts`、`core/src/services/realtime-log-batcher.ts`、`web/src/utils/log-buffer.ts`；`log()` 支持 `meta.throttle`，socket 改发 `log:batch`，日志文件按 20MB×5 轮转 |
| 账号运行状态机 | `li` `account-runtime-state` | 只落本地实际会产生的四个状态（登录中/运行中/停止中/已停止）；掉线重登两个状态需要微信在线保障那批能力，暂未引入 |
| 神秘商人读取单飞 + 15s TTL | `404` `232435aa` | 购买前后用 `force=true` 绕过缓存，保留本仓库更严的回包核对 |
| 偷菜 `1001040` 短冷却 | `404` `3b301368` | 新增 `steal-gone-cache.ts`；`stealHarvest` 改为返回 `effect: confirmed / gone`，保留对非法好友访问错误的重新抛 |
| 好友不偷名单 + 成熟后延迟 | `404` `7e35c699` | `steal-ripe-cache.ts` 原样复用；`buildFriendVisitPlan` 的新入参改成可选（缺省时行为与旧版一致），避免既有测试夹具全部重写 |
| SMTP 邮件推送渠道 | `li`（`ccpopy` 亦有） | 新增 `config/email.ts`、`services/email-push.ts`、`controllers/admin/smtp-routes.ts`、`SmtpSettings.vue`；新增依赖 `nodemailer` |
| 节令自动领取/答题 | `li` `solar-calendar-auto` | 去掉上游的 `phaseMs` 错峰（本仓库调度器不支持），改为首轮 150s 延后 + 实例级间隔 |
| 图鉴自动领奖 | `li` `illustrated-automation` | 挂到每日例程的 30s 定时器上，由 `isDue()` 门控成 5 分钟一轮；`claimIllustratedRewards` 增加 `canContinue / beforeSend / skipUnavailable` |
| 自动投放道具查亲密度额度 | `li` `close-friend-auto` 的判定 | 未整模块合入（与本仓库既有 `friend_item_auto_place` + `close-friend-auto-reward` 重复），只补投放前的每周额度检查 |

未合入：`maple-market`（与 `yishuhuanfu` 同活动组互斥）、`404` 的整树（缺 `packages/session-contract` / `core/src/turbo` 等本仓库架构件）、全站设计令牌 UI（约 282 个前端文件，单独评估）、微信在线保障（`wx-keepalive` 等，需随 worker 与登录链路一并改造）、QQ 机器人推送（1444 + 786 行，单独一批）。

## 2026-12-14 复查与合入

### 复查结论

| 来源 | 最新提交 | 变化 | 结论 |
| --- | --- | --- | --- |
| `ccpopy/qq-farm-bot-upstream` | `edb155c`（12-03） | 无新增 | 上次已复查完 |
| `shufflewzc/qq-farm-bot` | `bd76e15`（11-27） | 无新增 | 已全部合入 |
| `liyangpengs/qq-farm-bot` | `5049f69`（11-25） | 无新增 | 已停更 |
| `muyuewang/qq-farm-bot-li` | `57975afb` → `d3cd676b`（12-14） | +51 个提交 | 本轮主力来源 |
| `muyuewang/qq-farm-bot-404` | `690ba7e2` → `fcd003c9`（12-13） | +25 个提交 | 与 `li` 同批内容的镜像 |

GitHub 同类项目扫描（12-12～12-14 有更新）：[hb268039591/qq-farm-bot-auto-refresh](https://github.com/hb268039591/qq-farm-bot-auto-refresh)（32★，合并版，主打微信凭证续期 / 自动刷新 Code / 掉线重登，但基于旧架构无 `session-contract`，同样能力直接从 `li` 取）；`Foch0x97`、`9527-bit`、`Phantom-MacArthur/qq-farm-bot-sl`、`Anrylin`（安装包仓库）等均为 `li`/`404` 下游改版，无独有功能；`hacker-frok/qq-farm-bot-ai`、`XyhTender/qq-farm-automation-bot`、`BUGDey`、`rainnight6/qq-farm-copilot` 技术路线不同，代码不可直接复用。

### 本轮合入项

| 合入项 | 来源 | 适配说明 |
| --- | --- | --- |
| 客户端 `1.18.1.20_20261210` 与双端 TSDK | `li` `1d201ddb` / `d54d72dd` | QQ `v3.9.0.1797075610` / 微信 `v3.9.0.1797074874`；凭据向量重算并冻结（前 40 字节不变、尾部整段变化） |
| 12-11 游戏配置与贴图 | `li` `ea15e10c` | 只取语义有变化的表（`Plant.json` 键序重排不动）、`plant_images` 只补缺失的 273 套（保留本仓库既有高清 12 套）、`InvalidPlants` / `EventPlants` / `MutantGroupSource` 等依赖未合入代码的表不取 |
| 川蜀纪行宠物旅行 | `li` `ed48991e`～`d3cd676b` | 协议 2 个 proto、服务 1870 行、自动化 731 行、路由、快照、前端面板与 111 个素材；`data-provider` 与 `worker` 两层白名单同步补齐，调度器不支持 `phaseMs` 改为固定 10 分钟 |
| 场景装扮与宠物装扮商店 | `li` `650872b8` / `266f476e` | `skin-shop` 服务 + 商城「场景装扮」页签 + 宠物子页；新增契约测试保证路由 / provider / worker / proto 四处对齐 |
| 微信保活、凭证续期与掉线重登 | `li`（12-11～12-12） | 整个 `wx-login` 换成渠道层（应用宝 / 手游助手 / 雷电），新增 `wx-credential` / `code-watch` / `wx-keepalive` / `preflight-stats`，账号状态机扩到六态，账号列表只下发续期能力标记 |
| 面板只读接口跳过互斥队列 | `li` `4c0617b1` | 57 个只读方法直接执行；新增契约测试防止写操作混入 |
| 以薯换福自动化下线 | `li` `67a61bba` / `404` `33b3a818` | 活动窗口 12-10 已结束，删除自动化与 10 个开关，保留手工活动页与路由 |
| 应用宝扫码回调补齐 12-11 网关校验 | 本仓库 `a24106cc` + `li` 渠道层 | 渠道化时丢了 `a24106cc` 的协议要点，回调重新补 36 位 `qimei36` Cookie 与「浏览器串 + `YYBAppClient`」完整 UA，`state` / `guid` 仍一致 |

### 本轮未合入

- **QQ 机器人单聊推送**（`qq-bot-push` 1444 + 786 行）：与现有 pushoo / SMTP 渠道功能重叠，单独评估
- **账号卡片的凭证徽章、手动续期按钮**与 **WxLoginModal 的渠道下拉**：后端接口与 `/api/wx-login/channels` 已就绪，界面未跟；默认渠道仍是应用宝
- **`404` 的整树 UI 改造**（变异动画、详情卡片、设计令牌）：单独一批

验证方式：`core` 定向 `node --test`（登录渠道、账号状态、配置持久化、旅行协议、装扮契约、只读契约等）+ `web` `vue-tsc -b` 与 `HEAD` 基线错误数一致。未做在线联调：旅行、装扮、续期三条链路都只经过离线测试与静态契约。


## 后续手动对比与合并命令

```bash
# 拉取候选仓库最新提交（不改写当前工作区）
git fetch --no-tags ccpopy
git fetch --no-tags shufflewzc

# 同源镜像与开发主线（本仓库为浅克隆，两边的历史都已重写，不能靠 merge-base 判断）
git fetch --no-tags https://github.com/muyuewang/qq-farm-bot-404.git main:refs/remotes/m404/main
git fetch --no-tags https://github.com/muyuewang/qq-farm-bot-li.git main:refs/remotes/li/main

# 按内容比较（历史不可用时以文件为准）
git diff --stat HEAD m404/main -- core/src web/src docs
git diff --stat HEAD li/main -- core/src/services core/src/config

# 单文件移植，避免整树覆盖
git checkout li/main -- core/src/services/solar-calendar-auto.ts
```

## 2026-12-15 全量对齐

本轮把 `li` / `m404` 的远端重新配成正式 remote（此前只有本地 ref，`git fetch --all` 并不会更新它们）：

```bash
git remote add li   https://github.com/muyuewang/qq-farm-bot-li.git
git remote add m404 https://github.com/muyuewang/qq-farm-bot-404.git
```

| 来源 | 合入内容 | 落地提交 |
| --- | --- | --- |
| `li/main` `d3cd676b..524e46f3` | 地图城详情文创藏品与城市 logo 等比显示、同游邀请窗口期提前读名单并加长限流退避、旅行自动化请求降噪、`travel-auto` 单测 | `5a782c4d` |
| `m404` PR #86 | 空 `mutation` 子消息归一化为 null、`limited_can_used` 布尔化、罐头文案、巨大动物官方图标 | `50997ef8` |
| `m404` PR #84 | 账号设置「一键保存到所有账号」（逐账号读写 + 回读核对） | `f9dd6d7f` |
| `m404` PR #81 | `MutantAnimationOverlay` 变异动画层、官方晶辉/比熊组件、`effect_images` 与共鸣图标 | `411135f6` |
| `m404` `2e2f3ede` | 好友互动自动化（密友玩法）：领奖去重 + 选定好友放道具 + 定时器 + 设置面板 | `374beb24` |
| `hb268039591` `7b5ef044` | 偷菜独立静默时段 `friendStealQuietHours`（计划层 + 进农场后 + 逐块重试都复查） | `0ec02438` |
| `9527-bit` `96281046` | axios 错误不再冒泡成全局「应用错误」重复弹窗 | `5489faba` |

### 已确认本仓库早已具备（无需再移植）

好友不偷名单与成熟后延迟、节令答题手工提交、神秘商人单飞 + 短 TTL、Bark 推送成功码、网关静默断写自愈（`stall-probe` / `tcp-queue` / `traffic-meter`）、GitHub 报错透传（`normalizeApiErrorMessage`）、合种主地从属地 ID 解析。

### 暂不合并

- `Phantom-MacArthur/qq-farm-bot-sl` `f4d0ce18`：一个提交里混了旅行重构 + wx-login 渠道改造，内容与 `li` 后续迭代重叠，拆不干净
- `602832789/qq-farm-bot`：设置页重写、QQ 推送面板、版本监控属于另一套产品分支，结构对不上
- `Foch0x97/qq-farm-bot`：已迁仓到 Farm-Helper，本仓无代码更新
- `9527-bit` / `l39end`：`m404` 镜像；`Anrylin` / `w1949`：仅发布物与说明文档

## 2026-12-17 上游与社区 Fork 合入

本轮完成第一批（6 项稳定修复）与第二批（用户挑选的 7 项功能与优化）跨仓适配合入：

| 批次 | 合入内容 | 落地提交 |
| --- | --- | --- |
| 第一批 | 四川图鉴进度奖励自第 2 档起领取修复 | `4dc727fd` |
| 第一批 | 旅行换岗守护位空窗与休息倒计时回跳修复 | `5f65d88b` |
| 第一批 | 牧场商店购买后自动放养开关持久化 | `31b88e76` |
| 第一批 | 好友牧场总开关独立持久化并修复设置页迁移类型 | `35d1934b`、`d14cd248` |
| 第一批 | 好友成熟延迟跳过日志增加 10 分钟节流 | `d9652ca4` |
| 第一批 | 牧场每日分享本地防重并兼容 `1009001` 错误码 | `34f82836` |
| 第二批 | 川蜀纪行手机端布局优化与纪念详情弹层 | `e334c78c` |
| 第二批 | 首页资产改用游戏官方图标并支持 PWA 桌面模式 | `fa1cf246` |
| 第二批 | 活动接口执行前按目录开放时间窗口校验拦截 | `002d8023` |
| 第二批 | 接入裸协议调试通道并支持 worker 转发 | `4ef7e68c` |
| 第二批 | 应用宝回调前预热连接与激活 guid 并支持 403 重试 | `f619d391` |
| 第二批 | 补充活动说明、节令题库热更新与游戏内活动规则弹窗 | `d7119ee4` |
| 第二批 | 接入故友重逢玩法页面、接口与 30 分钟自动领奖 | `d2c7158e` |
| 第二批 | 多格预留超时超过 30 分钟后自动释放避免空地闲置 | `a3902c3b` |
| 第二批 | 按土地类型指定种子 `plantingLandOverrides` 与限定 2x2 区域 `twoByTwoRegion` | `0596bfcc` |
| 第二批 | 按账号配置被顶号自动顶回开关与延迟 `kickoutRelogin` / `kickoutDelayMinutes` | `8e7261ac` |

## 2026-12-19 上游与社区 Fork 合入（v0.1.2）

| 来源 | 合入内容 | 落地提交 |
| --- | --- | --- |
| `li` `74ec33c43` / `922f7ec82` | QQ 客户端 `1.18.2.24_20261218` + `tsdk.wasm`（`v3.9.0.1797539261`）、微信 `1.18.2.25_20261218` + `tsdk-wx.wasm`（`v3.9.0.1797585237`），重算合成凭据向量 | `7fbf42b8` |
| `li` `abb68b0d6` + `m404` `2c103685a` / `53a55c8bc` | 旅行邀请列表 6s TTL 缓存与在途去重、同游 `companionCount` 判重、琼酿日种子状态改读 `GetGroup(2026121700)` 子节点 | `731dfe79` |
| `li` `c0abef218` / `3031385dd` / `b622323bf` / `6579e53b9` | `release-compat.js` 回退读取工作区 `session-contract`、动物培育所等级/配额/消耗展示与装扮光环基础/额外加成字段 | `630d910b` |
| `Amayakite` `6f2fd996a` + `li` `491b86836` / `d8dcc8798` / `e6ee82428` / `966e9394a` | `MallCatalogPanel` 保留商品引用防止误判失效、复制 Token `execCommand` 兜底与提示、场景装扮/犬只 `singleOnly` 单件购买、iOS 16 `BookTile` 正方形修正、`CommerceItemImage` 容器约束、宠物品质色标统一 | 本轮前端提交 |

跳过项：`li` `97e0d6a00`（`pet-care-auto.ts` 与本地 `dog-food-auto.ts` 重合）、`li` `2f16671f5`（本地 `travelpb.proto` 用 Reply 作为空请求体）、`hb268` `f735dc48b`（本地 `BaseSelect` 已封装 Naive UI `NSelect`，自带 Teleport）、`m404` `0670ec932`（本地无 `AccountFeatureSettings.vue`）、`DefaultLayout.vue` / `ChuanshuTripTab.vue`（本地已有对应溢出修复）；`m404` `2c103685a` 琼酿特惠礼包与面板重构、`li` `381d68b52` 全站 72 处 `color-mix()` fallback 与 `104b5ac63` 国内代理未整批引入，后续按需评估。

> 本地克隆是 partial clone（`blob:none`），早期删掉的 promisor remote 让部分历史 blob 缺失，`git fsck` 会报 broken link：只影响本地 remote-tracking 历史，不影响当前分支与推送。

## 2026-12-28 上游与 Fork 批量合入记录

| 来源 | 合入内容 | 落地提交 |
| --- | --- | --- |
| `m404` `110e455b` / `26d9316a` | 客户端 `1.19.0.2_20261228`、QQ TSDK `1798376485`、微信 TSDK `1798375661` 与合成凭据向量重算 | `900fcbb0` |
| `m404` `d07a70a0`（PR #131） | 按已种作物与土地加成的农场理论时均经验/金币 | `35fb61ed` |
| `li` `386aa2fc`、`xhf` 明信片角标、`m404` `331133b5`（仅超时） | 结伴出发前端豁免食物/玩具必选（并修复模板多余闭合标签）、明信片持有张数角标、背包批量锁定 40s/45s 超时预算 | `a59826b2`（模板修正随 `deb77aa1`） |
| `xhf` `a2931531`、`m404` `a0490d48`（PR #126） | KickoutReason 0~11 中文映射、维护类踢下线（3/4/5）独立长窗口重连名额与 5/10/15 分钟退避、`ManualAuth code=0` 空 message 不误滚 OAuth token；login_buffer 连续 3 次 `-101` 升级要求重扫，结构化 `wxCode/wxStage` 错误分类 | `e61cf8fb` |
| `chenanmo` `c9f77467` / `816716d9` | 留言板完整互动（列表/发言/回复/点赞/删除/置顶、好友页新增留言板页签），保留本地已验证的 `gamepb.msgboardpb.MsgBoardService` 与 `GetMsgBoardProfile` 字段；藏品激活/升星/评分领取以回包为准并回读，修复缺 `own_count` 与金币/背包差额硬校验导致的误报「结果无法确认」 | `a9d7cc56` |
| `m404` `bc65a9f1`（PR #132） | 明暗/跟随系统主题模式（`ui_theme_mode`）与 8 套配色（`ui_theme_preset`）、防闪烁内联脚本与系统主题监听，兼容本地侧栏与旧 `theme_mode` 迁移 | `356c8bee` |
| `li` 星尘兑换、`xhf` `c8253a54` / `91443185`、牧场罐头顶桶与好友等级排序/巡查随机间隔、`li` PR #56、`li` `89f94011`、`m404` `82af4abe` | 雪乡星尘兑换商店（手动两步确认、限购与星尘余额校验，`snow-wish` 路由放行 `exchange`）；松果换金券独立开关 `ranch_market_pinecone_gold`（默认关，不随旧总开关迁移）；成体「闪耀成色」展示；罐头桶满跨轮记忆与剩余容量默认填入数；好友牧场按等级降序抚摸与每日零点重置进度；牧场巡查间隔上限随机；同气连枝礼包（101351）与牧场闪耀礼包（300001）自动开箱（含防刷背包冷却）；智能催熟批量提交与催熟后收获（复用本地班次） | `fad1d002`、`deb77aa1` |
| `li` `85e24670`（密友 4 级帮收/帮种） | `CheckCanHelp` 资格复核、兼容本地 12-24 抓包空 body 语义；`relationLevelOf` 优先读真实等级字段 `status`(f6)；自动巡查默认关闭（`friend_close_help_harvest` / `friend_close_help_plant` 默认 false，尊重不偷名单与夜间静默），手动按钮走既有 `/api/friend/:gid/op`；未搬 `privilege_setting`(f15) 避免与本地 `remark` 字段号冲突 | `deb77aa1` |

本轮评估后跳过项：
- `li` PR #55 大小号收获联动（`0c753baf`）：约 1850 行且作者明确提示同设备/同 IP 关联封号风险，暂不引入。
- ~~`m404` 稀有商店广告自动刷新/失败退避（`aa09acab`）~~：**已于同日恢复**（用户要求取消本地禁广告安全策略，见后一条提交）；自动购买仍只允许金币（与上游 `e5ca8c5e` 一致）。
- `m404` 金币/金豆豆购买宠物卡（`955389ec`）、场景装扮槽位名修复（`3d3a0c3c`）：本地 `PetPanel.vue` / `DecorPanel.vue` 已有等价实现。
- `m404` `bag_smart` 种植策略（`da53e6a1`）：本地 `74a590cd` 已独立实现并接入 `bag_smart`，不合并其上游版本。
- `m404` 货币流水全活动显式归因重构（`6166df88`）：已按本地结构以方案 B 落地（在途写请求 + 2s 最近完成写请求多候选归因替代「8s 最后出站 RPC」、只读巡检不抢占、`sendMsgAsync` 支持 `ledgerLabel` 并在 20+ 活动/偷菜/密友/神秘商人调用点传显式中文标签、调度器统一注入「自动」前缀、英文 `reason` 零外露并在读取时重写历史行）；保留本地字符串 `reason` 与前端 `OperationLedger.vue` 聚合契约。
- 外部项目借鉴项（外挂嫌疑分 `cheat-detect`、守护狗资本模式、点券礼包动态筛选）：属于新增策略模块，未混入本轮上游对齐。
