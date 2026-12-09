;(() => {
    const locales = ['en', 'uk']
    const [sourceLocale, ...translatedLocales] = locales
    const root = document.documentElement
    const read = (key) => {
        try {
            return localStorage.getItem(key)
        } catch {
            return null
        }
    }

    const theme = read('grizzl-e.theme')
    if (theme === 'light' || theme === 'dark') root.dataset.theme = theme

    const saved = read('grizzl-e.locale')
    const browserLanguages = navigator.languages ?? [navigator.language]
    const preferred = browserLanguages.map((language) => translatedLocales.find((code) => new RegExp(`^${code}\\b`, 'i').test(language))).find(Boolean)
    root.lang = locales.includes(saved) ? saved : (preferred ?? sourceLocale)

    if (root.lang !== sourceLocale) {
        root.dataset.localizing = ''
        setTimeout(() => delete root.dataset.localizing, 1500)
    }
})()
