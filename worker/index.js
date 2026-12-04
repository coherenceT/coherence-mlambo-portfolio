import { discoverJobs, listJobs } from './recruitment-jobs.js'
import { matchJobs } from './recruitment-ai.js'
import { googleOAuthStart, googleOAuthCallback, gmailConnectionStatus, createApplicationDraft, sendApplicationDraft, syncPendingDrafts, autoDraftForShortlisted, autoApply, purgeUnappliableJobs, promoteEmailEligibleJobs } from './recruitment-gmail.js'
import { handleMcp } from './mcp.js'
import { handleAgency } from './agency.js'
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

// Where the browser is sent to sign in again. Cloudflare Access signs its own
// login redirect (kid + meta parameters), so a hand-built login URL 404s. The
// /recruitment path is protected at the edge, so sending the browser there makes
// Access issue the real login page, and it comes back to /agency afterwards.
function accessLogin(request, env) {
  if (!clean(env.ACCESS_TEAM_DOMAIN, 300)) {
    return json({ ok: false, error: 'Cloudflare Access is not configured (ACCESS_TEAM_DOMAIN is missing).' }, 503)
  }
  const target = new URL('/recruitment', request.url)
  target.searchParams.set('relogin', '1')
  return Response.redirect(target.href, 302)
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
  // A cron-secret call is its own authorization: it is used by scheduled runs and
  // by the owner from a terminal, where a Cloudflare Access cookie cannot exist.
  const path = new URL(request.url).pathname
  const secret = clean(env.CRON_SECRET, 200)
  const isSecretRun = path.endsWith('/api/dashboard/run') && secret
    && (request.headers.get('x-cron-secret') || new URL(request.url).searchParams.get('secret')) === secret
  if (!isSecretRun && !(await verifyAccess(request, env))) return json({ ok: false, error: 'Cloudflare Access authentication required.' }, 401)
  if (!env.RECRUITMENT_DB) return json({ ok: false, error: 'Recruitment database is not configured. Follow docs/recruitment-agent.md.' }, 503)
  const db = env.RECRUITMENT_DB
  const url = new URL(request.url)
  const subpath = url.pathname.replace(/^\/api\/(recruitment|dashboard)/, '')
  const origin = request.headers.get('origin')
  if (request.method === 'POST' && origin && new URL(origin).host !== url.host) return json({ ok: false, error: 'Forbidden origin.' }, 403)
  try {
    const identity = clean(request.headers.get('cf-access-authenticated-user-email') || request._accessEmail || (isSecretRun ? 'cron-secret' : ''), 180)
    if (!identity) return json({ ok: false, error: 'Could not identify the authenticated Access user.' }, 403)
    if (subpath === '/oauth/google/start' && request.method === 'GET') return googleOAuthStart(request, env, db, identity)
    if (subpath === '/oauth/google/callback' && request.method === 'GET') return googleOAuthCallback(request, env, db, identity)
    if (subpath === '/gmail/status' && request.method === 'GET') return json({ ok: true, gmail: await gmailConnectionStatus(db) })
    if (subpath === '/applications/draft' && request.method === 'POST') {
      let payload
      try { payload = await request.json() } catch { return json({ ok: false, error: 'Invalid JSON.' }, 400) }
      const result = await createApplicationDraft(db, env, {
        jobId: clean(payload.jobId, 80),
        recipient: clean(payload.recipientEmail, 180),
        applyUrl: clean(payload.applyUrl, 500) || null,
        actor: identity,
      })
      return json({ ok: true, ...result }, 201)
    }
    if (subpath === '/applications/send' && request.method === 'POST') {
      let payload
      try { payload = await request.json() } catch { return json({ ok: false, error: 'Invalid JSON.' }, 400) }
      const result = await sendApplicationDraft(db, env, { applicationId: clean(payload.applicationId, 80), actor: identity })
      return json({ ok: true, ...result })
    }
    if (subpath === '/applications/skip' && request.method === 'POST') {
      let payload
      try { payload = await request.json() } catch { return json({ ok: false, error: 'Invalid JSON.' }, 400) }
      const id = clean(payload.applicationId, 80)
      const changed = await db.prepare("UPDATE recruitment_applications SET status = 'skipped', updated_at = datetime('now') WHERE id = ? AND status = 'draft'").bind(id).run()
      if (!(changed.meta?.changes > 0)) return json({ ok: false, error: 'Only an unsent draft can be skipped.' }, 409)
      await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)').bind(identity, 'application_skipped', JSON.stringify({ applicationId: id })).run()
      return json({ ok: true, message: 'Draft skipped; it will not be sent.' })
    }
    if (subpath === '/applications/auto-draft' && request.method === 'POST') {
      try {
        const syncResult = await syncPendingDrafts(db, env)
        const draftResult = await autoDraftForShortlisted(db, env)
        await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
          .bind(identity, 'auto_draft_applications', JSON.stringify({ sync: syncResult, autoDraft: draftResult })).run()
        return json({
          ok: true,
          message: `Prepared ${draftResult.drafted} of ${draftResult.total} shortlisted jobs`
            + (syncResult.synced ? ` (${syncResult.synced} email drafts synced to Gmail)` : '')
            + (draftResult.channels?.length
              ? `. Channels: ` + draftResult.channels.map(c => `${c.company} — ${c.channel === 'email' ? 'email' : 'employer page'}`).join(', ')
              : '')
            + (draftResult.skipped?.length
              ? `. Skipped ${draftResult.skipped.length}: ` + draftResult.skipped.map(x => `${x.company} (${x.reason.replace(/_/g, ' ')})`).join('; ')
              : '.'),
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
          message: `Auto-apply sent ${result.sent || 0} verified-email application${result.sent === 1 ? '' : 's'} and prepared ${result.drafted || 0} new draft${result.drafted === 1 ? '' : 's'}.`
            + (result.waitingOnAts?.length ? ` ${result.waitingOnAts.length} need your submission on the employer's own application page.` : '')
            + (result.errors?.length ? ` ${result.errors.length} could not be prepared.` : ''),
          sent: result.sent,
          attempted: result.totalAttempted,
          waitingOnAts: result.waitingOnAts || [],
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
        db.prepare("SELECT SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS total, SUM(CASE WHEN status IN ('needs_review', 'draft_failed', 'send_unknown') THEN 1 ELSE 0 END) AS needs_review, SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) AS drafts, SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) AS ats_ready, SUM(CASE WHEN status = 'draft_failed' THEN 1 ELSE 0 END) AS failed FROM recruitment_applications").first(),
        db.prepare('SELECT sent_count AS total FROM recruitment_submission_days WHERE day_sa = ?').bind(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())).first(),
        gmailConnectionStatus(db),
      ])
      return json({
        ok: true, configured: Boolean(gmail.connected && env.AI),
        agent: { status: settings?.agent_status || 'paused', dailyLimit: Math.min(50, settings?.daily_limit || 50), sentToday: today?.total || 0 },
        counts: {
          discovered: jobs?.total || 0,
          shortlisted: jobs?.shortlisted || 0,
          applied: applications?.total || 0,
          needsReview: applications?.needs_review || 0,
          draftsWaiting: applications?.drafts || 0,
          atsWaiting: applications?.ats_ready || 0,
          failed: applications?.failed || 0,
        },
        markets: ['South Africa', 'Remote international', 'United Kingdom & Europe', 'United States'],
        integrations: { gmail: Boolean(gmail.connected), gmailEmail: gmail.email, database: true, access: true, jobSources: true, workersAI: Boolean(env.AI) },
      })
    }
    if (subpath === '/applications' && request.method === 'GET') {
      const rows = await db.prepare(
        'SELECT a.id, a.job_id, a.status, a.recipient_email, a.gmail_draft_id, a.apply_url, a.cover_letter, a.submitted_at, a.created_at, a.updated_at, j.title AS job_title, j.company, j.url AS job_url FROM recruitment_applications a LEFT JOIN recruitment_jobs j ON a.job_id = j.id ORDER BY a.created_at DESC LIMIT 50'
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
    // Token-authenticated trigger for scheduled/manual runs when the Cloudflare Access
    // session is not available (cron, curl, another device). Requires CRON_SECRET.
    if (subpath === '/run' && request.method === 'POST') {
      let payload = {}
      try { payload = await request.json() } catch {}
      const job = clean(payload.job, 40)
      const steps = []
      if (job === 'discover' || job === 'all') steps.push(['discover', await discoverJobs(db, env, true)])
      if (job === 'purge') steps.push(['purge', { purged: await purgeUnappliableJobs(db) }])
      if (job === 'promote') steps.push(['promote', { promoted: await promoteEmailEligibleJobs(db) }])
      if (job === 'discover-email') steps.push(['discover', await discoverJobs(db, env, true, { requireEmail: true })])
      if (job === 'match' || job === 'all') steps.push(['match', await matchJobs(db, env)])
      if (job === 'draft' || job === 'all') steps.push(['draft', await autoDraftForShortlisted(db, env)])
      if (job === 'apply' || job === 'all') steps.push(['apply', await autoApply(db, env)])
      if (job === 'report') steps.push(['report', await sendDailyReport(db, env, true)])
      await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
        .bind('cron-secret', 'run_' + (job || 'unknown'), JSON.stringify(steps.map(([k, v]) => ({ step: k, ...v })))).run()
      return json({ ok: true, job, steps: steps.map(([k, v]) => ({ step: k, result: v })) })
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
    if (url.pathname === '/api/agency/login' && request.method === 'GET') return accessLogin(request, env)
    // Gmail connect / reconnect. The callback path is the one already registered
    // with the Google OAuth client, so it keeps working.
    if (url.pathname.startsWith('/api/recruitment/oauth/google/')) return recruitment(request, env, ctx)
    // Mlambo I.T. Solutions — Agency Operating System. Every route below needs the
    // same Cloudflare Access session; the recruitment engine is no longer routed.
    if (url.pathname.startsWith('/api/agency')) {
      // A cron-secret call is its own authorization, exactly as it is for the
      // recruitment runs: it is used by the owner from a terminal, where a
      // Cloudflare Access cookie cannot exist. Only the sequence run is exposed
      // this way; everything else still needs the Access session.
      const cronSecret = clean(env.CRON_SECRET, 200)
      const isSecretRun = (url.pathname === '/api/agency/sequence/run' || url.pathname === '/api/agency/briefing/send'
        || url.pathname === '/api/agency/reply/sync')
        && request.method === 'POST' && Boolean(cronSecret)
        && request.headers.get('x-cron-secret') === cronSecret
      if (!isSecretRun && !(await verifyAccess(request, env))) return json({ ok: false, error: 'Cloudflare Access authentication required.' }, 401)
      const origin = request.headers.get('origin')
      if (request.method !== 'GET' && origin && new URL(origin).host !== url.host) return json({ ok: false, error: 'Forbidden origin.' }, 403)
      const identity = isSecretRun ? 'cron-secret' : clean(request.headers.get('cf-access-authenticated-user-email') || request._accessEmail || '', 180)
      if (!identity) return json({ ok: false, error: 'Could not identify the authenticated Access user.' }, 403)
      return handleAgency(request, env, ctx, identity)
    }
    if (url.pathname === '/dashboard' || url.pathname === '/recruitment' || url.pathname.startsWith('/recruitment/')) {
      // Came back from the Access login but still without a valid session: hand the
      // browser to the dashboard, which explains it, instead of looping.
      if (url.searchParams.has('relogin') && !(await verifyAccess(request, env))) {
        return Response.redirect(new URL('/agency?login_failed=1', request.url).href, 302)
      }
      return Response.redirect(new URL('/agency', request.url).href, 302)
    }
    // Anyone opening the workspace without a live Access session is sent through
    // the Access login instead of a page that can only say "session expired".
    if (url.pathname === '/agency' && request.method === 'GET' && !url.searchParams.has('login_failed')
      && !(await verifyAccess(request, env))) {
      return accessLogin(request, env)
    }
    return env.ASSETS.fetch(request)
  },

  async scheduled(event, env, ctx) {
    // The agency pipeline runs on this Worker. Reports are sent to the owner only,
    // and only when Telegram or email is actually configured.
    const db = env.RECRUITMENT_DB
    if (!db) return
    const cron = String(event.cron || '')
    try {
      if (/^0 (7|14|19) \* \* \*$/.test(cron) || cron === '0 7,14,19 * * *') {
        // 07:00 UTC = 09:00 SAST, 14:00 UTC = 16:00 SAST, 19:00 UTC = 21:00 SAST.
        // The same briefing goes to Telegram and to the connected Gmail inbox.
        const { buildBriefing, sendBriefing } = await import('./agency-reports.js')
        const briefing = await buildBriefing(db)
        const result = await sendBriefing(env, briefing, db)
        console.log('Agency briefing:', JSON.stringify({ cron, telegram: result.telegram, email: result.email }))
      }
      if (cron === '0 * * * *') {
        // Hourly housekeeping: read the inbox first so anyone who has answered is
        // taken out of the sequence, then send only what is still due.
        const { runSequences, syncReplies } = await import('./agency.js')
        const replies = await syncReplies(db, env, { days: 14, limit: 50, actor: 'cron' })
        console.log('Agency replies:', JSON.stringify({ checked: replies.checked, matched: replies.matched, reason: replies.reason }))
        const report = await runSequences(db, env, { limit: 25, actor: 'cron' })
        console.log('Agency sequence:', JSON.stringify({ ran: report.ran, sent: report.sent, failed: report.failed, skipped: report.skipped, reasons: report.reasons }))
      }
      if (cron === '0 5 * * 1') {
        // Monday 05:00 UTC = 07:00 SAST — weekly revenue and pipeline summary.
        const { buildBriefing, sendBriefing } = await import('./agency-reports.js')
        const briefing = await buildBriefing(db, { weekly: true })
        const result = await sendBriefing(env, briefing, db)
        console.log('Agency weekly briefing:', JSON.stringify(result))
      }
    } catch (error) {
      console.error('Agency cron failed:', error)
    }
  },
}
