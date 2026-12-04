// Minimal in-memory D1 stand-in for the recruitment test suite.
// Supports the SQL shapes the worker actually uses: CREATE TABLE/INDEX,
// INSERT OR IGNORE, INSERT ... ON CONFLICT DO UPDATE ... RETURNING,
// UPDATE with WHERE, SELECT with simple WHERE / LEFT JOIN / aggregates,
// and ? / :named-free positional binds.

const AGG = /\b(COUNT|SUM|MAX|MIN)\s*\(\s*(?:CASE\s+WHEN\s+(.+?)\s+THEN\s+(\d+)\s+ELSE\s+(\d+)\s+END|([^)]*))\s*\)/gi

function nowIso() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ')
}

function splitCols(inner) {
  const out = []
  let depth = 0, cur = ''
  for (const ch of inner) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = '' } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

function tablesIn(sql) {
  const m = [...sql.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_][a-z0-9_]*)/gi)]
  return m.map(x => x[1])
}

class FakeStatement {
  constructor(db, sql, params = []) { this.db = db; this.sql = sql.trim(); this.params = params }
  bind(...params) { return new FakeStatement(this.db, this.sql, params) }
  async first(col) {
    const rows = await this.all()
    const row = (rows.results || [])[0]
    if (!row) return null
    if (col) return row[col] ?? null
    return row
  }
  async all() { return this.db._run(this.sql, this.params, 'all') }
  async run() { return this.db._run(this.sql, this.params, 'run') }
}

export class FakeD1 {
  constructor() { this.tables = new Map(); this.log = [] }

  prepare(sql) { return new FakeStatement(this, sql) }
  async batch(stmts) { const out = []; for (const s of stmts) out.push(await s.run()); return out }
  async exec(sql) { return this._run(sql, [], 'run') }

  _t(name) {
    if (!this.tables.has(name)) this.tables.set(name, { cols: [], rows: [], pk: null, unique: [], defaults: {} })
    return this.tables.get(name)
  }

  _nextId(table) {
    if (table.autoId == null) table.autoId = table.rows.length
    table.autoId += 1
    return table.autoId
  }

