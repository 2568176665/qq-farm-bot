# 餐厅玩法协议与实现（1.19.0.2_20261228 抓包）

本文记录官方客户端 `1.19.0.2_20261228`（农场/餐厅新玩法）实机协议监听抓包的逆向结论，以及本地实现边界。所有字段号、wire 类型和取值范围均来自抓包逐条 hex 校验；**没有抓包证据的 cmd/字段一律不声明、不调用**。

相关代码：

- 协议定义：`core/src/proto/restaurantpb.proto`、`core/src/proto/restaurant-activities.proto`、`core/src/proto/systemopenpb.proto`、`core/src/proto/tipspb.proto`；以及补齐的 `globalscenepb.proto`、`visitpb.proto`、`itempb.proto`、`sharepb.proto`、`interactpb.proto` 等。
- 服务实现：`core/src/services/restaurant.ts`、`restaurant-plan.ts`、`restaurant-wire.ts`、`restaurant-activity.ts`、`restaurant-auto.ts`。
- 接口：`core/src/controllers/admin/restaurant-routes.ts`（`/api/restaurant/*`）、`core/src/runtime/data-provider.ts`、`core/src/core/worker.ts`。
- 面板：`web/src/views/Restaurant.vue`（菜单「餐厅」）、`web/src/stores/restaurant.ts`；自动化开关在「设置 → 自动化 → 餐厅经营自动化」。
- 回归测试：`core/tests/restaurant-protocol.test.js`。

## 1. 抓包来源与解密

- 抓包会话：`tools/qq-farm-code-helper/release/protocol-captures/session-1798437769638`（由 `QQFarmCodeHelper-v0.3.3-portable.exe` 采集，工具产物不入库）。
- 请求/响应体为 TSDK 加密流；解密后共 566/566 个请求体全部成功，配对请求/响应与推送 1061 条、144 个不同名称。
- TSDK 宿主约定见 [tsdk-runtime.md](tsdk-runtime.md)；解码脚本可按 `tools/` 下协议监听工具复现。
- 该会话时间与 `global_ts` 对比显示：服务端内嵌时间比抓包机快约 7.91~8 秒。因此自动化判断订单到期时统一使用 `DEFAULT_SERVER_CLOCK_SKEW_MS = 10000`（`restaurant-plan.ts`）。
- **隐私**：登录 Code、token、openId 与完整头像 URL 均未写入代码或文档；本文只记录协议结构与业务字段。

## 2. 场景与货币/物品 ID（均已实证）

| 项 | 值 | 证据 |
| --- | --- | --- |
| 餐厅场景 | `global_scene_id = 3` | `GlobalSceneUnlockNotify` 解锁 `[1,2,3]`；`ActivityService.List` 需传 3 才能下发餐厅活动 |
| 餐厅金币 | 物品 `1034` | `ItemNotify`；开店 +10000；订单结算产出；补货/研究/换菜/雇工消耗；`GetBag(scene=3).virtual_items` |
| 时钟秒数 | 物品 `1035` | 商城「时钟(1小时)」=`{1035, 3600}`；本场抓包未见消耗 RPC |
| 餐厅点券 | 物品 `1036` | 商城定价货币，区别于农场点券 `1002` 与钻石 `1004` |
| 餐厅经验 | 物品 `1104` | 只增不减，与 `RestaurantBase.total_exp` 逐点相等 |
| 餐厅等级 | `RestaurantBase.level` | 升级阈值 `1200/7000/18304/30024/58907/97825`（Lv2~Lv7）；好友店 Lv11 对应 `761501` |
| 外卖道具 | `80041 / 80042 / 80043` | 小、中、大份自家使用的 `use_config_id` 分别为 27、28、29。UseReply 字段 102 返回实际使用量、售出份数、金币和经验。 |
| 好友互动道具 | `390001 / 6021 / 6022` | 使用后 `use_config_id` 分别 `39000106 / 602106 / 602206` |
| 餐厅道具页签 | `tab_id = 12`（`GetBagTab` 页签 `10 餐厅道具`） | `GetBagTab(req #1=3)` 只返回页签摘要；实体列表走 `ItemService.GetBag(global_scene_id=3)` |

餐厅「个人 → 我的任务」按场景 3 查询成长与每日任务，按任务编号去重，普通领取前重新检查进度与解锁状态。「个人 → 商城」读取礼包和限时货架（8、9），每次确认购买一件，提交前复查货币、价格与限购。广告、分享和折扣商品交由游戏客户端处理。查询显式指定场景，领奖和购买按服务端返回的任务或商品编号执行，不切换主场景。

