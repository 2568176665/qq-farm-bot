import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { parse } from 'vue/compiler-sfc'

test('房间拖动只修改草稿，逐件核对保存，换号清除未保存位置', async () => {
  const file = new URL('../src/components/restaurant/RestaurantDecorRoom.vue', import.meta.url)
  const script = parse(fs.readFileSync(file, 'utf8')).descriptor.scriptSetup.content.replace(/^import .*$/gm, '')
  const setup = new Function('computed', 'ref', 'watch', 'useRestaurantStore', 'useToastStore',
    ts.transpile(script, { target: ts.ScriptTarget.ES2022 }) + ';return { stageRef, select, move, save, draft, dirty, proj, selectedId }')
  const pos = { areaType: 102, gridX: 7, gridY: 5, rotation: 2 }
  const item = { instanceId: 77, canDrag: true, pos }
  const calls = []
  const store = reactive({
    accountId: 'a', overview: { layout: { version: 1, furnitures: [item] } },
    runAction: async (...args) => { calls.push(args); return { placed: { ...item, pos: args[2] }, version: 1 } },
  })
  const room = setup(computed, ref, watch, () => store, () => ({ success() {}, info() {} }))
  room.stageRef.value = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: 350 }) }
  function drag(target = item, x = 9) {
    room.select(target, { isPrimary: true, button: 0, pointerId: 1, currentTarget: { setPointerCapture() {} } })
    const p = room.proj(x, 6)
    room.move({ pointerId: 1, clientX: p.x / 2, clientY: p.y / 2 })
  }
  drag()
  assert.equal(pos.gridX, 7)
  assert.equal(room.dirty.value, true)
  assert.equal(calls.length, 0)
  await room.save()
  assert.deepEqual(calls[0], ['layout', '/api/restaurant/furniture/place', { instanceId: 77, ...pos, gridX: 9, gridY: 6 }, 'a'])
  const other = { ...item, instanceId: 78 }
  store.overview.layout.furnitures.push(other)
  drag()
  drag(other, 10)
  store.runAction = async (...args) => {
    calls.push(args)
    const version = ++store.overview.layout.version
    return { placed: { instanceId: args[2].instanceId, pos: args[2] }, version }
  }
  await room.save()
  assert.deepEqual(calls.slice(1).map(c => c[2].instanceId), [77, 78])
  drag()
  drag(other, 10)
  store.runAction = async (...args) => { calls.push(args); return null }
  await room.save()
  assert.equal(calls.length, 4, '首件未确认时停止后续提交')
  store.runAction = async (...args) => {
    calls.push(args)
    store.accountId = 'b'
    return { placed: { instanceId: args[2].instanceId, pos: args[2] }, version: 3 }
  }
  await room.save()
  await nextTick()
  assert.equal(room.draft.value, null)
  await room.save()
  assert.equal(calls.length, 5, '换号中止原账号的批次')
})
