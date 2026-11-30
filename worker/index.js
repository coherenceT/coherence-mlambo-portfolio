import { discoverJobs, listJobs } from './recruitment-jobs.js'
import { matchJobs } from './recruitment-ai.js'
import { googleOAuthStart, googleOAuthCallback, gmailConnectionStatus, createApplicationDraft, sendApplicationDraft, syncPendingDrafts, autoDraftForShortlisted, autoApply } from './recruitment-gmail.js'
import { handleMcp } from './mcp.js'
import { sendDailyReport, sendWeeklyReport, shouldSendDailyReport, shouldSendWeeklyReport } from './recruitment-reports.js'
/**
 * Portfolio Worker plus a Cloudflare Access-protected recruitment workspace.
 * Recruitment endpoints require Access JWT validation and a dedicated RECRUITMENT_DB binding.
 */
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})
const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : ''
const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)
let schemaReady = false
let accessKeysCache

async function ensureSchema(db) {
  if (schemaReady) return
  await db.prepare(`CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL,
    type TEXT, message TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`).run()
  schemaReady = true
}

async function handleContact(request, env) {
  if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405)
  const origin = request.headers.get('origin')
  if (origin && new URL(origin).host !== new URL(request.url).host) return json({ ok: false, error: 'Forbidden origin' }, 403)
  let payload
  try { payload = await request.json() } catch { return json({ ok: false, error: 'Invalid JSON' }, 400) }
  const name = clean(payload.name, 120), email = clean(payload.email, 180)
  const type = clean(payload.type, 80), message = clean(payload.message, 4000)
  if (name.length < 2) return json({ ok: false, error: 'Please add your name.' }, 400)
  if (!isEmail(email)) return json({ ok: false, error: 'Please add a valid email address.' }, 400)
  if (message.length < 10) return json({ ok: false, error: 'Please add a little more detail.' }, 400)
  if (!env.DB) return json({ ok: false, error: 'The message store is not configured yet.' }, 503)
  try {
    await ensureSchema(env.DB)
    await env.DB.prepare('INSERT INTO messages (name, email, type, message) VALUES (?, ?, ?, ?)').bind(name, email, type, message).run()
    return json({ ok: true })
  } catch (error) {
    console.error('contact insert failed', error)
    return json({ ok: false, error: 'Could not save your message.' }, 500)
  }
}

function getCookie(request, name) {
  const cookies = request.headers.get('cookie') || ''
  const item = cookies.split(';').map(part => part.trim()).find(part => part.startsWith(name + '='))
  return item ? item.slice(name.length + 1) : ''
}
function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='))
  return Uint8Array.from(binary, char => char.charCodeAt(0))
}
function decodeJwtPart(value) { return JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) }

async function verifyAccess(request, env) {
  const domain = clean(env.ACCESS_TEAM_DOMAIN, 300).replace(/\/$/, '')
  const audiences = clean(env.ACCESS_AUD, 1000).split(',').map(value => value.trim()).filter(Boolean)
  const token = getCookie(request, 'CF_Authorization') || request.headers.get('cf-access-jwt-assertion')
  if (!domain || audiences.length === 0 || !token) return false
  const parts = token.split('.')
  if (parts.length !== 3) return false
  try {
    const header = decodeJwtPart(parts[0])
    const claims = decodeJwtPart(parts[1])
    const tokenAudiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    if (header.alg !== 'RS256' || !audiences.some(audience => tokenAudiences.includes(audience))) return false
    const now = Math.floor(Date.now() / 1000)
    if (typeof claims.exp !== 'number' || claims.exp <= now || (claims.nbf && claims.nbf > now)) return false
    if (claims.iss !== domain && claims.iss !== domain + '/') return false
    if (!accessKeysCache || accessKeysCache.expires < now) {
      const response = await fetch(domain + '/cdn-cgi/access/certs')
      if (!response.ok) return false
      const body = await response.json()
      accessKeysCache = { keys: body.keys || body.public_certs || [], expires: now + 300 }
    }
    const jwk = accessKeysCache.keys.find(key => key.kid === header.kid)
    if (!jwk) return false
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
    const signature = decodeBase64Url(parts[2])
    const data = new TextEncoder().encode(parts[0] + '.' + parts[1])
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, data)
    if (valid) {
      request._accessEmail = claims.email || claims.common_name || ''
      return true
    }
    return false
  } catch { return false }
}