  _run(sql, params, mode) {
    this.log.push({ sql, params })
    const s = sql.replace(/\s+/g, ' ').trim()
    let m

    if ((m = s.match(/^CREATE TABLE IF NOT EXISTS ([a-z_]+)\s*\(([\s\S]*)\)$/i))) {
      const t = this._t(m[1])
      for (const def of splitCols(m[2])) {
        if (/^(UNIQUE|PRIMARY|FOREIGN|CHECK|CONSTRAINT)\b/i.test(def)) {
          const u = def.match(/^UNIQUE\s*\(([^)]*)\)/i)
          if (u) t.unique.push(u[1].split(',').map(c => c.trim()))
          continue
        }
        const name = def.split(/\s+/)[0]
        if (!t.cols.includes(name)) t.cols.push(name)
        if (/PRIMARY KEY/i.test(def) && !/AUTOINCREMENT/i.test(def)) t.pk = name
        if (/AUTOINCREMENT/i.test(def)) t.autoId = 0
        if (/UNIQUE/i.test(def) && !/PRIMARY KEY/i.test(def)) t.unique.push([name])
        const dm = def.match(/DEFAULT\s+('([^']*)'|\d+)/i)
        if (dm) t.defaults[name] = dm[2] !== undefined ? dm[2] : Number(dm[1])
      }
      return { meta: { changes: 0 } }
    }
    if ((m = s.match(/^CREATE (?:UNIQUE )?INDEX IF NOT EXISTS ([a-z_]+) ON ([a-z_]+)\s*\(([^)]*)\)/i))) {
      const t = this._t(m[2])
      const cols = m[3].split(',').map(c => c.trim().replace(/\s+(ASC|DESC)$/i, ''))
      if (/^CREATE UNIQUE/i.test(s)) t.unique.push(cols)
      return { meta: { changes: 0 } }
    }
    if (/^DROP INDEX/i.test(s)) return { meta: { changes: 0 } }

    if ((m = s.match(/^ALTER TABLE ([a-z_]+) ADD COLUMN ([a-z_]+) ([\s\S]+)$/i))) {
      const t = this._t(m[1])
      if (!t.cols.includes(m[2])) t.cols.push(m[2])
      const dflt = m[3].match(/DEFAULT\s+(.+)$/i)
      if (dflt) {
        let raw = dflt[1].trim().replace(/\)$/, '')
        for (const r of t.rows) if (r[m[2]] === undefined) r[m[2]] = this._val(raw)
      }
      return { meta: { changes: 0 } }
    }

    // INSERT OR IGNORE with several value tuples (seed rows). Existing keys are skipped.
    if ((m = s.match(/^INSERT OR IGNORE INTO ([a-z_]+)\s*\(([^)]*)\)\s*VALUES\s*([\s\S]+)$/i))) {
      const t = this._t(m[1])
      const cols = m[2].split(',').map(c => c.trim())
      const tuples = m[3].match(/\(([^()]*)\)/g) || []
      let added = 0
      for (const tuple of tuples) {
        const vals = splitCols(tuple.slice(1, -1))
        const row = {}
        cols.forEach((c, i) => { row[c] = this._val(vals[i] ?? 'NULL') })
        for (const c of t.cols) if (!(c in row)) row[c] = t.defaults[c] !== undefined ? t.defaults[c] : null
        const key = t.pk || cols[0]
        if (t.rows.some(r => r[key] === row[key])) continue
        t.rows.push(row); added++
      }
      return { meta: { changes: added } }
    }

    if (/^INSERT OR IGNORE INTO recruitment_settings/i.test(s)) {
      const t = this._t('recruitment_settings')
      if (!t.rows.length) t.rows.push({ id: 1, agent_status: 'paused', daily_limit: 50 })
      return { meta: { changes: t.rows.length ? 1 : 0 } }
    }

    if (/^INSERT OR IGNORE INTO recruitment_source_runs/i.test(s)) {
      const t = this._t('recruitment_source_runs')
      const row = { id: params[0], run_date: params[1], status: params[2], checked_count: 0, inserted_count: 0, details: null, started_at: nowIso(), completed_at: null }
      // Mirrors the real partial unique index idx_recruitment_source_runs_daily_guard.
      if (t.rows.some(r => r.run_date === row.run_date && (r.status === 'running' || r.status === 'completed'))) throw new Error('UNIQUE constraint failed: recruitment_source_runs.run_date')
      t.rows.push(row)
      return { meta: { changes: 1 } }
    }

    if ((m = s.match(/^INSERT (?:OR IGNORE|OR REPLACE)?\s*INTO ([a-z_]+)\s*\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)\s*$/i))) {
      const t = this._t(m[1])
      const cols = m[2].split(',').map(c => c.trim())
      const vals = splitCols(m[3])
      const row = {}
      let bi = 0
      cols.forEach((c, i) => {
        const v = vals[i] ?? 'NULL'
        row[c] = /^\?$/.test(v) ? (bi < params.length ? (params[bi++] ?? null) : null) : this._val(v)
      })
      if (t.pk && t.rows.some(r => r[t.pk] === row[t.pk])) return { meta: { changes: 0 } }
      for (const u of t.unique) if (t.rows.some(r => u.every(c => r[c] === row[c]))) return { meta: { changes: 0 } }
      for (const c of t.cols) if (!(c in row)) row[c] = t.defaults[c] !== undefined ? t.defaults[c] : null
      t.rows.push(row)
      return { meta: { changes: 1 } }
    }

    // INSERT OR IGNORE / OR REPLACE are treated like a plain INSERT, and the ON CONFLICT
    // branch below already makes an existing key a no-op, which is what OR IGNORE means.
    // INSERT [OR IGNORE|REPLACE] INTO t (cols) VALUES (...), (...)
    // Supports ?, NULL, numbers, quoted strings, datetime('now'), date('now') and
    // a trailing ON CONFLICT ... DO UPDATE clause.
    if ((m = s.match(/^INSERT (?:OR (?:IGNORE|REPLACE) )?INTO\s+([a-z_]+)\s*\(([\s\S]*?)\)\s*VALUES\s*([\s\S]+)$/i))) {
      const t = this._t(m[1])
      const cols = splitCols(m[2]).map(c => c.trim().replace(/^["'`]|["'`]$/g, ''))
      let rest = m[3]
      let conflict = ''
      const ci = rest.search(/\bON CONFLICT\b/i)
      if (ci >= 0) { conflict = rest.slice(ci); rest = rest.slice(0, ci) }
      let returning = false
      const ri = rest.search(/\bRETURNING\b/i)
      if (ri >= 0) { returning = true; rest = rest.slice(0, ri) }
      const rri = conflict.search(/\bRETURNING\b/i)
      if (rri >= 0) returning = true

      const tuples = []
      let depth = 0
      let quote = null
      let cur = ''
      for (let i = 0; i < rest.length; i += 1) {
        const ch = rest[i]
        if (quote) {
          cur += ch
          if (ch === quote) quote = null
          continue
        }
        if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue }
        if (ch === '(') { depth += 1; if (depth === 1) { cur = ''; continue } }
        if (ch === ')') {
          depth -= 1
          if (depth === 0) { tuples.push(cur); cur = ''; continue }
        }
        if (depth > 0) cur += ch
      }

      let added = 0
      let firstRow = null
      for (const tuple of tuples) {
        const vals = splitCols(tuple)
        const row = {}
        let bi = 0
        cols.forEach((c, i) => {
          const v = (vals[i] ?? 'NULL').trim()
          if (/^\?$/.test(v)) row[c] = bi < params.length ? (params[bi++] ?? null) : null
          else if (/^datetime\('now',\s*'[^']*'\)$/i.test(v)) {
            const mods = [...v.matchAll(/'([^']+)'/g)].map(x => x[1])
            row[c] = nowShifted('datetime', mods)
          }
          else if (/^datetime\('now'\)$/i.test(v) || /^CURRENT_TIMESTAMP$/i.test(v)) row[c] = nowIso()
          else if (/^date\('now'\)$/i.test(v)) row[c] = nowIso().slice(0, 10)
          else row[c] = this._val(v)
        })
        for (const c of t.cols) if (!(c in row)) row[c] = t.defaults[c] !== undefined ? t.defaults[c] : null

        const key = t.pk || cols[0]
        const existing = conflict ? t.rows.find(r => r[key] === row[key]) : null
        if (existing) {
          const where = conflict.match(/\bWHERE\s+([\s\S]+?)(?:\s+RETURNING|$)/i)
          const ok = !where || evalCond(where[1], existing)
          if (ok) {
            for (const sm of conflict.matchAll(/([a-z_]+)\s*=\s*([a-z_]+)\s*\+\s*(\d+)/gi)) {
              existing[sm[1]] = Number(existing[sm[1]] || 0) + Number(sm[3])
            }
            for (const sm of conflict.matchAll(/([a-z_]+)\s*=\s*datetime\('now'\)/gi)) existing[sm[1]] = nowIso()
            firstRow = firstRow || existing
          }
          continue
        }
        if (!conflict) {
          if (t.pk && t.rows.some(r => r[t.pk] === row[t.pk])) throw new Error('UNIQUE constraint failed: ' + m[1] + '.' + t.pk)
          for (const u of t.unique) {
            if (t.rows.some(r => u.every(c => r[c] === row[c]))) throw new Error('UNIQUE constraint failed: ' + m[1] + '.' + u.join(','))
          }
        }
        t.rows.push(row)
        added += 1
        firstRow = firstRow || row
      }
      if (returning && firstRow) return { results: [{ ...firstRow }], meta: { changes: added } }
      return { meta: { changes: added } }
    }

    if ((m = s.match(/^DELETE FROM ([a-z_]+)(?:\s+WHERE ([\s\S]+))?$/i))) {
      const t = this._t(m[1])
      const inlined = m[2] ? m[2].replace(/\?/g, () => JSON.stringify(String(params.shift()))) : null
      const before = t.rows.length
      t.rows = t.rows.filter(row => !(inlined ? evalCond(inlined, row) : true))
      return { meta: { changes: before - t.rows.length } }
    }

    if ((m = s.match(/^UPDATE ([a-z_]+) SET ([\s\S]*?)(?:\s+WHERE ([\s\S]+?))?(?:\s+RETURNING ([\s\S]+))?$/i))) {
      const t = this._t(m[1])
      const setParts = splitCols(m[2])
      // Bind placeholders in the order they appear in the statement: SET first, then WHERE.
      let hi = 0
      const bound = setParts.map(set => {
        const expr = set.split('=').slice(1).join('=').trim()
        const holders = expr.match(/\?/g) || []
        const values = holders.map(() => (hi < params.length ? params[hi++] : null))
        return { set, expr, values }
      })
      const whereInline = m[3] ? m[3].replace(/\?/g, () => JSON.stringify(String(params[hi++]))) : null
      let changed = 0
      for (const row of t.rows) {
        if (whereInline && !evalCond(whereInline, row)) continue
        for (const { set, expr, values } of bound) {
          const col = set.split('=')[0].trim()
          let vi = 0
          const sub = (str) => str.replace(/\?/g, () => JSON.stringify(values[vi++] ?? null))
          const coalesce = expr.match(/^COALESCE\s*\(\s*(\?|[a-z_]+)\s*,\s*([a-z_]+)\s*\)$/i)
          const dtMod = expr.match(/^datetime\('now'((?:,\s*'[^']*')*)\)$/i)
          if (dtMod) {
            const mods = [...dtMod[1].matchAll(/'([^']+)'/g)].map(x => x[1])
            row[col] = nowShifted('datetime', mods)
          }
          else if (coalesce) {
            const first = coalesce[1] === '?' ? values[0] : row[coalesce[1]]
            row[col] = first !== null && first !== undefined ? first : row[coalesce[2]]
          } else if (/^\?$/.test(expr)) row[col] = values[0] ?? null
          else if (expr.includes('?') && /^[a-z_]+\s*[+-]\s*\?$/i.test(expr)) {
            const ar = expr.match(/^([a-z_]+)\s*([+-])\s*\?$/i)
            row[ar[1]] = Number(row[ar[1]] || 0) + (ar[2] === '+' ? 1 : -1) * Number(values[0] || 0)
          } else if (expr.includes('?')) {
            const evaluated = evalCond('x = ' + sub(expr), { x: null }, true)
            row[col] = typeof evaluated === 'boolean' ? null : evaluated
          } else {
            const inc = expr.match(/^([a-z_]+)\s*([+-])\s*(\d+)$/i)
            if (inc) row[inc[1]] = Number(row[inc[1]] || 0) + (inc[2] === '+' ? 1 : -1) * Number(inc[3])
            else row[col] = this._val(expr)
          }
        }
        changed++
      }
      return { meta: { changes: changed } }
    }

    if ((m = s.match(/^INSERT INTO recruitment_applications \(id, job_id, status, recipient_email, submitted_at\) VALUES \(\?, \?, \?, \?, datetime\('now'\)\)$/i))) {
      const t = this._t('recruitment_applications')
      t.rows.push({ id: params[0], job_id: params[1], status: params[2], recipient_email: params[3], submitted_at: nowIso() })
      return { meta: { changes: 1 } }
    }

    if ((m = s.match(/^SELECT ([\s\S]+?) FROM ([\s\S]+)$/i))) {
      const select = m[1]
      let from = m[2]
      const names = tablesIn('FROM ' + from)
      const main = this._t(names[0])
      // Inline the ? binds that belong to WHERE / LIMIT clauses, in order.
      const clauses = from.match(/WHERE[\s\S]*$/i)
      if (clauses) {
        const total = (from.match(/\?/g) || []).length
        const offset = params.length - total
        let k = 0
        from = from.replace(/\?/g, () => JSON.stringify(String(params[offset + k++])))
      }
      let rows = main.rows.map(r => ({ ...r }))
      const mainAlias = from.match(/^([a-z_]+)\s+([a-z_]+)/i)?.[2] || names[0]
      if (mainAlias !== names[0]) rows = rows.map(r => ({ ...r, ...prefixed(r, mainAlias) }))
      // LEFT JOIN
      // Parse the JOIN first: "LEFT JOIN t alias ON x = y" (unqualified columns allowed).
      // An ON column belongs to the right side when it carries the joined alias or is bare.
      // Alias may be omitted ("JOIN t ON ..."); then the table name is the qualifier.
      const join = from.match(/(LEFT\s+)?JOIN\s+([a-z_]+)(?:\s+(?!ON\b)([a-z_]+))?\s+ON\s+([a-z_.]+)\s*=\s*([a-z_.]+)/i)
      if (join && !join[3]) join[3] = join[2]
      if (join) {
        const sideOf = (token) => (token.includes('.') && !token.startsWith(join[3] + '.') ? 'L' : token.includes('.') ? 'R' : 'R')
        join.leftOuter = Boolean(join[1])
        join.table = join[2]
        join.alias = join[3]
        join.side = [sideOf(join[4]), sideOf(join[5])]
        join.a = join[4].split('.').slice(-1)[0]
        join.b = join[5].split('.').slice(-1)[0]
      }
      if (join) {
        const jt = this._t(join.table)
        const aliases = [...select.matchAll(/\b([a-z_]+)\.[a-z_]+/gi)].map(m => m[1])
        const leftAlias = aliases.includes(mainAlias) ? mainAlias : (aliases.find(a => a !== join.alias) || mainAlias)
        rows = rows.flatMap(r => {
          const val = (side, col, rightRow) => (side === 'R' ? rightRow[col] : r[col])
          // Compare as SQL would: both sides must be present and equal (NULL never matches).
          const matches = jt.rows.filter(jr => {
            const left = val(join.side[0], join.a, jr)
            const right = val(join.side[1], join.b, jr)
            return left != null && right != null && left === right
          })
          const left = { ...prefixed(r, leftAlias) }
          if (!matches.length && join.leftOuter) return [{ ...r, ...left }]
          return matches.map(match => ({ ...r, ...left, ...prefixed(match, join.alias) }))
        })
      }
      // Drop the JOIN clause before parsing WHERE so the ON condition is not read as part of it.
      // Strip the JOIN clause (alias-normalised to L./R. above) before reading WHERE.
      const whereSource = from.replace(/(?:LEFT\s+)?JOIN\s+[a-z_]+(?:\s+[a-z_]+)?\s+ON\s+[a-z_.]+\s*=\s*[a-z_.]+/i, '')
      const whereM = whereSource.match(/WHERE ([\s\S]+?)(?:\s+ORDER BY\s|\s+GROUP BY\s|\s+LIMIT\s|$)/i)
      if (whereM) {
        // "x.col IS NULL" / "IS NOT NULL": on an outer join the missing column is NULL.
        const cond = whereM[1]
        // Rows carry bare column names; a qualifier is just an alias, so match on the column name.
        const markers = [...cond.matchAll(/([A-Za-z_]+\.[A-Za-z_]+)\s+IS\s+(NOT\s+)?NULL/gi)]
        const bare = (col) => col.split('.').slice(-1)[0]
        // A qualified "x.col" whose qualifier is not the left table's alias must be NULL when
        // no row joined (LEFT JOIN): the joined row's columns are simply absent.
        const qualifierMissing = (qualified) => {
          const qualifier = qualified.split('.')[0]
          const leftAlias = names[0]
          return Boolean(qualifier && leftAlias && qualifier !== leftAlias)
        }
        let kept = rows
        for (const mk of markers) {
          const col = bare(mk[1])
          const wantPresent = Boolean(mk[2])
          // Only a LEFT JOIN leaves the right side's columns absent.
          if (qualifierMissing(mk[1]) && join && join.leftOuter) {
            // The joined side produced no columns at all for these rows.
            if (!wantPresent) continue
            kept = []
            continue
          }
          kept = kept.filter(r => {
            const isNull = r[col] === undefined || r[col] === null
            return wantPresent ? !isNull : isNull
          })
        }
        let remainder = cond.replace(/[A-Za-z_]+\.[A-Za-z_]+\s+IS\s+(?:NOT\s+)?NULL/gi, ' ')
        // Removing several markers can leave dangling ANDs; strip them until none remain.
        while (/^\s*AND\b/i.test(remainder)) remainder = remainder.replace(/^\s*AND\b/i, '')
        while (/\bAND\s*$/i.test(remainder)) remainder = remainder.replace(/\bAND\s*$/i, '')
        remainder = remainder.replace(/\bAND\s+AND\b/gi, 'AND').trim()
        const normalised = remainder.replace(/([a-z_]+)\.([a-z_]+)/gi, (_m, alias, col) => `${alias}.${col}`)
        rows = remainder ? kept.filter(r => evalCond(normalised, r)) : kept
      }
      const orderM = from.match(/ORDER BY ([\s\S]+?)(?: LIMIT|$)/i)
      if (orderM) {
        const [col, dir] = orderM[1].trim().split(/\s+/)
        rows.sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (dir && /desc/i.test(dir) ? -1 : 1))
      }
      const limitM = from.match(/LIMIT (\d+)/i)
      if (limitM) rows = rows.slice(0, Number(limitM[1]))

      if (/^COUNT\(\*\) AS (\w+)$/i.test(select.trim())) {
        const alias = select.match(/AS (\w+)/i)[1]
        return { results: [{ [alias]: rows.length }], meta: { changes: 0 } }
      }
      const agg = this._aggregate(select, rows)
      if (agg) return { results: [agg], meta: { changes: 0 } }

      // SELECT * returns every column of every joined table, the way SQLite does.
      if (select.trim() === '*') {
        return { results: rows.map(r => {
          const o = {}
          for (const [k, v] of Object.entries(r)) if (!k.includes('.')) o[k] = v
          return o
        }), meta: { changes: 0 } }
      }
      // "alias.*" means every column of that table, as SQLite does.
      const starAliases = [...select.matchAll(/([a-z_]+)\.\*/gi)].map(m => m[1])
      if (starAliases.length) {
        const projected = splitCols(select).flatMap(c => {
          const sm = c.trim().match(/^([a-z_]+)\.\*$/i)
          if (sm) return Object.keys(rows[0] || {}).filter(k => k.startsWith(sm[1] + '.')).map(k => k)
          return [c.trim()]
        })
        return { results: rows.map(r => {
          const o = {}
          for (const key of projected) {
            if (key.includes('.')) {
              const short = key.split('.').pop()
              o[short] = r[key] !== undefined ? r[key] : null
            } else o[key] = r[key] !== undefined ? r[key] : null
          }
          return o
        }), meta: { changes: 0 } }
      }
      const cols = splitCols(select).map(c => {
        const am = c.match(/^(.*?)\s+AS\s+(\w+)$/i)
        const expr = (am ? am[1] : c).trim()
        if (!expr.includes('.')) return c
        const [alias, col] = expr.split('.')
        const direct = rows.find(r => r[`${alias}.${col}`] !== undefined)
        if (direct) return c
        // Missing qualified columns should remain NULL, rather than accidentally reading
        // a same-named column from the other joined table (for example j.eligibility_status).
        return c
      })
      const out = rows.map(r => {
        const o = {}
        for (const c of cols) {
          const am = c.match(/^(.*?)\s+AS\s+(\w+)$/i)
          if (!am && c.includes('.')) {
            o[c.split('.').pop()] = r[c] !== undefined ? r[c] : null
            continue
          }
          if (am) {
            const expr = am[1].trim()
            const name = expr.includes('.') ? expr.split('.').pop() : expr
          o[am[2]] = r[expr] !== undefined ? r[expr] : (expr.includes('.') ? null : (r[name] ?? null))
          } else o[c] = r[c] !== undefined ? r[c] : (r[c.includes('.') ? c.split('.').pop() : c] ?? null)
        }
        return o
      })
      return { results: out, meta: { changes: 0 } }
    }

    throw new Error('FakeD1: unsupported SQL -> ' + s.slice(0, 160))
  }

  _aggregate(select, rows) {
    const parts = splitCols(select)
    const out = {}
    let any = false
    for (const p of parts) {
      const m = p.match(/^(COUNT|SUM|MAX|MIN)\s*\(\s*([\s\S]+?)\s*\)\s+AS\s+(\w+)$/i)
      if (!m) return null
      any = true
      const fn = m[1].toUpperCase()
      const inner = m[2]
      const cm = inner.match(/^CASE WHEN ([\s\S]+?) THEN (\d+) ELSE (\d+) END$/i)
      let vals
      if (cm) vals = rows.map(r => (evalCond(cm[1], r) ? Number(cm[2]) : Number(cm[3])))
      else if (inner.trim() === '*') vals = rows.map(() => 1)
      else vals = rows.map(r => Number(r[inner.trim()]))
      if (fn === 'COUNT') out[m[3]] = vals.length
      else if (fn === 'SUM') out[m[3]] = vals.reduce((a, b) => a + (isNaN(b) ? 0 : b), 0)
      else if (fn === 'MAX') out[m[3]] = vals.length ? Math.max(...vals) : null
      else out[m[3]] = vals.length ? Math.min(...vals) : null
    }
    return any ? out : null
  }

  _val(raw) {
    const v = String(raw).trim()
    if (/^'.*'$/.test(v)) return v.slice(1, -1)
    if (/^\d+$/.test(v)) return Number(v)
    if (/^NULL$/i.test(v)) return null
    return v
  }

  dump(table) { return this.tables.get(table)?.rows || [] }
}

function prefixed(row, alias) {
  const o = {}
  for (const [k, v] of Object.entries(row)) o[`${alias}.${k}`] = v
  return o
}

// Very small SQL condition evaluator: AND/OR, IS NULL / IS NOT NULL, =, <>, <, >, <=, >=, IN (...)
// Applies SQLite's common date modifiers to a 'now' based value.
export function nowShifted(unit, mods) {
  const d = new Date()
  for (const mod of mods) {
    const m = String(mod).trim().match(/^([+-])\s*(\d+)\s*(day|days|month|months|year|years|hour|hours|minute|minutes)$/i)
    if (!m) continue
    const n = Number(m[2]) * (m[1] === '-' ? -1 : 1)
    if (/day/i.test(m[3])) d.setUTCDate(d.getUTCDate() + n)
    else if (/month/i.test(m[3])) d.setUTCMonth(d.getUTCMonth() + n)
    else if (/year/i.test(m[3])) d.setUTCFullYear(d.getUTCFullYear() + n)
    else if (/hour/i.test(m[3])) d.setUTCHours(d.getUTCHours() + n)
    else d.setUTCMinutes(d.getUTCMinutes() + n)
  }
  const iso = d.toISOString()
  return unit === 'date' ? iso.slice(0, 10) : iso.replace('T', ' ').slice(0, 19)
}

export function evalCond(cond, row, tolerant = false) {
  // A wholly parenthesised group is evaluated on its own, so
  // "(a LIKE ? OR b LIKE ?) AND c = ?" behaves as written.
  const trimmed = String(cond).trim()
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    let depth = 0
    let wrapsAll = true
    for (let i = 0; i < trimmed.length; i += 1) {
      if (trimmed[i] === '(') depth += 1
      if (trimmed[i] === ')') { depth -= 1; if (depth === 0 && i < trimmed.length - 1) { wrapsAll = false; break } }
    }
    if (wrapsAll) return evalCond(trimmed.slice(1, -1), row, tolerant)
  }
  const orParts = splitTop(cond, 'OR')
  return orParts.some(orPart => {
    const andParts = splitTop(orPart, 'AND')
    return andParts.every(p => evalAtom(p.trim(), row, tolerant))
  })
}

function splitTop(str, keyword) {
  const out = []
  let depth = 0, cur = ''
  const up = str.toUpperCase()
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (depth === 0 && up.startsWith(' ' + keyword + ' ', i)) {
      out.push(cur); cur = ''; i += keyword.length + 1; continue
    }
    cur += ch
  }
  out.push(cur)
  return out
}

