import type { NotificationTypes } from '../config/notification-types';
import type { RanchAutomationConfig } from '../config/ranch-automation';
import type { MysteryShopBuyType, MysteryShopSeedTier } from '../config/mystery-shop-policy';
export {};
export type PlantingStrategy =
  | 'preferred'
  | 'level'
  | 'max_exp'
  | 'max_fert_exp'
  | 'max_profit'
  | 'max_fert_profit'
  | 'bag_priority'
  | 'bag_smart';

export type BagSeedFallbackStrategy = Exclude<PlantingStrategy, 'bag_priority' | 'bag_smart'>;

export type FertilizerMode = 'both' | 'normal' | 'organic' | 'smart' | 'none' | 'normal_ripen' | 'organic_ripen';

export type FertilizerLandType = 'blue-crystal' | 'purple-gold' | 'gold' | 'black' | 'red' | 'normal';

export interface AutomationConfig extends RanchAutomationConfig {
  farm: boolean;
  farm_harvest_tiangong: boolean;
  farm_push: boolean;
  farm_illustrated: boolean;
  solar_calendar_claim_events: boolean;
  solar_calendar_claim_seasons: boolean;
  solar_calendar_answer_quiz: boolean;
  /** 琼酿换万金：自动领取每日黑布林种子（默认关） */
  qingmei_auto_claim_seed: boolean;
  qingmei_seed_priority: boolean;
  /** 琼酿换万金：自动酿造并分享出售（默认关） */
  qingmei_auto_brew_sell: boolean;
  land_upgrade: boolean;
  friend: boolean;
  friend_auto_accept: boolean;
  friend_help_exp_limit: boolean;
  friend_steal: boolean;
  friend_help: boolean;
  friend_bad: boolean;
  friend_help_protect_dog_ignore_exp_limit: boolean;
  /** 密友关系等级 >= 4 且 CheckCanHelp 允许时，巡查好友顺带帮收成熟作物（默认关闭） */
  friend_close_help_harvest: boolean;
  /** 密友关系等级 >= 4 且 CheckCanHelp 允许时，用自己背包种子帮种空地（默认关闭） */
  friend_close_help_plant: boolean;
  /** 狗粮不足 2 天且背包没有狗粮时，自动购买 33 点券狗粮礼包。 */
  pet_food_auto_buy: boolean;
  /** 狗粮不足 2 天时自动使用一份狗粮（1天 > 3天 > 5天）。 */
  pet_food_auto_feed: boolean;
  /** 自动给白名单好友投放农场级道具（小兔子 / 发疯大葱 / 烟花桶）；默认关闭。 */
  friend_item_auto_place: boolean;
  close_friend_auto_reward: boolean;
  /** 好友互动自动化（密友玩法）：主开关默认关；开启也只对显式勾选的好友放道具。 */
  close_friend_auto_enabled: boolean;
  close_friend_auto_interval_minutes: number;
  close_friend_auto_place_item: boolean;
  close_friend_auto_claim_reward: boolean;
  close_friend_auto_gids: number[];
  /** 宠物旅行自动化：领奖 / 出游 / 买食物 / 看护换岗，默认全开 */
  travel_auto_enabled: boolean;
  travel_auto_claim_letter: boolean;
  travel_auto_claim_settle: boolean;
  travel_auto_claim_pass: boolean;
  /** 出行初始道具（见面礼）：空请求、服务端幂等，重复调用不会重复发奖。 */
  travel_auto_claim_initial: boolean;
  /** @deprecated 旧的自动出游开关，已合并进 travel_auto_enabled；保留字段只为兼容旧配置。 */
  travel_auto_start_trip: boolean;
  travel_auto_buy_food: boolean;
  /** 库存为 0 时允许用来买食物的货币：默认只开金币 */
  travel_auto_buy_allow_gold: boolean;
  travel_auto_buy_allow_coupon: boolean;
  travel_auto_buy_allow_diamond: boolean;
  travel_auto_guard_swap: boolean;
  /** 宠物旅行选狗策略：smart=最快一档随机、random=随机、fastest=固定最快 */
  travel_auto_dog_strategy?: 'smart' | 'random' | 'fastest';
  /** 餐厅自动化主开关（默认关）：开启后按周期执行订单/补货/菜谱活动等经营管理 */
  restaurant_auto_enabled: boolean;
  /** 餐厅自动化检查周期（分钟） */
  restaurant_auto_interval_minutes: number;
  /** 自动结算到期订单（免费，收益 1034 金币 + 1104 经验） */
  restaurant_auto_settle_orders: boolean;
  /** 自动为空闲餐桌建单（无货币成本，消耗已补货库存） */
  restaurant_auto_create_orders: boolean;
  /** 自动补货（消耗餐厅金币 1034，受下方保底余额保护） */
  restaurant_auto_restock: boolean;
  /** 自动补货时保留的餐厅金币保底余额 */
  restaurant_auto_min_gold: number;
  /** 自动清理自家垃圾（零成本得餐厅经验 1104） */
  restaurant_auto_clean_self_trash: boolean;
  /** 自动领取开业大吉可领任务奖励 */
  restaurant_auto_claim_open_tasks: boolean;
  restaurant_auto_claim_tasks: boolean;
  /** 自动领取爆单计划免费轨奖励 */
  restaurant_auto_claim_boom_tiers: boolean;
  /** 自动摆放新发放的家具（零成本，推进装修/任务） */
  restaurant_auto_place_furniture: boolean;
  /** 自动到好友餐厅串门清垃圾（比对好友的访问频率，默认关） */
  restaurant_auto_visit_friends: boolean;
  /** 参考社区实现补充的扩展自动化项 */
  restaurant_auto_research?: boolean;
  restaurant_auto_speed_research?: boolean;
  restaurant_auto_replace_dish?: boolean;
  restaurant_auto_use_takeout?: boolean;
  restaurant_auto_recall_study?: boolean;
  restaurant_auto_mooch?: boolean;
  restaurant_auto_claim_wage?: boolean;
  restaurant_auto_clean_social_items?: boolean;
  restaurant_auto_claim_open_milestones?: boolean;
  restaurant_auto_reunion_invite_claim?: boolean;
  /** 自动收取好友赠来的明信片（重复卡会由服务端折成碎片，一并收下） */
  travel_auto_claim_card: boolean;
  /** 自动领取四川图鉴（卡册）进度达标但还没领的档位奖励 */
  travel_auto_claim_book_progress: boolean;
  /** 自动激活文创藏品（0→1 星，只激活不升星） */
  travel_auto_activate_collection: boolean;
  /** 藏品总评分达标后自动领取对应档位的评分奖励（一次打包领取所有达标档） */
  travel_auto_claim_collection_score: boolean;
  /** 自动邀请同游：只在出发后 60 分钟窗口内、且只邀请白名单里的好友 */
  travel_auto_invite: boolean;
  /** 自动接受同游邀请：只接受白名单里的好友，自己已在旅行中时不接受 */
  travel_auto_accept_invite: boolean;
  /** 自动邀请白名单（好友 uid；空列表=一个都不邀请，不是「全部」） */
  travel_auto_invite_uids: string[];
  /** 自动接受白名单（好友 uid；空列表=一个都不接受） */
  travel_auto_accept_uids: string[];
  task: boolean;
  fertilizer_gift: boolean;
  /** 每日自动打开同气连枝礼包（101351，农场侧）。 */
  open_companion_gift: boolean;
  fertilizer_buy_organic: boolean;
  fertilizer_buy_normal: boolean;
  mystery_shop_auto_buy: boolean;
  mystery_shop_buy_types: MysteryShopBuyType[];
  mystery_shop_seed_tiers: MysteryShopSeedTier[];
  mystery_shop_seed_ids: number[];
  mystery_shop_allow_gold: boolean;
  mystery_shop_allow_coupon: boolean;
  mystery_shop_allow_gold_bean: boolean;
  /** @deprecated 钻石自动购买已下线，仅保留旧配置兼容，运行时不再生效。 */
  mystery_shop_allow_diamond: boolean;
  mystery_shop_arrival_notify: boolean;
  mystery_shop_purchase_notify: boolean;
  rare_shop_auto_refresh: boolean;
  rare_shop_allow_gold: boolean;
  rare_shop_purchase_notify: boolean;
  rare_shop_execute_time: string;
  rare_shop_stagger_minutes: number;
  rare_shop_only_missing_illustrated: boolean;
  sell: boolean;
  fertilizer: FertilizerMode;
  fertilizer_multi_season: boolean;
  fertilizer_land_types: FertilizerLandType[];
  fertilizer_smart_seconds: number;
  /** 巡田时自动执行一键务农（浇水/除草/除虫），默认开启；关闭不影响手动一键务农 */
  auto_weed_bug: boolean;
  /**
   * 巡田自动务农时跳过清理农场里已放置的互动道具（烟花桶 / 小兔子 / 发疯大葱）。
   * 关掉后一键务农会连带清掉，道具留不到农场主手动点燃；但同种道具同时在场上限为 1，
   * 不清理就无法继续放置。手动「一键务农」不受该开关影响。
   */
  /** 巡田时自动清理好友放置的烟花/小兔子/大葱等互动道具，默认开启；关闭则保留不清理 */
  auto_clean_social_cleanup: boolean;
  show_manual_fertilizer: boolean;
  /** 宠物看护：看护时长不足目标天数时自动买狗粮并喂食 */
  pet_auto_feed: boolean;
  /** 目标看护天数（1~30，默认 3） */
  pet_auto_feed_target_days: number;
  /** 允许自动用点券买狗粮（默认关闭，钻石永不自动花） */
  pet_auto_feed_use_coupon: boolean;
  /** 琼酿换万金：自动用点券购买特惠商城的每日限购黑布林礼包（默认关闭） */
  qingmei_auto_buy_coupon: boolean;
  /** 琼酿换万金：自动用钻石购买特惠商城的永久限购黑布林礼包（默认关闭） */
  qingmei_auto_buy_diamond: boolean;
  /** 雪乡围炉：每日自动领取商城 1065「雪乡分享有礼」的免费祈愿券（不消耗货币） */
  snow_wish_auto_claim_ticket: boolean;
  /** 雪乡围炉：有福同享自动上报分享、领每日快乐值与达标档位奖励（不消耗货币） */
  snow_wish_auto_share_reward: boolean;
  /** 雪乡围炉：攒够 10 张祈愿券时自动单抽（真实消耗祈愿券，默认关闭） */
  snow_wish_auto_wish: boolean;
}

