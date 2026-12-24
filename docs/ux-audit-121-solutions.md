# Web 面板 UX 审计 121 项问题解决方案与实施计划

## 1. 目标与验收原则

- **目标**：完整解决 UX 审计清单中的全部 **121 项**用户使用方便性问题（编号严格对应审计清单 1–121），不漏项、不合并后丢项。
- **范围**：只改解决这 121 项所必需的前端（`web/src`）、后端契约（`core/src`）及测试文件；不顺手做无关重构。
- **质量底线**：
  - `pnpm -C web typecheck` 通过。
  - `pnpm -C web test` 全部通过（因行为改进而过时的契约测试同步更新为新的正确契约，不删除断言蒙混过关）。
  - 涉及 `core` 的改动通过 `pnpm -C core typecheck` 与相关 `core` 测试。
  - 每条验收以真实用户链路为准：加载/错误/空态可区分、可就地重试；误扣费/误覆盖有确认或保护；失败后草稿与勾选不丢；长任务有进度与结果核对。
- **共享工作区纪律（所有执行者必须遵守）**：
  - 只修改分配给自己的文件；**禁止**修改其他执行者负责的文件。
  - **禁止**运行带 `--fix` 的全局 lint；**禁止** `git checkout`/`git reset`/`git restore` 等回滚命令。
  - 新增测试写入以本批命名的独立文件（如 `web/tests/ux-w2-bag.test.mjs`）；除计划明确指定的既有测试文件外，不改其他既有测试文件；若因行为改进导致未分配给你的既有测试断言失败，记入交付报告由协调者统一处理。
  - 全量类型检查由协调者在每波结束后统一运行；自查可用只读命令 `pnpm -C web exec vue-tsc --noEmit -p tsconfig.app.json --incremental false`（他人并行编辑导致的其它文件报错忽略）。`core` 测试运行前注意其依赖 `core/dist`，由 `core` 专属负责人执行构建与测试。

---

## 2. 跨模块共享契约（第 1 波落地，后续波次直接复用）

1. **账号列表状态契约**（`web/src/stores/account.ts`，第 1 波）：
   - 保留现有 `loading` ref，新增并导出 `accountsError: Ref<string>`（开始/成功清空，`ok:false` 或异常写入可读中文错误）。
   - `fetchAccounts` 失败或返回无效数据时**保留**旧 `accounts` 与 `currentAccountId`；仅明确成功且列表确实为空时才清空 `currentAccountId`；仅在 `currentAccountId` 为空时自动选第一个账号，绝不因重连覆盖已选账号。
   - 空态统一三分支：`loading && !accounts.length` → 加载中；`accountsError && !accounts.length` → 显示错误与「重试」（调 `accountStore.fetchAccounts()`）；其余 `!accounts.length` 才显示「暂无账号」。侧边栏与设置页均按此实现。
2. **未保存草稿守卫契约**（`web/src/composables/useUnsavedEditGuard.ts`，第 1 波）：
   - 保持 `useUnsavedEditGuard(isDirty, options?)` 第一参数兼容（继续注册 `appUpdateStore` 编辑守卫）。
   - `options?: { guardRoute?: boolean, guardReload?: boolean }`：`guardRoute: true` 时用 `onBeforeRouteLeave` 在脏状态下 `window.confirm('当前有未保存的修改，离开将丢失这些修改。确定离开吗？')`，取消则返回 `false`；`guardReload: true` 时监听 `beforeunload` 并卸载时移除。
   - 显式开启者：`Settings.vue`（第 2 波，复用已有 `hasUnsavedSettings` 并补全表单覆盖）、`RanchStrategy.vue`（第 3 波）、`QQBotPushSettings.vue`（第 1 波，因组件随设置子页签条件渲染卸载，还需监听 `onBeforeUnmount` 或在父级切换保护；本批在组件内用脏标记 + 离开确认，并在组件卸载/外部 `v-if` 销毁前尽可能提示——具体做法：同时在 `Settings.vue` 切页签 watcher 检查各子表单暴露的脏状态成本较高，允许在 `QQBotPushSettings` 内部将草稿自动持久化到 `sessionStorage` 按账号隔离，重新进入自动恢复草稿并提示“已恢复上次未保存草稿”，彻底解决切页签丢稿！）。
3. **网络错误与提示反馈契约**（`web/src/api/index.ts`、`web/src/stores/toast.ts`，第 1 波）：
   - `getApiErrorMessage` 把 `Network Error` 映射为「网络连接失败，请检查网络后重试」，`timeout of ...ms exceeded`/`ECONNABORTED` 映射为「请求超时，服务器可能仍在处理，请稍后核对结果」。
   - 拦截器中**写操作（method !== 'get'）**在瞬时断网/超时时即使 `reconnecting` 为真也正常弹出错误 toast（不让用户只看到重连胶囊而不知道提交失败）；`skipErrorToast: true` 始终生效。
   - Toast 去重改进：`Toast` 增加 `count?: number`，同类型同文案 toast 在可见期间重复触发时不丢弃，而是 `count + 1` 并重置自动关闭计时；`ToastContainer.vue` 在 `count > 1` 时显示 `×N` 角标；去掉 2 秒静默期（或改为关闭后 500ms 内才合并），保证连续重试一定有可见反馈。
4. **版本更新刷新契约**（`web/src/stores/app-update.ts`、`web/src/components/PanelStatusBanner.vue`，第 1 波）：
   - 页面可见（`document.visibilityState === 'visible'`）时不静默自动 reload，改为显示「新版已就绪」提示条；后台隐藏且 `hasUnsavedEdits` 为 false 时维持原自动刷新策略。
   - 「新版已就绪，点击刷新」点击时若 `hasUnsavedEdits` 为 true 先 `window.confirm` 明确告知将丢失未保存修改。
5. **通用弹窗焦点与确认防重契约**（`ConfirmModal.vue`、`BaseModal.vue`、`BaseInput` 等，第 1 波）：
   - `ConfirmModal` 已有 `loading?: boolean` prop；所有业务方提交确认期间传 `:loading="..."`。`ConfirmModal` 组件内部对短时间重复 `confirm` 事件做防连点保护（如 `loading` 为真时按钮禁用且 `handleConfirm` 直接忽略）。
   - `BaseModal`、`ConfirmModal` 去掉 `:auto-focus="false"`（改 `true` 或聚焦主按钮），保证打开弹窗焦点进入弹窗内、回车可触发主按钮，关闭后焦点归还触发按钮（Naive UI 自带 focus 管理开启后生效，不破坏 `modal-a11y.test.mjs` 对自建弹层 composable 的测试）。

---

## 3. 121 项逐项解决方案（编号严格对应原清单）

### 1–12：路由、登录、全局网络与侧边栏

- **1（未知 URL 空白页）**：在 `web/src/router/index.ts` 末尾加 `{ path: '/:pathMatch(.*)*', redirect: '/' }`（或命名 `not-found` 重定向到概览 `/` 并 toast/提示已回到首页）。验收：访问任意乱码路径落到正常布局页而非空白。
- **2（登录后丢目标页 + 无初始凭证提示）**：路由守卫把目标完整路径写入 query：`{ name: 'login', query: { redirect: to.fullPath } }`（仅允许站内 `/` 开头路径防开放跳转）；`Login.vue` 登录成功优先跳 `redirect` 并回退 `/`（避免整页硬刷丢 SPA 状态，使用 `router.replace`；若因 token 存储原因需刷新则 `window.location.href = redirectPath`）。登录页加一段克制的首次使用提示：「首次部署默认账号 `admin`、密码 `admin`，登录后请尽快修改密码」，提供折叠/常显均可。
- **3（强制改密引导一闪而过、入口深）**：
  - 登录页部分（第 1 波）：改密成功后把强制改密标记写入 `localStorage.setItem('mustChangeAdminPassword', '1')`（或在 `data.mustChangePassword` 场景写入，改密成功后清除），显示「密码已更新，请尽快完成安全设置」并正常跳转；当用户在 `Settings.vue` 修改密码成功后由设置页清除该 key。
  - 设置页部分（第 2 波，`Settings.vue`）：`onMounted` 检测 `localStorage.getItem('mustChangeAdminPassword') === '1'` 时自动切到 `system` 页签、`nextTick` 滚动定位到「修改管理员密码」并高亮边框；平时系统页签内也把「修改管理员密码」移到更靠上或加目录锚点，不再藏在最底部。
- **4（密码复杂度提示与锁定倒计时不动）**：`Login.vue` 密码框提示改为「至少 6 位，且需包含字母和数字（或符号）中至少两类字符」（与后端 `auth-security.ts` 实际规则对齐，先读代码确认类别规则）。锁定剩余时间用本地 `setInterval` 每秒递减（基于 `lockUntil` 时间戳或剩余秒数），到 0 自动清除锁定提示并恢复按钮；重新提交登录时先清掉旧锁定文案再请求；分钟向上取整改为显示「X 分 Y 秒」或精确秒数避免多报。
- **5（动态 chunk 加载失败进度条卡死）**：`router/index.ts` 监听 `router.onError` 调用 `NProgress.done()`，并在 `onError` 中若是 chunk 加载失败（`Failed to fetch dynamically imported module` / `Loading chunk` 等）提示「页面资源加载失败，正在刷新重试」并允许 `router.replace` 重试一次（防死循环用 `sessionStorage` 标记）或显示错误页重试；`app-update.ts` 的 `onVitePreloadError` 在 `preventDefault()` 后触发 `checkUpdate(true)`，若版本未变或检查失败则弹出可点击的「刷新页面」恢复提示（复用 `PanelStatusBanner` 显示恢复按钮，不得静默吞掉）。
- **6（超时/抖动只看到重连胶囊）**：按第 2 节契约 3 修改 `api/index.ts` 错误消息与写操作 toast 抑制规则；`PanelStatusBanner` 重连胶囊文案更明确为「连接不稳定，正在重新连接…」（有后端失败 toast 配合）。
- **7（相同 toast 被吞）**：按第 2 节契约 3 修改 `stores/toast.ts` 与 `ToastContainer.vue`（`count` 累加 + 重置计时 + `×N` 角标），补 `web/tests/ux-w1-toast.test.mjs` 单测。
- **8（断网清空账号并自动切第 1 个账号）**：按第 2 节契约 1 修改 `stores/account.ts` 的 `fetchAccounts`。
- **9（加载/失败显示“暂无账号”）**：侧边栏部分（第 1 波 `Sidebar.vue`）与 `Settings.vue` 部分（第 2 波 `Settings.vue`）分别按契约 1 三分支改空态，提供「重试」按钮调 `fetchAccounts()`。
- **10（退出登录失败停在原页）**：`Sidebar.vue` `handleLogout` 包 `try/catch`：成功走原跳转；失败时用 `try { await userStore.logout() } catch {}` 明确策略——检查 `userStore.logout` 实现：若其在 `finally` 已清本地 token，则 catch 中本地已是登出态，应补 `await router.replace('/login')` 并 `toast.warning('已清除本地登录状态，请重新登录')`；若 token 未清则保留并 toast 报错。保证用户点击退出后一定到达 `/login` 或看到明确错误。
- **11（登录中/重登中误显示“未连接”）**：`Sidebar.vue` 状态映射为 `logging_in` → 琥珀色「登录中…」、`relogin_waiting` → 琥珀色「等待重登（Xs）」或「自动重登中」；这两态不显示「重新登录」按钮（或按钮改为「查看进度」且只打开只读状态弹窗，避免重复登录），仅 `stopped`/明确断线失败才显示「重新登录」。读 `Account.runtimeState` 字段（已在接口定义中存在）。
- **12（Token 复制失败让手动复制掩码）**：`Sidebar.vue` 复制失败时不再提示全选掩码复制；改为提供「显示完整 Token」开关（点击后临时展示明文并聚焦可选中文本，或直接在失败 toast/弹窗中给出只读明文输入框供手动选择复制），成功复制仍默认掩码保护。侧边栏「我的 Token」菜单项文案改为「我的访问令牌（Token）」或副标题提示用途（先看该页面对用户的用途，改成易懂名称如「面板访问令牌」）。

### 13–20：个人页签、未保存保护、首页与运行日志

- **13（个人/宠物页签不同步 URL）**：`web/src/views/Personal.vue` 与 `web/src/components/pet/PetPanelHost.vue` 监听 `route.query.tab` / `route.query.sub`（合法值变化时更新本地 `currentTab`），用户点击切换页签时用 `router.replace({ query: { ...route.query, tab/sub: 新值 } })` 写回 URL（保留其它 query 参数）。支持外部跳转 `/personal?tab=pet&sub=travel` 直接落到对应页签。
- **14（版本更新刷新丢草稿）**：按第 2 节契约 4 修改 `app-update.ts` 与 `PanelStatusBanner.vue`；同时 `useUnsavedEditGuard` 增加 `{ guardRoute, guardReload }` 供表单页接入。
- **15（标签点击不聚焦 + 弹窗焦点在背景）**：
  - `BaseInput.vue`、`BaseTextarea.vue`：`const uid = useId()`，生成 `inputId = computed(() => props.id || (attrs.id as string) || uid)`，label `:for="inputId"`，内部输入控件传对应 `id`（不再 `for=""`）；`BaseSelect.vue` label 加 `:for` 关联内部 select/按钮 id，或用包裹 `<label>` 保证点击聚焦。
  - `ConfirmModal.vue`、`BaseModal.vue`：开启 Naive UI `auto-focus`（或在 `onMounted`/watch show 时 `nextTick` 聚焦确认按钮/弹窗容器），`ConfirmModal` 支持非输入法组合状态下回车触发确认（复用 `use-modal-a11y` 思路，不破坏现有测试），并在 `loading` 时忽略重复 `confirm`。
  - 顺便修 `HourInput.vue`：空值/无效值点 +/- 以最近合法边界为基准（空值 `+1` 从 0 或从默认 8 起——统一从当前 hour 为 null 时基准 0 计算，或提示先输入，采用 `hour ?? 0` 基准使行为可预期），帮助文案在输入框下方显示为可见小字而非仅 `title`（保留紧凑）。
