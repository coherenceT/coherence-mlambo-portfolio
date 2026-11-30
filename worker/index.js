/**
 * Cloudflare Worker for the portfolio.
 *  - POST /api/contact  → validates and stores the enquiry (D1 when bound)
 *  - everything else    → static assets from the build
 */

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })

const clean = (value, max) =>
  typeof value === 'string' ? value.trim().slice(0, max) : ''

const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)

let schemaReady = false

async function ensureSchema(db) {
  if (schemaReady) return
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS messages (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         name TEXT NOT NULL,
         email TEXT NOT NULL,
         type TEXT,
         message TEXT NOT NULL,
         created_at TEXT NOT NULL DEFAULT (datetime('now'))
       )`,
    )
    .run()
  schemaReady = true
}

async function handleContact(request, env) {
  if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405)

  const origin = request.headers.get('origin')
  if (origin && new URL(origin).host !== new URL(request.url).host) {
    return json({ ok: false, error: 'Forbidden origin' }, 403)
  }

  let payload
  try {
    payload = await request.json()
  } catch {
    return json({ ok: false, error: 'Invalid JSON' }, 400)
  }

  const name = clean(payload.name, 120)
  const email = clean(payload.email, 180)
  const type = clean(payload.type, 80)
  const message = clean(payload.message, 4000)

  if (name.length < 2) return json({ ok: false, error: 'Please add your name.' }, 400)
  if (!isEmail(email)) return json({ ok: false, error: 'Please add a valid email address.' }, 400)
  if (message.length < 10) return json({ ok: false, error: 'Please add a little more detail.' }, 400)

  if (!env.DB) {
    return json(
      { ok: false, error: 'The message store is not configured yet.' },
      503,
    )
  }

  try {
    await ensureSchema(env.DB)
    await env.DB.prepare(
      'INSERT INTO messages (name, email, type, message) VALUES (?, ?, ?, ?)',
    )
      .bind(name, email, type, message)
      .run()
    return json({ ok: true })
  } catch (error) {
    console.error('contact insert failed', error)
    return json({ ok: false, error: 'Could not save your message.' }, 500)
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname === '/api/contact') {
      return handleContact(request, env)
    }

    return env.ASSETS.fetch(request)
  },
}
