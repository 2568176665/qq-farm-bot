import assert from 'node:assert/strict'
import test from 'node:test'
import { saveBulkAccountSettings } from '../src/utils/bulk-account-settings.mjs'

function copy(value) {
  return structuredClone(value)
}

function createMockApi(initialConfig, saveStatus = 'confirmed') {
  let storedConfig = copy(initialConfig)
  const calls = []
  return {
    calls,
    async get(url, options) {
      calls.push({ method: 'GET', url, options })
      return { data: { ok: true, data: copy(storedConfig) } }
    },
    async post(url, payload, options) {
      calls.push({ method: 'POST', url, payload: copy(payload), options })
      storedConfig = {
        ...storedConfig,
        ...copy(payload),
        automation: { ...storedConfig.automation, ...copy(payload.automation) },
      }
      return {
        data: {
          ok: saveStatus !== 'unconfirmed',
          saved: true,
          confirmed: saveStatus === 'confirmed',
          unconfirmed: saveStatus === 'unconfirmed',
          status: saveStatus,
          error: saveStatus === 'unconfirmed' ? 'worker 未确认' : undefined,
          data: copy(storedConfig),
        },
      }
    },
  }
}

test('批量保存把策略、偷菜与自动化写到目标账号并带上该账号的 x-account-id', async () => {
  const initial = {
    plantingStrategy: 'level',
    intervals: { farmMin: 10, farmMax: 20 },
    automation: { friend: true, friend_steal: false, close_friend_auto_reward: true },
  }
  const source = {
    plantingStrategy: 'max_profit',
    preferredSeedId: 20001,
    intervals: { farmMin: 30, farmMax: 50 },
    stealDelaySeconds: 10,
    automation: { farm: true, sell: true, friend_steal: true, close_friend_auto_reward: false },
  }
  const api = createMockApi(initial)
  const result = await saveBulkAccountSettings(api, 'acc-2', source)

  assert.equal(result.saved, true)
  assert.equal(result.status, 'confirmed')

  const postCall = api.calls.find(call => call.method === 'POST')
  assert.equal(postCall.url, '/api/settings/save')
  assert.deepEqual(postCall.options.headers['x-account-id'], 'acc-2')
  assert.equal(postCall.payload.plantingStrategy, 'max_profit')
  assert.equal(postCall.payload.stealDelaySeconds, 10)
  assert.deepEqual(postCall.payload.intervals, { farmMin: 30, farmMax: 50 })
  assert.equal(postCall.payload.automation.friend_steal, true)
  // 未在源配置里出现的键不覆盖目标账号原有值
  assert.equal(postCall.payload.automation.friend, undefined)
})

test('worker 未确认时返回 unconfirmed 并带出告警', async () => {
  const api = createMockApi({ plantingStrategy: 'level', automation: {} }, 'unconfirmed')
  const result = await saveBulkAccountSettings(api, 'acc-1', {
    plantingStrategy: 'max_profit',
    automation: { farm: true },
  })
  assert.equal(result.status, 'unconfirmed')
  assert.match(result.warning, /未确认/)
})

test('账号停止时返回 stopped 状态', async () => {
  const api = createMockApi({ plantingStrategy: 'level', automation: {} }, 'stopped')
  const result = await saveBulkAccountSettings(api, 'acc-1', {
    plantingStrategy: 'max_profit',
    automation: { farm: true },
  })
  assert.equal(result.status, 'stopped')
  assert.match(result.warning, /下次启动/)
})

test('服务端未确认 saved=true 时抛错', async () => {
  const api = {
    async get() { return { data: { ok: true, data: { automation: {} } } } },
    async post() { return { data: { ok: false, error: '写入失败' } } },
  }
  await assert.rejects(
    () => saveBulkAccountSettings(api, 'acc-1', { automation: { farm: true } }),
    /写入失败/,
  )
})
