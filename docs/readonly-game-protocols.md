# 农场与消息只读协议（2026-12-24）

本文记录 2026-12-24 实机抓包确认的四个只读协议。抓包原文只保留在本地临时目录，不提交；下面只记录字段结构、已确认的 wire 行为和当前接入范围。

| 协议 | 服务 | 当前接入 |
| --- | --- | --- |
| `RefreshLands` | `gamepb.plantpb.PlantService` | `core/src/services/farm/api.ts` 的 `refreshLands()` |
| `CheckCanHelp` | `gamepb.plantpb.PlantService` | `core/src/services/friend/api.ts` 的 `checkCanHelp()` |
| `ReadEmail` | `gamepb.emailpb.EmailService` | `core/src/services/email.ts` 的 `readEmail()` |
| `GetMsgBoardProfile` | `gamepb.msgboardpb.MsgBoardService` | `core/src/services/msgboard.ts` 的 `getMsgBoardProfile()` |

## PlantService.RefreshLands

抓包只覆盖自家农场，请求参数为本人 GID 与指定地块 ID 列表。

### 请求 `RefreshLandsRequest`

| 字段 | 类型 | 抓包确认 |
| --- | --- | --- |
| 1 `host_gid` | int64 | 农场主 GID |
| 2 `land_ids` | repeated int64（packed） | 本次刷新的地块 ID 列表，抓包为 `[4]` |
| 3 `field_3` | int32 | 抓包显式编码为 `0` |
| 4 `field_4` | int32 | 抓包显式编码为 `0` |

`field_3`/`field_4` 在 proto3 默认值语义下本可省略，但官方客户端实际发了 `18 00 20 00`，因此编码时必须保留这两个 0 值字段。

### 回包 `RefreshLandsReply`

| 字段 | 类型 | 抓包确认 |
| --- | --- | --- |
| 1 `lands` | repeated `LandInfo` | 本次刷新到的土地信息列表 |

回包只包含被刷新的土地，不是全量农场快照。`refreshLands()` 对本人农场回包推送局部 `ownFarmLandsUpdated` 事件，不会替换全量升级预测快照；当 `host_gid` 指向其他账号时不推送本人农场事件。当前抓包没有操作限制或社交事件字段，不补充未取证字段。

## PlantService.CheckCanHelp

在进入好友农场后调用，用来提前判断当前好友农场是否可帮助。

### 请求 `CheckCanHelpRequest`

| 字段 | 类型 | 抓包确认 |
| --- | --- | --- |
| 1 `host_gid` | int64 | 好友 GID |

### 回包 `CheckCanHelpReply`

抓包中的成功正样本回包 body 长度为 0，网关 `error_code=0`，因此定义保持空消息。当前没有“不可帮助”或业务错误样本，不能从空回包推导出 `can_help` 之类的布尔字段；`checkCanHelp()` 只负责发送请求并返回解码结果，业务错误继续按网关错误抛出，也不自动接入好友巡访决策。
