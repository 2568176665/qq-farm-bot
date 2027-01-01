<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'
import {
  buildDishNameMap,
  formatDishName,
  formatTime,
  recipeStatusLabel,
  useRestaurantCycleOptions,
} from './restaurant-shared'

const store = useRestaurantStore()
const toast = useToastStore()
const options = useRestaurantCycleOptions()

const trialRecipeId = ref<number | null>(null)
const trialMaterialIds = ref('')

const trialDish = computed(() => store.dishCatalog?.dishes?.find((dish: any) => dish.recipeId === trialRecipeId.value))
const trialIngredients = computed(() => trialDish.value?.candidateIngredients || [])
const requiredCount = computed(() => trialDish.value?.ingredientCount || 2)
const recipes = computed<any[]>(() => store.overview?.recipes || [])
const dishNameMap = computed(() => buildDishNameMap(store.dishCatalog))

onMounted(() => {
  if (store.overview?.available && !store.dishCatalog && store.accountId)
    void store.fetchDishCatalog(store.accountId)
})

async function researchRecipe(r: any) {
  const res = await store.runAction(`research-${r.recipeId}`, '/api/restaurant/recipe/research', { recipeId: r.recipeId })
  if (res)
    toast.success(`已发起研究 ${r.recipeId}，成本 ${res.cost?.count || 0} 餐厅金币`)
  else if (store.actionError)
    toast.error(store.actionError)
}

function startTrial(r: any) {
  trialRecipeId.value = r.recipeId
  trialMaterialIds.value = ''
}

async function submitTrial() {
  if (!trialRecipeId.value)
    return
  const ids = trialMaterialIds.value.trim().split(/[,，\s]+/).map(Number)
  if (ids.length !== requiredCount.value || new Set(ids).size !== ids.length || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    toast.warning(`请填写 ${requiredCount.value} 个不同的食材 ID`)
    return
  }
  const res = await store.runAction('trial', '/api/restaurant/recipe/trial', { recipeId: trialRecipeId.value, materialIds: ids })
  if (res) {
    trialRecipeId.value = null
    toast[res.success ? 'success' : 'info'](res.success
      ? `配方匹配成功！研究费 ${res.researchCost?.count || 0} 餐厅金币`
      : '配方未匹配，请更换食材组合')
  }
  else if (store.actionError) {
    toast.error(store.actionError)
  }
}

async function researchStep() {
  const res = await store.runAction('research-step', '/api/restaurant/research/step', {
    minGold: Number(options.value.minRestockGold) || 0,
    autoTrial: true,
  })
  if (res?.startedRecipeId)
    toast.success(res.reason || '已发起研发')
  else if (res)
    toast.info(res.reason || '本次未发起研发')
  else if (store.actionError)
    toast.error(store.actionError)
}
</script>

<template>
  <div class="personal-panel">
    <section class="farm-card rounded-2xl p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-sm text-ink font-bold">
          菜谱研究进度（{{ recipes.length }}）
        </h3>
        <BaseButton size="sm" variant="secondary" :loading="store.actionLoading === 'research-step'" @click="researchStep">
          推进一次菜谱研发（含试菜）
        </BaseButton>
      </div>

      <div class="mt-3 overflow-x-auto">
        <table class="w-full text-left text-xs">
          <thead class="text-ink-3">
            <tr>
              <th class="py-1 pr-2">
                菜品名称
              </th>
              <th class="py-1 pr-2">
                类型
              </th>
              <th class="py-1 pr-2">
                状态
              </th>
              <th class="py-1 pr-2">
                研究结束
              </th>
              <th class="py-1 pr-2">
                操作
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in recipes" :key="r.recipeId" class="border-t border-info-border">
              <td class="py-1.5 pr-2">
                <div class="text-ink font-medium">
                  {{ formatDishName(r.recipeId, dishNameMap) }}
                </div>
                <div class="text-ink-3">
                  ID {{ r.recipeId }}
                </div>
              </td>
              <td class="py-1.5 pr-2">
                {{ r.kind || '菜品' }}
              </td>
              <td class="py-1.5 pr-2">
                {{ r.status === 1 && r.trialPassed ? '可研究' : recipeStatusLabel(r.status) }}
              </td>
              <td class="py-1.5 pr-2 tabular-nums">
                {{ r.researchEndMs ? formatTime(r.researchEndMs) : '-' }}
              </td>
              <td class="flex flex-wrap gap-1 py-1.5 pr-2">
                <BaseButton
                  v-if="r.status === 1 && !r.trialPassed"
                  size="sm"
                  variant="ghost"
                  @click="startTrial(r)"
                >
                  试菜
                </BaseButton>
                <BaseButton
                  v-if="r.status === 1 && r.trialPassed"
                  size="sm"
                  variant="ghost"
                  :loading="store.actionLoading === `research-${r.recipeId}`"
                  @click="researchRecipe(r)"
                >
                  发起研究
                </BaseButton>
                <span v-if="r.status === 4" class="text-ink-3">研究计时中</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!recipes.length" class="mt-2 text-xs text-ink-3">
        未读取到菜谱进度。
      </p>
      <p class="mt-2 text-xs text-ink-3">
        试菜用于匹配菜谱配方。试菜成功后即可发起研发（会消耗餐厅金币）；每道菜的候选食材可在「菜谱目录」页签查看。
      </p>
      <div v-if="trialRecipeId" class="mt-2 flex flex-wrap items-center gap-2 border border-info-border rounded-xl p-2">
        <span class="text-xs text-ink-2">「{{ formatDishName(trialRecipeId, dishNameMap) }}」试菜食材（{{ requiredCount }} 个不同 ID，逗号分隔）</span>
        <p v-if="trialIngredients.length" class="w-full text-xs text-ink-2">
          候选食材：{{ trialIngredients.map((item: any) => `${item.name}（${item.id}）`).join('、') }}
        </p>
        <BaseInput v-model="trialMaterialIds" placeholder="用逗号分隔食材 ID" class="w-48" />
        <BaseButton size="sm" variant="primary" :loading="store.actionLoading === 'trial'" @click="submitTrial">
          提交试菜
        </BaseButton>
        <BaseButton size="sm" variant="ghost" @click="trialRecipeId = null">
          取消
        </BaseButton>
      </div>
    </section>
  </div>
</template>