async function recruitment(request, env, ctx) {
  if (!(await verifyAccess(request, env))) return json({ ok: false, error: 'Cloudflare Access authentication required.' }, 401)
  if (!env.RECRUITMENT_DB) return json({ ok: false, error: 'Recruitment database is not configured. Follow docs/recruitment-agent.md.' }, 503)
  const db = env.RECRUITMENT_DB
  const url = new URL(request.url)
  const subpath = url.pathname.replace(/^\/api\/(recruitment|dashboard)/, '')
  const origin = request.headers.get('origin')
  if (request.method === 'POST' && origin && new URL(origin).host !== url.host) return json({ ok: false, error: 'Forbidden origin.' }, 403)
  try {
    const identity = clean(request.headers.get('cf-access-authenticated-user-email') || request._accessEmail || '', 180)
    if (!identity) return json({ ok: false, error: 'Could not identify the authenticated Access user.' }, 403)
    if (subpath === '/oauth/google/start' && request.method === 'GET') return googleOAuthStart(request, env, db, identity)
    if (subpath === '/oauth/google/callback' && request.method === 'GET') return googleOAuthCallback(request, env, db, identity)
    if (subpath === '/gmail/status' && request.method === 'GET') return json({ ok: true, gmail: await gmailConnectionStatus(db) })
    if (subpath === '/applications/draft' && request.method === 'POST') {
      let payload
      try { payload = await request.json() } catch { return json({ ok: false, error: 'Invalid JSON.' }, 400) }
      const result = await createApplicationDraft(db, env, { jobId: clean(payload.jobId, 80), recipient: clean(payload.recipientEmail, 180), actor: identity })
      return json({ ok: true, ...result }, 201)
    }
    if (subpath === '/applications/send' && request.method === 'POST') {
      let payload
      try { payload = await request.json() } catch { return json({ ok: false, error: 'Invalid JSON.' }, 400) }
      const result = await sendApplicationDraft(db, env, { applicationId: clean(payload.applicationId, 80), actor: identity })
      return json({ ok: true, ...result })
    }
    if (subpath === '/applications/auto-draft' && request.method === 'POST') {
      try {
        const syncResult = await syncPendingDrafts(db, env)
        const draftResult = await autoDraftForShortlisted(db, env)
        await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
          .bind(identity, 'auto_draft_applications', JSON.stringify({ sync: syncResult, autoDraft: draftResult })).run()
        return json({
          ok: true,
          message: `Synced ${syncResult.synced} existing drafts to Gmail. Created ${draftResult.drafted} new drafts for shortlisted jobs.`,
          synced: syncResult.synced,
          drafted: draftResult.drafted,
        })
      } catch (err) {
        console.error('auto-draft failed', err)
        return json({ ok: false, error: 'Auto-draft failed: ' + (err.message || String(err)) }, 500)
      }
    }
    if (subpath === '/applications/auto-apply' && request.method === 'POST') {
      try {
        const result = await autoApply(db, env)
        await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
          .bind(identity, 'auto_apply', JSON.stringify(result)).run()
        return json({
          ok: true,
          message: `Auto-apply complete: dispatched ${result.sent} applications through your connected Gmail account!`,
          sent: result.sent,
          attempted: result.totalAttempted,
          errors: result.errors,
        })
      } catch (err) {
        console.error('auto-apply failed', err)
        return json({ ok: false, error: 'Auto-apply failed: ' + (err.message || String(err)) }, 500)
      }
    }
    if (subpath === '/overview' && request.method === 'GET') {
      const [settings, jobs, applications, today, gmail] = await Promise.all([
        db.prepare('SELECT agent_status, daily_limit FROM recruitment_settings WHERE id = 1').first(),
        db.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'shortlisted' THEN 1 ELSE 0 END) AS shortlisted FROM recruitment_jobs").first(),
        db.prepare("SELECT SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS total, SUM(CASE WHEN status IN ('needs_review', 'draft_failed', 'send_unknown') THEN 1 ELSE 0 END) AS needs_review FROM recruitment_applications").first(),
        db.prepare('SELECT sent_count AS total FROM recruitment_submission_days WHERE day_sa = ?').bind(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())).first(),
        gmailConnectionStatus(db),
      ])
      return json({
        ok: true, configured: Boolean(gmail.connected && env.AI),
        agent: { status: settings?.agent_status || 'paused', dailyLimit: Math.min(50, settings?.daily_limit || 50), sentToday: today?.total || 0 },
        counts: { discovered: jobs?.total || 0, shortlisted: jobs?.shortlisted || 0, applied: applications?.total || 0, needsReview: applications?.needs_review || 0 },
        markets: ['South Africa', 'Remote international', 'United Kingdom & Europe', 'United States'],
        integrations: { gmail: Boolean(gmail.connected), gmailEmail: gmail.email, database: true, access: true, jobSources: true, workersAI: Boolean(env.AI) },
      })
    }
    if (subpath === '/applications' && request.method === 'GET') {
      const rows = await db.prepare(
        'SELECT a.id, a.job_id, a.status, a.recipient_email, a.gmail_draft_id, a.submitted_at, a.created_at, a.updated_at, j.title AS job_title, j.company FROM recruitment_applications a LEFT JOIN recruitment_jobs j ON a.job_id = j.id ORDER BY a.created_at DESC LIMIT 50'
      ).all()
      return json({ ok: true, applications: rows.results || [] })
    }
    if (subpath === '/jobs' && request.method === 'GET') {
      const jobs = await listJobs(db, url)
      return json({ ok: true, jobs })
    }
    if (subpath === '/match' && request.method === 'POST') {
      const result = await matchJobs(db, env)
      await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)').bind(identity, 'ai_match_jobs', JSON.stringify(result)).run()
      return json({ ok: true, ...result })
    }
    if (subpath === '/discover' && request.method === 'POST') {
      let payload = {}
      try { payload = await request.json() } catch {}
      const result = await discoverJobs(db, env, Boolean(payload?.force))
      await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)').bind(identity, 'discover_jobs', JSON.stringify(result)).run()
      return json({ ok: true, ...result }, result.limited ? 429 : 200)
    }
    if (subpath === '/control' && request.method === 'POST') {
      let payload
      try { payload = await request.json() } catch { return json({ ok: false, error: 'Invalid JSON.' }, 400) }
      const action = clean(payload.action, 20)
      if (!['start', 'pause', 'stop'].includes(action)) return json({ ok: false, error: 'Unknown control action.' }, 400)
      if (action === 'start') {
        const gmail = await gmailConnectionStatus(db)
        if (!gmail.connected) {
          return json({ ok: false, error: 'Connect Gmail first before resuming the agent.' }, 400)
        }
        await db.prepare("UPDATE recruitment_settings SET agent_status = 'running', updated_at = datetime('now') WHERE id = 1").run()
        await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)').bind(identity, 'start', JSON.stringify({ status: 'running' })).run()
        return json({ ok: true, message: 'Agent active and running.', status: 'running' })
      }
      const status = action === 'pause' ? 'paused' : 'stopped'
      await db.prepare("UPDATE recruitment_settings SET agent_status = ?, updated_at = datetime('now') WHERE id = 1").bind(status).run()
      await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)').bind(identity, action, JSON.stringify({ status })).run()
      return json({ ok: true, message: 'Agent ' + status + '.', status })
    }
    if (subpath === '/report/test' && request.method === 'POST') {
      try {
        const result = await sendDailyReport(db, env, true)
        return json({ ok: true, ...result })
      } catch (err) {
        return json({ ok: false, error: err.message }, 500)
      }
    }
    return json({ ok: false, error: 'Not found.' }, 404)
  } catch (error) {
    console.error('recruitment request failed', error)
    return json({ ok: false, error: error.message || 'Recruitment service unavailable.' }, 500)
  }
}