export interface IntervalConfig {
  farm: number;
  farmMin: number;
  farmMax: number;
  friendMin: number;
  friendMax: number;
  helpMin: number;
  helpMax: number;
  stealMin: number;
  stealMax: number;
  [key: string]: number;
}

export interface QuietHoursConfig {
  enabled: boolean;
  start: string;
  end: string;
  continueFarm: boolean;
}

export interface PlantingLandOverride {
  seedId: number;
}

export interface TwoByTwoRegionConfig {
  enabled: boolean;
  landIds: number[];
}

export interface AccountConfig {
  automation: AutomationConfig;
  plantingStrategy: PlantingStrategy;
  preferredSeedId: number;
  intervals: IntervalConfig;
  friendQuietHours: QuietHoursConfig;
  /** 偷菜独立静默时段：命中只停偷菜，帮忙/捣乱照旧。 */
  friendStealQuietHours: QuietHoursConfig;
  knownFriendGids: number[];
  knownFriendGidSyncCooldownSec: number;
  friendsListCacheTtlSec: number;
  friendBlacklist: number[];
  /** 自动投放道具的目标好友白名单（gid）；为空时该自动化不动作。 */
  friendItemAutoPlaceGids: number[];
  /** 自动投放的农场级道具 id；为空时退化为「全部可投放好友的农场级道具」，通常应显式指定。 */
  friendItemAutoPlaceItemIds: number[];
  /** 自动投放扫描间隔（分钟，1-1440，默认 30）。 */
  friendItemAutoPlaceIntervalMinutes: number;
  ranchFriendBlacklist: number[];
  plantBlacklist: number[];
  stealDelaySeconds: number;
  /** 不自动偷的好友 gid（只停自动偷菜，帮助/捣乱与手动偷取不受影响）。 */
  stealBlacklist: number[];
  /** 成熟后延迟分钟数：0 = 成熟即偷。 */
  stealMatureDelayMinutes: number;
  plantOrderRandom: boolean;
  plantDelaySeconds: number;
  fertilizerBuyOrganicCount: number;
  fertilizerBuyOrganicThresholdHours: number;
  fertilizerBuyNormalCount: number;
  fertilizerBuyNormalThresholdHours: number;
  fertilizerBuyCheckIntervalMinutes: number;
  /** 每天检查邮箱奖励的时间（0-23 点，默认 10 点）；到点后每天只触发一次。 */
  emailClaimHour: number;
  bagSeedPriority: number[];
  /** 是否为明确排在前面的多格背包种子保留尚未连成布局的空地。 */
  bagSeedMultiLandReservationEnabled: boolean;
  /** seedId -> 允许种植的土地类型。缺 key 视为不限制。 */
  bagSeedLandTypes: Record<string, FertilizerLandType[]>;
  /** 未单独配置土地类型的背包种子使用的默认土地类型；空数组视为不限制。 */
  bagSeedDefaultLandTypes: FertilizerLandType[];
  bagSeedFallbackStrategy: BagSeedFallbackStrategy;
  /** 按土地类型覆盖种植目标种子（仅允许 1x1 作物，未命中或失败时回退全局策略）。 */
  plantingLandOverrides: Partial<Record<FertilizerLandType, PlantingLandOverride>>;
  /** 限定多格作物（2x2 等）可使用的地块区域。 */
  twoByTwoRegion: TwoByTwoRegionConfig;
  autoAcceptFriendMinLevel: number;
  autoAcceptRequireOwnLevel: boolean;
  autoAcceptHarvestStealEnabled: boolean;
  autoAcceptHarvestStealHarvest: number;
  autoAcceptHarvestStealSteal: number;
  /** 被顶号（手机等其他端登录同一账号）后是否自动顶回；false = 让号给手机端。 */
  kickoutRelogin: boolean;
  /** 被顶号后重登延迟（分钟）：null = 跟随系统掉线重登秒数，0 = 立刻顶回，1-120 = 延迟分钟。 */
  kickoutDelayMinutes: number | null;
}

