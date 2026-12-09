const schema = `
    create table if not exists counter_resets (
        counter text primary key,
        reset_at integer not null,
        baseline real not null
    );
`

export class CounterResetRepository {
    #statements

    constructor(database) {
        database.exec(schema)
        this.#statements = {
            save: database.prepare(
                'insert into counter_resets (counter, reset_at, baseline) values (?, ?, ?) on conflict (counter) do update set reset_at = excluded.reset_at, baseline = excluded.baseline',
            ),
            all: database.prepare('select counter, reset_at as resetAt, baseline from counter_resets'),
        }
    }

    findAll() {
        return this.#statements.all.all().map((row) => ({ counter: row.counter, resetAt: row.resetAt, baseline: row.baseline }))
    }

    save({ counter, resetAt, baseline }) {
        this.#statements.save.run(counter, resetAt, baseline)
    }
}