- **16（首页钻石 0 / 状态失败假离线）**：`stores/status.ts` `fetchDiamond` 开始时不清零已有 `diamondBalance`（仅首次未加载且为 null 时显示 `--`），失败记录 `diamondError`；`Dashboard.vue` 展示加载中骨架/`--`、错误时显示「钻石余额读取失败 · 重试」小提示，绝不把失败显示成 `0`；状态区绑定 `statusStore.error` 并显示错误横幅与「重新加载状态」按钮（调 `statusStore` 对应拉取方法）。
- **17（预估刷新固定 3.2s 无反馈）**：`Dashboard.vue` 预估刷新直接 `await` 真实的预估接口请求（去掉固定 3.2s 假等待），按钮用真实请求 loading，成功 toast「收益预估已更新」、失败 toast 具体错误。
- **18（清空日志无确认误删全部）**：`RunLogPanel.vue` 清空按钮加文字或移离搜索框并加确认弹窗（用 `ConfirmModal`），文案明确「将删除当前账号的全部服务端运行日志（包括未筛选部分），不可恢复」；确认请求设 `skipErrorToast: true` 由本地统一提示，失败时弹窗不自动关或提供重试，成功后重新拉取当前筛选日志。
- **19（日志筛选竞态/内容不符）**：`stores/status.ts` `fetchLogs` 增加请求序号与账号 id 校验，仅最新请求写 `logs.value`；失败时保留上次结果但设置 `logsError` 供页面展示「筛选结果加载失败（显示的是上次结果）· 重试」。`RunLogPanel.vue` 在立即触发筛选（下拉切换、清空、回车、切账号）时取消未执行的防抖 timer；本地 `allLogs` 过滤补齐 `keyword`、`module`/`event` 条件（与后端查询参数一致），使 10s 轮询即便写回全量也不会违反当前筛选胶囊；筛选激活时轮询带上当前筛选参数。
- **20（循环聚合吞异常改写成 x0/0 块地）**：把聚合纯逻辑抽到 `web/src/utils/log-cycle.ts`（`RunLogPanel.vue` 引入），`findCycle`/`mergeCycles` 只把 `meta.result` 为成功（`'ok'`/`'success'`/缺省且 `level !== 'warn'/'error'`）的日志视为可合并步骤；任一步骤为告警/异常（如 `purchase_uncertain`、result 非 ok）则不合并该块，原始日志按原时间顺序原样输出；所有中间非循环日志按时间戳顺序插回（不全部堆到最后）；正常合并时若正则解析不出数量则不硬造 `x0` 文案而保留原文。新增 `web/tests/ux-w1-log-cycle.test.mjs` 覆盖异常事件保留与顺序。

### 21–29：背包、图鉴与藏品

- **21（背包失败伪装空背包）**：`stores/bag.ts` `fetchBag` 增加 `bagError: ref<string>('')` 导出；开始加载不清空已有 `allItems`（首屏无数据除外），`ok:false` 或 catch 时写入可读错误并保留旧物品（除非换账号）。`BagPanel.vue` 增加 `bagError` 分支：有旧数据时顶部黄色错误条+「重试」，无数据时错误 EmptyState+「重新加载」，只有真正无错误且空数组才显示「这个分类暂无物品」。对 `AUTOMATION_LOCK_WAIT_TIMEOUT` 重试两次后仍失败同样进 `bagError`。
- **22（60 秒刷新整表 spinner 丢滚动）**：`stores/bag.ts` 或 `BagPanel.vue` 区分 `initialLoading`（`items` 为空时的首次加载）与后台刷新（保留现有列表与滚动容器，只在顶部刷新按钮上转圈）；外层 `v-if` 只在首次无数据时显示全屏加载态，滚动容器 `ref` 在刷新期间不卸载。
- **23（多处确认弹窗失败后关闭丢参数）**：分四处各自负责：
  - `BagPanel.vue`（第 2 波）：`handleConfirm` 只有业务 `res.ok === true` 才关闭 `confirmModal.show`，失败和 early return 保持打开并保留 `useCount`/勾选上下文（可内嵌显示错误文本）。
  - `CollectionsPanel.vue`（第 2 波）：`upgrade()` 仅 `ok` 时清 `upgradeConfirmation`，失败保留弹窗并显示错误。
  - `ranch-shared.ts`（第 3 波）：`execute` 失败（`status` 非成功或抛错/返回 null）保留 `pending.value` 确认框，允许原地重试或手动取消；报价过期时提示需重新报价。
  - `CloseFriendPanel.vue`（第 2 波）：拒绝/解除/建立关系/称谓保存在 `runAction` 失败时不关确认框、不清输入，成功才关；`ConfirmModal` 传 `:loading` 防重复提交。
- **24（背包弹窗跨账号风险 + 切分类丢勾选）**：`BagPanel.vue` 监听 `currentAccountId` 变化时关闭并重置 `confirmModal`、`placement`、`viewModal`（或弹窗打开时锁定其 `accountId` 并在提交前核对 `item` 归属当前账号，不一致拒绝提交并提示——采用切账号立即关闭所有操作弹窗并 toast 提示，最简单可靠）；切换分类若 `batchMode` 有已勾选物品，弹确认「切换分类将清空已勾选的 N 件物品，确定切换？」（或保留跨分类勾选不退出 `batchMode`——采用保留勾选或确认清空，优先保留勾选不清空：`batchSelected` 按 uid 存全量即可跨分类保留，若实现复杂则用确认弹窗）。本批实现：切分类不再静默清勾选，改为确认后清空或保留已选计数提示。
- **25（投放弹窗竞态）**：`BagPanel.vue` `openPlacementModal` 增加本地 `placementRequestSeq` 与 `item.uid/id` 快照；每次 `await` 后校验序号未变、当前 `placement.value.show` 且 `placement.value.item` 仍是同一物品，否则直接 return 不写状态；加载中 `ConfirmModal` 的 `:loading` 绑 `placement.loading || placement.submitting`（不可中途关闭产生孤儿响应），同时 `openPlacementModal` 开头用 `Promise.allSettled` 防单个 reject 导致 loading 永卡。
- **26（图鉴领奖快照 null 空白死路）**：`IllustratedPanel.vue` 领奖后若 `result.snapshot` 非空写入 `data.value`，否则不清空旧数据（先保留旧 `data.value`）并立即 `await refresh()` 拉最新快照；若 `refresh()` 失败，保留旧页面数据并显示常驻可点击的错误条「领奖已成功，但最新进度拉取失败：[重试刷新]」；模板兜底分支保证任何状态都有「刷新」按钮。不要先 `reset()` 清掉 `data.value`。
- **27（图鉴批量买种子总价难找/无进度不可取消）**：`IllustratedPanel.vue` 把「预计总价 / 共 N 件 / 预计总支出」放到固定底栏（footer）按钮上方或按钮文案内（如 `确认购买（共 X 金币）`），列表内总价保留但非唯一入口；购买循环改为支持 `onProgress` 回调更新 `purchaseProgress = { done, total, currentName }` 在底栏展示「正在购买 3/12：xxx」与进度条；底栏在批量购买中把「取消购买」按钮开放出来（设置取消标志/调用已有 `purchaseRevision` 取消回调中断后续请求），允许中途停止已排队项，并在结束后汇总「成功 a 件，失败 b 件，已取消 c 件」。同步更新 `utils/illustrated-purchase.ts` 进度/取消参数并保持 `illustrated-purchase.test.mjs` 通过（如需扩展回调测试则更新该测试）。
- **28（已收藏显示限购矛盾/点不开）**：`IllustratedPanel.vue` `cropMeta` 优先判断已收藏/已拥有：已收藏卡片主状态显示「已收藏」，限购/等级信息降级为次要获取提示而非主状态标题；未解锁但不可直接购买的卡片设为可点开详情（`BookTile` `:interactive="true"` 或单独信息按钮），详情/弹窗内展示完整获取途径（「其他途径获取：解锁卡/活动」等），没有详情时也提供清晰获取说明；顺手给 `BookOverview` 操作区加 `flex-wrap` 与合理最小宽度，避免窄屏 4–5 个按钮挤压溢出（保留原有 class 钩子以过源码断言测试）。
- **29（藏品升星材料缺口/canUpgrade 不一致）**：
  - 后端（第 1 波 `core` 负责人）：`core/src/services/collections.ts` 计算 `canUpgrade` 时与执行前校验一致——检查 `nextStarCosts` 全部材料可用余额（`total - locked`）均满足；同时给 `nextStarCosts` 每项补充 `owned`（背包持有字符串）与 `available`（可用余额字符串）字段，或单独导出 `materialState`（第 1 波负责人在报告中明确字段名，第 2 波前端直接使用）。
  - 前端（第 2 波）：`CollectionsPanel.vue` 每个材料显示「需求 X / 可用 Y」，不足标红显示缺口；按钮 `:disabled` 结合最新 `canUpgrade` 并把不可用原因同时以可见小字展示（不只靠 `title`）；升级失败弹窗不关（见 23），错误内联展示在弹窗内。

### 30–37：系统设置主页面

- **30（系统设置初始默认表单后被覆盖/失败可保存默认值）**：`Settings.vue` `systemConfigLoading` 初值改为 `true`（有 `systemConfigLoaded` 标志则按「未成功加载过则 loading」控制表单禁用）；`onMounted` 中先并行/优先发起 `loadSystemConfig()`，并让 `loadStrategyData()` 包独立 `try/catch` 保证其失败不会阻断系统配置加载；`loadSystemConfig` 对 `!data.ok` 也抛错处理，失败时设置 `systemConfigError` 并禁用保存按钮、显示「系统配置加载失败，重试」按钮，绝不给默认可保存表单。
- **31（设置失败让切号/刷新丢草稿）**：`Settings.vue` 设置读取失败提示改为内联错误卡片 + 「重新加载当前账号设置」按钮（只重载失败部分，不影响其它已修改表单或明确提示仅重载本表单）；接入 `useUnsavedEditGuard(hasUnsavedSettings, { guardRoute: true, guardReload: true })`，切账号 watcher 若 `hasUnsavedSettings` 为真先确认「当前账号有未保存设置，切换将丢失，确定切换？」（取消则恢复/不切换——注意 `currentAccountId` 是 store 全局值，采用在切换前确认或在切账号后保留草稿缓存：简单可靠做法为保存切换前草稿到按账号 Map，切回时恢复，或在 `watch` 里发现脏草稿时 `window.confirm` 提示草稿将被重置，取消时无法回滚 store 故用草稿 Map 缓存恢复更稳；实现按账号草稿缓存 Map，切回自动恢复未保存草稿并提示）。
- **32（重置按钮无确认立即重置）**：「重置」点击先弹 `ConfirmModal` 二次确认（说明将恢复后端默认运行环境配置并放弃当前未保存修改），确认后才调后端 reset；与「保存运行环境」拆分开 loading 状态（`systemConfigResetting` 与 `systemConfigSaving` 分离）。
- **33（保存自动化即自动买化肥）**：在自动化保存按钮旁或确认弹窗中明确提示「保存后若开启自动补肥，将立即检查并购买化肥扣款」；若本次保存涉及化肥自动购买开关/阈值开启，保存前弹确认说明会立即执行购买检查；购买检查放到保存成功提示之后用独立区块展示「化肥自动购买结果：…」（成功与失败分开显示，失败除 toast 外也在结果区常驻显示，不再只 `console.error` 或被“已自动购买”覆盖保存提示——两条消息用不同区域/不同 key 展示）。
- **34（保存到所有账号覆盖草稿/漏字段/无进度）**：
  - `Settings.vue`：点「保存到所有账号」先弹确认弹窗，列出将覆盖的账号数与说明「会把当前策略/自动化表单中的设置应用到全部 N 个账号」，勾选确认后执行。
  - `bulk-account-settings.mjs`：补全好友间隔 `friendMin/friendMax`（先读后端设置结构确认字段名）以及其它同表单已展示给用户的批量项，使复制内容与实际展示一致；字段不匹配错误转换为友好中文字段名映射表，不暴露 `automation.xxx` 原始键；增加 `onProgress(current, total, accountName)` 回调与 `shouldCancel()` 支持，UI 展示「正在保存 2/5：账号名」进度、可取消后续账号，循环期间禁用所有表单输入与单个保存按钮，汇总明确列出成功、失败（含服务端已保存但回读不一致的单独标注）账号名单。同步更新 `bulk-account-settings.test.mjs` 覆盖新增字段复制。
- **35（账号卡冒泡切账号 + 启停状态误导）**：`Settings.vue` 账号卡内启动/停止/编辑/设置/删除等所有按钮点击加 `@click.stop`（或处理函数首参 `event?.stopPropagation()`）；齿轮「设置」跳转改为 `{ path: '/settings', query: { tab: 'account' } }`（若本意打开该账号特定设置弹窗则调原弹窗函数并保证页签同步，先读 `openSettings` 原意图修正 query 使落到对应页签），避免无 query 时停在旧页签或从 `/ranch/settings` 串空间；启停按钮加 `:loading="togglingIds.has(acc.id)"`，在 `logging_in`/`stopping`/`relogin_waiting` 状态显示「登录中…/停止中…」并禁用重复点击（不再显示可点的「停止」却静默 return）。
- **36（清理已停止账号失败静默报成功）**：`confirmClearStopped` 收集 `results` 成功与失败明细；全部成功才用 success toast，部分成功用 warning toast 明确「成功清理 X 个，失败 Y 个（失败账号名/原因）」并保留失败项在列表中供重试。
- **37（种子假加载中/背包种子失败无重试）**：`Settings.vue` 增加 `seedOptionsError`、`bagSeedsError` ref；失败时**不**设置 `seedOptionsLoadedAccountId`/`bagSeedsLoadedAccountId`（或记录已尝试账号但在 reconnect 时不因已标记而跳过），失败文案旁给「重试」按钮；离线/失败时预览下拉禁用但显示「种子数据未加载，点击重试」而不是假「加载中…」；切账号 watcher 重置 `bagSeedsLoading`（并用请求序号保证旧账号迟到响应不写回新账号），确保 loading 不会永转。