export interface OfflineReminderChannel {
  channel: string;
  enabled: boolean;
  endpoint: string;
  token: string;
  secret: string;
}

export interface OfflineReminder {
  notificationTypes: NotificationTypes;
  channels: OfflineReminderChannel[];
  channel: string;
  endpoint: string;
  token: string;
  secret: string;
  title: string;
  msg: string;
  offlineDeleteSec: number;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromName: string;
}

/** QQ 机器人单聊推送（重要日志）配置 */
export interface QqBotPushUser {
  openid: string;
  nickname: string;
  avatar: string;
  lastSeenAt: number;
}

export interface QqBotPushConfig {
  /** 推送渠道里的总开关：关闭时卡片隐藏、服务不启动（默认关闭） */
  channelEnabled: boolean;
  enabled: boolean;
  appId: string;
  appSecret: string;
  openid: string;
  eventKeys: string[];
  batchWindowSec: number;
  dailyLimit: number;
  minuteLimit: number;
  includeIcons: boolean;
  includeAvatars: boolean;
  showAccount: boolean;
  offlineNotify: boolean;
  reloginEnabled: boolean;
  /** 账号ID -> 接收用户 openid 列表；未配置的账号用默认 openid */
  accountRoutes?: Record<string, string[]>;
  discoveredUsers?: QqBotPushUser[];
}

