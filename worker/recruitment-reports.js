/**
 * recruitment-reports.js
 * Sends email reports via Gmail API using the connected Gmail OAuth.
 * ES modules, no external dependencies.
 */

// ─── Constants ───────────────────────────────────────────────────────────────

const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token'
const GMAIL_API    = 'https://gmail.googleapis.com/gmail/v1/users/me'

// ─── Crypto Helpers ───────────────────────────────────────────────────────────

const enc = new TextEncoder()

/**
 * Encode a Uint8Array to a base64url string (no padding).
 */
const b64url = (bytes) => {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

/**
 * Decode a base64url string to a Uint8Array.
 */
const unb64url = (value) => {
  const n = value.replace(/-/g, '+').replace(/_/g, '/')
  const b = atob(n.padEnd(Math.ceil(n.length / 4) * 4, '='))
  return Uint8Array.from(b, c => c.charCodeAt(0))
}

/**
 * Decrypt AES-GCM ciphertext stored as base64url strings.
 * @param {string} ciphertextB64  base64url-encoded ciphertext
 * @param {string} ivB64          base64url-encoded IV
 * @param {string} keyB64         base64url-encoded 32-byte raw key
 * @returns {Promise<string>}     plaintext string
 */
async function decryptToken(ciphertextB64, ivB64, keyB64) {
  const rawKey    = unb64url(keyB64)
  const iv        = unb64url(ivB64)
  const ciphertext = unb64url(ciphertextB64)

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  )

  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    cryptoKey,
    ciphertext
  )

  return new TextDecoder().decode(plaintext)
}

// ─── Utility ──────────────────────────────────────────────────────────────────

/**
 * Returns today's date as YYYY-MM-DD in Africa/Johannesburg timezone.
 */
export function getTodaySA() {
  const now = new Date()
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Johannesburg',
    year:  'numeric',
    month: '2-digit',
    day:   '2-digit',
  }).formatToParts(now)

  const get = (type) => parts.find(p => p.type === type).value
  return `${get('year')}-${get('month')}-${get('day')}`
}

/**
 * Generate a random UUID v4.
 */
function uuid() {
  return crypto.randomUUID()
}

// ─── Gmail Access ─────────────────────────────────────────────────────────────

/**
 * Retrieve a valid Gmail access token and the connected email address.
 * @param {D1Database} db
 * @param {object} env  Must expose GOOGLE_TOKEN_ENCRYPTION_KEY (base64url, 32 bytes)
 * @returns {Promise<{token: string, email: string}>}
 */
export async function getGmailAccess(db, env) {
  const row = await db
    .prepare(
      `SELECT connected_email, refresh_token_ciphertext, refresh_token_iv
       FROM recruitment_google_connection WHERE id = 1`
    )
    .first()

  if (!row || !row.refresh_token_ciphertext) {
    throw new Error('Gmail not connected — no OAuth credentials found.')
  }

  const refreshToken = await decryptToken(
    row.refresh_token_ciphertext,
    row.refresh_token_iv,
    env.GOOGLE_TOKEN_ENCRYPTION_KEY
  )

  const resp = await fetch(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id:     env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type:    'refresh_token',
    }),
  })

  if (!resp.ok) {
    const body = await resp.text()
    throw new Error(`Failed to refresh Gmail access token: ${resp.status} ${body}`)
  }

  const data = await resp.json()

  if (!data.access_token) {
    throw new Error(`Gmail token response missing access_token: ${JSON.stringify(data)}`)
  }

  return { token: data.access_token, email: row.connected_email }
}

// ─── Send Email ───────────────────────────────────────────────────────────────

/**
 * Send an email to the connected Gmail address (self-notification).
 * @param {D1Database} db
 * @param {object} env
 * @param {string} subject
 * @param {string} textBody
 * @returns {Promise<{sent: boolean, messageId: string}>}
 */
