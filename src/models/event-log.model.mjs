const earliestYear = 2020
const fixedLeading = 4
const numericTrailing = 8
const dataCells = 3

function reading(cell) {
    const trimmed = cell?.trim() ?? ''
    if (trimmed === '') return null
    const value = Number(trimmed)
    return Number.isFinite(value) ? value : null
}

function dataOf(cells) {
    const data = cells.slice(fixedLeading, Math.max(fixedLeading, cells.length - numericTrailing)).map((cell) => cell.trim())
    return data.length >= dataCells ? data : [...data, ...Array(dataCells - data.length).fill('')]
}

function toEntry(line) {
    const cells = line.endsWith(',') ? line.slice(0, -1).split(',') : line.split(',')
    const time = cells[0]?.trim() ?? ''
    const numbers = cells.length >= fixedLeading + numericTrailing ? cells.slice(-numericTrailing).map(reading) : Array(numericTrailing).fill(null)
    const [v1, v2, v3, c1, c2, c3, power, energy] = numbers
    return {
        at: Number(time.slice(0, 4)) >= earliestYear ? time : null,
        source: cells[1]?.trim() ?? '',
        event: cells[2]?.trim() ?? '',
        connector: cells[3]?.trim() ?? '',
        data: dataOf(cells),
        volts: [v1, v2, v3],
        amps: [c1, c2, c3],
        power,
        energy,
    }
}

export function parseEventLog(text) {
    const lines = String(text)
        .split(/\r?\n/)
        .filter((line) => line.trim() !== '')
    const body = lines[0]?.startsWith('TS,') ? lines.slice(1) : lines
    return body.map(toEntry)
}
