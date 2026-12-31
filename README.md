# QQ 农场多账号挂机 + Web 面板

用一个 Web 面板管理多个 QQ 或微信农场账号。各账号独立运行，可分别配置农场、牧场、好友互动和日常任务。面板只支持单个超级管理员，不提供租户隔离。

> [!NOTE]
> 本仓库基于原上游 [liyangpengs/qq-farm-bot](https://github.com/liyangpengs/qq-farm-bot)（2026-11-25 停更）继续个人维护，已关闭定时自动合并，并结合 [ccpopy/qq-farm-bot-upstream](https://github.com/ccpopy/qq-farm-bot-upstream) 与 [shufflewzc/qq-farm-bot](https://github.com/shufflewzc/qq-farm-bot) 手动择优合入更新，详见 [候选上游仓库与合并记录](docs/upstream-candidates.md)。

> [!IMPORTANT]
> 首次启动会创建默认管理员 `admin` / `admin`，Web 面板默认端口为 `3007`。对外部署后请立即修改密码，并避免将未加防护的管理端口直接暴露到公网。

## 项目截图
|  |  |
| --- | --- |
| ![项目截图 1](https://free.picui.cn/free/2026/08/21/6a87f4e28ce59.jpg) | ![项目截图 2](https://free.picui.cn/free/2026/08/21/6a87f4e2e5557.jpg) |
| ![项目截图 3](https://free.picui.cn/free/2026/08/21/6a87f4e3780bb.jpg) | ![项目截图 4](https://free.picui.cn/free/2026/08/21/6a87f4e398c30.jpg) |
| ![项目截图 5](https://free.picui.cn/free/2026/08/21/6a87f4e8bbbce.jpg) | ![项目截图 6](https://free.picui.cn/free/2026/08/21/6a87f4e90d06c.jpg) |
| ![项目截图 7](https://free.picui.cn/free/2026/08/21/6a87f4e95678d.jpg) | ![项目截图 8](https://free.picui.cn/free/2026/08/21/6a87f4e958eae.jpg) |
| ![项目截图 9](https://free.picui.cn/free/2026/08/21/6a87f4e91bccb.jpg) | ![项目截图 10](https://free.picui.cn/free/2026/08/21/6a87f4e355da8.jpg) |

## 常用操作

| 任务 | 在面板里怎么做 |
| --- | --- |
| 切换账号 | 打开侧栏账号菜单，按备注、昵称或账号搜索。只剩一个匹配项时按 Enter 切换，Esc 关闭菜单。用 Tab 可跳到主内容。 |
| 管理登录 | 支持抓包 Code、QQ 和微信扫码。微信可保存长效凭据并续期，扫码渠道见[登录说明](docs/wechat-login-channels.md)。掉线或被顶号后停止，需手动启动。 |
| 选择作物 | 在分析页调整参考等级，对比经验和收益排行。实际种植策略、背包种子优先级、施肥和土地升级在设置中调整。 |
| 经营餐厅 | 在经营概况查看近一小时自动经营与岗位建议，在个人页连续拖动家具并逐件保存。自动调岗、雇佣默认关闭，雇佣消耗餐厅金币。详见[餐厅说明](docs/restaurant-protocols.md)。 |
| 管理牧场 | 在装扮页放置或收回闪耀动物、领取礼包，在牧场背包使用礼包。自动培育、放置和领取默认关闭，开启自动培育会消耗松果或点券。 |
| 管理好友 | 好友宠物自动同步每天按账号错峰，最早在 00:10 至 00:19:30 之间开始，手动同步不受此限制。可按 GID 批量维护好友，设置静默时段、经验上限和成熟后偷菜延迟。「不偷的好友」仍可帮忙和捣乱。自动投放道具默认关闭，开启前设置白名单。 |
| 查看图鉴 | 在「个人 → 图鉴」查看收藏、变异属性和等级奖励。自动领奖默认开启，回包未确认时不会自动重领。 |
| 管理背包和交易 | 可使用或批量出售物品，已锁定的物品不能出售。活动及过期条件限制可售时间。出售结果未确认时先核对库存。农场和牧场流水按账号保留约 30 天，每次最多显示 200 条。 |
| 购买商品 | 可查看神秘商人、商城折扣和限购，购买或切换场景装扮。稀有商店可定时购买，广告换架需在游戏内完成后重新读取。 |
| 参加活动 | 活动中心列出进行中和已结束的活动，部分仅供查看。节令奖励和答题可自动处理。邀友兑好礼支持逐件确认兑换。背包种子优先策略可在活动期间优先补种黑布林。宠物看护、旅行、同游白名单和装扮在「个人 → 宠物」。 |
| 设置提醒 | 在「系统设置 → 通知设置」启用并逐个测试渠道。SMTP 收件地址在此填写，发件账号在「邮件服务」配置。另支持 [QQ 机器人单聊](docs/qq-bot-push.md)。 |
| 更新资源 | 系统设置支持在线账号批量兑换礼包码、同步游戏数据和图片，也可恢复内置资源。 |

## 快速开始

### 环境要求

| 运行方式 | 要求 |
| --- | --- |
| 源码运行 | Node.js 20.19+、pnpm 10+ |
| Docker | Docker 20+、Docker Compose 2+、Node 20.19.6（镜像内置） |
| 二进制发布版 | 无需安装 Node.js |

推荐通过 Corepack 启用项目指定版本的 pnpm：

```bash
corepack enable
pnpm --version
```

### 源码运行

Windows、Linux 和 macOS 均可使用以下方式：

```bash
git clone https://github.com/2568176665/qq-farm-bot.git
cd qq-farm-bot
pnpm install
pnpm dev
```

`pnpm dev` 会先构建前端，再启动后端服务。启动后访问：

- 本机：`http://localhost:3007`
- 局域网：`http://<服务器 IP>:3007`

如需分别启动开发服务：

```bash
# 终端 1：Vite 前端开发服务
pnpm dev:web

# 终端 2：后端开发服务
pnpm dev:core
```

只运行 `pnpm dev:core` 并由后端托管页面时，应先执行一次 `pnpm build:web`。

### Linux 后台脚本

```bash
git clone https://github.com/2568176665/qq-farm-bot.git
cd qq-farm-bot
corepack enable
bash start.sh
bash status.sh
```

首次启动会安装构建依赖并打包前端、后端和会话宿主。默认只显示当前步骤、进度和耗时。需要查看编译器的完整输出时，在命令后加 `--verbose` 或 `-v`。再次启动可复用现有发布包。如果从旧版单进程脚本迁移，请先在旧版本运行一次原有的 `bash stop.sh`，升级后启动服务并登录账号。从这次登录开始，会话由独立宿主管理。

源码部署通过 `bash start.sh` 启动后，可以在「设置 → 系统设置 → 版本更新」检查当前分支，选择「仅拉取代码」或「拉取并更新」。只改页面时，只更新网页；只改服务端时，复用当前网页。两者都已是目标版本时直接结束。第一次从旧版升级时会先记录版本信息。构建期间可以继续使用面板。新版就绪后页面会在当前位置刷新，有未保存的设置时会先提示。

「历史版本与回滚」默认开启备份。关闭后，从下次更新起不再新增可回退版本，已有备份仍可回退或手动删除。QQ、微信客户端版本一致且后端支持当前会话宿主时，可以在线回滚。有配对记录的备份会一起恢复前端，旧备份可单独回退后端。批量清理会保留正在使用的版本和旧页面仍需加载的静态资源。

| 操作 | 命令 | 对在线账号的影响 |
| --- | --- | --- |
| 拉取代码并在线更新 | `git pull --ff-only` 后运行 `bash update.sh all`（直接运行 `bash update.sh` 等效） | 先构建候选版本，再替换后端并切换前端。宿主保持连接，后端接回原会话 |
| 单独更新前端 | `bash update.sh web` | 切换页面入口，并继续提供上一版的静态资源 |
| 单独更新后端 | `bash update.sh backend` | 管理面板与业务操作短暂停顿，宿主继续发送心跳 |
| 查看会话状态 | `bash status.sh --json` | 可对照更新前后的 `sessionId`、`heartbeatReplies` 和 `backendInstanceId` |
| 配套回退前后端 | `bash rollback.sh all` | 切换到上一后端及其配套前端，会话宿主继续维持游戏连接 |
| 回退后端或前端 | `bash rollback.sh backend` 或 `bash rollback.sh web` | 使用上一版发布包。后端候选启动或接管失败时，也会自动尝试恢复旧版 |
| 暂停和恢复后端 | `bash stop.sh backend`，然后 `bash start.sh` | 已在线的账号由宿主保活，后端启动后继续使用原会话 |
| 停止全部服务 | `bash stop.sh all` | 关闭游戏连接。下次启动后需重新登录 |

直接运行 `bash stop.sh` 只显示用法。`bash stop.sh host` 会关闭会话宿主及所有游戏连接。

运行数据默认位于 `core/data/`，后端日志为 `core/data/logs/service.log`，宿主日志为 `core/data/session-host/logs/service.log`。发布包保存在 `releases/`，当前版本和进程锁位于 `runtime/`。面板内主动停止账号会关闭该账号的游戏连接。宿主退出或游戏服务器结束会话后，需要按正常流程重新登录。

### Docker Compose

镜像由 GitHub Actions 构建并发布到 GitHub Container Registry（GHCR）：`ghcr.io/2568176665/qq-farm-bot`。

```bash
git clone https://github.com/2568176665/qq-farm-bot.git
cd qq-farm-bot

# 拉取 GitHub 镜像仓库中的镜像并启动
docker compose pull
docker compose up -d

# 更新应用镜像（保留正在运行的会话宿主）
docker compose pull qq-farm-bot
docker compose up -d --no-deps qq-farm-bot

# 查看状态和日志
docker compose ps
docker compose logs -f

# 检查 Compose 配置展开结果
docker compose config

# 停止并移除容器
docker compose down
```

默认访问 `http://<服务器 IP>:3007`。修改根目录 `.env` 中的 `PORT` 后，可调整宿主机映射端口；默认拉取 `latest`，也可以固定版本号或提交 SHA：

```dotenv
PORT=3008
TZ=Asia/Shanghai
QQ_FARM_BOT_TAG=latest
```

例如 `QQ_FARM_BOT_TAG=0.1.0` 或写入 GitHub Actions 输出的完整提交 SHA。如果 GHCR 镜像包尚未设为公开，首次拉取前需使用带 `read:packages` 权限的 GitHub Token 登录：`docker login ghcr.io`。

Compose 分别运行 `session-host` 和 `qq-farm-bot`，通过 `qq-farm-runtime` 卷共享本地套接字。需要更换宿主镜像时，请安排账号重新登录。

推送 `v` 开头的版本号标签（例如 `v0.1.0`）后，GitHub Actions 会将 `linux/amd64` 镜像发布到 `ghcr.io/2568176665/qq-farm-bot`，标签包括 `latest`、去掉前缀 `v` 的版本号（如 `0.1.0`）和完整提交 SHA；也可以在 Actions 中手动运行该工作流，此时镜像版本号取自根目录 `package.json`。同一版本号标签重新运行会覆盖原有镜像，需要固定镜像版本时请使用提交 SHA 标签。

Docker 数据保存在 `qq-farm-data` 和 `qq-farm-logs` 命名卷中。执行 `docker compose down` 不会删除这些卷；不要使用 `docker compose down -v`，除非确认要删除运行数据。

如需从本地源码构建镜像（不使用 GHCR 预构建镜像），可执行 `docker compose build --pull && docker compose up -d`。Compose 使用根目录作为构建上下文，Dockerfile 位于 `core/Dockerfile`。镜像构建阶段固定使用 Node `20.19.6` 和 pnpm `10.30.2`，通过 BuildKit 缓存 pnpm store，并在相互独立的阶段构建 Web、Core 和生产依赖；仅修改一侧源码时可直接复用另一侧缓存。运行阶段只保留生产依赖、编译产物、协议定义、游戏配置和 TSDK WASM。容器内部固定监听 `3007`，根目录 `.env` 中的 `PORT` 只用于宿主机端口映射。

依赖源默认使用 npm 官方源；网络受限时可以在根目录 `.env` 中覆盖构建参数后重新构建：

```dotenv
NPM_REGISTRY=https://registry.npmmirror.com/
```

如需显式指定基础镜像或 pnpm 版本，也可以配置 `NODE_IMAGE` 和 `PNPM_VERSION`。修改构建参数或排查旧缓存问题时请执行 `docker compose build --pull --no-cache`，确保重新拉取基础镜像并安装依赖。

### 二进制发布版

可从 [Releases](https://github.com/2568176665/qq-farm-bot/releases) 下载对应平台文件，也可以自行构建：

推送 `v` 开头的版本号标签（例如 `v0.1.0`）后，GitHub Actions 会构建四个平台的二进制文件，并以该标签为名称创建 GitHub Release。每个标签对应一个独立的 Release；重新运行已发布的标签不会覆盖现有文件。

```bash
pnpm install
pnpm package:release
```

Windows x64、Linux x64、macOS Intel 和 macOS Apple Silicon 产物生成在 `core/dist/bin/`。运行后，程序会在可执行文件同级创建 `data/` 目录。

Linux 和 macOS 首次运行可能需要添加执行权限：

```bash
chmod +x ./qq-farm-bot
./qq-farm-bot
```

## 首次使用

1. 打开 Web 面板，使用 `admin` / `admin` 登录。
2. 进入“设置 → 系统设置”修改管理员密码。
3. 如需使用 QQ 扫码登录，先部署并启动 [qq-miniapp-auth](https://github.com/liyangpengs/qq-miniapp-auth) 服务，再在“设置 → 系统设置 → 登录设置”开启 QQ 扫码登录，并填写 NapCat 接口地址和接口签名。
4. 在设置页添加游戏账号，可使用有效 Code、微信扫码或 QQ扫码登录。
5. 为账号配置种植、自动化和好友策略，并按需设置实例级下线提醒。
6. 启动账号，在概览页确认连接状态、农场数据和实时日志。

Code 具有时效性；登录失败时应先重新获取 Code 或重新扫码。QQ 客户端被挤下线后，官方“重新登录”会签发新的 Code；可启动 QQFarmCodeHelper 的标准获取模式并开启自动同步，再点击官方“重新登录”，Helper 会更新匹配账号的 Code 并重新启动远程账号。协议监听模式只落盘抓包，永远不会自动上传 Code。QQFarmCodeHelper 源码位于 `tools/qq-farm-code-helper/`。

QQ 扫码登录依赖外部 [qq-miniapp-auth](https://github.com/liyangpengs/qq-miniapp-auth) 服务。登录设置中的 NapCat 接口地址需填写该服务的可访问地址，NapCat 接口签名需与其 `API_SIGNING_SECRET` 配置一致；两者会保存在本机数据目录中，由后端调用外部服务时读取。QQ 扫码登录默认关闭，开启前必须同时配置接口地址和签名。

QQ 账号掉线后的免扫码补 Code 需要额外的快速登录能力，部署侧通过 `FARM_QQ_AUTO_QUICK_LOGIN_UINS` 指定允许自动快速登录的 QQ 号白名单（逗号或空格分隔），并提供 `NAPCAT_WEBUI_URL` / `NAPCAT_WEBUI_TOKEN`（或 `NAPCAT_OPENAUTH_URL` / `FARM_NAPCAT_PLUGIN_TOKEN`）。白名单默认为空，未配置时不会自动切换 NapCat 登录号；连续失败或快登凭据被服务端作废后自动补码会停止并提示重新扫码。

## 配置说明

### 环境变量

| 变量 | 默认值 | 适用范围 | 说明 |
| --- | --- | --- | --- |
| `ADMIN_PORT` | `3007` | 源码、二进制 | Web 面板监听端口；Compose 容器内固定为 `3007` |
| `PORT` | `3007` | Docker Compose | 宿主机映射端口，从根目录 `.env` 读取 |
| `TZ` | `Asia/Shanghai` | Docker Compose | 容器时区 |
| `NODE_ENV` | `production` | Docker | Compose 当前固定为生产环境 |
| `LOG_LEVEL` | `info` | 后端 | 服务端日志级别 |
| `FARM_QQ_AUTO_QUICK_LOGIN_UINS` | 空 | 后端 | 允许自动快速登录并补 Code 的 QQ 号白名单，逗号或空格分隔 |
| `NAPCAT_WEBUI_URL` / `NAPCAT_WEBUI_TOKEN` | 空 | 后端 | NapCat WebUI 地址与令牌，用于检查/恢复快速登录态 |
| `NAPCAT_OPENAUTH_URL` / `FARM_NAPCAT_PLUGIN_TOKEN` | 空 | 后端 | 二维码授权服务的环境变量兜底地址与签名 |

管理员账号不通过环境变量初始化。首次运行会自动创建 `admin` / `admin`，之后的管理员凭据保存在数据目录的 `admin.json` 中。项目不提供注册或新增管理员功能。

### 种植策略

| 策略值 | 面板名称 | 行为 |
| --- | --- | --- |
| `preferred` | 优先种植种子 | 优先使用指定种子，不可用时自动回退 |
| `level` | 最高等级作物 | 优先选择当前可种植的高等级作物 |
| `max_exp` | 最大经验/时 | 按单位时间经验选择，默认策略 |
| `max_fert_exp` | 最大普通肥经验/时 | 按普通肥条件下的单位时间经验选择 |
| `max_profit` | 最大净利润/时 | 按单位时间净利润选择 |
| `max_fert_profit` | 最大普通肥净利润/时 | 按普通肥条件下的单位时间净利润选择 |
| `bag_priority` | 背包种子优先 | 先按优先级消耗背包种子，再使用回退策略 |

### 施肥模式

| 模式值 | 面板名称 | 行为 |
| --- | --- | --- |
| `none` | 不施肥 | 新账号默认值，关闭自动施肥 |
| `smart` | 智能施肥（普通 + 有机催熟） | 常规使用普通肥，有机肥只在临近成熟时使用 |
| `both` | 普通 + 有机 | 同时使用普通肥和有机肥 |
| `normal` | 仅普通化肥 | 只使用普通化肥 |
| `organic` | 仅有机化肥 | 只使用有机化肥 |
| `normal_ripen` | 仅普通化肥催熟 | 只在临近成熟时用普通肥，播种后不提前施肥 |
| `organic_ripen` | 仅有机化肥催熟 | 只在临近成熟时用有机肥，播种后不提前施肥 |

已保存的施肥策略和催熟秒数保持不变。催熟策略共用土地范围和成熟时间阈值（默认 300 秒）。两个「仅催熟」策略每季独立判断，不受「多季补肥」开关影响；每次巡田最多发一条批量施肥请求。巡田施肥成功后复查一次土地，已经成熟的作物当轮收获，未成熟的留给下次巡田。手动施肥不受自动施肥策略限制。

### 图鉴配置

图鉴使用 `core/src/gameConfig/Illustrated.json` 和 `core/src/gameConfig/BuffCfg.json` 两份游戏配置：

| 配置 | 字段 | 说明 |
| --- | --- | --- |
| `Illustrated.json` | `param` | 与图鉴协议返回的果实 ID 对应 |
| `Illustrated.json` | `type` | 果实分类，包括普通果实、黄金果实、活动果实和装扮果实 |
| `Illustrated.json` | `illustrated_type` | 区分普通图鉴和超变图鉴 |
| `Illustrated.json` | `sort` | 图鉴中的展示顺序 |
| `BuffCfg.json` | `source_type` | 超变图鉴只展示 `超变升级`，隐藏 `活动加成` |
| `BuffCfg.json` | `source_param` | 触发该属性加成的图鉴等级 |
| `BuffCfg.json` | `attr_id` | 属性加成名称 |
| `BuffCfg.json` | `attr_value` | 大于 `10` 时为触发概率，小于 `10` 时为数量 |

概率值按千分值转换为百分比展示，例如 `100` 显示为 `10%`、`500` 显示为 `50%`；数量值直接展示，例如 `2` 显示为 `数量 +2`。当前加成会按属性名称取当前等级已生效的最新配置。

## 数据与备份

| 运行方式 | 数据位置 |
| --- | --- |
| 源码运行 | `core/data/` |
| 二进制运行 | 可执行文件同级的 `data/` |
| Docker | `/app/core/data`，映射到 `qq-farm-data` 命名卷 |

管理员凭据、游戏账号、配置、活动状态和日志都属于运行数据。升级、迁移或重新部署前，建议先停止服务并备份整个数据目录或 Docker 命名卷，而不是只复制单个 JSON 文件。

游戏账号属于当前实例，不带用户归属字段，也没有数量上限。通知类型和推送渠道对当前实例的所有账号生效。神秘商人的到货和自动购买提醒还需在对应账号的「自动控制」中开启。

## 开发命令

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 构建前端并启动后端开发服务 |
| `pnpm dev:web` | 启动 Vite 前端开发服务 |
| `pnpm dev:core` | 使用 `tsx` 启动后端 |
| `pnpm lint` | 检查并自动修复前后端代码风格 |
| `pnpm -C core typecheck` | 执行后端 TypeScript 类型检查 |
| `pnpm typecheck:web` | 执行前端 TypeScript 类型检查（不参与生产启动） |
| `pnpm build:web` | 构建 Web 面板到 `web/dist/` |
| `pnpm -C web build:compressed` | 构建 Web 并额外生成预压缩 `.gz` 文件 |
| `pnpm -C web build:analyze` | 构建 Web 并生成 bundle 分析报告 |
| `pnpm build:core` | 编译后端 TypeScript |
| `pnpm build` | 构建前端和后端，复用本机已编译的文件 |
| `pnpm package:release` | 构建四个平台的独立二进制文件 |
| `pnpm test` | 构建共享契约，编译 Core 并运行后端和 Web 测试 |

### 清理构建产物

```bash
# Linux/macOS
bash ./clean.sh

# Windows
clean-for-pack.bat

# 保留 core/data 运行数据
clean-for-pack.bat --keep-data
```

`clean.sh` 会停止当前服务，然后删除项目根目录下除 `.git` 以外的全部文件和目录，包括源码、依赖、构建产物、运行数据以及脚本自身。该操作不可撤销，只应用于准备通过 Git 重新检出工作区的场景。

Windows 的 `clean-for-pack.bat` 会清理依赖、构建产物、覆盖率文件、日志以及 `core/data` 运行数据，适合生成不包含账号和凭据的发布目录。如需保留 `core/data`，必须显式传入 `--keep-data`。

### 抓包协议分析

```bash
# 解码指定抓包目录中的协议帧
pnpm -C core exec tsx ../tools/decode-latest-protocols.js <capture-dir>

# 检查抓包 RPC 与本地 Protobuf 定义的兼容性
pnpm -C core exec tsx ../tools/audit-capture-compatibility.js <capture-dir>
```

## 项目文档

参阅[专题索引](docs/README.md)、[代码结构与运行机制](docs/code-architecture.md)和[工具与性能基准](docs/tools.md)。

## 免责声明

本项目仅供学习与研究用途。使用本工具可能违反游戏服务条款，由此产生的一切后果由使用者自行承担。

<div align="center">
  <p>如果觉得项目有用，欢迎点一个 Star。</p>
</div>