function evalAtom(atom, row, tolerant) {
  let m
  // An inner parenthesised group ("a = ? AND (b = ? OR c = ?)") is evaluated on its own.
  const inner = String(atom).trim()
  if (inner.startsWith('(') && inner.endsWith(')')) {
    let depth = 0
    let wrapsAll = true
    for (let i = 0; i < inner.length; i += 1) {
      if (inner[i] === '(') depth += 1
      if (inner[i] === ')') { depth -= 1; if (depth === 0 && i < inner.length - 1) { wrapsAll = false; break } }
    }
    if (wrapsAll) return evalCond(inner.slice(1, -1), row, tolerant)
  }
  if ((m = atom.match(/^(.+?)\s+IS\s+NOT\s+NULL$/i))) return getVal(m[1], row, tolerant) != null
  if ((m = atom.match(/^(.+?)\s+IS\s+NULL$/i))) return getVal(m[1], row, tolerant) == null
  // SQLite's "IS" is null-safe equality: it matches NULL = NULL.
  if ((m = atom.match(/^(.+?)\s+IS\s+(.+)$/i))) {
    const a = getVal(m[1], row, tolerant)
    const b = getVal(m[2], row, tolerant)
    return (a ?? null) === (b ?? null)
  }
  // LIKE and IN are matched before the comparison operators, because their
  // patterns contain "=" and would otherwise be read as a column comparison.
  if ((m = atom.match(/^(.+?)\s+(NOT\s+)?LIKE\s+(.+)$/i))) {
    const negate = Boolean(m[2])
    const value = getVal(m[1], row, tolerant)
    const pattern = String(getVal(m[3], row, tolerant) ?? '')
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const rx = new RegExp('^' + escaped.split('%').join('.*').split('_').join('.') + '$', 'i')
    const hit = value != null && rx.test(String(value))
    return negate ? !hit : hit
  }
  if ((m = atom.match(/^(.+?)\s+(NOT\s+)?IN\s*\(([^)]*)\)$/i))) {
    const v = getVal(m[1], row, tolerant)
    const hit = m[3].split(',').map(x => getVal(x, row, tolerant)).includes(v)
    return m[2] ? !hit : hit
  }
  if ((m = atom.match(/^(.+?)\s*(<=|>=|<>|!=|=|<|>)\s*(.+)$/))) {
    const a = getVal(m[1], row, tolerant)
    const b = getVal(m[3], row, tolerant)
    switch (m[2]) {
      case '=': return a === b
      case '<>': case '!=': return a !== b
      case '<': return a < b
      case '>': return a > b
      case '<=': return a <= b
      case '>=': return a >= b
    }
  }
  return false
}

function getVal(token, row, tolerant) {
  const t = token.trim()
  if (/^\?$/.test(t)) return row.__param
  if (/^".*"$/.test(t)) return t.slice(1, -1)
  if (/^'.*'$/.test(t)) return t.slice(1, -1)
  if (/^-?\d+$/.test(t)) return Number(t)
  const dt = t.match(/^(datetime|date)\('now'([^)]*)\)$/i)
  if (dt) {
    const mods = [...dt[2].matchAll(/'([^']+)'/g)].map(m => m[1])
    return nowShifted(dt[1].toLowerCase(), mods)
  }
  const arith = t.match(/^([a-z_]+)\s*([+-])\s*([a-z_]+|\d+)$/i)
  if (arith) {
    const a = Number(getVal(arith[1], row, tolerant))
    const b = /^\d+$/.test(arith[3]) ? Number(arith[3]) : Number(getVal(arith[3], row, tolerant))
    return arith[2] === '+' ? a + b : a - b
  }
  const name = t.includes('.') ? t.split('.').pop() : t
  if (!(name in row) && !tolerant) return undefined
  return row[name]
}