export interface UIConfig {
  theme: 'light' | 'dark';
}

export interface LoginSettings {
  wechatQrLogin: boolean;
  qqQrLogin: boolean;
  napCatEndpoint: string;
  napCatSignature: string;
}

export interface DeviceInfo {
  os: string;
  clientVersion: string;
  sysSoftware: string;
  network: string;
  memory: string;
  deviceId: string;
  userAgent: string;
}

export interface SystemConfig {
  serverUrl: string;
  clientVersion: string;
  clientVersionUpdatedAt?: number;
  wxClientVersion: string;
  wxClientVersionUpdatedAt?: number;
  platform: string;
  os: string;
  timeZone: string;
  deviceInfo: DeviceInfo;
  /** 掉线重登策略：账号掉线后等待一段时间自动续期并重登。 */
  autoCodeRefresh?: { offlineEnabled: boolean; offlineDelaySeconds: number };
  autoStartAccounts?: boolean;
}

export interface GlobalConfig {
  accountConfigs: Record<string, AccountConfig>;
  defaultAccountConfig: AccountConfig;
  ui: UIConfig;
  loginSettings: LoginSettings;
  offlineReminder: OfflineReminder;
  /** 全局发件箱：面板里所有「邮箱」推送渠道共用这一份 SMTP 配置。 */
  smtp: SmtpConfig;
  qqBotPush: QqBotPushConfig;
  systemConfig: SystemConfig | null;
}
