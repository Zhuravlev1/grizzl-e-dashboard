const sampleColumns = Object.freeze(['t', 'v', 'a', 'kw', 'kwh', 'cost', 'relay', 'plug', 'rate', 'price'])

const schema = `
    create table if not exists charges (
        id text primary key,
        started_at integer not null,
        recorded_from integer not null,
        ended_at integer
    );
    create table if not exists samples (
        charge_id text not null references charges (id),
        t integer not null,
        v real,
        a real,
        kw real,
        kwh real,
        cost real,
        relay real,
        plug real,
        rate integer,
        price real
    );
    create index if not exists samples_by_charge on samples (charge_id, t);
`

function plain(row) {
    return row ? { ...row } : null
}

export class ChargeRepository {
    #statements

    constructor(database) {
        database.exec(schema)
        this.#statements = {
            create: database.prepare('insert into charges (id, started_at, recorded_from) values (?, ?, ?)'),
            addSample: database.prepare(`insert into samples (charge_id, ${sampleColumns.join(', ')}) values (?, ${sampleColumns.map(() => '?').join(', ')})`),
            finish: database.prepare('update charges set ended_at = ? where id = ? and ended_at is null'),
            byId: database.prepare('select id, started_at as startedAt, recorded_from as recordedFrom, ended_at as endedAt from charges where id = ?'),
            unfinished: database.prepare('select id, started_at as startedAt, recorded_from as recordedFrom from charges where ended_at is null order by started_at desc'),
            samples: database.prepare(`select ${sampleColumns.join(', ')} from samples where charge_id = ? order by t`),
            lastSample: database.prepare(`select ${sampleColumns.join(', ')} from samples where charge_id = ? order by t desc limit 1`),
            latest: database.prepare('select id, started_at as startedAt, recorded_from as recordedFrom, ended_at as endedAt from charges order by started_at desc limit 1'),
            chargingPower: database.prepare('select avg(kw) as kw from samples where charge_id = ? and a >= ?'),
            recorded: database.prepare(`
                select c.id, c.started_at as startedAt, c.recorded_from as recordedFrom, c.ended_at as endedAt, count(s.t) as samples
                from charges c join samples s on s.charge_id = c.id
                group by c.id
                order by c.started_at desc
            `),
        }
    }

    create({ id, startedAt, recordedFrom }) {
        this.#statements.create.run(id, startedAt, recordedFrom)
    }

    addSample(id, sample) {
        this.#statements.addSample.run(id, ...sampleColumns.map((column) => sample[column] ?? null))
    }

    finish(id, endedAt) {
        this.#statements.finish.run(endedAt, id)
    }

    findById(id) {
        return plain(this.#statements.byId.get(id))
    }

    findUnfinished() {
        return this.#statements.unfinished.all().map((row) => ({ ...row, lastSample: this.findLastSample(row.id) }))
    }

    findRecorded() {
        return this.#statements.recorded.all()
    }

    findSamples(id) {
        return this.#statements.samples.all(id).map(plain)
    }

    findLastSample(id) {
        return plain(this.#statements.lastSample.get(id))
    }

    findLatest() {
        return plain(this.#statements.latest.get())
    }

    findChargingPower(id, minAmps) {
        return this.#statements.chargingPower.get(id, minAmps)?.kw ?? null
    }
}
