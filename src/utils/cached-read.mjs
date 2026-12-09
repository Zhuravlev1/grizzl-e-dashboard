export function cachedRead(load, maxAgeMs, project = (data) => data) {
    let latest
    let pending
    let generation = 0

    function read() {
        if (latest && Date.now() - latest.fetchedAt < maxAgeMs) return Promise.resolve(latest)
        if (pending) return pending
        const startedIn = generation
        const current = load()
            .then((data) => {
                const entry = { fetchedAt: Date.now(), data: project(data) }
                if (startedIn === generation) latest = entry
                return entry
            })
            .finally(() => {
                if (pending === current) pending = undefined
            })
        pending = current
        return current
    }

    read.invalidate = () => {
        latest = undefined
        pending = undefined
        generation += 1
    }
    return read
}
