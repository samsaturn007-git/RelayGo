import { DatabaseSync } from 'node:sqlite'
import { defaults, policySchema, type Policy, type Summary, type Turn } from './model.js'

const fields = [
  'id',
  'time',
  'model',
  'reason',
  'outcome',
  'target',
  'detail',
  'primary_input',
  'primary_output',
  'primary_usd',
  'fallback_input',
  'fallback_output',
  'fallback_usd',
]

function csvCell(value: unknown) {
  const s = String(value ?? '')
  return '"' + (/^[\s=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"'
}

const summary = `count(*) AS count, count(reason) AS refusals,
  coalesce(sum(outcome='Switched'), 0) AS switched,
  coalesce(sum(coalesce(primary_usd,0) + coalesce(fallback_usd,0)), 0) AS cost,
  coalesce(sum(primary_usd IS NULL OR (fallback_input IS NOT NULL AND fallback_usd IS NULL)), 0) AS unpriced`

export class Store {
  db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, policy TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS turns(
        id TEXT PRIMARY KEY, time INTEGER NOT NULL, model TEXT NOT NULL, reason TEXT,
        outcome TEXT NOT NULL, target TEXT, detail TEXT NOT NULL,
        primary_input INTEGER, primary_output INTEGER, primary_usd REAL,
        fallback_input INTEGER, fallback_output INTEGER, fallback_usd REAL
      );
      CREATE INDEX IF NOT EXISTS by_time ON turns(time DESC);
    `)
  }
  get policy(): Policy {
    const row = this.db.prepare('SELECT policy FROM settings WHERE id=1').get()
    return row ? policySchema.parse(JSON.parse(String(row.policy))) : structuredClone(defaults)
  }
  set policy(p: Policy) {
    this.db
      .prepare('INSERT OR REPLACE INTO settings VALUES (1, ?)')
      .run(JSON.stringify(policySchema.parse(p)))
  }
  save(t: Turn) {
    this.db
      .prepare(`INSERT OR REPLACE INTO turns VALUES (${fields.map(() => '?')})`)
      .run(
        t.id,
        t.time,
        t.model,
        t.reason,
        t.outcome,
        t.target,
        t.detail,
        t.primary.input,
        t.primary.output,
        t.primary.cost,
        t.fallback?.input ?? null,
        t.fallback?.output ?? null,
        t.fallback?.cost ?? null,
      )
  }
  summary(now = Date.now()) {
    const since = now - 86400000
    const aggregate = this.db
      .prepare(`SELECT ${summary} FROM turns WHERE time BETWEEN ? AND ?`)
      .get(since, now) as unknown as Summary
    const bins = this.db
      .prepare(
        `SELECT min(23,CAST((time-?)/3600000 AS INTEGER)) AS hour, ${summary} FROM turns WHERE time BETWEEN ? AND ? GROUP BY hour`,
      )
      .all(since, since, now)
    const series = Array.from(
      { length: 24 },
      (_, i) =>
        bins.find((b) => b.hour === i) ?? { count: 0, refusals: 0, switched: 0, cost: 0, unpriced: 0 },
    ) as unknown as Summary[]
    return { summary: aggregate, series }
  }
  get lastModel() {
    return this.db.prepare('SELECT model FROM turns ORDER BY time DESC, rowid DESC LIMIT 1').get()?.model as
      string | undefined
  }
  private filter(query: string, status: string) {
    if (!query && !status) return { sql: 'FROM turns', args: [] }
    const sql = `FROM turns WHERE (?='' OR
      instr(lower(replace(replace(concat_ws(' ',id,model,reason,outcome,target,detail),'-',' '),'.',' ')),lower(?)) > 0)
      AND (?='' OR outcome = ? OR (?='Refusals' AND reason IS NOT NULL))`
    return { sql, args: [query, query.replace(/[.-]/g, ' '), status, status, status] }
  }
  list(query = '', status = '', offset = 0, limit = 20) {
    const { sql, args } = this.filter(query, status)
    const total = Number(this.db.prepare('SELECT count(*) ' + sql).get(...args)?.['count(*)'])
    const rows = this.db
      .prepare('SELECT * ' + sql + ' ORDER BY time DESC, rowid DESC LIMIT ? OFFSET ?')
      .all(...args, limit, offset)
      .map((row) => {
        const {
          primary_input,
          primary_output,
          primary_usd,
          fallback_input,
          fallback_output,
          fallback_usd,
          ...base
        } = row
        return {
          ...base,
          primary: { input: primary_input, output: primary_output, cost: primary_usd },
          fallback:
            fallback_input == null
              ? null
              : { input: fallback_input, output: fallback_output, cost: fallback_usd },
        }
      }) as unknown as Turn[]
    return { total, rows }
  }
  *csv(query: string, status: string) {
    const { sql, args } = this.filter(query, status)
    yield fields.join(',') + '\r\n'
    for (const row of this.db.prepare('SELECT * ' + sql + ' ORDER BY time DESC').iterate(...args)) {
      row.time = new Date(Number(row.time)).toISOString()
      yield fields.map((f) => csvCell(row[f])).join(',') + '\r\n'
    }
  }
}
