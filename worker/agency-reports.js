/**
 * Agency briefings — the daily business summary sent to the owner.
 *
 * Only real database figures are included. When a channel is not configured
 * the result says so instead of silently succeeding.
 */

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const round2 = (n) => Math.round(n * 100) / 100

async function buildBriefing(db, { weekly = false } = {}) {
  const one = async (sql, ...p) => (await db.prepare(sql).bind(...p).first()) || {}
  const all = async (sql, ...p) => (await db.prepare(sql).bind(...p).all()).results || []

  const prospects = await one(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN discovery_date >= datetime('now', '-7 days') THEN 1 ELSE 0 END) AS new_week,
    SUM(CASE WHEN status = 'ready_for_outreach' THEN 1 ELSE 0 END) AS ready
    FROM agency_prospects`)
  const outreach = await one(`SELECT SUM(CASE WHEN status IN ('sent','replied') THEN 1 ELSE 0 END) AS sent,
    SUM(CASE WHEN status = 'replied' THEN 1 ELSE 0 END) AS replies,
    SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) AS drafts
    FROM agency_outreach`)
  const deals = await all('SELECT stage, value FROM agency_deals')
  const openDeals = deals.filter(d => !['won', 'lost'].includes(d.stage))
  const won = deals.filter(d => d.stage === 'won')
  const invoices = await all('SELECT amount, status FROM agency_invoices')
  const paid = invoices.filter(i => i.status === 'paid').reduce((s, i) => s + num(i.amount), 0)
  const overdue = invoices.filter(i => i.status === 'overdue')
  const dueFollowUps = await all(`SELECT company_name, next_follow_up_at FROM agency_prospects
    WHERE next_follow_up_at IS NOT NULL AND next_follow_up_at <= datetime('now')
    AND status NOT IN ('won','lost') AND opted_out = 0 ORDER BY next_follow_up_at LIMIT 10`)
  const projects = await all(`SELECT name, stage, expected_completion FROM agency_projects WHERE stage != 'completed'`)
  const failedRuns = await one(`SELECT COUNT(*) AS n FROM agency_runs WHERE status = 'failed' AND ran_at >= datetime('now', '-1 day')`)

  const lines = [
    `MLAMBO I.T. SOLUTIONS — ${weekly ? 'WEEKLY' : 'DAILY'} BRIEFING`,
    new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
    '',
    `Prospects on file: ${num(prospects.total)} (${num(prospects.new_week)} added in the last 7 days)`,
    `Ready for outreach: ${num(prospects.ready)}`,
    `Outreach sent: ${num(outreach.sent)} · replies: ${num(outreach.replies)} · drafts waiting for approval: ${num(outreach.drafts)}`,
    `Open deals: ${openDeals.length} · won: ${won.length}`,
    `Cash received (invoices marked paid): R${round2(paid)}`,
    `Overdue invoices: ${overdue.length}${overdue.length ? ' — R' + round2(overdue.reduce((s, i) => s + num(i.amount), 0)) : ''}`,
    '',
  ]

  if (dueFollowUps.length) {
    lines.push('FOLLOW-UPS DUE')
    for (const f of dueFollowUps) lines.push(`• ${f.company_name} — due ${String(f.next_follow_up_at).slice(0, 10)}`)
    lines.push('')
  } else {
    lines.push('No follow-ups are due.', '')
  }

  if (projects.length) {
    lines.push('ACTIVE PROJECTS')
    for (const p of projects) lines.push(`• ${p.name} — ${p.stage}${p.expected_completion ? ', due ' + String(p.expected_completion).slice(0, 10) : ''}`)
    lines.push('')
  }

  if (num(failedRuns.n)) lines.push(`⚠ ${num(failedRuns.n)} automation check(s) failed in the last 24 hours.`)
  if (num(prospects.total) === 0) lines.push('No prospects have been added yet, so there is nothing to work today.')

  return {
    title: `Mlambo I.T. Solutions — ${weekly ? 'Weekly' : 'Daily'} briefing`,
    text: lines.join('\n'),
    stats: {
      prospects: num(prospects.total), ready: num(prospects.ready), sent: num(outreach.sent),
      replies: num(outreach.replies), openDeals: openDeals.length, won: won.length,
      paid: round2(paid), overdue: overdue.length, followUpsDue: dueFollowUps.length,
    },
  }
}

async function sendTelegram(env, text) {
  const token = env.TELEGRAM_BOT_TOKEN
  const chatId = env.TELEGRAM_CHAT_ID
  if (!token || !chatId) return { sent: false, reason: 'Telegram is not configured (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID missing).' }
  try {
    // Telegram caps a message at 4096 characters; split rather than truncate.
    const chunks = []
    let rest = text
    while (rest.length > 4000) {
      const cut = rest.lastIndexOf('\n', 4000)
      chunks.push(rest.slice(0, cut > 0 ? cut : 4000))
      rest = rest.slice(cut > 0 ? cut : 4000)
    }
    chunks.push(rest)
    for (const chunk of chunks) {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: chunk, disable_web_page_preview: true }),
      })
      if (!res.ok) return { sent: false, reason: `Telegram answered HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` }
    }
    return { sent: true }
  } catch (error) {
    return { sent: false, reason: error.message || String(error) }
  }
}

// The briefing is also mailed to the connected Gmail mailbox, so the owner gets
// it on the phone (Telegram) and in the inbox (Gmail) from the same run.
async function sendEmail(env, db, { subject, text }) {
  try {
    const { accessToken } = await import('./recruitment-gmail.js')
    const row = await db.prepare('SELECT connected_email FROM recruitment_google_connection WHERE id = 1').first()
    const recipient = row?.connected_email
    if (!recipient) return { sent: false, reason: 'No Gmail mailbox is connected.' }
    const auth = await accessToken(db, env)
    const mime = [
      `From: ${auth.email}`,
      `To: ${recipient}`,
      `Subject: ${String(subject || '').replace(/[\r\n]+/g, ' ')}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      '',
      String(text || ''),
    ].join('\r\n')
    const encoded = btoa(unescape(encodeURIComponent(mime))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + auth.token, 'content-type': 'application/json' },
      body: JSON.stringify({ raw: encoded }),
    })
    if (!res.ok) return { sent: false, reason: `Gmail answered HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` }
    const body = await res.json().catch(() => ({}))
    return { sent: true, to: recipient, messageId: body.id || null }
  } catch (error) {
    return { sent: false, reason: error.message || String(error) }
  }
}

async function sendBriefing(env, briefing, db) {
  const telegram = await sendTelegram(env, briefing.text)
  const email = db
    ? await sendEmail(env, db, {
      subject: `${briefing.title} — ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
      text: briefing.text,
    })
    : { sent: false, reason: 'No database handle was supplied, so the email was not sent.' }
  return { telegram, email, title: briefing.title, preview: briefing.text.slice(0, 400) }
}

export { buildBriefing, sendBriefing }
