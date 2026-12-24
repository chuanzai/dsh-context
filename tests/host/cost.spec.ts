import assert from 'node:assert/strict'
import {describe, test} from 'vitest'
import {createCostSource, withCost, withDetailCost} from '../../src/host/cost'
import {type SessionCostUsage} from '../../src/shared/types'

describe('cost', () => {
  const USING = {
    deepseek: {'deepseek-v4-flash': {peak: {uncached: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0, output: 1_000_000}, off: {uncached: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 1_000_000}}},
  } satisfies SessionCostUsage

  describe('host cost source', () => {
    test('returns undefined for an absent usage and a settled unpriced read otherwise', () => {
      const cost = createCostSource()
      assert.equal(cost.read(undefined), undefined)
      assert.equal(cost.read(null), undefined)
      assert.deepEqual(cost.read(USING), {usd: null, ready: true})
      assert.equal(cost.usd(USING), null)
      assert.equal(cost.usd(null), null)
      assert.equal(cost.ready(), true)
      assert.equal(cost.version?.(), undefined)
    })

    test('complete never holds without a price book', () => {
      const cost = createCostSource()
      assert.equal(cost.complete(undefined), false)
      assert.equal(cost.complete(null), false)
      assert.equal(cost.complete({}), false)
      assert.equal(cost.complete(USING), false)
    })
  })

  describe('host cost source plumbing', () => {
    test('adds costRead to timeline-shaped values only when a usage exists', () => {
      const cost = createCostSource()
      const plain = {ok: true}
      assert.equal(withCost(undefined, plain), plain)
      assert.equal(withCost(cost, plain), plain)
      const timeline = {ok: true, cost: USING}
      const priced = withCost(cost, timeline)
      assert.notEqual(priced, timeline)
      assert.deepEqual(priced.costRead, {usd: null, ready: true})
    })

    test('wraps detail heads with host cost and passes unusable details through', () => {
      const cost = createCostSource()
      const untouched = {rev: 1}
      assert.deepEqual(withDetailCost(undefined, untouched), untouched)
      const bare = {rev: 1}
      assert.equal(withDetailCost(cost, bare), bare)
      const detail = {rev: 2, head: {ok: true, cost: USING}}
      const wrapped = withDetailCost(cost, detail)
      assert.notEqual(wrapped, detail)
      assert.deepEqual(wrapped.head.costRead, {usd: null, ready: true})
    })
  })
})