### 38–44：配置管理、黑名单策略、账本与节令日历

- **38（配置管理空态混淆/无重置筛选按钮）**：`ConfigManage.vue` 为 `seeds/fruits/items` 各自增加 `loadError` 状态（接口 `ok:false` 与 catch 都写入），失败显示「加载失败 · 重试」而非「暂无xx数据」；`loading` 按 tab 分开或用当前 tab 对应 loading 标志，切页签不闪旧空态；空态文案区分「全部数据为空」与「筛选后无匹配（含当前季节/稀有度条件名）」，并在筛选空态旁放可见的「重置筛选」按钮调已有 `resetFilters`。
- **39（配置黑名单按钮只加不减/不同步 store/确认竞态）**：`ConfigManage.vue` 读取 `plantBlacklistStore`（必要时在 `stores/plant-blacklist.ts` 引入，保持与 `Analytics.vue` 同一 store 实例）判断每行是否已在黑名单：已加入的行按钮显示「移出黑名单」并执行移除（带确认），未加入显示「加入黑名单」；操作成功后调用 store 的 `fetchBlacklist`/本地同步使 `Analytics.vue` 黑名单 tab 和角标立即一致。给 `ConfirmModal` 传 `:loading="confirmSubmitting"`，`executeConfirm` 用 `try/catch/finally` 并在 finally 里仅当仍是当前确认任务时才关闭（加确认序号防关闭新弹窗），双击被 `loading` 拦截。
- **40（统计黑名单全加/清空无确认、数量虚报）**：`Analytics.vue` 「全部加入黑名单」先确认，文案写明「将把当前搜索/筛选出的 N 个作物加入黑名单」（若只加当前筛选结果更合理；若保持全量种子需在确认文案明确是全部 M 个种子而非筛选子集——采用作用于**当前筛选后的可见列表**并在确认框写明数量与范围），toast 报告实际新增去重后的数量（已在黑名单的跳过并说明）；「清空黑名单」弹确认框且成功后用 toast 确认，提供撤销（toast 内或按钮 5 秒内「撤销清空」恢复刚清掉的 ids，或直接重拉后提供确认即可——实现确认弹窗 + 本地备份一键恢复按钮最佳）；黑名单列表显式处理 `plantBlacklistStore.loading`/error 分支（加载中显示加载、失败显示重试，不闪「暂无黑名单蔬菜」）。
- **41（策略回退误标/bag_smart 假空态）**：`Analytics.vue` `currentStrategy` 仅在设置成功加载后才取用户策略，加载中/失败时显示「策略读取中…/策略读取失败（点击重试）」而不是「当前策略 · 最大经验/时」；模板对 `bag_smart` 特判显示背包优先策略说明（如「背包优先：按背包已有种子智能匹配，无可种植作物或背包种子不可用」），不笼统显示「暂无可种植作物」。
- **42（小数字显示 0万）**：`CareerHarvestSteal.vue` `formatWan` 对 `count < 10000` 直接显示原整数（如 `1`、`49`、`9,999`），`>= 10000` 才用万单位（保留 2 位小数去尾零）。
- **43（账本混币加总无警告/刷新闪空态）**：`OperationLedger.vue` `currencyCategories` 按 `currency + reason` 分组（或每条显示对应币种单位与名称），标题标注币种单位，绝不把不同币种加成一个数；刷新时保留旧列表数据并在按钮上转圈（列表不闪空图），失败时显示内联错误卡片 + 「重新加载」按钮；摘要卡注明是否受当前 `currencyFilter` 影响，列表 200 条限制在表头注明「最近 200 条明细」。
- **44（节令答错看不到正确答案/失败清日历/时间夸大）**：`SolarCalendar.vue` 答题返回后**不**立即关弹窗（保留 `questionId` 打开，利用服务端返回更新后 `question` 里的 `wrongOptions`/`answerIndex` 展示正确答案或错误原因——先查 `result.calendar` 与后端 answer 返回结构；若后端只在已答错标记里回传，则把答题结果（correct、正确答案文字、奖励）内嵌显示在问答弹窗底部，由用户点「知道了」关闭，并只在答对或已领奖时 toast 成功，答错用普通 `toast.info/warning` 或内嵌提示「回答错误，明日再来」，不再弹绿色成功 toast）；action 失败时保留原 `data.value` 日历数据，弹窗保留或页面顶部显示内联错误横幅+「重新加载」按钮，不再 `data.value = null`；`data.value` 存在时若接口报错以顶部横幅提示，不叠加整块错误卡；`distance()` 改用双单位或四舍五入合理精度（如 `61 分钟` → 「1 小时 1 分」或「约 1 小时」，不再 61 分钟说成 2 小时）。保持 `solar-calendar-events.test.mjs` 通过。

### 45–51：商城、支付与装饰

- **45（购买弹窗逐字 clamp 跳数/还可购买混余额/错误被遮）**：`PurchaseDialog.vue` 输入过程不立即把超范围值改写成 1 或 max（内部保存 `rawInput` 字符串，失焦或点确认时才夹取/校验；清空时允许空串输入，确认时提示或按最小值处理）；「还可购买 X」拆成两个清晰标签：「限购剩余 L 件」「当前余额最多可买 B 件」，不要合并成一个易混的 `maxCount` 文案；`MallCatalogPanel.vue` 购买失败时除了 5s toast，把错误同时写到弹窗内错误提示区（传 `error` prop 给弹窗内联展示）而不只放在弹窗背后的列表 banner 上。
- **46（禁用原因仅悬停/死胡同按钮/活动限定混入/货币无名称）**：`MallCatalogPanel.vue` 在商品卡按钮下方以可见小字显示不可购买原因（balance/条件映射中文文案），不只靠 `title`；「广告领取」「需先分享」按钮点击给出明确动作反馈（支持调广告接口则接入，不支持则显示说明弹窗「请在游戏内观看广告/分享后领取」并提供「知道了」，不再是点了没反应的死按钮）；「活动限定」筛选只保留真正活动限定字段（检查商品 `isLimited`/活动标签字段，把普通 `isDiscounted` 拆到「折扣中」筛选项或仅勾选活动限定标记）；`CommerceShopBar.vue` 货币胶囊在图标旁显示货币名称（如 `金豆 1,200`）而不仅数字。
- **47（珍稀商店默认 max/不夹取/请求中可关窗/单价旁总价）**：`RareShopPanel.vue` 购买弹窗打开时默认数量设为 `1`（而非 `maxCount`）；提交前把输入夹取到 `[1, maxCount]` 整数并校验余额，输入超限时在弹窗内提示；弹窗所有关闭途径（X、取消、遮罩、Esc）在 `purchasePending` 期间全部禁用（`closable`/`maskClosable`/`closeOnEsc` 绑定 `!purchasePending`），请求完成后成功才关窗 toast、失败保持弹窗并内联显示错误；卡片上把「每份 ×1」和剩余额度总价分开标注（如「单价 X」+「全部剩余 N 份共 Y」），不并列误导。
- **48（看广告刷新无确认且假看完）**：「看广告刷新」点击先弹确认框，明确告知「将消耗本周期 1 次刷新机会并替换当前未购买商品，且需在 30 秒内完成广告校验」；确认后若平台支持真实广告回调则走真实流程，若后端只是直接刷新接口，则成功文案改为诚实描述（如「已完成刷新条件，商品已更新」，不写「已看完广告」）；当 `adSupported` 为 false 时空态文案不再引导点击「看广告刷新」，改为说明「当前平台不支持广告刷新，请等待自然刷新或手动刷新商品」。
- **49（神秘商人离开后可买/余额 `--`）**：`MysteryShopPanel.vue` `canPurchase` 同时检查未过期（`remaining > 0` / 服务端有效期）且 `price.balance !== null`（或价格免费/余额无关），商人离开倒计时归零时卡片按钮立即禁用并显示「商人已离开，暂不可兑换」；支付确认弹窗在余额未知时禁用提交或明确提示余额未确认，不再显示「支付后余额 `--`」可确认态；自定义弹窗接入 `useModalA11y`（Esc、焦点归还）。
- **50（装饰/宠物商城共享 error 抹掉列表 + slotType:0 必败）**：`stores/commerce.ts` 区分「面板初始加载失败 `loadError`」与「单次操作失败 `actionError`」；装饰装备/购买失败只设 `actionError`（toast + 面板内顶部可关闭错误横幅，保留列表和重试），不再触发整块 `v-else-if="error"` 加载失败 EmptyState；`DecorPanel.vue` 和 `PetShopPanel.vue` 改用对应错误展示并保留「刷新列表」重试按钮。`equipActivity` 的 `slotType` 从后端/skin 配置读取正确的槽位值（先读 `core` 的 `skin-shop.ts` 与装饰列表接口确认活动装饰对应 slot_type 或后端是否接受特定 slot_type，传入真实非零槽位，确保不再触发 `缺少 skin_id 或 slot_type`）；槽位名称 3/4/5 若重复「装饰」则从配置取各自槽位名区分。
- **51（宠物时装 999/limitRemaining=0 当 999）**：`PetShopPanel.vue` `openBuy` 传入 `singleOnly: true`（或该商品 `limit` 限制单件标志）使时装只能买 1 件；修正通用 `purchaseMaxCount`/`ShopBuyDialog.vue`（找到计算上限的纯函数并修）：`limitRemaining === 0` 时上限为 `0`（不可购买），只有 `limitRemaining == null`（不限购）时才不以此项限数，且上限始终受余额可负担数量约束（与已有 `purchaseMaxCount` 测试一致并更新错误分支测试）。

### 52–59：推送、保活、口令、回滚、资源同步与空间切换

- **52（清空推送渠道无确认 + QQ 机器人主按钮启停不一致）**：`PushChannelsManager.vue` `handleClearChannel` 先弹确认「清空将删除已保存凭证并停用该渠道，确定清空？」，确认后再保存空值；QQ 机器人推送行主按钮改为和其它渠道一致的「配置/编辑」打开配置编辑器，启停开关移到行内独立 switch（保留启停能力但不占主编辑入口）。
- **53（保活弹窗取消不回滚值）**：`AccountKeepAliveCard.vue` 弹窗打开时把 `config.offlineDelaySeconds` 复制到本地 `draftDelay` 双向绑定草稿，只有点「保存/确定」才写回 `config.offlineDelaySeconds`（或随保存接口提交），取消/遮罩/Esc 关闭直接丢弃草稿不影响卡片值；自定义弹窗接入 Esc 关闭与焦点管理。
- **54（推送测试测旧配置）**：`QQBotPushSettings.vue` 与 `SmtpSettings.vue`：点击「测试」时若本地草稿与已保存配置不一致（或有未保存修改），先提示「测试将使用服务端已保存的配置，当前未保存修改不会生效」，提供「先保存并测试」（保存成功后再发测试请求）和「仅测已保存配置」两个明确按钮/路径；若后端测试接口支持传当前草稿则直接带草稿参数测试（先查后端 test 路由，支持则直接测草稿最直观）。
- **55（QQ 抓包无持续状态 + 覆盖/丢草稿）**：`QQBotPushSettings.vue` 抓包开始后维持本地 `capturePolling`/`captureSession` 状态（循环轮询抓包结果或倒计时窗口，展示常驻状态条「正在监听扫码… 已等待 Xs [取消监听]」，超时自动停止）；`syncLocalFromStore()` 只在用户未编辑脏字段时同步，或在覆盖前用 `window.confirm` 确认「服务器返回了新配置，是否放弃本地未保存修改？」（默认合并保留用户正在编辑的字段）；本地草稿按账号缓存到 `sessionStorage`，组件因设置切页签卸载后重新进入时自动恢复未保存草稿并显示「已恢复未保存的草稿」横幅（附「放弃草稿」按钮）。使用 `useUnsavedEditGuard` 保护路由离开。
- **56（推送记录失败假空 + 纯文本卡空白）**：`stores/qqBotPush.ts` `fetchDetails` 失败时设 `detailsError` 并保留上次记录，返回空数组仅限成功且无记录；UI 显示错误+重试而非「暂无推送记录/队列为空」。`PushMessageCard.vue` 解析正文兼容无 `- ` 列表的纯文本（没有列表行时把全部非标题文本作为正文行展示），标题与正文都能正常显示。
- **57（口令兑换默认全选在线 + 超时双 toast 残留旧结果）**：`GiftCodeRedeemPanel.vue` 默认选中当前账号（或默认不勾选让用户主动选，界面文案明确「请选择要兑换的账号」——选默认当前账号且账号列表 checkbox 清晰可改最友好）；兑换请求传 `timeout: 60000` 与 `skipErrorToast: true`，失败只弹一次本地错误；发起新兑换时清空旧的 `latestResult`（或把旧结果标注「上一次兑换结果」移开），`actionError` 区域清晰独立显示。
- **58（回滚失败关窗无提示 + 资源同步假空白/轮询冻结/错误被压）**：`ReleaseRollbackPanel.vue` 回滚/删除确认弹窗加 `:loading="actionLoading"`，失败时保持确认弹窗打开并在弹窗内显示错误（同时弹 toast），成功才关闭；`actionError` 除底部列表外也在弹窗内联展示。`GameResourceSyncPanel.vue` 增加首屏失败独立分支（`!loading && !status && actionError` 时显示错误卡片+「重试加载」按钮）；轮询函数改为无论本次 GET 成功或失败都在 `finally` 里按延迟重新排下一次（设置最大连续失败次数如 5 次后才暂停并提示「进度刷新中断，点击恢复」及手动「立即刷新」按钮），保证单次网络抖动不冻结进度；重置确认弹窗加 `:loading` 并在弹窗内显示 `actionError`，失败不关窗。
- **59（空间切换禁用原因/跳转失败静默/落概览丢上下文）**：`GameSpaceSwitch.vue` `:title` 在禁用时显示真实原因（如「正在执行牧场操作，请稍候切换」），同时按钮旁或下方加可见禁用说明小字；`router.push` 失败 catch 后显示 toast「页面切换失败，请重试」并立即恢复按钮/动画状态（不吞错）；从 `/analytics`、`/solar-calendar`、`/ranch-strategy` 等页面切空间时若目标空间无同名页，切换前弹确认或 toast 明确告知将前往目标空间概览（或尽量映射到目标空间对应页，如策略页 `/ranch/settings` 对应农场 `/settings?tab=strategy`），让用户清楚落点变化。

