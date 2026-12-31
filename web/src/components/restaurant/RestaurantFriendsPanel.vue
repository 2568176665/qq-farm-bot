<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useFriendStore } from '@/stores/friend'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'
import { buildDishNameMap, formatDishName, itemName } from './restaurant-shared'

const store = useRestaurantStore()
const friends = useFriendStore()
const toast = useToastStore()

const visitorGid = ref('')
const validGid = computed(() => /^[1-9]\d*$/.test(visitorGid.value.trim()))
const visitorView = ref<any>(null)
const visitorLoading = ref(false)
const courses = ref<any[] | null>(null)
const selectedCourse = ref<any>(null)
const studyTasks = ref<{ gid: string, desc: string }[]>([])
const courseLoading = ref(false)
const dishNames = computed(() => buildDishNameMap(store.dishCatalog))
let request = 0

watch([visitorGid, () => store.accountId], () => {
  request++
  courses.value = null
  selectedCourse.value = null
  courseLoading.value = false
  visitorView.value = null
}, { flush: 'sync' })

async function loadCourses() {
  if (!validGid.value || courseLoading.value || !store.accountId)
    return
  const current = ++request
  courseLoading.value = true
  courses.value = null
  try {
    const { data } = await api.get('/api/restaurant/study/courses', {
      headers: { 'x-account-id': store.accountId },
      params: { gid: visitorGid.value.trim() },
      skipErrorToast: true,
    })
    if (current !== request)
      return
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '课程读取失败'))
    const target = studyTasks.value.find(t => t.gid === visitorGid.value.trim())
    const preferred = (course: any) => {
      const name = store.overview?.dishCatalog?.find((d: any) => d.recipeId === course.courseId)?.name
      return Number(Boolean(name && target?.desc.includes(name)))
    }
    courses.value = data.data.courses.sort((a: any, b: any) => preferred(b) - preferred(a))
  }
  catch (err) {
    if (current === request)
      toast.error(getApiErrorMessage(err, '课程读取失败'))
  }
  finally {
    if (current === request)
      courseLoading.value = false
  }
}

async function dispatch() {
  const course = selectedCourse.value
  if (!course || !courses.value?.includes(course) || store.actionLoading)
    return
  selectedCourse.value = null
  const current = request
  const result = await store.runAction('study-dispatch', '/api/restaurant/study/dispatch', {
    friendGid: visitorGid.value.trim(),
    courseId: course.courseId,
  })
  if (current !== request || !result)
    return
  courses.value = null
  if (result.dispatchId)
    toast.success('已派遣，可在个人页查看学艺进度')
  else
    toast.info('未返回派遣编号，请先核对学艺进度')
}

