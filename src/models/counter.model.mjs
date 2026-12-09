import { isNumber } from '../utils/number.mjs'

export const CounterFields = Object.freeze({ a: 'IEM1', b: 'IEM2' })
export const CounterActions = Object.freeze({ resetCounterA: 'a', resetCounterB: 'b' })

export const baselineToleranceKwh = 0.5

export function baselineOf(raw, counter) {
    const total = raw?.totalEnergy
    const value = raw?.[CounterFields[counter]]
    return isNumber(total) && isNumber(value) ? total - value : null
}