### 60–65：宠物、藏品与旅行反馈

- **60（宠物喂食全行转圈/刷新失败无提示/激活无确认）**：`PetPanel.vue` 本地增加 `usingFoodItemId`（具体正在喂的食物 id）替代/细化全行共用 `usingFood`：只有当前点击那行的按钮 `:loading` 为 true，其它行仅 `:disabled`；手动刷新失败时即使 `snapshot` 存在也在快照上方显示可关闭的错误横幅「宠物数据刷新失败：…（当前显示上次数据）[重试]」；「激活」按钮在 `pet.activatable` 时点击先弹确认框说明「将消耗背包中的 1 张【宠物名】宠物卡来激活该宠物」，确认后再调 `activateDog`；食物/激活说明性文案在卡片上以可见小字展示（不只靠 `title`）。
- **61（旅行选点失败清同行 + 藏品操作静默失败）**：`PetTravelPanel.vue` `place()` 仅在 `travelStore.place(...)` 返回真值/成功结果时清空 `companion` 并提示成功，失败保留已选同行伙伴并显示 `travelStore.error` 错误提示；`upgradeCollection` 与 `displayCollection` 检查 `await collectionsStore.operate(...)` 的返回值（为 `null`/`false` 或 `.ok === false` 视为失败），失败时用 `toastStore.error(res?.error || '藏品操作失败，请重试')` 并在面板内联显示，成功后才 toast 成功。注意不修改 `stores/collections.ts`（该文件归另一批）。
- **62（旅行写操作先 toast 后重读失败仍成功）**：`stores/travel.ts` `mutate` 改为先执行写请求，随后 `const reloaded = await loadSection()`（或对应重读回调），只有重读成功才 toast 成功；若写成功但重读失败，改为 `toast.warning('操作已提交，但最新状态刷新失败，请点击刷新核对')` 并触发 `error.value`/面板刷新提示，绝不返回假“一切正常”；同时检查 `mutate` 的返回值语义供调用方区分。
- **63（川蜀入口吞掉旅行/地图/纪念且无迁移指引）**：`ChuanShuActivityPage.vue` 在战令页顶部增加清晰的「川蜀纪行功能导航」卡片组：四个可点击入口「战令（当前页）」「宠物旅行」「同游地图」「明信片纪念」，并在醒目位置文字说明「宠物旅行已升级为长期玩法，位于 个人 → 宠物 → 旅行」。点击后三项用 `router.push({ path: '/personal', query: { tab: 'pet', sub: 'travel', travelTab: 'trip' | 'map' | 'memory' } })` 直达对应子页；`PetTravelPanel.vue` 把自身当前子 tab 与 `route.query.travelTab` 同步（watch query + 切换时 `router.replace` 保留其它 query），保证深链直达旅行/地图/纪念（先读 `PetTravelPanel` 的子 tab key 映射到 `trip/map/memory` 语义）。
- **64（战令失败显示 0 积分假页）**：`stores/travel.ts` `loadPass` catch 时设置 `error.value = getApiErrorMessage(err, '战令数据加载失败')`（不再静默只 return false），加载开始清空旧 `error`；`ChuanShuActivityPage.vue` 模板分支改为：`passLoading && !pass` 加载中 → `!pass` 时无论 `error` 是否有值都显示错误说明（`error || '暂未获取到战令数据'`）+「重试」按钮（绝不进入 `<main v-else>` 渲染空战令）→ 只有 `pass` 非空才渲染 `<ChuanshuPassTab>`。
- **65（战令免费/进阶两栏同奖励无解锁指引）**：第 1 波 `core` 负责人先核查 `core/src/services/activity-center/travel.ts` `getTravelPass` 的原始协议字段：
  - 若原始协议有独立的免费奖励与进阶奖励字段，则第 1 波在后端 DTO 中分别输出（并在报告中给出字段名），前端 `stores/travel.ts` 类型与 `ChuanshuPassTab.vue` 分栏渲染真实免费/进阶奖励。
  - 若协议只有单一 `rewards` 数组，则 `ChuanshuPassTab.vue` 不再画两个内容完全一样的「免费」「进阶」栏，改为**单栏奖励展示**（每档一张奖励卡，明确标注「解锁进阶后按档位领取」或当前档可领状态），底部显示进阶解锁成本，并加醒目提示：「进阶解锁需在游戏内的川蜀纪行活动中完成（本面板不提供进阶购买入口）」，页首提示文案同步改准确，不再误导两栏不同奖励。

### 66–69：活动中心全局与目录

- **66（全局 watcher 吞内联错误 + 非成功 notice 标成功）**：`ActivityCenter.vue` 全局 `watch([notice, actionError])` 不再立即调用 `clearActionMessages()` 抹掉详情页内联横幅（改为不清除内联状态，让页面内联错误常驻并可手动关闭；或延迟清理但页面内联不再依赖被清掉的字段——采用保留 store `actionError` 直到下次操作/手动 `clearActionMessages`，toast 正常弹，全局去重靠 toast store 自身 count 机制）；toast 类型根据真实结果区分：只有明确成功动作（如领取/购买成功）才 `notification.success`，`notice` 中含「请稍后再试/正在执行/请刷新核对」等非成功提示时用 `notification.info` 或 `notification.warning`，标题改为「提示」而非「操作成功」（可在 store 动作中新增 `lastActionSuccess` 或按动作名白名单判断，避免误把中性 notice 当成功）。各详情页内联横幅加关闭按钮或保留重试入口。
- **67（活动详情/子页签不进路由丢现场 + 以薯到期强退清表单）**：`ActivityCenter.vue` 把 `selectedActivity` 与路由 query 同步（如 `?activity=<id>&entryTab=<tab>`）：点卡片 `router.push({ query: { ...route.query, activity: id } })` 进入详情，页内返回按钮 `goBack` 用 `router.back()` 或 `router.replace` 回目录（无历史时 replace 清掉 activity query）；watch `route.query.activity` 使浏览器前进/后退在「目录 ↔ 详情」之间切换而不离开活动中心。子页签状态同步 query（如 `entryTab`）或保留在已挂载组件内（已选详情组件不随无关 query 变化卸载）；天气页里 `selectedFriendGid` 同步到 query（如 `friendGid`）或按账号存 `sessionStorage`，从 `/personal` 用道具返回时自动恢复所选天气好友与输入。以薯 `selectedYishuAvailable` 变 false 时**不再**强制 `goBack()`，改为停留在详情页并显示常驻提示「今日交易窗口已结束/活动已结束，出售功能暂不可用（你未提交的输入已保留）」，由用户自己决定何时返回。
- **68（目录已有列表刷新失败无反馈）**：`ActivityDirectoryPage.vue` 在已有卡片列表上方增加内联错误横幅（`v-if="error && hasActivities"`），显示「活动列表刷新失败：{{ error }}（当前显示上次结果）[重试]」；同时 store 目录刷新失败时仍可 toast（或页面本地 toast），保证手动点刷新一定有明确结果反馈。
- **69（目录状态文案与规则入口误导）**：`ActivityDirectoryPage.vue`：
  - 区分「进行中」（`status === 'active'`）与「即将开始」（`upcoming`）：标题与计数只统计真正进行中的活动，未开始活动单独分组「即将开始」或标「未开始 · X月X日 HH:mm 开启」。
  - 时间格式化在非当天/当天都带上 `HH:mm`（`dateFormatter` 加 hour/minute），未开始卡片明确显示「预计 X月X日 HH:mm 开启」。
  - 以薯换福交易窗口未开时 footer 文案改为「每日交易时段未开放（以活动规则为准）」而不是「等待活动适配」。
  - 常驻 `standing-chip` 的可交互判断改为 `activityCanOpen(activity) || activityHasRules(activity)`，有规则的常驻条目也渲染为可点按钮，点击打开规则说明（复用普通卡片的规则弹窗/展示逻辑）。

### 70–75：活动失败状态保留与以薯换福/萌宠日记

- **70（多活动操作/日志失败清空整页状态）**：
  - `ShareRewardActivity.vue`、`AutumnActivityPage.vue`：catch 中不再 `state.value = null`（保留旧 `state` 并在页面顶部显示内联错误横幅「操作失败：…（当前为上次读取的数据）[重试]」+ toast）；`switchLogTab` 在日志加载失败时恢复原 `logTab` 或保留旧 `records` 并显示日志区错误，不留下永远空白的日志区。
  - `MilkTeaPage.vue`：action 失败时不关闭已打开的确认框（或保留用户勾选上下文）、不把 `mainState/panelState` 置 null，错误在弹窗内或页面内联常驻展示；`panelState` 仅在无旧数据时才允许为 null 走空态。
  - `InviteGiftsPage.vue`：兑换提交前先保存 `expected` 快照与当前 `state.value`，**不要**在请求前 `selected.value = ''`、`state.value = null`；成功后再清 `selected` 并更新 `state`，失败保留原商品列表、余额与选中项，并在确认区原地显示错误+「重试」按钮。
- **71（以薯查行情与出售目标不一致/留空全卖无确认）**：`YishuHuanfuActivityPanel.vue` 统一目标：查询某 `manualGid` 行情成功后，提供显眼的「将出售目标设为该铺子（GID）」主按钮，或更直接地让「出售蜜薯」默认使用当前已确认的目标并在按钮旁大字显示当前出售对象名称/GID；手动输入框输入新 GID 时给出提示「尚未设为出售目标」；为避免两套输入歧义，合并为一个目标输入（好友下拉与手填 GID 双向同步：选下拉更新 `targetGid`，手填查询确认后写入 `targetGid`，`manualGid` 仅作搜索辅助且查询按钮旁明确标注「仅查价」）。出售数量留空时不再静默全卖：点击「卖出蜜薯」若数量为留空则弹确认「未填数量将卖出背包全部蜜薯（共 X 个），确定全部出售？」，填了具体数量且非默认也建议对大额/全部售卖加确认弹窗（统一加确认弹窗最稳妥，写明目标铺主与数量）。
- **72（以薯全局 exchangeCount 共用/只显单价/只按单价校验）**：`exchangeCount` 改为按商品各自维护数量（如 `exchangeCounts: Record<number, string>`，每个商品卡片有自己的数量步进/输入框，默认 1）；每张卡片同时显示「单价 X 福气币」和「本次共需 Y 福气币（已选 N 份）」；按钮禁用与点击前校验改为 `luckCoin >= unitPrice * count`（用 BigInt 或大整数安全计算防精度溢出），余额不足时在按钮旁直接显示「福气币不足，还差 Z」；点击兑换弹确认框显示商品名、份数与总消耗。
- **73（以薯 needsRefresh 不提示 + 重读失败假成功）**：`YishuHuanfuActivityPanel.vue` 读取 `store.needsRefresh`：为 true 时在页面顶部显示醒目警告横幅「上一次操作结果未确认，为避免重复扣币/重复出售，请先刷新核对最新余额与额度 [立即刷新]」，刷新成功后清除 `needsRefresh`（store 成功 `load` 时清 `needsRefresh`）；在 `needsRefresh` 为 true 期间禁用出售与兑换按钮。`stores/yishuhuanfu.ts` `operate` 改为 `const ok = await load(targetId, true); return ok !== false`（检查 `load` 的返回契约，重读失败时返回 `false` 并设置提示信息，使面板只在快照确认更新后才弹成功 toast；若重读失败提示「请求已提交，但余额/额度刷新失败，请先刷新核对」而非「出售成功」）。
- **74（以薯后台 busy 按钮可点静默无效）**：所有出售、兑换、领种子、分享、导入密钥等按钮的 `:disabled` 统一纳入 `busy`（或至少 `store.pending`/`store.loading` 全覆盖）并给当前动作按钮 `:loading="store.pending === 'xxx'"`；函数内的 `if (busy) return` 改为若被用户主动点击且非 `pending` 则至少 toast.info「数据仍在刷新中，请稍候再试」，保证不出现“按钮看着亮着点了没反应”。
- **75（萌宠夺宝对象错位 + 无确认 + stale 全锁）**：`PetDiaryPage.vue` 监听 `friendId` 下拉变化时立即清空旧 `diary.friend` 展示（或触发重新查询，推荐切换时自动调 `diary.readExtra('friend', friendId)` 拉取新好友宝藏，拉取中禁用夺宝按钮并显示 loading），并在宝藏列表标题明确写「好友【昵称/GID】的宝藏」；「发起夺宝」前弹确认框列出目标好友、奖励预览与「最大可能损失」（已有预览数据），确认后才执行。`stores/pet-diary.ts` 不要因单次普通业务错误把 `stale` 永久置 true 锁死所有操作：区分网络超时等结果不确定错误（提示需刷新）与业务拒绝错误（直接允许用户修正后重试，不置 `stale`），并提供页面内「重新加载状态以恢复操作」按钮解除 `stale`（无需刷新整个浏览器页面）。

