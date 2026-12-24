import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import * as vue from 'vue'
import { loadSource } from './load-source.mjs'

function readComponent(relative) {
  return readFileSync(new URL(`../src/components/${relative}`, import.meta.url), 'utf8')
}

function runSetup(relative, exportsToReturn, options = {}) {
  const source = readComponent(relative)
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script, `${relative} should have a script setup block`)
  const { outputText } = ts.transpileModule(script, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const watchers = []
  const module = { exports: {} }
  const vueMock = {
    ...vue,
    useAttrs: () => options.attrs || {},
    useId: () => options.uid || 'test-fallback-id',
    watch: (sourceRef, callback) => {
      watchers.push(callback)
      return () => {}
    },
  }
  const requireMock = (id) => {
    if (id === 'vue')
      return vueMock
    if (id === '@/utils/hour-of-day')
      return loadSource('utils/hour-of-day.ts')
    return {}
  }
  let modelRef = vue.ref(options.model)
  const events = options.events || []
  const fn = new Function(
    'require',
    'module',
    'exports',
    'defineOptions',
    'defineProps',
    'defineEmits',
    'defineModel',
    `${outputText}\nreturn { ${exportsToReturn.join(', ')} }`,
  )
  const result = fn(
    requireMock,
    module,
    module.exports,
    () => {},
    () => options.props || {},
    () => (...args) => events.push(args),
    () => modelRef,
  )
  return { ...result, watchers, getModel: () => modelRef.value, modelRef, events }
}

test('BaseInput/BaseTextarea label 的 for 指向内部原生控件 id，优先外部 id 且兜底 useId', () => {
  for (const name of ['BaseInput.vue', 'BaseTextarea.vue']) {
    const source = readComponent(`ui/${name}`)
    assert.match(source, /<label[^>]*:for="inputId"/)
    assert.match(source, /:input-props="nativeInputProps"/)
    assert.doesNotMatch(source, /:for="String\(attrs\.id \|\| ''\)"/)

    const fallback = runSetup(`ui/${name}`, ['inputId', 'nativeInputProps', 'forwardedAttrs'], { props: {}, attrs: {} })
    assert.equal(fallback.inputId.value, 'test-fallback-id')
    assert.equal(fallback.nativeInputProps.value.id, 'test-fallback-id')

    const fromAttrs = runSetup(`ui/${name}`, ['inputId', 'nativeInputProps', 'forwardedAttrs'], { props: {}, attrs: { id: 'from-attr' } })
    assert.equal(fromAttrs.inputId.value, 'from-attr')
    assert.equal(fromAttrs.nativeInputProps.value.id, 'from-attr')
    assert.equal(fromAttrs.forwardedAttrs.value.id, undefined)

    const fromProps = runSetup(`ui/${name}`, ['inputId', 'nativeInputProps'], { props: { id: 'from-prop' }, attrs: { id: 'ignored-attr' } })
    assert.equal(fromProps.inputId.value, 'from-prop')
    assert.equal(fromProps.nativeInputProps.value.id, 'from-prop')
  }
})

test('BaseSelect 的 label 关联 select id，点击时聚焦内部选择控件且尊重禁用态', () => {
  const source = readComponent('ui/BaseSelect.vue')
  assert.match(source, /<label[^>]*:for="selectId"[^>]*@click="handleLabelClick"/)
  assert.match(source, /<NSelect[^>]*:id="selectId"/)

  const ctx = runSetup('ui/BaseSelect.vue', ['selectId', 'handleLabelClick', 'selectRef'], {
    props: { id: 'seed-select', label: '种子', filterable: false, disabled: false },
  })
  assert.equal(ctx.selectId.value, 'seed-select')
  let focused = 0
  let inputFocused = 0
  let prevented = 0
  ctx.selectRef.value = { focus: () => { focused += 1 }, focusInput: () => { inputFocused += 1 } }
  ctx.handleLabelClick({ preventDefault: () => { prevented += 1 } })
  assert.equal(prevented, 1)
  assert.equal(focused, 1)

  // filterable 模式直接聚焦内部搜索输入框
  const filterable = runSetup('ui/BaseSelect.vue', ['handleLabelClick', 'selectRef'], {
    props: { filterable: true, disabled: false },
  })
  filterable.selectRef.value = { focus: () => { focused += 1 }, focusInput: () => { inputFocused += 1 } }
  filterable.handleLabelClick({ preventDefault() {} })
  assert.equal(inputFocused, 1)

  const disabled = runSetup('ui/BaseSelect.vue', ['handleLabelClick', 'selectRef'], {
    props: { filterable: false, disabled: true },
  })
  disabled.selectRef.value = { focus: () => { focused += 1 } }
  disabled.handleLabelClick({ preventDefault() {} })
  assert.equal(focused, 1)
})

