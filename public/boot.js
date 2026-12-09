;(() => {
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
    const prefersUkrainian = (navigator.languages ?? [navigator.language]).some((language) => /^uk\b/i.test(language))
    root.lang = saved === 'uk' || saved === 'en' ? saved : prefersUkrainian ? 'uk' : 'en'

    if (root.lang !== 'en') {
        root.dataset.localizing = ''
        setTimeout(() => delete root.dataset.localizing, 1500)
    }
})()
