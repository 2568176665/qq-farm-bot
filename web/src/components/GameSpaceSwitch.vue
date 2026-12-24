<script setup lang="ts">
import type { GameSpace } from '@/components/space-transition'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { SPACE_ENTER_MS, SPACE_LEAVE_MS, spaceTransition } from '@/components/space-transition'
import { getSpaceMenu } from '@/router/menu'
import { useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useRanchStore } from '@/stores/ranch'
import { useToastStore } from '@/stores/toast'

// 给目标页一次短暂的读取机会，较慢的请求继续使用页面自身的加载状态。
const MIN_HOLD_MS = 320
const MAX_HOLD_MS = 1200

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const ranch = useRanchStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(useAccountStore())
const inRanch = computed(() => route.meta.gameSpace === 'ranch')
const label = computed(() => inRanch.value ? '去农场' : '去牧场')
const targetSpace = computed<GameSpace>(() => inRanch.value ? 'farm' : 'ranch')
const targetSpaceLabel = computed(() => targetSpace.value === 'ranch' ? '牧场' : '农场')

const disabledReason = computed(() => {
  if (app.spaceSwitching)
    return '正在切换空间，请稍候'
  if (ranch.busy)
    return '正在执行牧场操作，暂时无法切换'
  return ''
})

const sleep = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms))
const frame = () => new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()))

function waitUntil(ready: () => boolean, timeout: number) {
  return new Promise<void>((resolve) => {
    if (ready())
      return resolve()
    const timer = window.setTimeout(done, timeout)
    const stop = watch(ready, ok => ok && done())
    function done() {
      window.clearTimeout(timer)
      stop()
      resolve()
    }
  })
}

/** 牧场页等待读取结果；农场页的数据由实时推送补齐，渲染两帧即可。 */
async function waitForDestination(target: GameSpace) {
  if (target === 'ranch') {
    await waitUntil(() => !ranch.loading && !ranch.busy && (!!ranch.state || !!ranch.error || !currentAccountId.value), MAX_HOLD_MS)
    return
  }
  await frame()
  await frame()
}

function destinationInfo(target: GameSpace) {
  const baseName = String(route.name || 'dashboard').replace(/^ranch-/, '')
  const targetName = `${target === 'ranch' ? 'ranch-' : ''}${baseName}`
  const item = getSpaceMenu(target === 'ranch').find(entry => entry.name === targetName)
  return {
    path: item ? `/${item.path}` : (target === 'ranch' ? '/ranch' : '/'),
    fallbackToOverview: !item,
  }
}

const destination = computed(() => destinationInfo(targetSpace.value))
const switchTitle = computed(() => {
  if (disabledReason.value)
    return disabledReason.value
  if (destination.value.fallbackToOverview)
    return `${label.value}（当前页面在${targetSpaceLabel.value}无对应页，将前往${targetSpaceLabel.value}概览页）`
  return label.value
})

async function pushDestination(path: string) {
  // router.push 返回非空 NavigationFailure 或 reject 都视为切换失败。
  const failure = await router.push(path)
  if (failure)
    throw new Error('navigation failed')
}

async function switchSpace() {
  if (app.spaceSwitching || ranch.busy)
    return
  const target = targetSpace.value
  const info = destination.value

  if (info.fallbackToOverview) {
    const ok = window.confirm(
      `当前页面在${targetSpaceLabel.value}空间没有对应页面，切换后将离开当前页上下文，前往${targetSpaceLabel.value}概览页（${info.path}）。确定继续切换吗？`,
    )
    if (!ok)
      return
  }

  let failed = false
  app.spaceSwitching = true
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await pushDestination(info.path)
      await nextTick()
    }
    else {
      spaceTransition.value = { target, phase: 'leave' }
      await sleep(SPACE_LEAVE_MS)
      spaceTransition.value = { target, phase: 'hold' }
      const holdStart = performance.now()
      await pushDestination(info.path)
      await nextTick()
      await waitForDestination(target)
      await sleep(Math.max(0, MIN_HOLD_MS - (performance.now() - holdStart)))
      spaceTransition.value = { target, phase: 'enter' }
      await sleep(SPACE_ENTER_MS)
    }
  }
  catch {
    failed = true
  }
  finally {
    spaceTransition.value = null
    app.spaceSwitching = false
  }

  if (failed) {
    toast.error('页面切换失败，请重试')
    return
  }

  await nextTick()
  document.querySelector<HTMLElement>('.page-heading__title')?.focus({ preventScroll: true })
}
</script>

<template>
  <div class="relative inline-flex items-center">
    <NButton
      quaternary
      class="game-space-switch"
      :disabled="Boolean(disabledReason)"
      :title="switchTitle"
      :aria-label="switchTitle"
      @click="switchSpace"
    >
      <template #icon>
        <span class="text-xl" :class="inRanch ? 'i-carbon-sprout' : 'i-carbon-arrows-horizontal'" aria-hidden="true" />
      </template>
      {{ label }}
    </NButton>
    <span
      v-if="disabledReason"
      class="pointer-events-none absolute right-0 top-full z-20 mt-0.5 whitespace-nowrap rounded bg-white px-2 py-0.5 text-[11px] text-gray-600 shadow-md dark:bg-gray-800 dark:text-gray-300"
      role="status"
    >
      {{ disabledReason }}
    </span>
  </div>
</template>