### 76–81：宠物旅行倒计时、行囊与明信片

- **76（旅行倒计时归零卡旅行中无刷新入口）**：`ChuanshuTripTab.vue` 监听 `remaining`（本地每秒递减剩余秒数），当某只狗的倒计时从 >0 跨到 0 时自动 `emit`（如 `emit('refresh')` 或复用已有刷新事件）通知父组件重新拉取快照；`PetTravelPanel.vue` 在正常加载完成后的顶部工具栏常驻一个「刷新状态」按钮（带 loading，不只是首屏失败重试才显示），并在旅行进行中提供适度低频轮询（如每 30–60 秒拉一次并在倒计时归零时立即拉，页面隐藏或组件卸载时暂停/清理）。倒计时归零且服务端尚未返回新状态前显示「即将归家，正在同步状态…」并自动再拉一次。同步检查/更新 `travel-chuanshu-countdown.test.mjs`（如该测试断言旧倒计时行为，允许本批更新此唯一测试文件）。
- **77（行囊自动换食/受阻狗可选/买食先关窗）**：`ChuanshuTripTab.vue`：
  - 食物选中项不可用时不再静默换成另一种食物出发——保留用户选择或清空选择并显示提示「你选择的【食物名】库存不足，请重新选择或购买」（底部「出发旅行」在 `!foodUsable(selectedFood)` 时禁用并给出可见原因）。
  - `dogId` 兜底只在存在可用狗时预选；若选中狗 `dogBlocked`（休息中/守护中/外出中），底部摘要明确标红提示不可出发原因，「出发旅行」按钮禁用条件补上 `!selectedDog || dogBlocked(selectedDog)`（按钮禁用原因直接以可见文字写在按钮下方）。
  - `confirmBuy` 改为先 `emit('buy-food')` 并等待/监听购买结果（若 emit 无法返回 promise，则改为 props 回调或保持弹窗打开直到父组件更新 `foods` 库存/收到成功回调——最简实现：`confirmBuy` 设为 `async` 调用通过 prop 传入的购买函数，或在点击后设置本地 `buying` 状态并延迟由父组件关闭；先看 `PetTravelPanel` 如何绑定 `@buy-food`，让父组件处理函数返回 Promise<boolean> 或直接由父组件传 action 回调），购买成功才 `closeBuy()` 并重置 `buyCount = 1`，失败保持弹窗与当前数量并在弹窗内显示错误。
- **78（同游「去准备」实为立即接受邀请）**：把「去准备」拆成两个语义明确的按钮或改文案+行为一致：主按钮文案改为「接受邀请并准备」（同时 emit `join` 与 `accept`）并加确认（说明将接受该好友邀请并加入同游准备），或者拆开为「接受邀请」（emit `accept`）与「去准备」（仅本地 `join` 跳转准备页，不触发接受邀请接口）——采用**拆开**或「去准备」仅做 `join` 跳转、另设「接受邀请」按钮的方案（更符合文案直觉）；同时检查 `inviteOpen`/`inviteLeft` 窗口有效期，邀请已过期的行显示「邀请已过期」并禁用接受按钮，不再只查 `busy.accept || running`。
- **79（明信片持卡人 loading key 不匹配假空态）**：`ChuanshuMemoryTab.vue` `holdersLoading` 改为检查 `` !!props.pending?.[`cardHolders:${pickedCard.value?.id}`] ``（或 `` props.pending?.[cardId] `` 与 store 实际 pending 结构对齐——第 2 波直接读 `stores/travel.ts` 中 pending 存储形式修正为一致）；同时读取持卡人加载错误（`props.holdersError` 或 store 返回字段，若父级未传则在 `PetTravelPanel.vue` 从 store error 透传对应提示，因两者都归本批负责可直接贯通），查询失败时显示「好友持卡查询失败 [重试]」而非「没有好友持有」。
- **80（明信片收件箱混入单卡弹窗且同意无保护）**：把「明信片收件箱」从单卡详情弹窗里移出，放到明信片页主列表顶部独立的「收件箱（N 条）」可折叠区块（带未处理数量角标），不再依赖点开某张卡才能看到；若同时希望在卡片弹窗内展示相关消息则按 `row.cardId === pickedCard.id` 过滤并改名「这张卡的往来消息」。对求卡消息点「同意」先弹确认框（明确赠送哪张卡给谁、当前自己持有几张、赠出后剩余几张），并校验自己可用余量 `owned >= 2`（读卡片库存字段）与 `giveLeft > 0` 才允许点击，否则在按钮旁写明原因。
- **81（藏品详情存旧对象引用不更新）**：`ChuanshuMemoryTab.vue` 与明信片详情同样做法——把 `pickedCollection` 改为存 `pickedCollectionId`（ref 存 id 字符串），用 `computed` 从最新 `props.activity?.collections` 里按 id 查找当前最新对象，使升星后的星级、`nextStarCosts`、以及展示按钮文案（`displayed` 状态切换「展示/取消展示」，若后端只支持展示不支持取消则成功后关闭详情或刷新并提示已展示，文案准确）自动跟随更新。

### 82–90：天气、七夕、青梅、雪乡、奖励组件与节令小礼

- **82（天气页首屏空白 + 好友失败显示暂无好友）**：`WeatherActivityPage.vue` 主体 `<main>` 增加状态分支：`!currentAccountId` 显示请先选账号；`loading && !activity`（解构出 `weather`/`activity` 与 `loading`）显示带 spinner 的「正在加载天气活动…」；`!weather`（详情为空且非加载中）显示错误/空态卡片 + 「重新加载」按钮（调 `refreshActivity`）。`WeatherActivityView.vue` 所有 `v-if="activity"` 区块之外补兜底空态；好友列表区读取好友错误（从 page 传 `friendsError` prop 或视图通过 props 接收——store 把好友失败信息暴露为 `weatherFriendsError` 或 page 传 `error` 字段，在 `stores/activity-center.ts` 增加并导出，因 store 归本批负责可直接加），好友加载失败显示「好友列表加载失败 · 重试」而非「暂无好友」。
- **83（天气扫描 A 未完点 B 只选中不扫描）**：`WeatherActivityView.vue` `chooseFriend` 改为：更新 `selectedFriendGid` 后，若 `props.inspectingGid` 正在扫描别的 gid，则本地记录 `queuedInspectGid = friend.gid` 并显示「将在当前读取完成后自动读取该好友」，watch `props.inspectingGid` 变空时自动 `emit('inspect', queuedInspectGid)` 补扫选中的 B；或直接允许切换取消旧扫描并立即扫新好友（看 store 是否支持并发保护，`activity-center.ts` `scanWeatherFriends` 在 `pendingActions` 时会 return false，故采用**排队自动补扫**最稳妥且不丢意图）。
- **84（天气购买/推进不校验余额可兑、无确认、文案不清）**：`stores/activity-center.ts` 的 weather catalog 映射保留后端返回的 `owned`、`available`、`reason`（以及今日限购状态），节点映射除 `availableByStatus` 外补充 `affordable` 字段并定义 `canAfford = node.claimable && affordable !== false`；`WeatherActivityView.vue`：
  - 购买天气瓶按钮 `:disabled` 增加 `catalogGoods.available === false` 判断，按钮下方直接显示 `catalogGoods.reason`（如今日已兑/余额不足）或余额不足提示。
  - 研究节点按钮文案从含糊的「推进」改为明确动作「解锁/推进（消耗徽章 X）」或「推进研究（消耗 X 徽章）」，不可负担时禁用或提示差多少徽章。
  - 购买、推进研究、召唤降雨三个消耗资源的按钮点击前统一弹确认（可用内联确认弹窗组件），写明消耗物品/数量与目标，确认后再 emit 执行。
- **85（使用瓶任务显示持有量 + 5004 名称不一）**：`WeatherActivityView.vue` 对 5001/5002 任务同时显示「任务进度 `taskCurrent / taskTarget` · 已完成状态」与「当前持有 X」（保留持有数作为辅助信息，不再替代进度条与完成判定）；统一道具 5004 名称——查 `weatherTaskNames` 与道具真实名称以后端/道具表为准（如统一为「霹雳引雷瓶」或「雷雨引雷瓶」其一），让任务名与道具卡使用同一个常量映射。
- **86（七夕好友失败显示未找到好友）**：`QixiActivityPage.vue` 从 `friendStore` 解构 `friendsError` 并传给视图（或新增 prop `friendsError` 给 `QixiActivityView.vue`），好友列表区域显示优先级改为：`friendsLoading && !friends.length` 加载中 → `friendsError` 错误提示+「刷新好友」重试按钮 → 空态「未找到可赠送好友」；手动刷新按钮失败时 `friendsError` 也会显示在列表上方（即使已有旧好友名单）。
- **87（青梅单价恒 1 金豆/特惠商城永不显示）**：`stores/activity-center.ts` `normalizeQingMei` 补回 `qingMeiUnitGold`（从 `raw.qingMeiUnitGold` / `qingMei_unit_gold` 等真实后端字段读取，读后端 `core/src/services/activity-center/qingmei.ts` 确认字段名与位置）、`quoteRate`（含报价倍率字段）与 `mallOffers`（按商城 offer 结构归一化，不丢 id/kind/price/cost 等购买所需字段）；同时检查 `normalizeItem` 或 `ingredients` 归一化是否丢掉了挂在 item 上的 `qingMeiUnitGold`，补上该字段透传。`QingMeiBrewTab.vue` 在单价字段缺失时显示「单价待读取」而不是伪装 `1 金豆`；「特惠商城」在 `mallOffers.length` 有数据时正常渲染并可购买（测试 `buyOffer` 链路所需字段齐全），缺失时显示明确空态。新增归一化单测到 `web/tests/ux-w3-activity-normalize.test.mjs`。
- **88（雪乡围炉展示 wire 调试信息无引导）**：`SnowVillagePage.vue` 面向普通用户重新组织详情：顶部展示活动标题、时间、状态与折叠的「活动规则说明」（`details` 默认展开或明显按钮），并在醒目位置显示「当前玩法详情请在游戏内查看与参与，本面板仅提供活动规则与时间信息」提示；将「活动 ID / 组 ID」「未定义字段」「协议字段探测」等调试内容移入默认收起的 `<details>`（标题改为「技术调试信息（普通玩家无需查看）」）或直接隐藏 wire 字段块，首屏不再出现裸协议字段。
- **89（奖励/货币只有图标数量，名称靠悬停）**：分三处各自负责（已按文件归属拆分）：
  - `RewardItem.vue`（第 3 波活动核心批）：在图标下方或旁边显示可见的奖励名称文本（如 `<span class="reward-item__name">{{ name }}</span>`），布局紧凑防换行溢出卡片，同步检查 `reward-item--compact` 样式保证小尺寸也可读。
  - `SolarCalendar.vue` 奖励 chips（第 1 波设置/日历杂项批）：chip 内在图标+数量旁加可见奖励名称文字。
  - `CommerceShopBar.vue` 货币胶囊（第 2 波商店批）：见 46 同步显示货币名称。
- **90（节令小礼 canClaim 忽略 claimable/locked）**：`SolarTermsTab.vue` `canClaim` 改为同时要求 `current.value.claimable === true` 且 `!current.value.locked`（若 DTO 无 `locked` 则兼容 `!== true`），`buttonLabel` 在 locked 时显示「未解锁」、`!claimable` 且 active 时显示「暂不可领取」，与左侧列表项红点/锁标状态保持一致。先确认 `activity-center.ts` 节令 DTO 中 `claimable` 的默认值处理（避免后端未下发 claimable 时被误禁——若 store 把 `claimable` 默认设为 true 或按状态计算，读 store 后按准确语义判断）。

### 91–93：萌宠锦囊与奶茶、人格测试

- **91（锦囊点券刷新无确认 + 自动护送文案误导）**：`PetTreasurePanel.vue` 非免费分支（`payment === 'tickets'`）点击刷新时先弹确认框，写明「本次将消耗 X 点券刷新锦囊（当前余额 Y），确定继续？」，确认后才发请求；免费刷新保持直接执行。队列文案改为符合实际的「放入队列的宝藏将按顺序排队；状态更新请点击下方「刷新护送状态」获取最新进度」，并把「刷新护送状态」按钮移到队列区显眼的顶部位置，同时计时器在倒计时到点时自动触发一次状态刷新请求（调用父级/refresh 接口）。
- **92（奶茶工资倒计时后仍禁用/刷新重置草稿/弹窗遮罩丢稿）**：`MilkTeaWork.vue` 班次 `remaining` 从 >0 变为 0 时自动触发父级刷新（新增 `emit('refresh')` 或直接调 store/父回调，在 `MilkTeaPage.vue` 监听处理），并在「已结束」状态旁显示「刷新工资」快捷按钮，工资单状态未更新前按钮旁提示「班次已结束，点击刷新确认工资状态」；`MilkTeaContent.vue` 的 `watch(() => state)` 只在首次初始化或切换店铺/账号时重置 `name`、`hireDisabled`、`selectedFruitUids`，普通数据刷新**保留**用户正在编辑的店名、勾选果实与设置开关（用 `dirty` 标志或仅在当前值为旧默认名时才随推荐名更新）；`MilkTeaPage.vue` 设置弹窗关闭（遮罩/Esc/取消）前若检测到本地设置草稿与已保存值不同则 `confirm('有未保存的设置修改，确定放弃吗？')`。
- **93（牧场人格测试重测无确认清进度）**：`MugePage.vue` 读取 `state.personality.answers` 已保存答案数量：若已有未完成的作答（`Object.keys(answers).length > 0 && !allAnswered` 或有历史结果但用户点重新测试），提供「继续上次进度」（不发送 clear，直接从第一个未答题的 index 开始 `answering = true`）与「重新测试（清空进度）」两个按钮；点「重新测试」必须弹确认「将清空已保存的 N 个答案并从头开始，确定重新测试？」确认后才发 `{ answers: {}, clear: true }`；「退出测试」按钮旁提示「进度已自动保存，可随时回来继续」。

