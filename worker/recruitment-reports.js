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
 * Escape text for safe insertion into HTML (email bodies and Telegram HTML).
 * Dynamic values (job titles, emails, URLs) must never break the markup.
 */
const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')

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
 * Supports both HTML and plain text.
 * @param {D1Database} db
 * @param {object} env
 * @param {string} subject
 * @param {string} htmlBody
 * @param {string} textBody
 * @returns {Promise<{sent: boolean, messageId: string}>}
 */
export async function sendGmailSelf(db, env, subject, htmlBody, textBody) {
  const { token, email } = await getGmailAccess(db, env)

  // Encode subject as RFC 2047 UTF-8 base64
  const subjectEncoded = `=?UTF-8?B?${btoa(unescape(encodeURIComponent(subject)))}?=`

  const boundary = 'boundary_' + crypto.randomUUID().replace(/-/g, '')

  const mime = [
    `To: ${email}`,
    `From: ${email}`,
    `Subject: ${subjectEncoded}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`, ``,
    `--${boundary}`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: 8bit`, ``,
    textBody, ``,
    `--${boundary}`,
    `Content-Type: text/html; charset=UTF-8`,
    `Content-Transfer-Encoding: 8bit`, ``,
    htmlBody, ``,
    `--${boundary}--`, ``,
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
    appliedToday,
    draftsToday,
    atsQueue,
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

    // Applications that must be completed on the employer's own application page.
    db.prepare(
      `SELECT a.apply_url, j.title, j.company, j.match_score
       FROM recruitment_applications a
       LEFT JOIN recruitment_jobs j ON j.id = a.job_id
       WHERE a.status = 'ready'
       ORDER BY a.created_at DESC
       LIMIT 10`
    ).all().then(r => r.results ?? []),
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
    atsQueue,
  }

  // ── Render three formats: plain text, rich email HTML, Telegram HTML ──
  const esc = escapeHtml

  // Plain text (email fallback)
  const appliedSection = appliedToday.length
    ? appliedToday.map(a => `  ✓ ${a.title} at ${a.company} (${a.match_score}% match)\n    Sent to: ${a.recipient_email}\n    Vacancy: ${a.url}`).join('\n\n')
    : '  No applications dispatched yet today.'

  const draftsSection = draftsToday.length
    ? draftsToday.map(d => `  ✎ DRAFT — review before sending: ${d.title} at ${d.company} (${d.match_score}% match)\n    Prepared for: ${d.recipient_email}\n    Vacancy: ${d.url}`).join('\n\n')
    : '  No new drafts created today.'

  const atsSection = atsQueue.length
    ? atsQueue.map(a => `  ⚠ NEEDS YOUR SUBMISSION: ${a.title} at ${a.company} (${a.match_score}% match)\n    Apply here: ${a.apply_url}`).join('\n\n')
    : '  Nothing waiting on an employer application page.'

  const failedApplicationsText = recentErrors.length
    ? recentErrors.map(e => `  ⚠ ${e.action}: ${e.created_at}`).join('\n')
    : '  No recent failed or uncertain actions.'

  const topJobsText = topJobs.length
    ? topJobs.map(j =>
        `• ${j.title} at ${j.company} — ${j.match_score}% match (${j.eligibility_status})\n  ${j.url}`
      ).join('\n')
    : 'No shortlisted opportunities yet.'

  const errorsText = recentErrors.length
    ? recentErrors.map(e => `• ${e.action}: ${e.created_at}`).join('\n')
    : 'No recent errors.'

  const textBody = `Coherence Recruitment Agent — Daily Activity & Application Report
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

🖱 WAITING FOR YOU: EMPLOYER APPLICATION PAGES (${atsQueue.length})
${atsSection}

🏆 TOP MATCHING OPPORTUNITIES (Remote / Worldwide / South Africa)
${topJobsText}

⚠️ SYSTEM STATUS
${errorsText}

❌ RECENT FAILURES / UNCERTAIN DELIVERY
${failedApplicationsText}

🔗 COMMAND CENTRE DASHBOARD
https://coherence-mlambo.st10448252.workers.dev/recruitment

---
Automated report generated by your Coherence Recruitment Agent.`

  // Rich email HTML (inline styles so it renders in Gmail/Outlook)
  const appliedHtml = appliedToday.length
    ? appliedToday.map(a => `<li style="margin:0 0 10px"><a href="${esc(a.url)}" style="color:#2f6fdb;text-decoration:none;font-weight:600">${esc(a.title)}</a> at ${esc(a.company)} — ${esc(a.match_score)}% match<br><span style="color:#5b6573;font-size:12px">Sent to ${esc(a.recipient_email)}</span></li>`).join('')
    : '<li style="color:#5b6573">No applications dispatched yet today.</li>'

  const draftsHtml = draftsToday.length
    ? draftsToday.map(d => `<li style="margin:0 0 10px"><b>DRAFT — review before sending:</b> <a href="${esc(d.url)}" style="color:#2f6fdb;text-decoration:none;font-weight:600">${esc(d.title)}</a> at ${esc(d.company)} — ${esc(d.match_score)}% match<br><span style="color:#5b6573;font-size:12px">Prepared for ${esc(d.recipient_email)}</span></li>`).join('')
    : '<li style="color:#5b6573">No new drafts created today.</li>'

  const atsHtml = atsQueue.length
    ? atsQueue.map(a => `<li style="margin:0 0 10px"><a href="${esc(a.apply_url)}" style="color:#2f6fdb;text-decoration:none;font-weight:600">${esc(a.title)}</a> at ${esc(a.company)} — ${esc(a.match_score)}% match<br><span style="color:#b23c3c;font-size:12px;font-weight:700">NEEDS YOUR SUBMISSION · apply on employer page</span></li>`).join('')
    : '<li style="color:#5b6573">Nothing waiting on an employer application page.</li>'

  const topJobsHtml = topJobs.length
    ? topJobs.map(j => `<li style="margin:0 0 8px"><a href="${esc(j.url)}" style="color:#2f6fdb;text-decoration:none;font-weight:600">${esc(j.title)}</a> at ${esc(j.company)} — ${esc(j.match_score)}% match <span style="color:#5b6573;font-size:12px">(${esc(j.eligibility_status.replace(/_/g,' '))})</span></li>`).join('')
    : '<li style="color:#5b6573">No shortlisted opportunities yet.</li>'

  const errorsHtml = recentErrors.length
    ? recentErrors.map(e => `<li style="color:#b23c3c">${esc(e.action)} — ${esc(e.created_at)}</li>`).join('')
    : '<li style="color:#5b6573">No recent errors.</li>'

  const statCard = (label, value, accent) => `<td style="padding:10px 14px;background:#f6f8fb;border-radius:10px;border-left:3px solid ${accent}"><div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#5b6573">${esc(label)}</div><div style="font-size:22px;font-weight:700;color:#1a2230;margin-top:2px">${esc(value)}</div></td>`

  const htmlBody = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:640px;margin:0 auto;color:#1a2230;line-height:1.55">
  <div style="background:#1a2230;color:#fff;padding:22px 24px;border-radius:14px 14px 0 0">
    <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#9fb0c7">Coherence Recruitment Agent</div>
    <h1 style="margin:6px 0 0;font-size:21px">Daily Activity &amp; Application Report</h1>
    <div style="color:#9fb0c7;font-size:13px;margin-top:6px">${esc(today)} · South African Time · Agent ${esc(stats.agentStatus.toUpperCase())}</div>
  </div>
  <div style="border:1px solid #e3e8ef;border-top:none;border-radius:0 0 14px 14px;padding:22px 24px;background:#fff">
    <table role="presentation" cellspacing="8" cellpadding="0" style="width:100%;border-collapse:separate"><tr>
      ${statCard('Discovered today', stats.todayJobs, '#4c8dff')}
      ${statCard('Shortlisted', stats.shortlisted, '#2ee6a8')}
      ${statCard('Eligible', stats.eligible, '#8b6cff')}
      ${statCard('Sent today', stats.sentToday + ' / ' + stats.dailyLimit, '#ffb224')}
    </tr></table>

    <h2 style="font-size:15px;margin:24px 0 8px">🚀 Applications submitted today</h2>
    <ul style="padding-left:18px;margin:0">${appliedHtml}</ul>

    <h2 style="font-size:15px;margin:22px 0 8px">📝 Gmail drafts ready in your inbox (${esc(draftsToday.length)})</h2>
    <ul style="padding-left:18px;margin:0">${draftsHtml}</ul>

    <h2 style="font-size:15px;margin:22px 0 8px">🖱 Waiting for you: employer application pages (${esc(atsQueue.length)})</h2>
    <ul style="padding-left:18px;margin:0">${atsHtml}</ul>

    <h2 style="font-size:15px;margin:22px 0 8px">🏆 Top matching opportunities</h2>
    <ul style="padding-left:18px;margin:0">${topJobsHtml}</ul>

    <h2 style="font-size:15px;margin:22px 0 8px">⚠️ System status (${esc(stats.total)} vacancies in database)</h2>
    <ul style="padding-left:18px;margin:0">${errorsHtml}</ul>

    <a href="https://coherence-mlambo.st10448252.workers.dev/recruitment" style="display:inline-block;margin-top:22px;background:#1a2230;color:#fff;text-decoration:none;padding:11px 18px;border-radius:9px;font-weight:600;font-size:14px">Open Command Centre →</a>
    <p style="color:#8a95a5;font-size:12px;margin:20px 0 0">Automated report from your Coherence Recruitment Agent.</p>
  </div>
</div>`

  // Telegram HTML: only the tags Telegram supports (<b>, <i>, <a>, <code>)
  const tgApplied = appliedToday.length
    ? appliedToday.map(a => `• <a href="${esc(a.url)}">${esc(a.title)}</a> @ ${esc(a.company)} (${esc(a.match_score)}%) → ${esc(a.recipient_email)}`).join('\n')
    : '• No applications dispatched yet today.'
  const tgDrafts = draftsToday.length
    ? draftsToday.map(d => `• DRAFT — review before sending: <a href="${esc(d.url)}">${esc(d.title)}</a> @ ${esc(d.company)} (${esc(d.match_score)}%)`).join('\n')
    : '• No new drafts created today.'
  const tgAts = atsQueue.length
    ? atsQueue.map(a => `• <a href="${esc(a.apply_url)}">${esc(a.title)}</a> @ ${esc(a.company)} (${esc(a.match_score)}%)`).join('\n')
    : '• Nothing waiting on an employer page.'
  const tgTop = topJobs.length
    ? topJobs.map(j => `• <a href="${esc(j.url)}">${esc(j.title)}</a> @ ${esc(j.company)} — ${esc(j.match_score)}% (${esc(j.eligibility_status.replace(/_/g,' '))})`).join('\n')
    : '• No shortlisted opportunities yet.'
  const tgErrors = recentErrors.length
    ? recentErrors.map(e => `• ${esc(e.action)} — ${esc(e.created_at)}`).join('\n')
    : '• No recent errors.'

  const telegramBody = `<b>🤖 Coherence Recruitment — Daily Report</b>
<i>${esc(today)} · SAST · Agent ${esc(stats.agentStatus.toUpperCase())}</i>

<b>📊 Today</b>
Discovered: <b>${esc(stats.todayJobs)}</b> · Shortlisted: <b>${esc(stats.shortlisted)}</b> · Eligible: <b>${esc(stats.eligible)}</b>

<b>🚀 Submitted today (${esc(stats.sentToday)}/${esc(stats.dailyLimit)})</b>
${tgApplied}

<b>📝 Gmail drafts (${esc(draftsToday.length)})</b>
${tgDrafts}

<b>⚠ NEEDS YOUR SUBMISSION — employer pages (${esc(atsQueue.length)})</b>
${tgAts}

<b>🏆 Top matches</b>
${tgTop}

<b>⚠️ System</b>
${tgErrors}

<a href="https://coherence-mlambo.st10448252.workers.dev/recruitment">Open Command Centre</a>`

  // ── Attempt send: Telegram (HTML) first, then email (HTML + text) ──
  const telegram = await sendTelegram(env, telegramBody, 'HTML')

  let sent = false
  let reason = 'Gmail not connected'

  try {
    await sendGmailSelf(db, env, `Recruitment Agent — Daily Report [${today}]`, htmlBody, textBody)
    sent   = true
    reason = 'Sent successfully'
  } catch (err) {
    reason = `Gmail error: ${err.message}`
  }

  // ── Persist report record ──
  await db
    .prepare(
      `INSERT INTO recruitment_reports (id, report_type, report_date, summary_json, sent_via_email, sent_via_telegram)
       VALUES (?, 'daily', ?, ?, ?, ?)`
    )
    .bind(uuid(), today, JSON.stringify({ ...stats, email: { sent, reason }, telegram }), sent ? 1 : 0, telegram.sent ? 1 : 0)
    .run()

  // ── Audit log ──
  await db
    .prepare(
      `INSERT INTO recruitment_audit_log (actor, action, details)
       VALUES ('system', 'daily_report_sent', ?)`
    )
    .bind(JSON.stringify({ sent, telegramSent: telegram.sent, today }))
    .run()

  return { sent, reason, telegram, stats }
}

// ─── Telegram delivery ───────────────────────────────────────────────────────

/**
 * Send a formatted report to the user's Telegram chat.
 * Pass parseMode 'HTML' to render <b>, <i>, <a> (the text must already be escaped).
 * Never throws: a delivery failure is reported, not raised, so the report record
 * is still written and the email attempt still runs.
 * @param {object} env
 * @param {string} text
 * @param {'HTML'|null} parseMode
 */
export async function sendTelegram(env, text, parseMode = null) {
  const token = env.TELEGRAM_BOT_TOKEN
  const chatId = env.TELEGRAM_CHAT_ID
  if (!token || !chatId) {
    return { sent: false, reason: 'Telegram is not configured (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID secrets missing).' }
  }
  // Telegram caps messages at 4096 characters; split on newline boundaries so a
  // chunk never starts or ends inside an HTML tag.
  const chunks = []
  let rest = String(text || '')
  while (rest.length > 3900) {
    let cut = rest.lastIndexOf('\n', 3900)
    if (cut < 1000) cut = 3900
    chunks.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  if (rest.length) chunks.push(rest)

  try {
    for (const chunk of chunks) {
      const payload = { chat_id: chatId, text: chunk, disable_web_page_preview: true }
      if (parseMode) payload.parse_mode = parseMode
      const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data.ok === false) {
        return { sent: false, reason: `Telegram API error: ${data.description || response.status}` }
      }
    }
    return { sent: true, reason: 'Sent to Telegram', parts: chunks.length }
  } catch (err) {
    return { sent: false, reason: `Telegram error: ${err.message}` }
  }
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

  // ── Render three formats: plain text, rich email HTML, Telegram HTML ──
  const esc = escapeHtml

  const topJobsText = topJobs.length
    ? topJobs.map(j =>
        `• ${j.title} at ${j.company} — ${j.match_score}% match (${j.eligibility_status})\n  ${j.url}`
      ).join('\n')
    : 'No shortlisted opportunities yet.'

  const errorsText = recentErrors.length
    ? recentErrors.map(e => `• ${e.action}: ${e.created_at}`).join('\n')
    : 'No errors this week.'

  const textBody = `Coherence Recruitment Agent — Weekly Summary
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
This is an automated weekly summary from your Coherence Recruitment Agent.`

  const topJobsHtml = topJobs.length
    ? topJobs.map(j => `<li style="margin:0 0 8px"><a href="${esc(j.url)}" style="color:#2f6fdb;text-decoration:none;font-weight:600">${esc(j.title)}</a> at ${esc(j.company)} — ${esc(j.match_score)}% match <span style="color:#5b6573;font-size:12px">(${esc(j.eligibility_status.replace(/_/g,' '))})</span></li>`).join('')
    : '<li style="color:#5b6573">No shortlisted opportunities yet.</li>'

  const errorsHtml = recentErrors.length
    ? recentErrors.map(e => `<li style="color:#b23c3c">${esc(e.action)} — ${esc(e.created_at)}</li>`).join('')
    : '<li style="color:#5b6573">No errors this week.</li>'

  const statCard = (label, value, accent) => `<td style="padding:10px 14px;background:#f6f8fb;border-radius:10px;border-left:3px solid ${accent}"><div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#5b6573">${esc(label)}</div><div style="font-size:22px;font-weight:700;color:#1a2230;margin-top:2px">${esc(value)}</div></td>`

  const htmlBody = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:640px;margin:0 auto;color:#1a2230;line-height:1.55">
  <div style="background:#1a2230;color:#fff;padding:22px 24px;border-radius:14px 14px 0 0">
    <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#9fb0c7">Coherence Recruitment Agent</div>
    <h1 style="margin:6px 0 0;font-size:21px">Weekly Summary</h1>
    <div style="color:#9fb0c7;font-size:13px;margin-top:6px">Week of ${esc(today)} · South African Time · Agent ${esc(stats.agentStatus.toUpperCase())}</div>
  </div>
  <div style="border:1px solid #e3e8ef;border-top:none;border-radius:0 0 14px 14px;padding:22px 24px;background:#fff">
    <table role="presentation" cellspacing="8" cellpadding="0" style="width:100%;border-collapse:separate"><tr>
      ${statCard('New this week', stats.weekJobs, '#4c8dff')}
      ${statCard('Shortlisted', stats.shortlisted, '#2ee6a8')}
      ${statCard('Drafted', stats.weekApps, '#8b6cff')}
      ${statCard('Submitted', stats.weekSent, '#ffb224')}
    </tr></table>

    <h2 style="font-size:15px;margin:24px 0 8px">📊 This week's activity</h2>
    <p style="margin:0;color:#3b4656">${esc(stats.total)} vacancies in the database · ${esc(stats.eligible)} eligible for South Africa &amp; remote applicants.</p>

    <h2 style="font-size:15px;margin:22px 0 8px">📋 Applications</h2>
    <p style="margin:0;color:#3b4656">Drafted this week: <b>${esc(stats.weekApps)}</b> · Submitted: <b>${esc(stats.weekSent)}</b></p>

    <h2 style="font-size:15px;margin:22px 0 8px">🏆 Top opportunities</h2>
    <ul style="padding-left:18px;margin:0">${topJobsHtml}</ul>

    <h2 style="font-size:15px;margin:22px 0 8px">⚠️ Errors this week</h2>
    <ul style="padding-left:18px;margin:0">${errorsHtml}</ul>

    <a href="https://coherence-mlambo.st10448252.workers.dev/recruitment" style="display:inline-block;margin-top:22px;background:#1a2230;color:#fff;text-decoration:none;padding:11px 18px;border-radius:9px;font-weight:600;font-size:14px">Open Command Centre →</a>
    <p style="color:#8a95a5;font-size:12px;margin:20px 0 0">Automated weekly summary from your Coherence Recruitment Agent.</p>
  </div>
</div>`

  const tgTop = topJobs.length
    ? topJobs.map(j => `• <a href="${esc(j.url)}">${esc(j.title)}</a> @ ${esc(j.company)} — ${esc(j.match_score)}%`).join('\n')
    : '• No shortlisted opportunities yet.'
  const tgErrors = recentErrors.length
    ? recentErrors.map(e => `• ${esc(e.action)} — ${esc(e.created_at)}`).join('\n')
    : '• No errors this week.'

  const telegramBody = `<b>🤖 Coherence Recruitment — Weekly Summary</b>
<i>Week of ${esc(today)} · SAST · Agent ${esc(stats.agentStatus.toUpperCase())}</i>

<b>📊 Activity</b>
New jobs: <b>${esc(stats.weekJobs)}</b> · Total: <b>${esc(stats.total)}</b> · Shortlisted: <b>${esc(stats.shortlisted)}</b>

<b>📋 Applications</b>
Drafted: <b>${esc(stats.weekApps)}</b> · Submitted: <b>${esc(stats.weekSent)}</b>

<b>🏆 Top opportunities</b>
${tgTop}

<b>⚠️ Errors</b>
${tgErrors}

<a href="https://coherence-mlambo.st10448252.workers.dev/recruitment">Open Command Centre</a>`

  // ── Attempt send: Telegram (HTML) then email (HTML + text) ──
  const telegram = await sendTelegram(env, telegramBody, 'HTML')

  let sent = false
  let reason = 'Gmail not connected'

  try {
    await sendGmailSelf(db, env, `Recruitment Agent — Weekly Summary [week of ${today}]`, htmlBody, textBody)
    sent   = true
    reason = 'Sent successfully'
  } catch (err) {
    reason = `Gmail error: ${err.message}`
  }

  // ── Persist report record ──
  await db
    .prepare(
      `INSERT INTO recruitment_reports (id, report_type, report_date, summary_json, sent_via_email, sent_via_telegram)
       VALUES (?, 'weekly', ?, ?, ?, ?)`
    )
    .bind(uuid(), today, JSON.stringify({ ...stats, email: { sent, reason }, telegram }), sent ? 1 : 0, telegram.sent ? 1 : 0)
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