在「好友 → 好友串门」选择好友或输入 GID 后，可查看课程等级与预计奖励。手动派遣按本地协议传 friend_gid 和 course_id，成功进场后无论派遣结果如何均尝试离场。

在餐厅「个人 → 餐厅装修」中拖动可移动家具，选中后可旋转或还原。可连续编辑多件，按选中顺序逐件校验占格、保存并核对回包。失败时停止，已保存的部分不回滚。切换账号或布局版本变化时清除本地编辑。房间投影和家具图标来自 [qq-farm-bot-li](https://github.com/muyuewang/qq-farm-bot-li/tree/cbefd2d/web)。

家具与菜品 ID 规则：

- 家具基础 ID 为 8 位 `180C00NN`（如 `18010001` 餐桌、`18020001` 炉灶、`18030001` 收银台…）；12 位款式 ID = `8 位基础 ID * 10000 + 款式序号`。
- 餐桌判定：`item_id = 18010001`；`ProcessOrders` 模式 A 的 `table_instance_id` 是已摆放餐桌的 `PlacedFurniture.instance_id`（实测 140/99/177/178/179…），一桌一单。
- 菜品：主菜 `1903xxx`（槽位 1~3，`kind=1`），配餐 `1900xxx`（槽位 4~6，`kind=2`）。`ItemInfo` 里的 `1700012` 是宠物旅行明信片，不是餐厅菜。
- `210006 基础桌椅` 属于农场装扮家具，本场抓包 0 次，不用于餐厅判定。

## 3. 核心 RPC 与推送

### 3.1 餐厅核心（`RestaurantService` / `RestaurantOrderService` / `RestaurantRecipeService`）

| 方法 | 请求 / 关键字段 | 回包 / 说明 |
| --- | --- | --- |
| `RestaurantService.GetRestaurant` | 空 | `RestaurantBase` + 布局 + 槽位 + 订单 + 员工 + 菜谱快照；未开店形态未捕获 |
| `RestaurantService.MarkRedDot` 等只读/红点 | 见 proto | 红点类写操作不参与自动化 |
| `RestaurantOrderService.ProcessOrders` 模式 A（接单） | `{create:{table_instance_id, count_param}, client_ts_ms}`（抓包 `0a05088c0110031200...`） | `created_order`；`count_param` 实测 3~81 单调递增 |
| `RestaurantOrderService.ProcessOrders` 模式 B（结算） | `{order_ids:[...], client_ts_ms}`，逐笔发与官方一致 | `repeated settled {order_id, table_instance_id, main_recipe_id, gold_gain, exp_gain}`；订单 5s/25s 级到期 |
| `RestaurantRecipeService.RestockDish` 单槽 | `{one:{slot_id, recipe_id, count}}` | 更新后的 `slots` + `cost`（实扣 `1034`） |
| `RestaurantRecipeService.RestockDish` 全补 | `{restock_all:{}}`（线格式 `12 00`） | 返回多个槽位快照 + 扣款 |
| `RestaurantRecipeService.ReplaceDish` | `{slot_id, recipe_id}` | `slot`；换菜受已掌握菜谱约束 |
| `RestaurantRecipeService.GetAllRecipeProgress` | 空 | 全量菜谱进度：状态 `1` 可试菜/待研究、`2` 已掌握、`4` 研究中；`trial_passed=8` |
| `RestaurantRecipeService.TrialRecipe` | `{recipe_id, material_item_ids:[按菜谱配置]}`（packed） | 成功时回 `{success:1, research_cost:{1034,cost}}`，本步不扣款；失败回显 |
| `RestaurantRecipeService.ResearchRecipe` | `{recipe_id}` | 扣 `cost` 并进入研究计时（10s/60s/300s 级） |
| `RestaurantBuildService.GetBuildInventory` / `PreviewSaveLayout` / `SaveLayout` | 布局编辑载荷；**SaveLayout 请求无 `item_id`**，用 `instance_id` | 每次只提交单件家具增量；自动化先 `PreviewSaveLayout` 再 `SaveLayout`，并先读布局确认未摆放 |
| `RestaurantStaffService` 系列 | `HireStaff{param:{field_1:1, hire_option_id, post_type, candidate_id}}`（抓包 `0a080801180120023012`） | 扣 `1034`（6h 档 336，`duration_sec=21600`）；`candidate_id` = `StaffCandidate.npc_candidate_id`，好友候选人无此字段不自动雇 |
| `RestaurantStudyService` 系列 | 好友可选课程 | 外派学艺：受托方 300 秒；奖励预览与结束时间见回包 |
| `RestaurantSocialService.CleanTrash` | `{host_gid?, trash_ids}`（空列表 = 一键全清） | `rewards=2, cleaned_count=3, details=4`；好友家单次最多计奖 10 份；经验 = 5 × `cleaned_count`（`1104`） |
| `RestaurantSocialService.Use` / `ItemService.Use` | 餐厅道具（`390001/6021/6022/80041...`） | `use_config_id` 见上表 |

### 3.2 好友串门（`VisitService` / `FriendService` / `MiscService`）

- `EnterSceneRequest{host_gid, global_scene_id=3, reason=2, host_type_or_bot=5(仅 BOT)}`；
- `LeaveSceneRequest{host_gid, global_scene_id=3, host_type_or_bot=4}`；好友家流程用 `try { EnterScene → CleanTrash } finally { LeaveScene }` 包裹。
- `SetPlaymateEnabled` 4 次全为 `0800`（false）空回包，不是进餐厅的前置条件。
- `FriendService.GetBriefInfo` field 1 = `global_scene_id`（1 或 3），回 `repeated int64 gids=1 (packed) + global_scene_id=2`。
- `MiscService.GetGenericSettings` keys 含 `default_globalscene`、`wx_recommend`、`disable_bigfarm`、`disable_restaurant`。
- **不登录/切换 `PlayerSceneLogin(3)`**：餐厅管理 RPC 是账号级接口，可同在农场挂机。

### 3.3 其他新增/修正 RPC 与推送

- `GlobalSceneStateNotify` 与 `GetPlayerSceneInfo` 回包逐字节相同：`current_scene_id=1, field_2=2, unlocked_scene_ids=3 packed, scene_states=4`。
- `GlobalSceneUnlockNotify`：`0a03010203 120a...` = packed `[1,2,3]` + `"systemopen"`（本地 proto 兼容）。
- `SystemUnlockNotify`：`repeated Entry{int64 system_id=1}`；`301` 与场景解锁同批（推断餐厅主系统），`302~306` 随餐厅升级解锁。
- `TipsNotify{content=1, tip_type=2, field_3=30, field_4=1, icon=5, duration_ms=6}`：含「配方匹配成功！」「亲密度+48」富文本。
- `SetWeakGuideNodeCompleteReply` field 1 为嵌套 `{node_id, completed}`。
- `MallNeedNotify` 内容在 field 10（`repeated MallNeedEntry needs=10`）。
- `GetCardBookRedDot` 红点 `0801`；`CardBookChangedNotify` / `CardBookRedDotNotify` 已补类型。
- `RanchDecorRewardNotify`、`AchieveRedDotNotify`、`CloseFriendIntimacyChangeNotify`、`ItemUseDailyNotify` 等推送在 `network.ts` 分发中透传事件。
- `TravelService` 红点/等级奖励类型已补齐（`TravelRedDotInfo`、`GetTravelRedDot*`、`MarkRedDot*`、`GetTravelLevelBonus*`）。

### 3.4 本地漂移修正（本次抓包暴露）

| 位置 | 旧实现 | 抓包实测 | 修正 |
| --- | --- | --- | --- |
| `interactpb.GetInteractInfo` | 请求空 `{}`；回包顶层被当 `repeated InteractInfo`，标量被解成垃圾 `nick` | 请求 field 1 varint（`1`/`3`）；回包为空或 `{1:1, 2:1798092798, 3:1}` | 请求/回包改为顶层标量字段（语义未确认不臆造命名）；`interact.ts` 默认传 `field_1=1` |
| `sharepb.ClaimShareReward` | 旧 proto 把 field 1 定义成嵌套 `Item`，请求传 `field_1: true` | 请求 `08cc01` = `share_id=204` | proto 改为 `int64 share_id=1`；`share.ts` 每日分享改用抓包实测 `ReportShare{field_1:204, field_4:3007}` + `ClaimShareReward{share_id:204}` |
| `itempb.CannelNew` | `corepb.Item` 嵌套定义错误 | `08a9f104` = `repeated int64 item_ids=1 [packed=false]`（单值 varint `80041`） | 已改 `repeated int64 item_ids` 并 `packed=false`；旧调用方若传 `field_1` 需按新结构检查 |
| `sharepb.ReportShareReply` / `ClaimShareRewardReply` | 未声明 map | `map<int64, ShareInfo> share_infos` | 已补齐 |

## 4. 餐厅三活动（`gamepb.activitypb`）

**发现方式**：`ActivityService.List` 必须传 `game_scene_id=3`；顶层 group 为 `2026122800/2900/3000/3100`，children 各自带 `xxx01`。`GetGroup(2026122800)` 只回头信息（字段 124 被 protobufjs 丢弃），不能用来拿业务数据。

**字段号冲突规避**：`ActivityData` 的 field 122 已被川蜀纪行 `growth_fund` 占用、131 已被 `invite_gifts` 占用。因此**不往 `ActivityData` 里加 122/124/131 字段声明**，而由 `restaurant-wire.ts` 的 `getLengthDelimitedFields` / `walkActivityListRaw` 从原始回包字节提取子块，再 decode 独立 message。这样零字段冲突、零数据丢失、前端刷新无副作用。

| 活动 | group / child | `operate_type` | 请求载荷字段 | 数据字段 | 结论 |
| --- | --- | --- | --- | --- | --- |
| 开业大吉 | `2026122800` / `2026122801` | `82` | field 182 `OpenTaskClaimReq{task_id:0}` = 一键领全部可领任务（每次 +10 点） | `Data.124 = OpenTaskBody{tasks=1(24 项), points=2, milestones=3(11 项)}` | 任务项 `state`：1 进行中 / 2 可领 / 3 已领 / 4 未开放；`field 7`=天数分组 1..8；回包顶层 182 = `{claimed_task_ids=1, awards=2}`。里程碑（`ot=83` field 183）已实测 tier_id=0 批量领取，默认关闭 |
| 爆单计划 | `2026123000` / `2026123001` | `76`（领免费轨） / `101`（无收益同步，不用） | field 200 `BoomOrderTrackClaimReq{param_1:0}`；field 202 `BoomOrderSyncReq` | `data.122 = BoomOrderData{4:积分, 9:{1,2}, 10:repeated Track{1:track_id,2:unlocked,3:repeated Tier(45),4:level}}` | `Tier{1:tier_id,2:{1:"积分",2:cur,3:(tier_id-1)*250,4:reached},3:rewards,4:state(1/2/3),7:claimed_flag,8:track_id,9:reached_level_flag}`。**只有免费轨 `track_id=1` 领奖；未解锁进阶轨也会显示 `state=2` 需过滤** |
| 餐厅相聚 | `2026122900` / `2026122901` | `111`（查询） | field 211 `ReunionQueryReq{}` | `data.131 = RestaurantReunionData{1:invited,2:30 tiers(无 state),3:2 group_gifts(duration 604800)}` | 本抓包仅抓到查询 `ot=111`；`ot=110`（field 210 邀请礼领奖）参考 `7hgyk` 实现作为可选入口，默认关闭 |

## 5. GitHub 社区参考与合并记录（2026-12-28）

检索发现两个已实装餐厅的公开仓库（主分支已于 2026-12-28 推送，本地核心分支 m404/li/upstream 等尚未实装餐厅）：

| 仓库 | 餐厅提交 | 参考内容 | 本地采纳情况 |
| --- | --- | --- | --- |
| `7hgyk/qq-farm-bot-render` | `d8f6c13` 餐厅全功能适配：1.19.0.2 场景、玩法界面与自动化 | 完整 `restaurantpb.proto`（208 消息）、`RestaurantLevel/Dish/Cuisine/Ingredient/Furniture` 等官方静态配置表、活动领奖 `ot=83`（field 183 里程碑）与 `ot=110`（field 210 餐厅相聚邀请礼）、研究/偷师/工资领取逻辑 | **部分移植**：静态配置表落盘到 `core/src/gameConfig/RSTRestaurant*.json`；`ItemInfo.json` 补齐 257 个新物品（含 1034 美食金币/1035 时钟/1036 厨神券/80041 小份外卖等官方名称）；补充 `ot=83`/`ot=110` 领奖、菜谱目录、菜系切换/家具升级等手动协议入口；升级经验阈值修正为官方表的 7000/15000/27000（替代先前按抓包时点反推的 18304/30024 近似值） |
| `yinyouzhu/qq-farm-bot-custom` | `f8b5bbb` fix(restaurant): 全量扫描好友可偷师菜品并按等级从高到低择优派遣 | 单文件 `restaurant.ts`（2892 行）与 `restaurant-automation.ts`、`RestaurantScene.vue` 等前端组件 | **部分移植**：参考其学艺到期 `RecallStudy`/`PayStudyTuition`、菜品自动上架优化（按槽位 kind 区分主菜与配餐，避免同前缀误判）、候选食材试菜（按菜谱所需数量枚举不同食材，默认每轮最多 2 次）并受 1034 保底保护 |

**明确不采纳的社区做法（避免与本地抓包实证冲突或伤及农场挂机）**：

1. **整体切换 `PlayerSceneLogin(3)`**：两个社区实现都会临时登录场景 3、结束后再切回原场景（`loginGameScene(1)`）。本地农场挂机依赖主场景在线状态，且抓包已证实餐厅管理 RPC 是账号级接口（不切场景即可调用），故**坚持不切换农场主场景**。
2. **订单请求改用 `place_id` 座位号 1..N**：`7hgyk` 把 `ProcessOrders` 请求 field 1 子消息解释为 `{place_id, client_order_id}` 并传 1..N。本地 24 次建单抓包 field 1 子消息 field 1 全部是已摆放餐桌 `item_id=18010001` 的 `PlacedFurniture.instance_id`（140/99/177/178/179），而订单回包字段 2 同样为餐桌实例 ID。故**坚持本地抓包实证的 `table_instance_id`**，社区座位号解释未作为默认逻辑。
3. **待验证的 `MoochDish` / `ot=110` / 自动研发**：默认关闭。餐厅相聚本次观察到 `ot=111` 和 `ot=113`，没有确认邀请礼领取。
4. **装修预览**：`PreviewSaveLayoutReply.result` 的字段 1 可包含多件家具。预览和保存回包的顶层字段 2 均出现物品 1034、数量 20800。单件摆放遇到正金额或预览缺少目标实例时不发送保存请求。
4. **不整文件覆盖 `restaurant.ts` / `restaurantpb.proto`**：社区 proto 把订单回包 field 1 当 `accepted_orders`、field 3 当 `receipts`，字段号虽巧合同构，但 `RestaurantDetail` 字段名差异大（`main_slot` vs `main_slots`）；整文件替换会破坏本地已验证的 DTO、测试与面板。因此保持本地模块边界，仅增量添加协议消息与服务函数。
5. **完整好友偷师遍历未做成默认自动项**：`yinyouzhu` 每轮遍历全部好友调 `GetStudyCandidates` + `EnterScene` 开销大，本地仅补充`runStudyMaintenance`（召回到期学艺）与手动 `dispatchStudy`。

## 6. 自动化设计、优先级与风险

入口：`restaurant-auto.ts` 的 `checkRestaurantTick`，由 `worker.ts` 的 `startRestaurantTimer` 调度；`startBusinessLoops()` 注册、配置保存后重排。默认**关闭**。

每轮顺序（每步独立 try/catch，单步失败不影响后续）：

1. 读 `RestaurantService.GetRestaurant`（未开店则直接跳过并记录原因）。
2. `placeNewFurnitureAuto`：发现 `NewBuildFurniture` 时先 `PreviewSaveLayout` 校验，再 `SaveLayout` 单件增量，先读布局确认未摆放。
3. `runRestaurantBusinessCycle`：补货 → 结算到期订单 → 空闲餐桌接单 → 清自家垃圾。
   - 低库存触发一键全补，按所有上架槽位的缺口和 `buy_price` 预估费用，预留 `restaurant_auto_min_gold`（默认 2000）。余额或单价未知时跳过。仅同槽同菜品库存增加才计入补货份数，支出按回包统计。
   - 结算用 `selectDueOrderIds` 加 10s 服务端时钟容差，逐笔发。
   - 接单用 `selectIdleTableInstanceIds`（必须 `item_id=18010001` 且未被占用），`nextOrderCountParam` 取当前最大值 +2。
4. 读三活动快照：仅当存在可领时才调用（开业大吉 `ot=82`；爆单免费轨 `ot=76`，`countClaimableFreeBoomTiers` 只看 `track_id=1`）。开业任务、里程碑和爆单免费轨分别处理失败，里程碑优先复用开业领奖回包中的进度。餐厅相聚邀请礼由独立开关控制。
5. 可选好友串门：名单去重后每轮最多访问 5 位好友（间隔 1200ms），下一轮从上次结束处继续。
6. 每日和成长任务完成通知合并后重新查询餐厅任务，定时经营结束时补领。只领取已解锁、达标且未领取的任务，每批最多 10 项，同一任务 60 秒内不重复自动提交。没有奖励或已领取状态确认时记录异常。

配置项（`shared-state.ts` 默认值；`account-config.ts` 数值键有显式数值归一化，避免被 Boolean 强转）：

- `restaurant_auto_enabled = false`
- `restaurant_auto_claim_tasks = true`（受餐厅总开关控制，独立于农场任务开关）
- 小、中、大份外卖分别由 `restaurant_auto_use_takeout`、`restaurant_auto_use_medium_takeout`、`restaurant_auto_use_large_takeout` 控制，均默认关闭。每轮从小到大选首个已开启且有库存的规格，最多使用 5 个。回包未确认消耗时停止本轮外卖操作。
- `restaurant_auto_interval_minutes = 3`（1~1440）
- `restaurant_auto_settle_orders / create_orders / restock = true`
- `restaurant_auto_min_gold = 2000`（0~1e8），补货与雇佣共用保底。
- 经营概况显示本次运行最近 60 分钟的自动建单、结算收入与补货支出，含延迟结算，不含手动操作和雇佣支出。重启后重新统计。
- `restaurant_auto_hire` 和 `restaurant_auto_reassign` 默认关闭。按灶台和岗位上限安排厨师、服务员和安保，每轮先调岗或补雇一人。仅选最低报价 NPC，同价优先岗位特长匹配者。
- `restaurant_auto_clean_self_trash / claim_open_tasks / claim_boom_tiers / place_furniture = true`
- `restaurant_auto_visit_friends = false`
- restaurant_auto_speed_research 默认关闭。开启后仅对已有在研菜谱且时钟余额充足时每轮请求一次加速（count=1），独立于自动研发开关。实际消耗以服务端回包为准。
- 社区参考补充（默认关）：`restaurant_auto_research = false`、`restaurant_auto_replace_dish = false`、`restaurant_auto_use_takeout = false`、`restaurant_auto_mooch = false`、`restaurant_auto_claim_open_milestones = false`、`restaurant_auto_reunion_invite_claim = false`；召回已到期学艺 `restaurant_auto_recall_study = true`（需总开关开启才执行）。

写操作统一在 `runExclusiveAutomationTask` 下执行，写清中文 `ledgerLabel`，与现有货币流水归因兼容；push 中 `ItemNotify` 对 1034/1035/1036/1104 单独更新 `restaurantWallet` 缓存（`getRestaurantWallet()`），**不改动农场货币分支**，因此不会污染农场金币/点券/经验流水。

未确认/风险：

- 未捕获「未开店」时 `GetRestaurant` 的回包，所以不提供自动创建餐厅；`/api/restaurant/create` 仅在已有实证字段时可用，默认不自动触发。
- 2027-01-02 实测开业里程碑使用 `ot=83`，field 183 的 `tier_id=0` 一次领取第 6、7 档。餐厅相聚领奖、时钟消耗本次未验证。
- `restaurant_auto_claim_wages` 默认关闭。兼职记录位于 `GetEmployOverviewReply.2.3`，仅选结束时间（6，秒）已到且状态（9）为 2 的记录。将编号（1，uint64）去重后批量发给 `ClaimWage`，回包字段 1 确认编号，字段 2 为美食金币。实测 4 笔合计 42543，领取后状态为 3。
- 手动和自动试菜按静态菜谱选择 2～4 种不同食材。实机试菜样本只确认过 2 种，3～4 种仍需实测。自动试菜在当前账号进程内跳过已失败组合，重启后重置。
- 自动研发优先处理已通过试菜的菜品，按试菜回包报价或静态研究费预留金币保底。概览按服务端起止时间展示进度，到期后等待服务端确认。

## 7. 未确认字段与保留策略

- 未确认 wire 类型的观测字段不写入 proto（protobufjs 自动跳过未知字段），避免 wire 类型错配导致解码抛错或数据污染；`restaurantpb.proto` 中的 `field_N` 命名均注明实测值。
- `ProcessOrdersOrderSync`（回包 field 6）仅确认 `field_2=1000, field_3=3`，field 1 线格式未定，未声明。
- `GetInteractInfo` 的顶层字段语义未知，仅按 field 序号保留。
- `GlobalSceneStateNotify` 的 `field_2`、`SystemUnlockNotify.system_id=301` 等推断性结论在 proto 注释标明「推断」。
- 活动数据复用 `walkActivityListRaw`，不依赖 `ActivityData` 的固定字段号；后续若官方新增活动字段，raw reader 只需增加对应字段号常量即可。