watch(() => store.accountId, async (id, _, onCleanup) => {
  let stale = false
  onCleanup(() => { stale = true })
  studyTasks.value = []
  visitorGid.value = ''
  visitorView.value = null
  if (id && !friends.friends.length)
    void friends.fetchFriendsCache(id)
  if (!id)
    return
  try {
    const { data } = await api.get('/api/restaurant/tasks', { headers: { 'x-account-id': id }, skipErrorToast: true })
    if (stale || !data?.ok || !Array.isArray(data.data))
      return
    studyTasks.value = data.data.flatMap((task: any) => {
      const desc = String(task.desc || '')
      const gid = desc.match(/好友\s*(?:GID|ID)?\s*[:：#]?\s*([1-9]\d*)/i)?.[1]
      return gid && desc.includes('偷师') && task.unlocked && !task.claimed && !task.canClaim ? [{ gid, desc }] : []
    })
  }
  catch {
    // 任务不可用时仍支持手动选课。
  }
}, { immediate: true })

async function fetchVisitor() {
  const gid = visitorGid.value.trim()
  const account = store.accountId
  if (!validGid.value || !account)
    return
  visitorLoading.value = true
  try {
    const res = await store.runAction('visitor', '/api/restaurant/visit-friend', { hostGid: gid })
    if (account !== store.accountId || gid !== visitorGid.value.trim())
      return
    visitorView.value = res
    if (res)
      toast.success(`已清好友餐厅垃圾 ${res.cleanedCount || 0} 个`)
    else if (store.actionError)
      toast.error(store.actionError)
  }
  finally {
    visitorLoading.value = false
  }
}
</script>

<template>
  <div class="personal-panel">
    <section class="farm-card rounded-2xl p-4">
      <h3 class="text-sm text-ink font-bold">
        好友餐厅串门与学艺
      </h3>
      <p class="mt-1 text-xs text-ink-3">
        前往好友餐厅清理垃圾可获得餐厅经验（每位好友每日奖励次数有限，清理不消耗道具）。
      </p>
      <BaseButton v-for="task in studyTasks" :key="task.desc" size="sm" :disabled="!!store.actionLoading" @click="visitorGid = task.gid; loadCourses()">
        {{ task.desc }}
      </BaseButton>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <select v-if="friends.friends.length" v-model="visitorGid" aria-label="选择好友" class="max-w-full border border-line rounded-lg bg-surface1 p-2 text-sm text-ink">
          <option value="">
            选择好友
          </option>
          <option v-for="friend in friends.friends" :key="friend.gid" :value="String(friend.gid)">
            {{ friend.name }}（{{ friend.gid }}）
          </option>
        </select>
        <BaseButton variant="secondary" :loading="friends.loading" @click="friends.fetchFriends(store.accountId)">
          {{ friends.friends.length ? '刷新好友' : '加载好友' }}
        </BaseButton>
        <BaseInput v-model="visitorGid" placeholder="输入好友 GID" class="w-48" />
        <BaseButton variant="primary" :disabled="!validGid" :loading="visitorLoading" @click="fetchVisitor">
          进入并清理
        </BaseButton>
        <BaseButton variant="secondary" :disabled="!validGid || !!store.actionLoading" :loading="courseLoading" @click="loadCourses">
          查看课程
        </BaseButton>
      </div>
      <p v-if="friends.friendsListState === 'error'" class="mt-2 text-xs text-danger">
        {{ friends.friendsError }}
      </p>
      <p v-else-if="friends.friendsListState === 'ready' && !friends.friends.length" class="mt-2 text-xs text-ink-3">
        暂无好友，可手动输入 GID。
      </p>
      <div v-if="visitorView" class="mt-3 border border-info-border rounded-xl px-3 py-2 text-xs text-ink-2">
        好友 {{ visitorView.hostGid }}：清垃圾 {{ visitorView.cleanedCount || 0 }} 个，+{{ visitorView.expGain || 0 }} 餐厅经验
      </div>
    </section>
    <section v-if="courses" class="farm-card rounded-2xl p-4">
      <h3 class="text-sm text-ink font-bold">
        可学课程
      </h3>
      <p v-if="!courses.length" class="mt-2 text-xs text-ink-3">
        该好友暂无可学课程。
      </p>
      <div v-for="course in courses" :key="course.courseId" class="mt-3 flex items-center justify-between gap-2 text-sm text-ink">
        <div>
          {{ formatDishName(course.courseId, dishNames) }} · 等级 {{ course.courseTier }}
          <p v-if="course.rewardPreview" class="mt-1 text-xs text-ink-3">
            预计奖励 {{ itemName(course.rewardPreview.id) }} × {{ course.rewardPreview.count }}
          </p>
        </div>
        <BaseButton size="sm" :disabled="!!store.actionLoading || !course.courseId" @click="selectedCourse = course">
          派遣学艺
        </BaseButton>
      </div>
    </section>
    <ConfirmModal
      v-if="selectedCourse" :show="true" title="确认派遣学艺"
      :message="`前往好友 ${visitorGid} 学习「${formatDishName(selectedCourse.courseId, dishNames)}」？可能产生学费，具体金额以游戏结算为准。`"
      @cancel="selectedCourse = null" @confirm="dispatch"
    />
  </div>
</template>