### 94–100、121：农场、土地与任务徽标

- **94（有机肥/普通肥字段混用反向失效）**：
  - `FarmPanel.vue` 拆分为普通肥候选 `isNormalFertilizeCandidate`（在 `isFertilizeCandidate` 基础上要求 `leftInorcFertTimes == null || Number(left) > 0`——先核对后端普通肥是否要求严格 `> 0`，与 `canApplyNormalFertilizer` 对齐为已知次数时 `> 0`）与有机肥候选 `canOrganicFertilize`（只要求生长中/未成熟等基本条件，**不检查** `leftInorcFertTimes` 普通肥次数）。`canSelectLand` 在 `normal` 分支用普通肥候选、`organic` 分支用有机肥候选；`selectReason` 分开提示：普通肥模式次数耗尽显示「普通化肥次数已用完」，有机肥模式不再误报次数用完；`normalTargets`/`organicTargets` 分别用对应候选过滤，`bulkFertilizerCount` 一键施肥弹窗数量按当前所选肥种统计。
  - `FarmLandCard.vue` 160–162 行徽标文案改为「普通肥还可施 X 次 / 普通肥次数已用完」（图标/title 一致），不再把普通肥次数标成有机肥次数。
- **95（农场一键操作确认漏副作用 + 10s 超时假失败）**：`FarmPanel.vue` `handleOperate` 确认文案准确列全副作用（读 `scheduler.ts` 对应 opType：`upgrade` 写「将解锁所有可解锁土地并升级所有可升级土地，消耗金币解锁/升级费用」，`all` 写「包含收获、除草、补肥、种植，并在开启自动升级时自动解锁/升级土地（可能消耗金币与化肥）」）；`executeOperate` 传 `:loading="operating"` 到顶部所有一键按钮并在执行期间禁用重复点击。`stores/farm.ts` `operate` 设长超时 `timeout: 180000`（3 分钟）且设 `skipErrorToast: true`（由调用方统一提示，避免多个失败叠弹）；`FarmPanel` 成功时汇总展示返回的 `actions`/`hadWork`（如「已完成：解锁 2 块、升级 3 块、收获 …」，无动作时提示「本次没有需要处理的土地」），失败/超时 catch 中若是超时错误提示「操作请求超时，服务器可能仍在后台继续执行，请勿重复点击，请稍后手动刷新土地核对结果」，并保留一个「立即刷新土地核对」按钮可直接点。单块 `farmSelected` 同样受益。
- **96（批量选地被深监听/模式/轮询悄悄改掉）**：`FarmPanel.vue` 把 347–353 行的 watch 去掉 `{ deep: true }` 对每秒 `matureInSec` 变化的响应（不要 deep watch 整个 `lands` 数组），只在 `batchAction` 或用户主动切换 `selectedInteractionItem` 时触发；并且切换模式/道具时**不自动清空已选地块**，而是计算当前所选地块中仍适用的数量提示（如「已选 12 块，其中 9 块适用当前道具」），仅执行时作用于适用子集并在确认/摘要中写清适用块数；`lands` 轮询更新绝不裁剪 `selectedIds`（除非土地被解锁状态改变等失效且明确 toast 提示数量变化）。`watch(interactionItems)` 只在首次或 `selectedInteractionItemId` 当前无效时设默认值，且应用过一次 `route.query.interactionItem` 后记录已消费该 query（或用户手动改选道具时优先尊重用户选择，不再被后续轮询强制改回路由 A）。
- **97（道具禁用原因笼统 title/一键按钮未加载可点）**：`FarmPanel.vue` `selectReason` 道具分支调用 `interactionItemTargetReason(itemId, root)` 返回的具体原因作为提示（先读 `web/src/utils/interaction-item-rules.ts` 返回结构），无具体原因才用兜底文案；`FarmLandCard.vue` 在卡片上以可见小字显示当前不可选的具体原因（不再只靠 `title`，触屏可读）。顶部 `operations` 按钮（742、780 行）`:disabled` 补上 `!loaded || !!error || operating`，与「一键施肥」一致。
- **98（批量务农无分项进度/取消/失败地块清单）**：`FarmPanel.vue` `farmSelected` 循环中维护 `batchProgress = ref({ current, total, landId, label })` 并在批量按钮区显示进度条与「正在务农 3/18（地块 #5），已完成 2…」及「取消剩余」按钮（设取消标志，当前这块返回后不再发下一块）；所有地块操作 `farmStore.operate` 单块失败已在本地 catch，防止每块失败都弹全局 toast（`stores/farm.ts` `operate` 已改 `skipErrorToast: true`，循环结束时统一展示）；结束 toast/结果面板列出失败地块编号列表（如「失败地块：#3、#7」）和「重试失败地块」快捷按钮。
- **99（单块“当前可解锁”无按钮/单块升级无确认）**：`LandDetailModal.vue` `canUpgrade` 放开到解锁模式（当 `info.serverAllowed && info.mode === 'unlock'` 且满足条件时也显示按钮，按钮文案动态为「解锁土地」/「升级土地」），确认 `stores/farm.ts` `operate` 支持传 `landId` 且后端 `'upgrade'` 单块路径会执行解锁（已核实 `scheduler.ts` 486–498 行支持）；点击单块解锁/升级先弹确认框说明消耗（金币/解锁条件），确认后执行并在完成后刷新详情。若某块地确实只能自动流程处理，则在「当前可解锁」下方显示可见说明文字「将随自动流程处理，或开启自动解锁」+ 跳转自动化设置入口按钮（结合后端能力二选一，优先开放手动按钮+确认）。
- **100（土地进度条方向相反）**：统一 `LandCard.vue` 与 `FarmLandCard.vue` 的进度语义为「生长进度 = 已生长比例」（`1 - matureInSec / totalGrowTime` 或 `clamp((totalGrowTime - matureInSec)/totalGrowTime)`，越接近成熟越满），并在进度条旁/悬停写明「已生长 X% · 剩 Y」使含义一目了然。检查有无测试断言进度比例再改。
- **121（成长任务徽标裸数字/undefined）**：`TaskPanel.vue` 修正 `growthCurrentTask`（优先取未完成且 `progress < totalProgress` 的当前任务，无则取首个未领取任务而非已完成首项），字段缺失时用 `Number(... ?? 0)` 兜底；徽标内容加上任务名或格式化进度（复用组件内已有的 `formatTaskProgress` 格式化函数并显示任务名或简写，如「除虫 2/5」），绝不再出现 `undefined/undefined`。

### 101–109：好友与密友

- **101（黑名单跨账号残留导致反向拉黑）**：`Friends.vue` 切账号 watch（587–602 行）中立即清空本地展示的黑名单或调用 `friendStore` 的清空方法清空 `blacklist` 与 `stealBlacklist` 数组；同时在 `stores/friend.ts` `fetchBlacklist`/`fetchStealBlacklist` 增加请求账号校验（响应回来时比对当前发起账号/请求序号，迟到响应不写入）与 loading 状态，失败时写入 `blacklistError` 并保留或清空安全态（在好友列表页未加载当前账号黑名单前，好友卡上的「已屏蔽/移出黑名单」标签不得使用其它账号的旧名单——以 `blacklistLoadedAccount === currentAccountId` 作为是否显示黑名单标签与菜单「移出」项的前提，未确认前显示「加载屏蔽状态中」或菜单项禁用）。好友页未加载黑名单时若用户点黑名单菜单，先 await 拉取当前账号黑名单再执行 toggle。`handleToggleBlacklist`/`Steal` 失败 toast 明确错误（store catch 不再纯静默）。
- **102（好友土地全局序号导致永久转圈）**：`stores/friend.ts` `fetchFriendLands` 把单一全局 `friendLandRequestSequence` 改为**按好友 id 独立的请求序号 Map**（`Map<key, number>`），请求只与同好友的新请求比较序号，`finally` 中只要本请求仍是该好友最新请求就清理 `friendLandsLoading[key]`，不同好友并发请求互不取消；另加账号维度校验防切号旧响应写入。这样 A 在加载时偷取 B 不会让 A 永久转圈，「刷新土地」也不会因卡死 loading 而失灵（`refreshFriendLands` 可加超时兜底复位）。
- **103（捣乱未等结果先提示已在捣乱中）**：删除 `type === 'bad'` 的特殊提前 toast 分支，统一走普通分支 `const result = await friendStore.operate(...)`，根据 `result?.ok` 弹成功或失败 toast（失败原因 `result.message` 明确展示），`operate` 期间确认按钮 `:loading` 防重复点击；只有服务端确认接受捣乱后才提示「捣乱指令已执行/请稍后查看好友土地」。
- **104（GID 单删无确认/批量宽松丢项/统计口径混）**：`Friends.vue` `handleRemoveGidFromList` 加确认弹窗「确定从列表移除 GID xxx 吗？」，成功 toast、失败报错；`parseBatchGids` 改用严格正则 `/^\d+$/` 逐个校验（先 trim，拒绝 `123abc`、`12.5`、负数等），返回 `{ valid: number[], invalid: string[] }`；批量导入确认弹窗或预览区先展示「识别出有效 GID X 个，忽略无效项 Y 个」并列出无效片段，若 `valid.length === 0` 禁止提交；导入结束后 toast 对比「提交 X 个，实际新增 A 个（跳过已存在 B 个，未成功 C 个）」，若有失败/漏项不自动关闭弹窗（或弹窗内显示结果明细+「完成」按钮，让用户看清后再关）。`syncedGidCount`/`unsyncedGidCount` 改为全局统计（与「共 X 个」同一口径），筛选删除按钮文案明确写出「删除当前筛选出的 Y 个未同步 GID」。
- **105（好友设置刷新/切号丢草稿、切好友清勾选、文案矛盾）**：`Friends.vue` 设置表单 `settingsChanged` 为 true 时点「刷新」先确认「将放弃当前未保存的设置修改并重新读取，确定刷新？」；切账号或离开页面前用 `useUnsavedEditGuard(computed(() => settingsChanged.value), { guardRoute: true, guardReload: true })` 并在切账号 watcher 提示确认（或在确认放弃后才 `resetSettingsDraft`）。跨好友展开/收起时**不清空** `selectedInteractionLandIds`（勾选按地块 id 保留，仅在使用道具时按当前展开好友过滤目标并显示实际作用地块数，或切好友时 toast 提示并保留各好友勾选——最直观为按好友分开记忆勾选 `selectedLandIdsByFriend[friendGid]`，切回该好友时原勾选还在）。修复选中农场级道具时的规则文案：当 `selectedItem.targetKind === 'farm'` 时隐藏「仅可选择生长期作物/需选择地块」提示，只显示「作用于农场整体，无需选择地块」。
- **106（好友宠物手动同步指引到不存在的入口）**：`Friends.vue` 手动同步 toast 文案改为诚实准确：「已开始完整同步好友宠物（后台执行），可稍后在自动化运行日志查看详情」；若手动同步确实支持停止则把停止按钮范围覆盖手动同步并准确标注，若只停自动同步则把按钮文案固定为「停止今日自动同步」（不再带易混的「停止同步」歧义）并在手动同步开始后提供「查看运行日志」链接按钮跳到带日志的位置（或展开内嵌日志入口）。检查现有文案断言测试 `friend-item-auto-place` 等，避免误伤。
- **107（密友写操作切号倒回旧账号）**：`stores/close-friend.ts` `fetchOverview` 不再无条件写回全局 `accountId.value = acc`——把「当前面板展示账号」与全局 `accountId` 解耦：仅当 `acc === accountId.value`（调用时当前账号）或 store 显式初始化时才更新全局 `accountId`，`fetchOverview(acc)` 只写数据不改全局当前账号 id（同时 `mutate` 捕获发起时的 `acc` 快照，写完后只重读 `acc` 的数据且若用户已切到 B 则不覆盖 B 当前正在看的 overview——用 requestVersion/当前账号比对，`overview` 仅在 `accountId.value === acc` 时更新，否则只返回结果不串数据）。`CloseFriendPanel.vue` 切账号 watch 关闭所有打开的弹窗并取消未完成弹窗上下文。
- **108（密友已领奖切页签重置/未读未看先消）**：`CloseFriendPanel.vue` 已领奖去重状态提升到按账号持久化的缓存（`sessionStorage` 或 `localStorage` key 含 `accountId`，存已领 `claimedKeys` 并设合理容量/过期），组件因切好友页签卸载重挂后仍能记住本次已领的奖励；或者直接把「领奖」按钮改为提交前由后端校验已领（服务端已领失败时不算错误而刷新状态）——双保险一起做（本地持久缓存 + 服务端幂等失败刷新）。未读消除改为**用户实际看到对应区块后才标记已读**：首次进入页面只记录未读数量用于显示角标，当用户滚动到互动/申请区域（`IntersectionObserver` 或点击展开「未读申请/互动」区块/点击「全部标为已读」按钮）时再调 `markInteractionsViewed`/`markApplicationsViewed`；并提供手动「标为已读」按钮，保证红点不会在用户看到之前消失。同步更新 `close-friend-ui.test.mjs` 中对应契约断言为新的「可见后标记已读 + 持久去重」契约（此测试文件归本批）。
- **109（称谓预填首项误覆盖 + 关系选项误导/内部术语）**：`CloseFriendPanel.vue` `openRemark` 在当前称谓不在预设选项时，弹窗顶部显示「当前称谓：XXX（不在常用列表中）」并默认选中**保持原称谓不修改**（或提供空占位「请选择新称谓（不选则不修改）」，只有用户主动选了一个新称谓后才允许保存/提交新值，绝不默认替用户选 `allowed[0]`）。关系选择弹窗按当前好友数上限与各关系 `minIntimacy` 实时计算每项是否满足条件，不满足的选项直接禁用并标明原因（如「需亲密度 200（当前 80）」「好友位已满」）；移除界面上的「取值来自解包的客户端配置表 FriendIntimacyRelation…」内部实现注释文案，改为玩家能懂的中文说明（如「不同关系需满足对应亲密度要求」），亲密度说明数字从各选项 `minIntimacy` 动态生成不写死 100；拒绝/建立/保存失败弹窗保持打开（见 23）。

