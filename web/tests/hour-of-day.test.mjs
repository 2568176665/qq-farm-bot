import assert from 'node:assert/strict'
import test from 'node:test'
import { loadSource } from './load-source.mjs'

const { parseHourOfDay } = loadSource('utils/hour-of-day.ts')

test('hours accept midnight and 23 but reject empty, decimal, nonnumeric and out-of-range drafts', () => {
  for (const hour of [0, 10, 23, '0', '10', '23'])
    assert.equal(parseHourOfDay(hour), Number(hour))
  for (const value of [-1, 24, 1.5, '', ' ', '10.5', '10abc', '1e1', '0x10', null, undefined, true, [], {}, Infinity, Number.NaN])
    assert.equal(parseHourOfDay(value), null)
})
