import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function compileSfc(relPath) {
  const filename = path.join(WEB_ROOT, 'src', relPath)
  const source = fs.readFileSync(filename, 'utf8')
  const { descriptor, errors } = parse(source, { filename })
  assert.deepEqual(errors, [], `${relPath} SFC 解析失败`)
  if (descriptor.scriptSetup)
    compileScript(descriptor, { id: 'ux-w3-act-ops' })
  if (descriptor.template) {
    const tpl = compileTemplate({ source: descriptor.template.content, filename, id: 'ux-w3-act-ops' })
    assert.deepEqual(tpl.errors, [], `${relPath} 模板编译失败`)
  }
  return source
}

const panelSource = compileSfc('components/activity/YishuHuanfuActivityPanel.vue')
const shareSource = compileSfc('components/activity/ShareRewardActivity.vue')
const autumnSource = compileSfc('views/activity-center/AutumnActivityPage.vue')
const milkPageSource = compileSfc('views/activity-center/MilkTeaPage.vue')
const milkWorkSource = compileSfc('views/activity-center/MilkTeaWork.vue')
const milkContentSource = compileSfc('views/activity-center/MilkTeaContent.vue')
const inviteSource = compileSfc('views/activity-center/InviteGiftsPage.vue')
const petDiarySource = compileSfc('views/activity-center/PetDiaryPage.vue')
const petTreasureSource = compileSfc('views/activity-center/PetTreasurePanel.vue')
const mugeSource = compileSfc('views/activity-center/MugePage.vue')

test('70: share & autumn keep state on action failure and preserve logs/tab on log failure', () => {
  for (const source of [shareSource, autumnSource]) {
    const catchBlock = source.slice(source.indexOf('catch (cause: any)'), source.indexOf('finally {'))
    assert.ok(!catchBlock.includes('state.value = null'), 'catch 中不得清空 state')
    assert.match(source, /当前显示的是上次数据/)
    assert.match(source, /logError/)
    const switchFn = source.slice(source.indexOf('function switchLogTab'), source.indexOf('function retry'))
    assert.ok(!switchFn.includes('records.value = []'), '切日志 tab 不得先清空 records')
  }
  assert.match(shareSource, /logTab\.value = requestedTab/)
  assert.match(autumnSource, /logTab\.value = requestedTab/)

  const milkCatch = milkPageSource.slice(milkPageSource.indexOf('catch (error: any)'), milkPageSource.indexOf('finally {'))
  assert.ok(!milkCatch.includes('dialog.value = null'))
  assert.ok(!milkCatch.includes('mainState.value = null'))
  assert.ok(!milkCatch.includes('panelState.value = null'))
  assert.match(milkPageSource, /dialogError/)
  assert.match(milkPageSource, /有未保存的设置修改，确定放弃？/)
  assert.match(milkPageSource, /@refresh="refreshCurrent"/)

  const inviteFn = inviteSource.slice(inviteSource.indexOf('async function refresh(gift?: Gift)'), inviteSource.indexOf('watch([account'))
  assert.ok(!inviteFn.includes('state.value = null'), '兑换前不得清空 state')
  assert.ok(!inviteFn.includes("selected.value = ''\n  error.value"), '提交前不得先清 selected')
  assert.match(inviteSource, /重试兑换/)
})

test('71-74: yishu panel target clarity, per-item counts, confirmations, needsRefresh and busy guards', () => {
  assert.match(panelSource, /当前出售给：/)
  assert.match(panelSource, /设为目标并查价/)
  assert.match(panelSource, /仅查行情/)
  assert.match(panelSource, /改为刚查询的铺子/)
  assert.match(panelSource, /未填写数量将卖出背包全部蜜薯（当前约/)
  assert.ok(!panelSource.includes('exchangeCount = ref'), '不再使用全局共用 exchangeCount')
  assert.match(panelSource, /exchangeCounts = reactive/)
  assert.match(panelSource, /entryTotal\(entry\)/)
  assert.match(panelSource, /entryShortage\(entry\)/)
  assert.match(panelSource, /福气币不足，还差/)
  assert.match(panelSource, /store\.needsRefresh/)
  assert.match(panelSource, /立即刷新核对/)
  assert.match(panelSource, /数据刷新中，请稍后再试/)
  assert.match(panelSource, /:disabled="busy \|\| activity\.daily\.seedClaimed/)
  assert.match(panelSource, /:disabled="busy \|\| !activity\.actions\.share\.enabled/)
})

test('75 & 91: pet diary battle ownership/confirm/stale recovery and charm ticket confirm/auto refresh', () => {
  assert.match(petDiarySource, /watch\(friendId/)
  assert.match(petDiarySource, /readExtra\('friend', gid\)/)
  assert.match(petDiarySource, /好友【\{\{ selectedFriendName \}\}】的宝藏/)
  assert.match(petDiarySource, /askBattle/)
  assert.match(petDiarySource, /最大可能损失：/)
  assert.match(petDiarySource, /重新加载状态并恢复操作/)

  assert.match(petTreasureSource, /ticketRefreshConfirm\.value = true/)
  assert.match(petTreasureSource, /payment, expectedPaidRefreshCount/)
  assert.match(petTreasureSource, /本次将消耗 \{\{ pet\.charms\.refreshCost\.count \}\} 点券刷新锦囊（当前点券余额/)
  assert.match(petTreasureSource, /待护送宝藏按顺序排队；护送状态需从服务器获取最新进度。/)
  assert.ok(!petTreasureSource.includes('无需手动激活'))
  assert.match(petTreasureSource, /watch\(current/)
})

test('92-93: milk tea wage refresh/draft guard and muge resume/restart confirmation', () => {
  assert.match(milkWorkSource, /watch\(remaining/)
  assert.match(milkWorkSource, /emit\('refresh'\)/)
  assert.match(milkWorkSource, /刷新工资状态/)
  assert.match(milkContentSource, /nameDirty/)
  assert.match(milkContentSource, /@update:value="hireDirty = true"/)
  assert.match(milkContentSource, /isSettingsDirty/)
  assert.match(milkContentSource, /@refresh="emit\('refresh'\)"/)

  assert.match(mugeSource, /function continueSurvey/)
  assert.match(mugeSource, /继续上次进度/)
  assert.match(mugeSource, /将清空服务端已保存的 \$\{answerCount\} 个答案并从头开始，确定重新测试？/)
  assert.match(mugeSource, /restartConfirmOpen\.value = true/)
  assert.match(mugeSource, /每题进度已自动保存，可随时回来继续/)
})