### 110–120：牧场

- **110（报价/提交中刷新导致 busy 永久锁死）**：`stores/ranch.ts`：
  - `fetchView` 在 `busy.value` 为 true 时不递增使写操作失效的 `generation`（或把写操作代际 `writeGeneration` 与视图读取代际 `viewGeneration` 彻底分开：`quote`/`submit` 的响应有效性只由账号/owner 与自身写请求序号决定，绝不因 `fetchView` 读取数据而自增写代际）。采用分离 `viewSeq` 与 `mutationSeq` 最干净：刷新只影响 `viewSeq`，不会导致进行中的 `quote`/`submit` 在 `finally` 里跳过释放 `busy`，也不会丢弃报价/提交结果。
  - 同时各 `Ranch*Panel.vue` 与 `RanchOverview` 等刷新按钮在 `busy` 期间禁用（双保险），`fetchView` 即使被执行也保证写操作 `finally` 一定复位 `busy.value = false`（加超时兜底 ensure finally 无条件下释放）。
- **111（报价最长 45s 无 loading 提示全页锁灰）**：`stores/ranch.ts` 新增导出 `quoting`（或 `activeActionLabel`）ref，在 `quote` 开始前置为动作名/文案（如「正在读取操作条件…」），`finally` 清空；`Ranch.vue` 或 `ranch-shared.ts` 在页面顶部/操作按钮区显示带 spinner 的可见横幅（含动作名与已等待秒数提示，超过 10 秒提示「服务器响应较慢，仍在读取条件，可点击取消等待」并支持取消 AbortController 中止报价请求释放 busy）；锁定页签时给出 tooltip/可见说明「操作处理中，完成后自动恢复」。
- **112（跨页签旧 state 致空白/假 0 额度/误导文案）**：`stores/ranch.ts` `fetchView` 切到不同 `view` 时清空或隔离各 view 独立缓存（或给 `RanchGate`/各面板传入「当前 view 的数据是否已加载」标志 `loadedView`），使加载新 view 时子面板不拿旧 view 缺字段的 `state` 冒充已加载数据：
  - 更稳妥做法：store 保存 `stateView`（当前 `state` 对应的 view 名），`RanchGate` 和各面板以 `loaded && stateView === currentView` 判断「本页数据就绪」；未就绪且 loading 显示带 spinner 的加载页，未就绪且有 error 显示错误重试页（`RanchBookPanel` 空白模板补 `v-else` 空态/重试分支）。
  - 各面板未加载成功前不显示「26 级解锁」「0/0」「暂无商品换个分类」「请在牧场中解锁」等误导文案；商城/装扮接口失败统一由 `RanchGate` 错误重试分支接管，提示「加载失败 · 点击重试」。
- **113（skipped 显示绿色成功 + 部分喂罐头统一说完成）**：`ranch-shared.ts` 监听 `notice` 时判断最近操作结果状态：store 在执行结果里保存 `lastResultStatus`（如 `skipped`/`partial`/`success`），`skipped` 用 `toast.info`（文案原样展示「当前没有可操作项目」而非成功样式），部分完成用 `toast.warning`；`RanchAnimalsPanel.vue`/`RanchFeedMenu.vue` 普通罐头 `normalCanUsed` 禁用选项逻辑改为「全部动物都已用过才禁用」，部分用过时在选项 label 标注「部分动物已用，将喂剩余可用动物」；喂罐头成功文案使用后端返回的 `result.notice`（包含 `completed/plan.count` 部分完成信息）或真实统计，部分完成时弹 warning 提示「已完成 a/b 项，其余状态已变化，建议刷新核对」，不再统一写「喂养完成」。
- **114（罐头“本轮已使用”误导 + 满员“先收获”误导）**：`RanchAnimalCard.vue` 83 行「本轮已使用」改为「该动物已使用过普通罐头（每只限用一次），可改用有机罐头」（与后端文案一致）；`RanchBagPanel.vue` 284 行满员提示改为「窝和棚已住满（N/N）：请先「放生」空闲动物腾出位置，或升级窝棚提升容量」，并在提示旁提供「升级设施」跳转或说明去设施页升级。
- **115（牧场商城余额不足按钮直接灰且无原因/货币/折扣/autoPlace 串号）**：`RanchMallPanel.vue` 去掉购买按钮因 `maxCount(good) < 1` 直接禁用的逻辑（保留 `:disabled="disabled || !good.available"` 加上余额不足时不禁而是点击触发已有的「余额不足/余额未确认」toast 提示，或在按钮下方常驻可见红字「余额不足（还差 X）/余额未确认，请刷新」——采用不禁用余额不足按钮、点击弹原因 toast + 按钮下方可见原因文字双保险，使原因一定可见）；商品卡价格行直接显示货币名称文字（不只靠图标 alt/title）；折扣商品在有 `discountEndTime` 时显示「折扣至 MM-DD HH:mm」（缺字段时才仅显示「折扣中」）；`autoPlace` 存储改为按账号隔离（如 `useStorage` 用 computed key 含当前 `accountId`，或用普通 ref + watch 账号读写 `localStorage['ranch_auto_place_' + accountId]`），保证切 tab/刷新保留本账号设置但切账号不串号，同时更新 `ranch-auto-place.test.mjs` 如 key 断言需要同步（本批可更新该唯一测试文件）。
- **116（缺草「去补充牧草」跳到库存 0 禁用死链）**：`RanchOverview.vue` 缺草告警按钮文案与跳转根据牧草库存分流：若 `grass >= 1` 跳 `/ranch/personal?tab=facilities` 补充；若 `grass < 1`（库存 0）按钮改为「牧草不足，去商城购买饲料」跳到 `/ranch/mall`（或商城所在路由——先读 router 确认商城路由 path 和饲料所在 `shopId`/分类 query），落地商城时自动切到饲料所属商店/分类（`RanchMallPanel` 支持从 route query 读取初始 tab/shopId 或默认定位饲料分类）；设施页「补充牧草」按钮在 `grass < 1` 禁用旁边显示可见提示「背包牧草不足，请先在商城购买」并附「去商城购买」小按钮，不再是死路。
- **117（设施材料缺口不可见 + 任务“待领取”无按钮）**：`RanchFacilitiesPanel.vue` 升级材料每个图标旁加可见名称（或在下方列出「材料名 需 X / 有 Y」），显示当前持有量（读 store state 中背包/货币可用字段）并标红缺口；升级按钮不可用时在按钮下方用可见小字写明原因（等级不足需 X 级 / 缺少材料名×N / 沙漏不足），不只靠 `title`；动物页一键清理/生产/收获按钮的不可用原因也放到可见文本行而非仅 `title`。`RanchTaskPanel.vue` 把 `canClaim` 的「待领取」标签改为「自动领取中 / 由自动例程领取」（旁边配小问号说明或常驻副标题「任务奖励由自动任务领取，本页仅展示进度状态，无需手动点击」），不再让用户误以为有按钮可点。
- **118（闪耀“新”标消不掉 + 获取途径纯文本）**：第 1 波 `core` 负责人处理协议清除能力（先查 proto/rpc 是否有清除闪耀未读 `shine.is_new` 的接口或 `clearBookNew` 对应 scope；有则在 `/api/ranch/illustrated/clear-new` 支持 `scope`/`kind: 'shiny'` 参数并在报告中给出请求体，无则报告说明并支持本地已读持久化方案）。第 3 波前端 `RanchBookPanel.vue`：
  - 「全部已读」按钮在闪耀图鉴有未读（`shinyUnlockedIsNew`）时也显示，点击调用清除接口清除闪耀未读；若无服务端清除接口，则把已查看的闪耀条目 id 按账号持久化到 `localStorage`（key 含账号 id），前端计算 `isNew` 时与本地已读集合做差集，保证用户看过的「新」标在本面板一定可消除且不再永远亮红点。
  - 点开闪耀条目详情时将该条目 id 加入本地已读集合并刷新/更新本地角标。
  - 详情「获取途径：前往动物培育所」改为可点击按钮，点击关闭详情并切换到培育所页签（调路由或页签切换方法）。
  - 顺带把 `RanchOverview.vue` 四个「待处理」数字卡改为可点击卡片（点击跳到对应动物/设施处理页签），标题「今日收益统计」改为符合内容的「今日操作统计」（或补充真实收益数值字段，改名最准确）。
- **119（牧场好友进页串行上报 90s 白屏 + 看详情锁灰所有好友）**：`RanchFriendsPanel.vue`：
  - `enter(id)` 把 `quote('reportEntry')` + `execute` 任务上报移到好友列表加载**之后**后台异步执行（不 `await` 阻塞首屏列表渲染，或设 `Promise.race` 不阻塞列表，上报失败仅在角落静默记录/轻提示不打断浏览），页面立即展示好友列表骨架/数据。
  - 查看单个好友土地详情使用局部加载状态 `friendLandsLoadingGid`（不触发全局 `ranch.loading=true` 导致全局 `disabled=true`），只有当前展开的那一行显示局部 spinner，其它好友行的展开按钮保持可点；`toggle` 只对当前正在展开的同一条目防重复点击，不再检查全局 `disabled`；黑名单接口读取失败时给出内联错误+重试，加入黑名单按钮原因写可见文字而非仅 `title`。

### 120：策略草稿保护与自动化开关文案（跨两文件，已拆归属）

- **120a（`RanchStrategy.vue` 部分，第 3 波）**：增加 `isDirty` computed（对比 `model` 与 `settings` 序列化快照）；`watch(settings)` 只在 `!isDirty.value && !saving` 时自动 `syncFromStore()`，有未保存修改时改为顶部显示「设置已在后台更新，你有未保存修改 [重新载入最新设置]」按钮由用户主动选择，不静默覆盖草稿；切账号时若有未保存修改先确认或按账号缓存草稿；接入 `useUnsavedEditGuard(isDirty, { guardRoute: true, guardReload: true })`；保存按钮 `:disabled` 在未修改（`!isDirty`）时也禁用（或显示「已保存」禁用态），让用户清楚知道哪些修改尚未保存。注意保持 `rare-shop-settings.test.mjs` 对页面结构的断言通过（先读测试）。
- **120b（`AutomationSettingsForm.vue` 部分，第 2 波）**：把否定式标签的开关文案改为正向/不易误解的表述并配副标题解释（例如「巡田时跳过一键务农」开启=跳过时，标签旁加明确的开启/关闭状态语义说明，或把开关 label 改为「自动巡田包含一键务农」并反转绑定值——注意字段契约和「自动投放道具」测试断言，反转绑定值风险大，**优先保留字段值语义不变**，通过把 label 写清楚、在开关旁加固定文案标签「开启 = 跳过」或改写为中性无歧义标题如「巡田时跳过一键务农（开启后跳过）」消除困惑；最优做法是在字段描述里用一句人话说明开启后的行为，而不是玩双重否定）；密友奖励/道具的两组近似开关按「投放」与「领取」、「自己农场」与「好友互动」分组加小标题与一句话说明区别，避免用户分不清两个开关差在哪。运行 `web/tests/` 中自动投放道具与稀有商店设置相关测试确保通过。

---

## 4. 分批执行计划与严格文件归属（防并行冲突）

所有执行者严格遵守：**只创建/修改下方分配给自己的文件**（及本批新建的 `web/tests/ux-*.test.mjs` 测试）；需要跨文件协作时按第 2 节共享契约调用，不改对方文件。

### 第 1 波（基础设施 + 后端契约 + 独立子模块，6 个并行执行者）

- **W1-1（路由/登录/请求/Toast/账号/侧边栏/更新守卫）**
  - 专属文件：`web/src/router/index.ts`、`web/src/views/Login.vue`、`web/src/api/index.ts`、`web/src/stores/toast.ts`、`web/src/components/ToastContainer.vue`、`web/src/stores/account.ts`、`web/src/components/Sidebar.vue`、`web/src/stores/app-update.ts`、`web/src/components/PanelStatusBanner.vue`、`web/src/composables/useUnsavedEditGuard.ts`、`web/src/utils/panel-update.ts`（如需）及新建 `web/tests/ux-w1-*.test.mjs`。
  - 负责条目：1, 2, 3(登录部分), 4, 5, 6, 7, 8, 9(侧边栏部分), 10, 11, 12, 14。
- **W1-2（通用 UI 基础件）**
  - 专属文件：`web/src/components/ui/BaseInput.vue`、`web/src/components/ui/BaseTextarea.vue`、`web/src/components/ui/BaseSelect.vue`、`web/src/components/ui/BaseModal.vue`、`web/src/components/ConfirmModal.vue`、`web/src/components/ui/HourInput.vue`（只改这些文件；如需测试新建 `web/tests/ux-w1-ui.test.mjs`）。
  - 负责条目：15。
