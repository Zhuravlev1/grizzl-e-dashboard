import { LocaleDefinitions, Locales, sourceLocale } from './locales/index.js'

export { localeForChargerLanguage, Locales } from './locales/index.js'

const textMarker = 'data-i18n'
const localizedAttributes = Object.freeze(['title', 'aria-label', 'placeholder'])
const hasLetter = /\p{L}/u
const registered = []

let active = sourceLocale

export function isLocale(value) {
    return Object.values(Locales).includes(value)
}

export function setLocale(value) {
    active = isLocale(value) ? value : sourceLocale
}

export function locale() {
    return active
}

export function numberLocale() {
    return LocaleDefinitions[active].numberFormat
}

export function dateLocale() {
    return LocaleDefinitions[active].dateFormat
}

function fill(template, params) {
    if (!params) return template
    return template.replace(/\{(\w+)\}/g, (match, name) => (Object.hasOwn(params, name) ? String(params[name]) : match))
}

function entry(id) {
    return LocaleDefinitions[active].dictionary[id] ?? LocaleDefinitions[sourceLocale].dictionary[id]
}

export function t(id, params) {
    const text = entry(id)
    return fill(typeof text === 'string' ? text : id, params)
}

export function tc(id, count, params = {}) {
    const forms = entry(id)
    if (typeof forms !== 'object') return t(id, { count, ...params })
    const category = new Intl.PluralRules(numberLocale()).select(count)
    return fill(forms[category] ?? forms.other, { count, ...params })
}

function marked(root, attribute) {
    const selector = `[${attribute}]`
    const inside = [...root.querySelectorAll(selector)]
    return root instanceof Element && root.matches(selector) ? [root, ...inside] : inside
}

function registerTexts(element) {
    const ids = element.getAttribute(textMarker).split(' ')
    const nodes = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && hasLetter.test(node.nodeValue))
    nodes.forEach((node, index) => {
        const [lead] = node.nodeValue.match(/^\s*/)
        const [trail] = node.nodeValue.match(/\s*$/)
        registered.push(() => {
            node.nodeValue = `${lead}${t(ids[index])}${trail}`
        })
    })
}

function registerAttribute(element, name) {
    const id = element.getAttribute(`${textMarker}-${name}`)
    registered.push(() => element.setAttribute(name, t(id)))
}

export function localizeTree(root) {
    const from = registered.length
    for (const element of marked(root, textMarker)) registerTexts(element)
    for (const name of localizedAttributes) {
        for (const element of marked(root, `${textMarker}-${name}`)) registerAttribute(element, name)
    }
    for (const apply of registered.slice(from)) apply()
}

export function applyLocale() {
    document.documentElement.lang = active
    for (const apply of registered) apply()
}