export async function sendGmailSelf(db, env, subject, textBody) {
  const { token, email } = await getGmailAccess(db, env)

  // Encode subject as RFC 2047 UTF-8 base64
  const subjectEncoded = `=?UTF-8?B?${btoa(unescape(encodeURIComponent(subject)))}?=`

  const mime = [
    `To: ${email}`,
    `From: ${email}`,
    `Subject: ${subjectEncoded}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: 8bit`,
    ``,
    textBody,
  ].join('\r\n')

  const raw = b64url(enc.encode(mime))

  const resp = await fetch(`${GMAIL_API}/messages/send`, {
    method: 'POST',
    headers: {
      Authorization:  `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  })

  if (!resp.ok) {
    const body = await resp.text()
    throw new Error(`Gmail send failed: ${resp.status} ${body}`)
  }

  const result = await resp.json()
  return { sent: true, messageId: result.id }
}

// ─── Report Guards ────────────────────────────────────────────────────────────

/**
 * Returns true if today's daily report has NOT been sent yet.
 * @param {D1Database} db
 */
export async function shouldSendDailyReport(db) {
  const today = getTodaySA()
  const row = await db
    .prepare(
      `SELECT id FROM recruitment_reports
       WHERE report_type = 'daily'
         AND report_date = ?
         AND sent_via_email = 1
       LIMIT 1`
    )
    .bind(today)
    .first()

  return !row
}

/**
 * Returns true if this week's weekly report has NOT been sent yet.
 * @param {D1Database} db
 */
export async function shouldSendWeeklyReport(db) {
  const row = await db
    .prepare(
      `SELECT id FROM recruitment_reports
       WHERE report_type = 'weekly'
         AND report_date >= date('now', '-7 days')
         AND sent_via_email = 1
       LIMIT 1`
    )
    .first()

  return !row
}

// ─── Daily Report ─────────────────────────────────────────────────────────────

/**
 * Build and optionally send the daily report.
 * @param {D1Database} db
 * @param {object} env
 * @returns {Promise<{sent: boolean, reason: string, stats: object}>}
 */
export async function sendDailyReport(db, env, force = false) {
  const today = getTodaySA()

  // ── Guard ──
  if (!force && !(await shouldSendDailyReport(db))) {
    return { sent: false, reason: 'Already sent today', stats: {} }
  }

  // ── Gather stats ──
  const [
    settingsRow,
    totalsRow,
    todayJobsRow,
    shortlistedRow,
    eligibleRow,
    draftsRow,
    sentTodayRow,
    topJobs,
    recentErrors,
  ] = await Promise.all([
    db.prepare(
      `SELECT agent_status, daily_limit FROM recruitment_settings WHERE id = 1`
    ).first(),

    db.prepare(
      `SELECT COUNT(*) AS total FROM recruitment_jobs`
    ).first(),

    db.prepare(
      `SELECT COUNT(*) AS today FROM recruitment_jobs WHERE date(discovered_at) = ?`
    ).bind(today).first(),

    db.prepare(
      `SELECT COUNT(*) AS cnt FROM recruitment_jobs WHERE status = 'shortlisted'`
    ).first(),

    db.prepare(
      `SELECT COUNT(*) AS cnt FROM recruitment_jobs WHERE eligibility_status = 'likely_eligible'`
    ).first(),

    db.prepare(
      `SELECT COUNT(*) AS cnt FROM recruitment_applications WHERE status IN ('draft','draft_pending_gmail')`
    ).first(),

    db.prepare(
      `SELECT sent_count FROM recruitment_submission_days WHERE day_sa = ?`
    ).bind(today).first(),

    db.prepare(
      `SELECT title, company, match_score, eligibility_status, url
       FROM recruitment_jobs
       WHERE status = 'shortlisted'
       ORDER BY match_score DESC
       LIMIT 5`
    ).all().then(r => r.results ?? []),

    db.prepare(
      `SELECT action, details, created_at FROM recruitment_audit_log
       WHERE action LIKE '%error%' OR action LIKE '%fail%'
       ORDER BY created_at DESC
       LIMIT 3`
    ).all().then(r => r.results ?? []),

    db.prepare(
      `SELECT a.recipient_email, a.submitted_at, j.title, j.company, j.match_score, j.url
       FROM recruitment_applications a
       JOIN recruitment_jobs j ON j.id = a.job_id
       WHERE a.status = 'sent' AND date(a.submitted_at) = ?
       ORDER BY a.submitted_at DESC
       LIMIT 10`
    ).bind(today).all().then(r => r.results ?? []),

    db.prepare(
      `SELECT a.recipient_email, a.created_at, j.title, j.company, j.match_score, j.url
       FROM recruitment_applications a
       JOIN recruitment_jobs j ON j.id = a.job_id
       WHERE a.status = 'draft' AND date(a.created_at) = ?
       ORDER BY a.created_at DESC
       LIMIT 10`
    ).bind(today).all().then(r => r.results ?? []),
  ])

  const stats = {
    date:         today,
    agentStatus:  settingsRow?.agent_status   ?? 'unknown',
    dailyLimit:   settingsRow?.daily_limit    ?? 0,
    total:        totalsRow?.total            ?? 0,
    todayJobs:    todayJobsRow?.today         ?? 0,
    shortlisted:  shortlistedRow?.cnt         ?? 0,
    eligible:     eligibleRow?.cnt            ?? 0,
    drafts:       draftsRow?.cnt             ?? 0,
    sentToday:    sentTodayRow?.sent_count   ?? 0,
    topJobs,
    recentErrors,
    appliedToday,
    draftsToday,
  }

  // ── Format email body ──
  const appliedSection = appliedToday.length
    ? appliedToday.map(a => `  ✓ ${a.title} at ${a.company} (${a.match_score}% match)\n    Sent to: ${a.recipient_email}\n    Vacancy: ${a.url}`).join('\n\n')
    : '  No applications dispatched yet today.'

  const draftsSection = draftsToday.length
    ? draftsToday.map(d => `  ✎ ${d.title} at ${d.company} (${d.match_score}% match)\n    Prepared for: ${d.recipient_email}\n    Vacancy: ${d.url}`).join('\n\n')
    : '  No new drafts created today.'

  const topJobsText = topJobs.length
    ? topJobs.map(j =>
        `• ${j.title} at ${j.company} — ${j.match_score}% match (${j.eligibility_status})\n  ${j.url}`
      ).join('\n')
    : 'No shortlisted opportunities yet.'

  const errorsText = recentErrors.length
    ? recentErrors.map(e => `• ${e.action}: ${e.created_at}`).join('\n')
    : 'No recent errors.'

  const body = `Coherence Recruitment Agent — Daily Activity & Application Report
================================================================
Date: ${today} (South African Time)
Agent Status: ${stats.agentStatus.toUpperCase()}

📊 TODAY'S RECRUITMENT METRICS
Jobs discovered today: ${stats.todayJobs}
Total vacancies in database: ${stats.total}
Shortlisted vacancies (Junior / Mid): ${stats.shortlisted}
Eligible for South Africa & Remote applicants: ${stats.eligible}

🚀 APPLICATIONS SUBMITTED TODAY (${stats.sentToday} / ${stats.dailyLimit})
${appliedSection}

📝 GMAIL DRAFTS READY IN YOUR INBOX (${draftsToday.length})
${draftsSection}

🏆 TOP MATCHING OPPORTUNITIES (Remote / Worldwide / South Africa)
${topJobsText}

⚠️ SYSTEM STATUS
${errorsText}

🔗 COMMAND CENTRE DASHBOARD
https://coherence-mlambo.st10448252.workers.dev/recruitment

---
Automated report generated by your Coherence Recruitment Agent.`

  // ── Attempt send ──
  let sent = false
  let reason = 'Gmail not connected'

  try {
    await sendGmailSelf(db, env, `Recruitment Agent — Daily Report [${today}]`, body)
    sent   = true
    reason = 'Sent successfully'
  } catch (err) {
    reason = `Gmail error: ${err.message}`
  }

  // ── Persist report record ──
  await db
    .prepare(
      `INSERT INTO recruitment_reports (id, report_type, report_date, summary_json, sent_via_email)
       VALUES (?, 'daily', ?, ?, ?)`
    )
    .bind(uuid(), today, JSON.stringify(stats), sent ? 1 : 0)
    .run()

  // ── Audit log ──
  await db
    .prepare(
      `INSERT INTO recruitment_audit_log (actor, action, details)
       VALUES ('system', 'daily_report_sent', ?)`
    )
    .bind(JSON.stringify({ sent, today }))
    .run()

  return { sent, reason, stats }
}

// ─── Weekly Report ────────────────────────────────────────────────────────────

/**
 * Build and optionally send the weekly report.
 * @param {D1Database} db
 * @param {object} env
 * @returns {Promise<{sent: boolean, reason: string, stats: object}>}
 */
export async function sendWeeklyReport(db, env) {
  const today = getTodaySA()

  // ── Guard ──
  if (!(await shouldSendWeeklyReport(db))) {
    return { sent: false, reason: 'Already sent this week', stats: {} }
  }

  // ── Gather stats (last 7 days) ──
  const [
    settingsRow,
    totalsRow,
    weekJobsRow,
    shortlistedRow,
    eligibleRow,
    weekAppsRow,
    weekSentRow,
    topJobs,
    recentErrors,
  ] = await Promise.all([
    db.prepare(
      `SELECT agent_status, daily_limit FROM recruitment_settings WHERE id = 1`
    ).first(),

    db.prepare(
      `SELECT COUNT(*) AS total FROM recruitment_jobs`
    ).first(),

    db.prepare(
      `SELECT COUNT(*) AS week FROM recruitment_jobs WHERE date(discovered_at) >= date('now', '-7 days')`
    ).first(),

    db.prepare(
      `SELECT COUNT(*) AS cnt FROM recruitment_jobs WHERE status = 'shortlisted'`
    ).first(),

    db.prepare(
      `SELECT COUNT(*) AS cnt FROM recruitment_jobs WHERE eligibility_status = 'likely_eligible'`
    ).first(),

    db.prepare(
      `SELECT COUNT(*) AS cnt FROM recruitment_applications WHERE date(created_at) >= date('now', '-7 days')`
    ).first(),

    db.prepare(
      `SELECT SUM(sent_count) AS total_sent FROM recruitment_submission_days WHERE day_sa >= date('now', '-7 days')`
    ).first(),

    db.prepare(
      `SELECT title, company, match_score, eligibility_status, url
       FROM recruitment_jobs
       WHERE status = 'shortlisted'
       ORDER BY match_score DESC
       LIMIT 5`
    ).all().then(r => r.results ?? []),

    db.prepare(
      `SELECT action, details, created_at FROM recruitment_audit_log
       WHERE (action LIKE '%error%' OR action LIKE '%fail%')
         AND date(created_at) >= date('now', '-7 days')
       ORDER BY created_at DESC
       LIMIT 5`
    ).all().then(r => r.results ?? []),
  ])

  const stats = {
    weekOf:      today,
    agentStatus: settingsRow?.agent_status    ?? 'unknown',
    dailyLimit:  settingsRow?.daily_limit     ?? 0,
    total:       totalsRow?.total             ?? 0,
    weekJobs:    weekJobsRow?.week            ?? 0,
    shortlisted: shortlistedRow?.cnt          ?? 0,
    eligible:    eligibleRow?.cnt             ?? 0,
    weekApps:    weekAppsRow?.cnt             ?? 0,
    weekSent:    weekSentRow?.total_sent      ?? 0,
    topJobs,
    recentErrors,
  }

  // ── Format email body ──
  const topJobsText = topJobs.length
    ? topJobs.map(j =>
        `• ${j.title} at ${j.company} — ${j.match_score}% match (${j.eligibility_status})\n  ${j.url}`
      ).join('\n')
    : 'No shortlisted opportunities yet.'

  const errorsText = recentErrors.length
    ? recentErrors.map(e => `• ${e.action}: ${e.created_at}`).join('\n')
    : 'No errors this week.'

  const body = `Coherence Recruitment Agent — Weekly Summary
=============================================
Week of: ${today} (South African Time)
Agent Status: ${stats.agentStatus.toUpperCase()}

📊 THIS WEEK'S ACTIVITY
New jobs discovered this week: ${stats.weekJobs}
Total jobs in database: ${stats.total}
Shortlisted vacancies: ${stats.shortlisted}
Eligible for SA applicants: ${stats.eligible}

📋 APPLICATIONS THIS WEEK
Applications drafted: ${stats.weekApps}
Applications submitted: ${stats.weekSent}

🏆 TOP OPPORTUNITIES
${topJobsText}

⚠️ ERRORS THIS WEEK
${errorsText}

🔗 DASHBOARD
https://coherence-mlambo.st10448252.workers.dev/dashboard

---
This is an automated weekly summary from your Coherence Recruitment Agent.
Sending is disabled — all applications require your explicit approval.`

  // ── Attempt send ──
  let sent = false
  let reason = 'Gmail not connected'

  try {
    await sendGmailSelf(db, env, `Recruitment Agent — Weekly Summary [week of ${today}]`, body)
    sent   = true
    reason = 'Sent successfully'
  } catch (err) {
    reason = `Gmail error: ${err.message}`
  }

  // ── Persist report record ──
  await db
    .prepare(
      `INSERT INTO recruitment_reports (id, report_type, report_date, summary_json, sent_via_email)
       VALUES (?, 'weekly', ?, ?, ?)`
    )
    .bind(uuid(), today, JSON.stringify(stats), sent ? 1 : 0)
    .run()

  // ── Audit log ──
  await db
    .prepare(
      `INSERT INTO recruitment_audit_log (actor, action, details)
       VALUES ('system', 'weekly_report_sent', ?)`
    )
    .bind(JSON.stringify({ sent, weekOf: today }))
    .run()

  return { sent, reason, stats }
}