const WORKER_ORIGIN = 'https://coherence-mlambo.st10448252.workers.dev'
const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'Content-Type, Authorization',
  'cache-control': 'no-store',
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)

    // ── CORS preflight for well-known + MCP routes ──────────────────────────
    if (request.method === 'OPTIONS') {
      if (url.pathname.startsWith('/.well-known') || url.pathname.startsWith('/api/mcp') || url.pathname === '/mcp') {
        return new Response(null, { status: 204, headers: { ...corsHeaders, 'access-control-max-age': '86400' } })
      }
    }

    // ── RFC 9728: OAuth Protected Resource Metadata ─────────────────────────
    if (url.pathname === '/.well-known/oauth-protected-resource') {
      return new Response(JSON.stringify({
        resource: WORKER_ORIGIN,
        authorization_servers: [WORKER_ORIGIN],
        bearer_methods_supported: ['header'],
        resource_documentation: `${WORKER_ORIGIN}/api/mcp/openapi.json`,
        scopes_supported: ['operator', 'read_only'],
      }), { status: 200, headers: { ...corsHeaders, 'content-type': 'application/json; charset=utf-8' } })
    }

    // ── RFC 8414: OAuth Authorization Server Metadata ───────────────────────
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return new Response(JSON.stringify({
        issuer: WORKER_ORIGIN,
        authorization_endpoint: `${WORKER_ORIGIN}/api/mcp/oauth/authorize`,
        token_endpoint: `${WORKER_ORIGIN}/api/mcp/oauth/token`,
        registration_endpoint: `${WORKER_ORIGIN}/api/mcp/oauth/register`,
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'client_credentials'],
        code_challenge_methods_supported: ['S256'],
        scopes_supported: ['operator', 'read_only'],
        protected_resources: [WORKER_ORIGIN],
        service_documentation: `${WORKER_ORIGIN}/api/mcp/openapi.json`,
      }), { status: 200, headers: { ...corsHeaders, 'content-type': 'application/json; charset=utf-8' } })
    }

    // ── OpenID Connect Discovery alias (some clients try this) ──────────────
    if (url.pathname === '/.well-known/openid-configuration') {
      return new Response(JSON.stringify({
        issuer: WORKER_ORIGIN,
        authorization_endpoint: `${WORKER_ORIGIN}/api/mcp/oauth/authorize`,
        token_endpoint: `${WORKER_ORIGIN}/api/mcp/oauth/token`,
        registration_endpoint: `${WORKER_ORIGIN}/api/mcp/oauth/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'client_credentials'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
        scopes_supported: ['operator', 'read_only', 'openid'],
      }), { status: 200, headers: { ...corsHeaders, 'content-type': 'application/json; charset=utf-8' } })
    }

    // ── RFC 7591: Dynamic Client Registration ───────────────────────────────
    if (url.pathname === '/api/mcp/oauth/register' && request.method === 'POST') {
      let body = {}
      try { body = await request.json() } catch { body = {} }
      const clientId = 'chatgpt-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris : []
      return new Response(JSON.stringify({
        client_id: clientId,
        client_name: typeof body.client_name === 'string' ? body.client_name.slice(0, 100) : 'ChatGPT',
        redirect_uris: redirectUris,
        grant_types: ['authorization_code'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: 'operator read_only',
        client_id_issued_at: Math.floor(Date.now() / 1000),
      }), { status: 201, headers: { ...corsHeaders, 'content-type': 'application/json; charset=utf-8' } })
    }

    // ── Client ID Metadata Document (RFC 9449 / OpenID Connect) ────────────
    if (url.pathname.startsWith('/api/mcp/oauth/clients/')) {
      const clientId = decodeURIComponent(url.pathname.replace('/api/mcp/oauth/clients/', ''))
      return new Response(JSON.stringify({
        client_id: clientId,
        client_name: 'ChatGPT',
        redirect_uris: [
          'https://chatgpt.com/aip/g-*/oauth/callback',
          'https://chat.openai.com/aip/g-*/oauth/callback',
        ],
        grant_types: ['authorization_code'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: 'operator read_only',
      }), { status: 200, headers: { ...corsHeaders, 'content-type': 'application/json; charset=utf-8' } })
    }

    // ── MCP & recruitment routes ────────────────────────────────────────────
    if (url.pathname === '/api/contact') return handleContact(request, env)
    if (url.pathname === '/mcp' || url.pathname.startsWith('/api/mcp')) {
      return handleMcp(request, env, ctx)
    }
    if (url.pathname.startsWith('/api/dashboard/') || url.pathname.startsWith('/api/recruitment/')) return recruitment(request, env, ctx)
    if (url.pathname === '/dashboard' || url.pathname.startsWith('/dashboard/')) {
      return Response.redirect(new URL('/recruitment', request.url).href, 302)
    }
    return env.ASSETS.fetch(request)
  },

  async scheduled(event, env, ctx) {
    const db = env.RECRUITMENT_DB
    if (!db) return
    const scheduledDate = new Date(event.scheduledTime)
    const hour = scheduledDate.getUTCHours()
    const day = scheduledDate.getUTCDay() // 0 = Sunday

    // 06:00 UTC — daily job discovery, AI match & auto-drafting (08:00 SAST)
    if (hour === 6) {
      try {
        const result = await discoverJobs(db, env)
        console.log('Cron discovery complete:', JSON.stringify(result))
        if (env.AI) {
          const matchResult = await matchJobs(db, env)
          console.log('Cron AI match complete:', JSON.stringify(matchResult))
        }
        const applyResult = await autoApply(db, env)
        console.log('Cron auto-apply complete:', JSON.stringify(applyResult))
      } catch (e) {
        console.error('Cron discovery failed:', e)
      }
    }

    // 16:00 UTC — daily email report (18:00 SAST)
    if (hour === 16) {
      try {
        if (await shouldSendDailyReport(db)) {
          const result = await sendDailyReport(db, env)
          console.log('Daily report sent:', JSON.stringify(result))
        } else {
          console.log('Daily report already sent today, skipping.')
        }
      } catch (e) {
        console.error('Daily report failed:', e)
      }
    }

    // 16:30 UTC Sunday — weekly email report (18:30 SAST Sunday)
    if (hour === 16 && day === 0) {
      try {
        if (await shouldSendWeeklyReport(db)) {
          const result = await sendWeeklyReport(db, env)
          console.log('Weekly report sent:', JSON.stringify(result))
        } else {
          console.log('Weekly report already sent this week, skipping.')
        }
      } catch (e) {
        console.error('Weekly report failed:', e)
      }
    }
  },
}
