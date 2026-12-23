import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { filterSolarEvents } from '../src/utils/solar-calendar.ts'

const seasons = [
  { id: 4, eventIds: [405] },
  { id: 1, eventIds: [401] },
]

test('节令面板保留当前季度与未归属任何季度的节令', () => {
  const events = [
    { id: 405, name: '大雪' },
    { id: 406, name: '冬至' },
    { id: 401, name: '春分' },
  ]
  assert.deepEqual(filterSolarEvents(events, seasons[0], seasons).map(v => v.id), [405, 406])
})

test('未选季度时展示全部节令', () => {
  const events = [{ id: 405 }, { id: 406 }]
  assert.deepEqual(filterSolarEvents(events, undefined, seasons).map(v => v.id), [405, 406])
})
