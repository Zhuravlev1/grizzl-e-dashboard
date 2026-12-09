const errorState = 7
const externalLimitCode = 9

export function isUnderExternalLimit(raw) {
    return raw.state !== errorState && raw.subState === externalLimitCode
}