test('BaseModal/ConfirmModal 开启 auto-focus，ConfirmModal loading 与短时间连点不重复发出 confirm', () => {
  const baseModal = readComponent('ui/BaseModal.vue')
  const confirmModal = readComponent('ConfirmModal.vue')
  assert.match(baseModal, /:auto-focus="true"/)
  assert.doesNotMatch(baseModal, /:auto-focus="false"/)
  assert.match(confirmModal, /:auto-focus="true"/)
  assert.doesNotMatch(confirmModal, /:auto-focus="false"/)
  assert.match(confirmModal, /:disabled="loading"/)
  assert.match(confirmModal, /@keydown="handleKeydown"/)

  const events = []
  const props = { show: true, loading: false }
  const ctx = runSetup('ConfirmModal.vue', ['handleConfirm', 'handleKeydown'], { props, events })
  const now = 10_000
  const originalNow = Date.now
  Date.now = () => now
  try {
    ctx.handleConfirm()
    ctx.handleConfirm()
    assert.deepEqual(events, [['confirm']])

    // loading 期间无论点击还是回车都完全忽略
    props.loading = true
    ctx.handleKeydown({ key: 'Enter', isComposing: false, preventDefault() {} })
    ctx.handleConfirm()
    assert.deepEqual(events, [['confirm']])

    // 非输入法组合状态的 Enter 触发确认，loading 恢复后仍受防连点窗口保护
    props.loading = false
    let prevented = 0
    ctx.handleKeydown({ key: 'Enter', isComposing: true, preventDefault: () => { prevented += 1 } })
    ctx.handleKeydown({ key: 'Enter', isComposing: false, repeat: true, preventDefault: () => { prevented += 1 } })
    assert.equal(prevented, 0)
    ctx.handleKeydown({ key: 'Enter', isComposing: false, preventDefault: () => { prevented += 1 } })
    assert.equal(prevented, 1)
    assert.deepEqual(events, [['confirm']])

    // 间隔超过防连点窗口，或重新打开弹窗后，可以再次确认
    Date.now = () => now + 501
    ctx.handleConfirm()
    assert.equal(events.length, 2)
    ctx.watchers[0](true)
    ctx.handleConfirm()
    assert.equal(events.length, 3)
  }
  finally {
    Date.now = originalNow
  }
})

test('HourInput 空值/无效草稿步进以 0 为基准且 help 以可见小字展示并关联 aria-describedby', () => {
  const source = readComponent('ui/HourInput.vue')
  assert.match(source, /v-if="help"[^>]*>\{\{ help \}\}<\/span>/)
  assert.match(source, /`?\$\{id\}-help`?/)

  for (const [initial, offset, expected] of [['', 1, 1], ['', -1, 23], ['abc', 1, 1], ['abc', -1, 23], [null, 1, 1], [5, 1, 6], [23, 1, 0], [0, -1, 23]]) {
    const ctx = runSetup('ui/HourInput.vue', ['step'], { props: { label: '时刻', disabled: false }, model: initial })
    ctx.step(offset)
    assert.equal(ctx.getModel(), expected, `${String(initial)} step ${offset} should be ${expected}`)
  }

  const disabled = runSetup('ui/HourInput.vue', ['step'], { props: { label: '时刻', disabled: true }, model: '' })
  disabled.step(1)
  assert.equal(disabled.getModel(), '')
})