- **W1-3（后端契约唯一负责人，只改 core）**
  - 专属文件：`core/src/services/collections.ts`、`core/src/services/ranch/book.ts`、`core/src/core/worker.ts`（仅限 clearRanchIllustratedNew 等本任务分支与 case）、`core/src/controllers/admin/commerce-routes.ts`（仅对应路由行）、`core/src/runtime/data-provider.ts`（仅对应 provider 方法）、`core/src/runtime/worker-manager.ts`（仅如需超时配置）、`core/src/services/activity-center/travel.ts`（仅 `getTravelPass` DTO 字段核查与必要时免费/进阶奖励字段透传）及对应 `core/tests/` 相关测试文件。除上述文件外不碰 `core` 其它文件，确保只读查询不冲突。
  - 负责事项：29（后端 `canUpgrade` 与材料可用量字段）、118（后端/协议闪耀新标清除能力核查与实现，给出前端调用契约或明确无接口让前端本地持久化）、65（核查战令免费/进阶奖励是否有独立协议字段，给出结论）。
- **W1-4（首页、状态 store 与运行日志）**
  - 专属文件：`web/src/stores/status.ts`、`web/src/views/Dashboard.vue`、`web/src/components/RunLogPanel.vue`、新建 `web/src/utils/log-cycle.ts`、新建 `web/tests/ux-w1-*.test.mjs`（注意 W1-1 新建测试需以 `ux-w1-infra-` 开头区分，W1-4 以 `ux-w1-logs-` 或 `ux-w1-dash-` 开头）。
  - 负责条目：16, 17, 18, 19, 20。
- **W1-5（配置/统计/账本/日历 + 个人页与宠物宿主页签）**
  - 专属文件：`web/src/views/ConfigManage.vue`、`web/src/views/Analytics.vue`、`web/src/stores/plant-blacklist.ts`、`web/src/components/CareerHarvestSteal.vue`、`web/src/views/OperationLedger.vue`、`web/src/views/SolarCalendar.vue`、`web/src/views/Personal.vue`、`web/src/components/pet/PetPanelHost.vue` 及新建 `web/tests/ux-w1-cfg-*.test.mjs`。
  - 负责条目：13, 38, 39, 40, 41, 42, 43, 44, 89(SolarCalendar 部分)。
  - 需在报告中写明 `Personal.vue` / `PetPanelHost.vue` 支持的全部 URL query 参数（供川蜀入口跳转核对）。
- **W1-6（设置子组件与空间切换）**
  - 专属文件：`web/src/components/settings/PushChannelsManager.vue`、`web/src/components/settings/AccountKeepAliveCard.vue`、`web/src/components/settings/QQBotPushSettings.vue`、`web/src/components/settings/SmtpSettings.vue`、`web/src/stores/qqBotPush.ts`、`web/src/components/settings/PushMessageCard.vue`、`web/src/components/settings/GiftCodeRedeemPanel.vue`、`web/src/components/settings/ReleaseRollbackPanel.vue`、`web/src/components/settings/GameResourceSyncPanel.vue`、`web/src/components/GameSpaceSwitch.vue` 及新建 `web/tests/ux-w1-push-*.test.mjs`。
  - 负责条目：52, 53, 54, 55, 56, 57, 58, 59。

### 第 2 波（设置主体、商店、背包图鉴、宠物藏品、旅行、好友密友，6 个并行执行者）

- **W2-1（Settings 主体 + 自动化表单 + 批量脚本）**
  - 专属文件：`web/src/views/Settings.vue`、`web/src/components/settings/AutomationSettingsForm.vue`、`web/src/utils/bulk-account-settings.mjs`、`web/src/utils/bulk-account-settings.d.mts`、`web/tests/bulk-account-settings.test.mjs`（仅此一个既有测试文件允许改）及新建 `web/tests/ux-w2-settings-*.test.mjs`。
  - 负责条目：3(设置部分), 9(设置部分), 30, 31, 32, 33, 34, 35, 36, 37, 120b。
- **W2-2（背包 + 图鉴）**
  - 专属文件：`web/src/components/BagPanel.vue`、`web/src/stores/bag.ts`、`web/src/components/IllustratedPanel.vue`、`web/src/components/illustrated/BookTile.vue`、`web/src/components/illustrated/BookOverview.vue`、`web/src/components/illustrated/BookToolbar.vue`（仅样式/布局需要时）、`web/src/utils/illustrated-purchase.ts`、`web/tests/illustrated-purchase.test.mjs`（仅进度/取消扩展需要时）及新建 `web/tests/ux-w2-bag-*.test.mjs`。
  - 负责条目：21, 22, 23(背包部分), 24, 25, 26, 27, 28。
- **W2-3（商城/购买弹窗/装饰/宠物装扮）**
  - 专属文件：`web/src/components/commerce/RareShopPanel.vue`、`web/src/components/commerce/MysteryShopPanel.vue`、`web/src/components/commerce/PurchaseDialog.vue`、`web/src/components/commerce/ShopBuyDialog.vue`、`web/src/components/commerce/MallCatalogPanel.vue`、`web/src/components/commerce/CommerceShopBar.vue`、`web/src/components/commerce/DecorPanel.vue`、`web/src/components/commerce/PetShopPanel.vue`、`web/src/stores/commerce.ts`、`web/src/utils/purchase-limits.ts`（或购买上限所在纯函数文件，若仅服务购买逻辑）及新建 `web/tests/ux-w2-shop-*.test.mjs`（既有 `purchase-count.test.mjs` 如需因 0 上限修复更新，记入报告交协调者改）。
  - 负责条目：45, 46, 47, 48, 49, 50, 51, 89(CommerceShopBar 部分)。
- **W2-4（宠物面板 + 藏品面板与 store）**
  - 专属文件：`web/src/components/PetPanel.vue`、`web/src/components/CollectionsPanel.vue`、`web/src/stores/collections.ts`（只在展示材料可用量需要类型扩展时）及新建 `web/tests/ux-w2-pet-col-*.test.mjs`。
  - 负责条目：23(藏品部分), 29(前端部分，按 W1-3 后端新字段), 60。
- **W2-5（宠物旅行面板 + travel store + 川蜀四组件）**
  - 专属文件：`web/src/components/pet/PetTravelPanel.vue`、`web/src/stores/travel.ts`、`web/src/views/activity-center/ChuanShuActivityPage.vue`、`web/src/components/activity/gameplays/chuanshu/ChuanshuPassTab.vue`、`web/src/components/activity/gameplays/chuanshu/ChuanshuTripTab.vue`、`web/src/components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue`、`web/tests/travel-chuanshu-countdown.test.mjs`（仅倒计时逻辑需要时）及新建 `web/tests/ux-w2-travel-*.test.mjs`。
  - 负责条目：61, 62, 63, 64, 65, 76, 77, 78, 79, 80, 81。
- **W2-6（好友 + 密友）**
  - 专属文件：`web/src/views/Friends.vue`、`web/src/stores/friend.ts`、`web/src/components/friends/CloseFriendPanel.vue`、`web/src/stores/close-friend.ts`、`web/tests/close-friend-ui.test.mjs`（仅契约更新需要）及新建 `web/tests/ux-w2-friends-*.test.mjs`。
  - 负责条目：23(密友部分), 101, 102, 103, 104, 105, 106, 107, 108, 109。

### 第 3 波（农场、活动中心核心、活动玩法、牧场，4 个并行执行者）

- **W3-1（农场与土地/任务卡）**
  - 专属文件：`web/src/components/FarmPanel.vue`、`web/src/components/FarmLandCard.vue`、`web/src/components/LandCard.vue`、`web/src/components/LandDetailModal.vue`、`web/src/stores/farm.ts`、`web/src/components/TaskPanel.vue`、如需抽取纯逻辑可新建 `web/src/utils/farm-batch.ts` 及 `web/tests/ux-w3-farm-*.test.mjs`。
  - 负责条目：94, 95, 96, 97, 98, 99, 100, 121。
- **W3-2（活动中心核心 + 天气/七夕/雪乡/节令/青梅/奖励组件）**
  - 专属文件：`web/src/views/ActivityCenter.vue`、`web/src/stores/activity-center.ts`、`web/src/views/activity-center/ActivityDirectoryPage.vue`、`web/src/views/activity-center/WeatherActivityPage.vue`、`web/src/components/activity/gameplays/weather/WeatherActivityView.vue`、`web/src/views/activity-center/QixiActivityPage.vue`、`web/src/components/activity/gameplays/qixi/QixiActivityView.vue`、`web/src/views/activity-center/SnowVillagePage.vue`、`web/src/components/activity/SolarTermsTab.vue`、`web/src/components/activity/RewardItem.vue`、`web/src/components/activity/QingMeiBrewTab.vue` 及新建 `web/tests/ux-w3-act-core-*.test.mjs`（注意 `activity-rules.test.mjs` 覆盖 normalizeQingMei/normalizeItem 或活动规则归一化，若其断言与改动冲突记入报告由协调者统一处理，不直接改它）。
  - 负责条目：66, 67, 68, 69, 82, 83, 84, 85, 86, 87, 88, 89(RewardItem 部分), 90。
  - 禁止改动 `YishuHuanfuActivityPanel.vue` 与 `ChuanShuActivityPage.vue`（其它批次负责；67 以薯到期强退逻辑在 `ActivityCenter.vue` 本文件内解决，63 川蜀入口跳转在 `ChuanShuActivityPage.vue` 内自包含解决）。
- **W3-3（以薯/萌宠日记/锦囊/奶茶/人格/分享/秋日/邀友）**
  - 专属文件：`web/src/components/activity/YishuHuanfuActivityPanel.vue`、`web/src/stores/yishuhuanfu.ts`、`web/src/views/activity-center/PetDiaryPage.vue`、`web/src/stores/pet-diary.ts`、`web/src/views/activity-center/PetTreasurePanel.vue`、`web/src/views/activity-center/MilkTeaPage.vue`、`web/src/views/activity-center/MilkTeaWork.vue`、`web/src/views/activity-center/MilkTeaContent.vue`、`web/src/views/activity-center/MugePage.vue`、`web/src/components/activity/ShareRewardActivity.vue`、`web/src/views/activity-center/AutumnActivityPage.vue`、`web/src/views/activity-center/InviteGiftsPage.vue` 及新建 `web/tests/ux-w3-act-ops-*.test.mjs`（既有 `yishuhuanfu-store.test.mjs`/`yishuhuanfu-seed-image.test.mjs` 若因 needsRefresh/重读返回值改进失败，记入报告交协调者更新）。
  - 负责条目：70, 71, 72, 73, 74, 75, 91, 92, 93。
- **W3-4（牧场全部前后端 UI）**
  - 专属文件：`web/src/stores/ranch.ts`、`web/src/views/Ranch.vue`、`web/src/views/RanchOverview.vue`、`web/src/views/RanchStrategy.vue`、`web/src/components/ranch/` 下全部文件、`web/tests/ranch-auto-place.test.mjs`（仅 115 需要时）、`web/tests/ranch-overview.test.mjs`（仅必要时）及新建 `web/tests/ux-w3-ranch-*.test.mjs`。
  - 负责条目：23(牧场报价确认框部分), 110, 111, 112, 113, 114, 115, 116, 117, 118(前端部分，按 W1-3 报告契约), 119, 120a。

---

## 4.5 第 1 波后端契约实测结论（W1-3 已完成，后续波次严格照此对接）

- **第 29 项前端对接**：`nextStarCosts[]` 新增 `owned: string`、`available: string`（自身副本的 `available` = `ownCount`，其它材料 `available = total - locked`）。`item.canUpgrade` 后端已按全部材料 `available >= count` 计算。前端展示「需求 X / 可用 Y」并用 BigInt 计算缺口，`canUpgrade` 直接驱动按钮可用性。
- **第 65 项前端对接**：战令协议只有一份 `rewards`（无 `freeRewards/paidRewards`），后端未改 `travel.ts`。`ChuanshuPassTab.vue` 改单栏展示 `tier.rewards` + `pass.costs` 进阶成本 + 醒目提示「进阶解锁需在游戏内的川蜀纪行活动中完成（本面板不提供进阶购买入口）」。
- **第 118 项前端对接**：协议无清除 `shine.is_new` 的接口（`ClearNewScope` 只有 1=普通、2=巨大）。前端**绝不**调用 clear-new 清闪耀；在 `RanchBookPanel.vue` 用 `localStorage` key 按账号隔离存「已读签名」映射（如 `fruitId -> fruitId + ':' + progress/colors.length` 签名），`isNew` 展示与红点数量 = 服务端 `isNew` 减去本地已读签名匹配项，避免未来新成色再次解锁被永久吞掉；巨大图鉴「全部已读」维持原调用。后端已对 `{kind:'shiny'}` 请求做防御拒绝。

## 5. 每波结束与最终总验收清单

1. **每波结束后协调者执行**：
   - `git status --short` 检查改动文件清单，确认没有越权改他人文件或意外生成文件。
   - `pnpm -C web typecheck`（有错立即修到 0）。
   - `pnpm -C web test`（处理跨批契约测试断言，保证全绿）。
   - `core` 负责人改动后执行 `pnpm -C core typecheck` 与相关 `core` 测试（`pnpm -C core build:ts` 后运行对应测试）。
2. **121 项逐条核销表**：由协调者按 1–121 编号逐项对照代码 `grep`/读片段核查验收点已落地，标记状态，任何未达标项补做，不以“代码已改”代替“用户问题解决”。
3. **最终全量构建与测试**：`pnpm -C web test`、`pnpm -C web typecheck`、`pnpm -C web build`、`pnpm -C core typecheck`，以及 `pnpm test`（契约 + core + web）全量回归。

