import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, afterEach, before, describe, it } from 'node:test'

import { createCounterStore } from '../counters.mjs'

const firstOfMonth = Date.parse('2026-12-01T08:00:00+02:00')
const minute = 60_000

function reading({ total = 340, a = 120, b = 300 } = {}) {
    return { totalEnergy: total, IEM1: a, IEM2: b }
}

describe('createCounterStore', () => {
    let workDir
    let store
    let clock

    before(async () => {
        workDir = await mkdtemp(join(tmpdir(), 'grizzl-e-counters-'))
    })

    after(async () => {
        await rm(workDir, { recursive: true, force: true })
    })

    afterEach(() => {
        store?.close()
        store = undefined
    })

    function open(name) {
        store?.close()
        store = createCounterStore(join(workDir, `${name}.db`), { now: () => clock })
        return store
    }

    it('knows no reset date before a reset', () => {
        clock = firstOfMonth
        assert.deepEqual(open('fresh').since(reading()), { a: null, b: null })
    })

    it('dates a reset made from the dashboard and keeps it while the counter grows', () => {
        clock = firstOfMonth
        open('dashboard').mark('a', reading({ a: 0 }))
        assert.deepEqual(store.since(reading({ total: 352.4, a: 12.4 })), { a: firstOfMonth, b: null })
    })

    it('notices a reset made from the app while it watches', () => {
        clock = firstOfMonth
        open('elsewhere').observe(reading({ total: 340, b: 300 }))
        clock = firstOfMonth + minute
        store.observe(reading({ total: 340.1, b: 0.05 }))
        assert.deepEqual(store.since(reading({ total: 345, b: 4.95 })), { a: null, b: firstOfMonth + minute })
    })

    it('does not take a charge for a reset', () => {
        clock = firstOfMonth
        open('charging')
        for (const [step, added] of [0, 0.4, 1.1, 2.3].entries()) {
            clock = firstOfMonth + step * minute
            store.observe(reading({ total: 340 + added, a: 120 + added, b: 300 + added }))
        }
        assert.deepEqual(store.since(reading({ total: 342.3, a: 122.3, b: 302.3 })), { a: null, b: null })
    })

    it('keeps the date after a restart', () => {
        clock = firstOfMonth
        open('restart').mark('a', reading({ a: 0 }))
        open('restart')
        assert.deepEqual(store.since(reading({ total: 350, a: 10 })), { a: firstOfMonth, b: null })
    })

    it('stops showing the date once the counter was reset while it was not watching', () => {
        clock = firstOfMonth
        open('unseen').mark('a', reading({ total: 340, a: 0 }))
        open('unseen')
        clock = firstOfMonth + 10 * 24 * 60 * minute
        const afterUnseenReset = reading({ total: 380, a: 2 })
        store.observe(afterUnseenReset)
        assert.deepEqual(store.since(afterUnseenReset), { a: null, b: null })
    })
})
