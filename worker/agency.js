/**
 * Mlambo I.T. Solutions — Agency Operating System API.
 *
 * Every route is behind the same Cloudflare Access check as the rest of the
 * dashboard (worker/index.js verifies the JWT before calling in here).
 * Nothing in this file invents business data: rows come from the database,
 * and where a figure depends on something not yet recorded the response says so.
 */

import { discoverProspects } from './agency-discovery.js'
import { accessToken } from './recruitment-gmail.js'

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

const str = (value, max = 500) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const num = (value, fallback = 0) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}
const iso = (value) => {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
const today = () => new Date().toISOString().slice(0, 10)
const uuid = () => crypto.randomUUID()
const jsonArray = (value) => {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string' || !value.trim()) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch { return [] }
}
const parseJson = (value, fallback) => {
  if (value === null || value === undefined || value === '') return fallback
  try { return JSON.parse(value) } catch { return fallback }
}

const COUNTRIES = { US: 'United States', UK: 'United Kingdom', ZA: 'South Africa' }
const CURRENCIES = ['ZAR', 'USD', 'GBP']

export const PROSPECT_STAGES = [
  'discovered', 'researching', 'qualified', 'ready_for_outreach', 'contacted',
  'follow_up_required', 'responded', 'meeting_booked', 'proposal_sent',
  'negotiation', 'won', 'lost',
]

export const DEAL_STAGES = ['qualified', 'meeting', 'proposal', 'negotiation', 'won', 'lost']
export const PROJECT_STAGES = ['planning', 'development', 'integration', 'testing', 'client_review', 'deployment', 'completed']

const TARGET_INDUSTRIES = [
  'HVAC & Home Services', 'Roofing & Plumbing', 'Dental Practice',
  'Cosmetic & Aesthetic Clinic', 'Medical Practice', 'Real Estate Agency',
  'Law Firm', 'Accounting Firm', 'Automotive', 'Professional Services',
]

// ── settings ────────────────────────────────────────────────────────────────
async function getSettings(db) {
  const rows = await db.prepare('SELECT key, value FROM agency_settings').all()
  const map = {}
  for (const row of rows.results || []) map[row.key] = row.value
  return map
}

function currencyRates(settings) {
  return {
    ZAR: 1,
    USD: num(settings.fx_ZAR_USD, 0.055),
    GBP: num(settings.fx_ZAR_GBP, 0.043),
  }
}

// Converts an amount held in the base currency into the requested one. Every
// figure the dashboard shows passes through here, so nothing is mixed up.
function convert(amount, from, to, settings) {
  const rates = currencyRates(settings)
  if (from === to) return num(amount)
  const base = num(amount) / (rates[from] || 1)
  return base * (rates[to] || 1)
}

const round2 = (n) => Math.round(n * 100) / 100

// ── audit ───────────────────────────────────────────────────────────────────
async function audit(db, actor, action, entityType, entityId, details) {
  try {
    await db.prepare('INSERT INTO agency_audit (actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)')
      .bind(actor, action, entityType, entityId || null, details ? JSON.stringify(details).slice(0, 2000) : null).run()
  } catch (error) {
    console.error('audit write failed', error)
  }
}

async function activity(db, entityType, entityId, kind, subject, body, actor, meta) {
  await db.prepare('INSERT INTO agency_activities (id, entity_type, entity_id, kind, subject, body, actor, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(uuid(), entityType, entityId, kind, subject || null, body || null, actor || null, meta ? JSON.stringify(meta) : null).run()
}

// ── command centre ──────────────────────────────────────────────────────────
async function commandCentre(db, settings, currency) {
  const one = async (sql, ...params) => {
    const row = await db.prepare(sql).bind(...params).first()
    return row || {}
  }
  const all = async (sql, ...params) => (await db.prepare(sql).bind(...params).all()).results || []

  const prospectCounts = await one(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN status NOT IN ('discovered', 'lost') THEN 1 ELSE 0 END) AS qualified,
      SUM(CASE WHEN discovery_date >= datetime('now', '-7 days') THEN 1 ELSE 0 END) AS newThisWeek
    FROM agency_prospects`)

  const outreach = await one(`
    SELECT SUM(CASE WHEN status = 'sent' OR status = 'replied' THEN 1 ELSE 0 END) AS sent,
           SUM(CASE WHEN status = 'replied' THEN 1 ELSE 0 END) AS replies,
           SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) AS drafts
    FROM agency_outreach`)

  const meetings = await one(`SELECT COUNT(*) AS n FROM agency_prospects WHERE status IN ('meeting_booked', 'proposal_sent', 'negotiation')`)
  const proposals = await one(`SELECT SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent, COUNT(*) AS total FROM agency_proposals`)

  const deals = await all(`SELECT stage, value, currency, expected_close_date, created_at, won_at FROM agency_deals`)
  const won = deals.filter(d => d.stage === 'won')
  const lost = deals.filter(d => d.stage === 'lost')
  const open = deals.filter(d => d.stage !== 'won' && d.stage !== 'lost')
  const pipelineValue = open.reduce((sum, d) => sum + convert(d.value, d.currency || 'ZAR', currency, settings), 0)
  const weighted = open.reduce((sum, d) => sum + convert(d.value, d.currency || 'ZAR', currency, settings) * 0.35, 0)

  const invoices = await all(`SELECT amount, currency, status, paid_at, due_at FROM agency_invoices`)
  const paid = invoices.filter(i => i.status === 'paid')
  const outstanding = invoices.filter(i => i.status === 'sent' || i.status === 'overdue')
  const monthKey = today().slice(0, 7)
  const revenueThisMonth = paid
    .filter(i => (i.paid_at || '').slice(0, 7) === monthKey && (i.due_at || '') !== '')
    .reduce((sum, i) => sum + convert(i.amount, i.currency || 'ZAR', currency, settings), 0)
  const mrr = (await all(`SELECT mrr, currency FROM agency_clients WHERE status = 'active'`))
    .reduce((sum, c) => sum + convert(c.mrr, c.currency || 'ZAR', currency, settings), 0)

  const activeProjects = await one(`SELECT COUNT(*) AS n FROM agency_projects WHERE stage != 'completed'`)

  // 12-month revenue trend from paid invoices, expressed in the chosen currency.
  const trendRows = await all(`SELECT substr(paid_at, 1, 7) AS month, SUM(amount) AS amount, currency FROM agency_invoices WHERE status = 'paid' AND paid_at IS NOT NULL GROUP BY month, currency ORDER BY month`)
  const trendMap = new Map()
  for (const row of trendRows) {
    const key = row.month
    trendMap.set(key, (trendMap.get(key) || 0) + convert(row.amount, row.currency || 'ZAR', currency, settings))
  }
  const months = []
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date()
    d.setUTCDate(1)
    d.setUTCMonth(d.getUTCMonth() - i)
    const key = d.toISOString().slice(0, 7)
    months.push({ month: key, revenue: round2(trendMap.get(key) || 0) })
  }

  // Lead acquisition: prospects discovered per week for the last 8 weeks.
  const leadRows = await all(`SELECT strftime('%Y-%W', discovery_date) AS week, COUNT(*) AS n FROM agency_prospects GROUP BY week ORDER BY week DESC LIMIT 8`)
  const leads = leadRows.reverse().map(r => ({ week: r.week, count: r.n }))

  const funnel = PROSPECT_STAGES.map(stage => ({ stage }))
  const stageRows = await all(`SELECT status, COUNT(*) AS n FROM agency_prospects GROUP BY status`)
  const stageMap = new Map(stageRows.map(r => [r.status, r.n]))
  const funnelData = funnel.map(f => ({ stage: f.stage, count: stageMap.get(f.stage) || 0 }))

  const byCountry = await all(`SELECT country, COUNT(*) AS prospects, SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) AS won FROM agency_prospects GROUP BY country`)
  const byIndustry = await all(`SELECT industry, COUNT(*) AS prospects, SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) AS won FROM agency_prospects GROUP BY industry ORDER BY prospects DESC LIMIT 10`)

  const recent = await all(`SELECT id, entity_type, entity_id, kind, subject, body, actor, occurred_at FROM agency_activities ORDER BY occurred_at DESC LIMIT 12`)
  const followUps = await all(`SELECT id, company_name, country, status, next_follow_up_at FROM agency_prospects WHERE next_follow_up_at IS NOT NULL ORDER BY next_follow_up_at ASC LIMIT 10`)

  const notifications = []
  const overdue = invoices.filter(i => i.status === 'overdue')
  if (overdue.length) notifications.push({ level: 'warn', text: `${overdue.length} invoice(s) overdue`, href: '/agency/finance' })
  const dueSoon = followUps.filter(f => f.next_follow_up_at <= new Date(Date.now() + 2 * 864e5).toISOString())
  if (dueSoon.length) notifications.push({ level: 'info', text: `${dueSoon.length} follow-up(s) due in the next 2 days`, href: '/agency/crm' })
  const drafts = num(outreach.drafts)
  if (drafts) notifications.push({ level: 'info', text: `${drafts} outreach draft(s) waiting for your approval`, href: '/agency/outreach' })
  if (settings.outreach_sending_enabled !== 'true') notifications.push({ level: 'warn', text: 'Outreach sending is switched off. Drafts cannot be sent until you enable it in Settings.', href: '/agency/settings' })

  return {
    currency,
    kpis: {
      prospects: num(prospectCounts.total),
      qualified: num(prospectCounts.qualified),
      newThisWeek: num(prospectCounts.newThisWeek),
      outreachSent: num(outreach.sent),
      replies: num(outreach.replies),
      meetingsBooked: num(meetings.n),
      proposalsSent: num(proposals.sent),
      dealsWon: won.length,
      dealsLost: lost.length,
      pipelineValue: round2(pipelineValue),
      weightedPipeline: round2(weighted),
      revenueThisMonth: round2(revenueThisMonth),
      mrr: round2(mrr),
      outstanding: round2(outstanding.reduce((s, i) => s + convert(i.amount, i.currency || 'ZAR', currency, settings), 0)),
      activeProjects: num(activeProjects.n),
    },
    trend: months,
    leads,
    funnel: funnelData,
    byCountry,
    byIndustry,
    recent,
    followUps,
    notifications,
  }
}

// ── prospects ───────────────────────────────────────────────────────────────
async function listProspects(db, url) {
  const page = Math.max(1, num(url.searchParams.get('page'), 1))
  const perPage = Math.min(100, Math.max(5, num(url.searchParams.get('perPage'), 25)))
  const where = []
  const params = []
  const add = (clause, value) => { where.push(clause); params.push(value) }

  const search = str(url.searchParams.get('q'), 100)
  // Each placeholder needs its own bound value, so the search term is repeated.
  if (search) {
    const like = `%${search}%`
    where.push('(company_name LIKE ? OR email LIKE ? OR contact_name LIKE ? OR website LIKE ?)')
    params.push(like, like, like, like)
  }
  for (const field of ['country', 'industry', 'status', 'priority', 'city', 'region']) {
    const value = str(url.searchParams.get(field), 80)
    if (value) add(`${field} = ?`, value)
  }
  const minScore = url.searchParams.get('minScore')
  if (minScore) add('lead_score >= ?', num(minScore))
  if (url.searchParams.get('hasWebsite') === 'true') where.push("website IS NOT NULL AND website != ''")
  if (url.searchParams.get('hasEmail') === 'true') where.push("email IS NOT NULL AND email != ''")

  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : ''
  const countRow = await db.prepare(`SELECT COUNT(*) AS n FROM agency_prospects ${whereSql}`).bind(...params).first()
  const rows = await db.prepare(`SELECT * FROM agency_prospects ${whereSql} ORDER BY lead_score DESC, discovery_date DESC LIMIT ? OFFSET ?`)
    .bind(...params, perPage, (page - 1) * perPage).all()
  return { total: num(countRow?.n), page, perPage, rows: rows.results || [] }
}

async function createProspect(db, env, payload, actor) {
  const company = str(payload.company_name, 200)
  if (company.length < 2) throw new Error('A company name is required.')
  const country = str(payload.country, 2).toUpperCase()
  if (!COUNTRIES[country]) throw new Error('Country must be US, UK or ZA.')
  const id = uuid()
  const website = str(payload.website, 400)
  let domain = str(payload.domain, 200)
  if (!domain && website) {
    try { domain = new URL(website.startsWith('http') ? website : 'https://' + website).hostname.replace(/^www\./, '') } catch { domain = '' }
  }
  const score = scoreProspect(payload)
  const city = str(payload.city, 120)
  const existing = await db.prepare('SELECT id FROM agency_prospects WHERE company_name = ? AND country = ? AND city IS ?')
    .bind(company, country, city || null).first()
  if (existing) throw new Error('That business is already in the list for this market and city.')
  try {
    await db.prepare(`INSERT INTO agency_prospects
      (id, company_name, website, domain, country, region, city, industry, business_size, description,
       contact_name, contact_role, email, phone, linkedin_url, source, source_ref, problems, opportunities,
       est_deal_value, currency, lead_score, score_reason, priority, status,
       google_place_id, google_rating, google_reviews, google_maps_url, google_query)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, company, website || null, domain || null, country,
        str(payload.region, 120) || null, str(payload.city, 120) || null,
        str(payload.industry, 120) || null, str(payload.business_size, 40) || null,
        str(payload.description, 2000) || null, str(payload.contact_name, 160) || null,
        str(payload.contact_role, 160) || null, str(payload.email, 200) || null,
        str(payload.phone, 60) || null, str(payload.linkedin_url, 400) || null,
        str(payload.source, 40) || 'manual', str(payload.source_ref, 200) || null,
        JSON.stringify(jsonArray(payload.problems)), JSON.stringify(jsonArray(payload.opportunities)),
        num(payload.est_deal_value), str(payload.currency, 3) || 'ZAR', score.value, score.reason,
        str(payload.priority, 20) || 'normal', 'discovered',
        str(payload.google_place_id, 120) || null,
        payload.google_rating === null || payload.google_rating === undefined ? null : num(payload.google_rating),
        payload.google_reviews === null || payload.google_reviews === undefined ? null : num(payload.google_reviews),
        str(payload.google_maps_url, 400) || null,
        str(payload.google_query, 200) || null).run()
  } catch (error) {
    if (/UNIQUE/i.test(error.message)) throw new Error('That business is already in the list for this country and city.')
    throw error
  }
  await audit(db, actor, 'prospect.create', 'prospect', id, { company, country })
  await activity(db, 'prospect', id, 'system', 'Prospect added', `Added via ${payload.source || 'manual'}`, actor)
  return { id }
}

// A transparent, explainable score: presence of a way to contact, a website,
// a named decision-maker, a target industry and an estimated value. Nothing
// here is a guess about the business — each factor is a recorded fact.
function scoreProspect(p) {
  let score = 0
  const reasons = []
  if (str(p.website)) { score += 15; reasons.push('website on file (+15)') }
  if (str(p.email)) { score += 20; reasons.push('direct email (+20)') }
  if (str(p.contact_name) && str(p.contact_name).split(/\s+/).filter(Boolean).length > 1) { score += 15; reasons.push('named contact (+15)') }
  if (str(p.contact_role)) { score += 10; reasons.push('decision-maker role (+10)') }
  if (str(p.phone)) { score += 5; reasons.push('phone (+5)') }
  if (TARGET_INDUSTRIES.includes(str(p.industry))) { score += 15; reasons.push('target industry (+15)') }
  const value = num(p.est_deal_value)
  if (value >= 80000) { score += 20; reasons.push('large opportunity (+20)') }
  else if (value >= 35000) { score += 12; reasons.push('mid opportunity (+12)') }
  else if (value > 0) { score += 5; reasons.push('small opportunity (+5)') }
  return { value: Math.min(100, score), reason: reasons.join(', ') || 'no qualifying information recorded yet' }
}

// ── business intelligence ───────────────────────────────────────────────────
async function researchProspect(db, env, prospectId, actor) {
  const prospect = await db.prepare('SELECT * FROM agency_prospects WHERE id = ?').bind(prospectId).first()
  if (!prospect) throw new Error('Prospect not found.')

  // Only fetch a site the owner has recorded. Nothing is invented when the
  // fetch fails: the report says the site could not be read.
  let html = ''
  let fetchError = ''
  const website = str(prospect.website, 400)
  if (website) {
    try {
      const res = await fetch(website.startsWith('http') ? website : 'https://' + website, {
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; MlamboIT-Research/1.0; +https://mlamboitsolutions.netlify.app/)' },
        signal: AbortSignal.timeout(12000),
      })
      if (res.ok) html = (await res.text()).slice(0, 120000)
      else fetchError = `The site answered HTTP ${res.status}.`
    } catch (error) {
      fetchError = 'The site could not be reached: ' + (error.message || String(error))
    }
  } else {
    fetchError = 'No website is recorded for this prospect, so nothing could be inspected.'
  }

  const observations = []
  const add = (text, evidence, verified) => observations.push({ text, evidence, verified })

  if (html) {
    const lower = html.toLowerCase()
    const forms = (lower.match(/<form/gi) || []).length
    const hasBooking = /calendly|acuityscheduling|booking|book now|schedule (an )?appointment|appointment/i.test(lower)
    const hasChat = /intercom|drift\.com|tawk\.to|crisp\.chat|tidio|livechat|zendesk|hubspot/i.test(lower)
    const hasPhone = /tel:|\+\d[\d\s()-]{7,}/.test(lower)
    const hasMailto = /mailto:/.test(lower)
    const hasCrm = /salesforce|hubspot|pipedrive|zoho|crm/i.test(lower)
    const wordCount = lower.replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean).length

    add(`Page fetched (${Math.round(html.length / 1024)} KB, about ${wordCount} words of visible text).`, 'verified by fetching the page', true)
    add(`${forms} HTML form(s) on the home page.`, 'counted <form> elements in the fetched HTML', true)
    add(hasBooking ? 'A booking/scheduling signal was found on the page.' : 'No online booking or scheduling signal was found on the home page.',
      hasBooking ? 'matched booking/calendly/acuity keywords' : 'no booking keywords present', true)
    add(hasChat ? 'A live-chat or messaging widget is present.' : 'No live-chat widget was detected.',
      hasChat ? 'matched a known chat vendor script' : 'no known chat vendor script', true)
    add(hasPhone ? 'A phone number is clickable (tel: link) on the page.' : 'No clickable phone number was found.',
      'searched for tel: links and phone patterns', true)
    add(hasMailto ? 'A mailto: link is present, so email is offered as a contact route.' : 'No mailto: contact link was found.',
      'searched for mailto: links', true)
    add(hasCrm ? 'A CRM or marketing platform is referenced.' : 'No CRM or marketing platform was identified from the page.',
      'searched for known CRM vendor names', true)
    if (forms === 0 && !hasBooking) {
      add('Enquiries may be handled only by phone or by an unlisted channel.',
        'assumption — no form or booking tool was found, but the site may link elsewhere', false)
    }
  } else {
    add(fetchError, 'no page content was available', true)
  }

  // Opportunities are derived only from what was observed above.
  const opportunities = []
  const verifiedObs = observations.filter(o => o.verified)
  const noBooking = verifiedObs.some(o => /No online booking/.test(o.text))
  const hasForm = verifiedObs.some(o => /[1-9]\d* HTML form/.test(o.text))
  const noChat = verifiedObs.some(o => /No live-chat/.test(o.text))

  if (noBooking) {
    opportunities.push({
      text: 'Add an enquiry-to-appointment flow so a website visitor can book without calling.',
      service: 'AI Revenue & Booking Automation',
      confidence: 'needs confirmation',
      reason: 'no booking signal on the home page',
    })
  }
  if (hasForm) {
    opportunities.push({
      text: 'Connect the existing website form to a CRM with instant AI acknowledgement and follow-up, so enquiries are never left unanswered.',
      service: 'Lead Capture & Follow-up',
      confidence: 'verified observation',
      reason: 'a form exists but no response automation was detected',
    })
  }
  if (noChat) {
    opportunities.push({
      text: 'Offer an AI customer service agent for out-of-hours questions.',
      service: 'AI Customer Service Agent',
      confidence: 'needs confirmation',
      reason: 'no chat widget was detected',
    })
  }
  if (!opportunities.length) {
    opportunities.push({
      text: 'No automation gap could be established from the fetched page. Review the site manually before proposing anything.',
      service: '',
      confidence: 'insufficient evidence',
      reason: fetchError || 'no gap was detected',
    })
  }

  const recommended = opportunities.find(o => o.service)?.service || ''
  const estValue = num(prospect.est_deal_value) || (recommended === 'AI Revenue & Booking Automation' ? 35000 : 15000)

  const existing = await db.prepare('SELECT id FROM agency_research WHERE prospect_id = ?').bind(prospectId).first()
  const id = existing?.id || uuid()
  const payload = {
    offers: str(prospect.description, 2000) || null,
    online_presence: html ? `${Math.round(html.length / 1024)} KB fetched from ${website}` : fetchError,
    contact_methods: JSON.stringify(verifiedObs.filter(o => /phone|mailto|form/i.test(o.text)).map(o => o.text)),
    booking_flow: noBooking ? 'none detected' : 'booking signal found',
    lead_capture: hasForm ? 'form present' : 'no form found',
    observations: JSON.stringify(observations),
    opportunities: JSON.stringify(opportunities),
    recommended_service: recommended || null,
    est_value: estValue,
    currency: prospect.currency || 'ZAR',
    raw_html_excerpt: html ? html.slice(0, 2000) : null,
  }

  if (existing) {
    await db.prepare(`UPDATE agency_research SET status = 'complete', offers = ?, online_presence = ?, contact_methods = ?,
      booking_flow = ?, lead_capture = ?, observations = ?, opportunities = ?, recommended_service = ?, est_value = ?,
      currency = ?, raw_html_excerpt = ?, fetched_at = datetime('now') WHERE id = ?`)
      .bind(payload.offers, payload.online_presence, payload.contact_methods, payload.booking_flow, payload.lead_capture,
        payload.observations, payload.opportunities, payload.recommended_service, payload.est_value, payload.currency,
        payload.raw_html_excerpt, id).run()
  } else {
    await db.prepare(`INSERT INTO agency_research
      (id, prospect_id, status, offers, online_presence, contact_methods, booking_flow, lead_capture, observations,
       opportunities, recommended_service, est_value, currency, raw_html_excerpt, fetched_at)
      VALUES (?, ?, 'complete', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
      .bind(id, prospectId, payload.offers, payload.online_presence, payload.contact_methods, payload.booking_flow,
        payload.lead_capture, payload.observations, payload.opportunities, payload.recommended_service,
        payload.est_value, payload.currency, payload.raw_html_excerpt).run()
  }

  if (prospect.status === 'discovered') {
    await db.prepare("UPDATE agency_prospects SET status = 'researching', opportunities = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(payload.opportunities, prospectId).run()
  } else {
    await db.prepare("UPDATE agency_prospects SET opportunities = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(payload.opportunities, prospectId).run()
  }
  await audit(db, actor, 'prospect.research', 'prospect', prospectId, { observations: observations.length })
  await activity(db, 'prospect', prospectId, 'system', 'Business intelligence report generated', `${observations.length} observations, ${opportunities.length} opportunities`, actor)
  return { id, observations, opportunities, recommended_service: recommended, est_value: estValue, fetchError }
}

// ── outreach ────────────────────────────────────────────────────────────────
const SERVICE_PITCH = {
  'AI Revenue & Booking Automation': 'an enquiry-to-booking flow that answers every enquiry in seconds and puts the appointment in the calendar',
  'Lead Capture & Follow-up': 'a lead capture and follow-up system so no enquiry is left waiting',
  'AI Customer Service Agent': 'an AI assistant that answers routine questions around the clock',
  'Business Operations Automation': 'automation of the repetitive admin work behind the scenes',
}

// The draft is tailored from what is actually recorded about the business: its
// industry, the service the research recommends, and the specific observations
// from its own website. Nothing is asserted that is not on file.
function buildOutreach(prospect, research, step, channel) {
  const company = prospect.company_name
  const contact = prospect.contact_name ? prospect.contact_name.split(' ')[0] : ''
  const greeting = contact ? `Hi ${contact},` : 'Hello,'
  const service = research?.recommended_service || ''
  const pitch = SERVICE_PITCH[service] || 'automation that removes the repetitive admin work'
  const verified = jsonArray(research?.observations).filter(o => o.verified).slice(0, 2).map(o => o.text)
  const evidenceLine = verified.length
    ? `When I looked at ${prospect.domain || company}'s website, I noticed ${verified[0].replace(/^A |^No /, m => (m === 'No ' ? 'there is no ' : 'there is a ')).replace(/\.$/, '')}.`
    : `I have not inspected ${company}'s website in detail yet, so I would rather ask than assume.`
  const opportunity = jsonArray(research?.opportunities)[0]

  if (step === 1) {
    return {
      subject: channel === 'email'
        ? `${company}: turning website enquiries into booked appointments`
        : `${company} — a quick question about your enquiries`,
      body: [
        greeting,
        '',
        `I'm Coherence from Mlambo I.T. Solutions. We build ${pitch} for businesses in your sector — and we keep it affordable: one fixed price to build it, no long monthly contract, and nothing to pay until you have seen it working.`,
        '',
        evidenceLine,
        opportunity ? `That is usually where enquiries wait: ${opportunity.text}` : '',
        '',
        `Most ${prospect.industry ? prospect.industry.toLowerCase() + ' businesses' : 'businesses like yours'} lose enquiries in the gap between "message sent" and "appointment booked" — a person is interested, then hears nothing for two days and books somewhere else. Closing that gap is usually a couple of weeks of work, and it pays for itself with the first few bookings it recovers.`,
        '',
        `If it would help, I can send a short review of how ${company} handles enquiries today, what I would change first, and the fixed price for doing it. No cost, no obligation, and no sales call unless you ask for one.`,
        '',
        'Would a 15-minute call next week be useful?',
        '',
        'Kind regards,',
        'Coherence Mlambo',
        'Mlambo I.T. Solutions',
        'https://mlamboitsolutions.netlify.app/',
        '',
        'If you would rather not hear from me again, reply with "unsubscribe" and I will remove you immediately.',
      ].filter(line => line !== '' || true).join('\n').replace(/\n{3,}/g, '\n\n'),
    }
  }
  if (step === 2) {
    return {
      subject: `Re: ${company} — one thing worth fixing this month`,
      body: [
        greeting,
        '',
        `I wrote last week about ${pitch} for ${company}, and I will keep this short.`,
        '',
        `The part most ${prospect.industry ? prospect.industry.toLowerCase() + ' owners' : 'owners'} find surprising: the enquiry that never gets a reply is usually the one that books with a competitor that same afternoon. The fix is small, the price is fixed, and there is nothing to pay until you have seen it working.`,
        '',
        `I can send a two-page review of how ${company} handles enquiries today and what I would change first. No call needed unless you want one.`,
        '',
        'Is that worth a look?',
        '',
        'Kind regards,',
        'Coherence Mlambo',
        'Mlambo I.T. Solutions',
        'https://mlamboitsolutions.netlify.app/',
        '',
        'If this is not a priority, tell me and the file closes — no more follow-ups. Reply "unsubscribe" to be removed entirely.',
      ].join('\n'),
    }
  }
  if (step === 3) {
    return {
      subject: `${company}: still worth a look?`,
      body: [
        greeting,
        '',
        `Two messages from me and no reply, so I will assume the timing is wrong rather than keep filling your inbox.`,
        '',
        `If enquiries are already handled well, ignore this and I will close the file. If they are not — and most ${prospect.industry ? prospect.industry.toLowerCase() + ' businesses' : 'businesses'} quietly lose a few bookings a month to slow replies — reply with one word and I will send the fixed-price review.`,
        '',
        'Kind regards,',
        'Coherence Mlambo',
        'Mlambo I.T. Solutions',
        '',
        'Reply "unsubscribe" to be removed.',
      ].join('\n'),
    }
  }
  return {
    subject: `Closing the loop with ${company}`,
    body: [
      greeting,
      '',
      `This is the last note from me — I am closing the file on ${company}.`,
      '',
      `If the enquiry follow-up problem comes up later, the offer stands: a fixed price, nothing to pay until you have seen it working, and no obligation. Just reply to this email and I will pick it back up.`,
      '',
      'Kind regards,',
      'Coherence Mlambo',
      'Mlambo I.T. Solutions',
      '',
      'Reply "unsubscribe" to be removed.',
    ].join('\n'),
  }
}

// ── replies ─────────────────────────────────────────────────────────────────
// Reads the inbox and closes the loop on its own: a reply marks the message as
// answered, moves the business out of the sequence, records what was said, and
// honours an opt-out. Nothing here sends mail; it only records what already
// arrived, so a follow-up is never sent to someone who has answered.
export async function syncReplies(db, env, { days = 14, limit = 50, actor = 'reply-sync' } = {}) {
  const { accessToken } = await import('./recruitment-gmail.js')
  let token
  try {
    token = (await accessToken(db, env)).token
  } catch (error) {
    return { ok: false, checked: 0, matched: 0, reason: 'Gmail is not connected: ' + (error.message || String(error)) }
  }
  const listRes = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent('in:inbox newer_than:' + days + 'd')}&maxResults=${Math.max(1, Math.min(100, limit))}`,
    { headers: { authorization: 'Bearer ' + token } },
  )
  if (!listRes.ok) return { ok: false, checked: 0, matched: 0, reason: `Gmail answered HTTP ${listRes.status} when listing the inbox.` }
  const list = await listRes.json().catch(() => ({}))
  let checked = 0
  const companies = []
  for (const message of (list.messages || [])) {
    const res = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${message.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`,
      { headers: { authorization: 'Bearer ' + token } },
    )
    if (!res.ok) continue
    const msg = await res.json().catch(() => ({}))
    checked += 1
    const headers = (msg.payload && msg.payload.headers) || []
    const fromHeader = (headers.find(h => h.name.toLowerCase() === 'from') || {}).value || ''
    const fromEmail = ((fromHeader.match(/<([^>]+)>/) || [null, fromHeader])[1] || '').trim().toLowerCase()
    if (!fromEmail) continue
    const prospect = await db.prepare('SELECT * FROM agency_prospects WHERE lower(email) = ?').bind(fromEmail).first()
    if (!prospect) continue
    const alreadyReplied = await db.prepare(`SELECT id FROM agency_outreach WHERE prospect_id = ? AND status = 'replied' LIMIT 1`).bind(prospect.id).first()
    if (alreadyReplied) continue
    const lastSent = await db.prepare(`SELECT * FROM agency_outreach WHERE prospect_id = ? AND direction = 'outbound' AND status = 'sent' ORDER BY step DESC, created_at DESC LIMIT 1`).bind(prospect.id).first()
    const snippet = String(msg.snippet || '').slice(0, 500)
    const optOut = /unsubscribe|remove me|stop emailing|opt[ -]?out|take me off/i.test(snippet)
    const classification = optOut ? 'unsubscribe' : 'other'
    if (lastSent) {
      await db.prepare(`UPDATE agency_outreach SET status = 'replied', reply_at = datetime('now'), classification = ? WHERE id = ?`)
        .bind(classification, lastSent.id).run()
    }
    await db.prepare(`UPDATE agency_prospects SET status = ?, opted_out = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(optOut ? 'lost' : 'responded', optOut ? 1 : prospect.opted_out, prospect.id).run()
    await activity(db, 'prospect', prospect.id, 'email_reply',
      optOut ? 'Opt-out reply received' : 'Reply received', snippet, actor)
    companies.push(prospect.company_name)
  }
  if (companies.length) await audit(db, actor, 'reply.sync', 'system', null, { matched: companies.length })
  return { ok: true, checked, matched: companies.length, companies }
}

async function createOutreach(db, env, payload, actor) {
  const prospect = await db.prepare('SELECT * FROM agency_prospects WHERE id = ?').bind(str(payload.prospect_id, 60)).first()
  if (!prospect) throw new Error('Prospect not found.')
  if (prospect.opted_out) throw new Error('This prospect has opted out and must not be contacted again.')
  const research = await db.prepare('SELECT * FROM agency_research WHERE prospect_id = ?').bind(prospect.id).first()
  const channel = str(payload.channel, 20) || 'email'
  const step = num(payload.step, 1)
  const prior = await db.prepare(`SELECT COUNT(*) AS n FROM agency_outreach WHERE prospect_id = ? AND direction = 'outbound'`).bind(prospect.id).first()

  const generated = buildOutreach(prospect, research, step, channel)
  const id = uuid()
  await db.prepare(`INSERT INTO agency_outreach (id, prospect_id, channel, direction, step, subject, body, status)
    VALUES (?, ?, ?, 'outbound', ?, ?, ?, 'draft')`)
    .bind(id, prospect.id, channel, step, str(payload.subject, 300) || generated.subject, str(payload.body, 6000) || generated.body).run()
  await activity(db, 'prospect', prospect.id, 'note', 'Outreach draft created', `${channel}, step ${step}`, actor)
  await audit(db, actor, 'outreach.draft', 'prospect', prospect.id, { id, channel, step, prior: num(prior?.n) })
  return { id, generated }
}

async function approveOutreach(db, env, payload, actor) {
  const id = str(payload.id, 60)
  const row = await db.prepare('SELECT * FROM agency_outreach WHERE id = ?').bind(id).first()
  if (!row) throw new Error('Outreach message not found.')
  if (row.status !== 'draft') throw new Error(`This message is already ${row.status}.`)
  const prospect = await db.prepare('SELECT * FROM agency_prospects WHERE id = ?').bind(row.prospect_id).first()
  if (!prospect) throw new Error('Prospect not found.')
  if (prospect.opted_out) throw new Error('This prospect has opted out and must not be contacted again.')

  // Compliance gate: an email channel needs an address on file, and the body must
  // carry an opt-out. Nothing is sent without both.
  const problems = []
  if (row.channel === 'email' && !str(prospect.email)) problems.push('no email address is recorded for this prospect')
  if (!/unsubscribe/i.test(row.body)) problems.push('the message has no unsubscribe line')
  if (problems.length) throw new Error('Compliance check failed: ' + problems.join('; ') + '.')

  await db.prepare(`UPDATE agency_outreach SET status = 'approved', approved_by = ?, approved_at = datetime('now'),
    compliance_checked = 1, recipient = ? WHERE id = ?`)
    .bind(actor, str(prospect.email, 200), id).run()
  await audit(db, actor, 'outreach.approve', 'prospect', prospect.id, { id })
  return { id, status: 'approved', note: 'Approved. Sending requires the Gmail connection and outreach sending enabled in Settings.' }
}

async function markOutreach(db, payload, actor) {
  const id = str(payload.id, 60)
  const action = str(payload.action, 30)
  const row = await db.prepare('SELECT * FROM agency_outreach WHERE id = ?').bind(id).first()
  if (!row) throw new Error('Outreach message not found.')

  if (action === 'sent') {
    await db.prepare(`UPDATE agency_outreach SET status = 'sent', sent_at = datetime('now') WHERE id = ?`).bind(id).run()
    const current = await db.prepare('SELECT status FROM agency_prospects WHERE id = ?').bind(row.prospect_id).first()
    const nextStatus = ['discovered', 'researching', 'qualified', 'ready_for_outreach'].includes(current?.status) ? 'contacted' : current?.status
    await db.prepare(`UPDATE agency_prospects SET status = ?, last_contact_at = datetime('now'),
      next_follow_up_at = datetime('now', '+3 days'), updated_at = datetime('now') WHERE id = ?`)
      .bind(nextStatus, row.prospect_id).run()
    await activity(db, 'prospect', row.prospect_id, 'email_sent', row.subject || 'Outreach sent', null, actor)
  } else if (action === 'replied') {
    const classification = str(payload.classification, 40) || 'other'
    await db.prepare(`UPDATE agency_outreach SET status = 'replied', reply_at = datetime('now'), classification = ? WHERE id = ?`).bind(classification, id).run()
    const nextStatus = classification === 'unsubscribe' ? 'lost' : classification === 'interested' ? 'responded' : 'follow_up_required'
    await db.prepare(`UPDATE agency_prospects SET status = ?, updated_at = datetime('now') WHERE id = ?`).bind(nextStatus, row.prospect_id).run()
    if (classification === 'unsubscribe') {
      await db.prepare(`UPDATE agency_prospects SET opted_out = 1 WHERE id = ?`).bind(row.prospect_id).run()
    }
    await activity(db, 'prospect', row.prospect_id, 'email_reply', `Reply classified: ${classification}`, null, actor)
  } else {
    throw new Error('Unknown action. Use "sent" or "replied".')
  }
  await audit(db, actor, 'outreach.' + action, 'prospect', row.prospect_id, { id, action })
  return { ok: true }
}

// ── deals ───────────────────────────────────────────────────────────────────
async function createDeal(db, payload, actor) {
  const title = str(payload.title, 200)
  if (!title) throw new Error('A deal title is required.')
  const id = uuid()
  await db.prepare(`INSERT INTO agency_deals (id, prospect_id, client_id, title, service, stage, value, currency, probability, expected_close_date, country, industry, owner, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, str(payload.prospect_id, 60) || null, str(payload.client_id, 60) || null, title,
      str(payload.service, 120) || null, str(payload.stage, 30) || 'qualified',
      num(payload.value), str(payload.currency, 3) || 'ZAR', num(payload.probability, 20),
      iso(payload.expected_close_date), str(payload.country, 2) || null,
      str(payload.industry, 120) || null, actor, str(payload.notes, 2000) || null).run()
  await audit(db, actor, 'deal.create', 'deal', id, { title, value: num(payload.value) })
  await activity(db, 'deal', id, 'stage_change', 'Deal created', title, actor)
  return { id }
}

async function updateDeal(db, payload, actor) {
  const id = str(payload.id, 60)
  const deal = await db.prepare('SELECT * FROM agency_deals WHERE id = ?').bind(id).first()
  if (!deal) throw new Error('Deal not found.')
  const stage = str(payload.stage, 30) || deal.stage
  if (!DEAL_STAGES.includes(stage)) throw new Error('Unknown stage: ' + stage)
  const wonAt = stage === 'won' ? (deal.won_at || new Date().toISOString()) : null
  const lostAt = stage === 'lost' ? (deal.lost_at || new Date().toISOString()) : null
  await db.prepare(`UPDATE agency_deals SET stage = ?, value = ?, currency = ?, probability = ?, expected_close_date = ?,
    notes = ?, won_at = ?, lost_at = ?, lost_reason = ?, updated_at = datetime('now') WHERE id = ?`)
    .bind(stage, payload.value !== undefined ? num(payload.value) : deal.value,
      str(payload.currency, 3) || deal.currency,
      payload.probability !== undefined ? num(payload.probability) : deal.probability,
      payload.expected_close_date !== undefined ? iso(payload.expected_close_date) : deal.expected_close_date,
      payload.notes !== undefined ? str(payload.notes, 2000) : deal.notes,
      wonAt, lostAt, str(payload.lost_reason, 500) || deal.lost_reason, id).run()
  if (stage !== deal.stage) {
    await activity(db, 'deal', id, 'stage_change', `Stage: ${deal.stage} → ${stage}`, null, actor)
    if (deal.prospect_id) {
      const next = stage === 'won' ? 'won' : stage === 'lost' ? 'lost'
        : stage === 'proposal' ? 'proposal_sent' : stage === 'meeting' ? 'meeting_booked' : stage === 'negotiation' ? 'negotiation' : null
      if (next) await db.prepare('UPDATE agency_prospects SET status = ?, updated_at = datetime(\'now\') WHERE id = ?').bind(next, deal.prospect_id).run()
    }
  }
  await audit(db, actor, 'deal.update', 'deal', id, { stage })
  return { ok: true }
}

// ── proposals ───────────────────────────────────────────────────────────────
async function createProposal(db, settings, payload, actor) {
  const prospect = payload.prospect_id
    ? await db.prepare('SELECT * FROM agency_prospects WHERE id = ?').bind(str(payload.prospect_id, 60)).first()
    : null
  const clientName = str(payload.client_name, 200) || prospect?.company_name
  if (!clientName) throw new Error('A client name is required (pick a prospect or type one).')
  const deal = payload.deal_id ? await db.prepare('SELECT * FROM agency_deals WHERE id = ?').bind(str(payload.deal_id, 60)).first() : null
  const research = prospect ? await db.prepare('SELECT * FROM agency_research WHERE prospect_id = ?').bind(prospect.id).first() : null

  const service = str(payload.service, 120) || deal?.service || research?.recommended_service || 'AI Revenue & Booking Automation'
  const band = service === 'Business Operations Automation'
    ? [num(settings.price_ops_automation_min), num(settings.price_ops_automation_max)]
    : service === 'AI Revenue & Booking Automation'
      ? [num(settings.price_ai_booking_min), num(settings.price_ai_booking_max)]
      : [num(settings.price_lead_capture_min), num(settings.price_lead_capture_max)]

  const currency = str(payload.currency, 3) || 'ZAR'
  const oneTime = payload.one_time !== undefined ? num(payload.one_time) : convert(band[0], 'ZAR', currency, settings)
  const recurring = payload.recurring !== undefined ? num(payload.recurring) : convert(2500, 'ZAR', currency, settings)

  const observations = jsonArray(research?.observations).filter(o => o.verified).map(o => o.text)
  const opportunity = jsonArray(research?.opportunities)[0]
  const reference = `MITS-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9000) + 1000)}`
  const id = uuid()

  const deliverables = jsonArray(payload.deliverables).length ? jsonArray(payload.deliverables) : [
    'Discovery workshop and written process map',
    'Configured automation with the client’s own accounts',
    'CRM / calendar integration tested end to end',
    'Documented handover and one training session',
    '30 days of post-launch support',
  ]
  const timeline = jsonArray(payload.timeline).length ? jsonArray(payload.timeline) : [
    { phase: 'Discovery & design', weeks: '1' },
    { phase: 'Build & integrate', weeks: '2–3' },
    { phase: 'Testing & handover', weeks: '1' },
  ]
  const milestones = jsonArray(payload.milestones).length ? jsonArray(payload.milestones) : [
    { name: 'Deposit on signing', percent: 40, amount: round2(oneTime * 0.4) },
    { name: 'Integration complete', percent: 40, amount: round2(oneTime * 0.4) },
    { name: 'Go-live', percent: 20, amount: round2(oneTime * 0.2) },
  ]

  await db.prepare(`INSERT INTO agency_proposals
    (id, deal_id, prospect_id, client_id, reference, title, client_name, client_contact, business_problem,
     proposed_solution, scope, deliverables, timeline, pricing, milestones, terms, status, valid_until)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', date('now', '+30 days'))`)
    .bind(id, str(payload.deal_id, 60) || null, prospect?.id || null, str(payload.client_id, 60) || null,
      reference, str(payload.title, 200) || `${service} for ${clientName}`, clientName,
      str(payload.client_contact, 200) || prospect?.email || null,
      str(payload.business_problem, 3000) || (observations[0] || 'To be confirmed with the client.'),
      str(payload.proposed_solution, 3000) || (opportunity?.text || `Implement ${service}.`),
      str(payload.scope, 3000) || 'See deliverables.',
      JSON.stringify(deliverables), JSON.stringify(timeline),
      JSON.stringify({ oneTime: round2(oneTime), recurring: round2(recurring), currency }),
      JSON.stringify(milestones),
      str(payload.terms, 4000) || 'Prices exclude third-party subscription costs (e.g. AI usage, CRM licences), which are billed at cost. 30-day payment terms. Proposal valid for 30 days.').run()

  await audit(db, actor, 'proposal.create', 'proposal', id, { clientName, service })
  if (prospect) await activity(db, 'prospect', prospect.id, 'proposal', 'Proposal created', reference, actor)
  return { id, reference, oneTime: round2(oneTime), recurring: round2(recurring), currency }
}

// ── clients ─────────────────────────────────────────────────────────────────
async function convertDeal(db, payload, actor) {
  const deal = await db.prepare('SELECT * FROM agency_deals WHERE id = ?').bind(str(payload.deal_id, 60)).first()
  if (!deal) throw new Error('Deal not found.')
  if (deal.client_id) throw new Error('This deal has already been converted to a client.')
  if (deal.stage !== 'won') throw new Error('Only a won deal can become a client. Move it to won first.')
  const prospect = deal.prospect_id ? await db.prepare('SELECT * FROM agency_prospects WHERE id = ?').bind(deal.prospect_id).first() : null
  const id = uuid()
  const mrr = num(payload.mrr)
  await db.prepare(`INSERT INTO agency_clients (id, prospect_id, company_name, contact_name, email, phone, country, industry, website, services, project_value, mrr, currency, status, onboarded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', datetime('now'))`)
    .bind(id, deal.prospect_id, prospect?.company_name || deal.title, prospect?.contact_name, prospect?.email,
      prospect?.phone, prospect?.country || deal.country, prospect?.industry || deal.industry, prospect?.website,
      JSON.stringify([deal.service].filter(Boolean)), deal.value, mrr, deal.currency).run()
  await db.prepare('UPDATE agency_deals SET client_id = ? WHERE id = ?').bind(id, deal.id).run()
  if (deal.prospect_id) await db.prepare("UPDATE agency_prospects SET status = 'won', updated_at = datetime('now') WHERE id = ?").bind(deal.prospect_id).run()
  await audit(db, actor, 'client.create', 'client', id, { fromDeal: deal.id })
  await activity(db, 'client', id, 'system', 'Client created from won deal', deal.title, actor)
  return { id }
}

// ── assistant ───────────────────────────────────────────────────────────────
async function assistant(db, env, question, actor) {
  const q = str(question, 2000)
  if (q.length < 3) throw new Error('Ask a question first.')
  const one = async (sql, ...p) => (await db.prepare(sql).bind(...p).first()) || {}
  const all = async (sql, ...p) => (await db.prepare(sql).bind(...p).all()).results || []

  const counts = await one(`SELECT COUNT(*) AS prospects,
    SUM(CASE WHEN status IN ('contacted','follow_up_required','responded','meeting_booked','proposal_sent','negotiation') THEN 1 ELSE 0 END) AS in_pipeline,
    SUM(CASE WHEN status = 'ready_for_outreach' THEN 1 ELSE 0 END) AS ready
    FROM agency_prospects`)
  const deals = await all(`SELECT stage, value, currency, title FROM agency_deals`)
  const overdueInvoices = await all(`SELECT reference, amount, currency FROM agency_invoices WHERE status = 'overdue'`)
  const stalled = await all(`SELECT id, company_name, status, updated_at FROM agency_prospects WHERE status IN ('contacted','follow_up_required') AND updated_at < datetime('now', '-10 days') LIMIT 10`)
  const projects = await all(`SELECT p.name, p.stage, p.expected_completion FROM agency_projects p WHERE p.stage != 'completed'`)

  const facts = {
    prospects: num(counts.prospects),
    inPipeline: num(counts.in_pipeline),
    readyForOutreach: num(counts.ready),
    openDeals: deals.filter(d => !['won', 'lost'].includes(d.stage)).length,
    wonDeals: deals.filter(d => d.stage === 'won').length,
    overdueInvoices: overdueInvoices.length,
    stalledProspects: stalled.length,
    activeProjects: projects.length,
  }
  const missing = []
  if (!num(counts.prospects)) missing.push('no prospects have been added yet')
  if (!deals.length) missing.push('no deals have been created yet')
  if (!overdueInvoices.length) missing.push('no invoice records exist yet, so cash position cannot be analysed')

  let answer = ''
  if (env.AI) {
    try {
      const result = await env.AI.run('@cf/meta/llama-3-8b-instruct', {
        messages: [
          { role: 'system', content: 'You are the Mlambo Business Intelligence Assistant for a B2B automation agency. Answer only from the supplied facts. If the facts do not contain the answer, say plainly what is missing. Never invent numbers, companies or revenue.' },
          { role: 'user', content: JSON.stringify({ question: q, facts, overdueInvoices, stalledProspects: stalled, activeProjects: projects }) },
        ],
        max_tokens: 400,
      })
      answer = (result.response || result.output || '').toString().trim()
    } catch (error) {
      answer = ''
    }
  }
  if (!answer) {
    // Deterministic answer built from the same facts, so the assistant still
    // works when Workers AI is unavailable.
    const lines = [
      `Right now you have ${facts.prospects} prospect(s) on file, ${facts.inPipeline} in active pipeline and ${facts.readyForOutreach} ready for outreach.`,
      deals.length ? `${facts.openDeals} deal(s) are open and ${facts.wonDeals} have been won.` : 'No deals have been created yet, so pipeline value cannot be shown.',
      overdueInvoices.length ? `${facts.overdueInvoices} invoice(s) are overdue and need chasing.` : 'No overdue invoices are recorded.',
      stalled.length ? `${facts.stalled} prospect(s) have not moved in over 10 days: ${stalled.map(s => s.company_name).join(', ')}.` : 'No prospects have been stalled for more than 10 days.',
      projects.length ? `${facts.activeProjects} project(s) are in delivery.` : 'No active delivery projects.',
    ]
    answer = lines.join(' ')
  }

  const id = uuid()
  await db.prepare('INSERT INTO agency_assistant (id, question, answer, context_used, missing) VALUES (?, ?, ?, ?, ?)')
    .bind(id, q, answer, JSON.stringify(facts), JSON.stringify(missing)).run()
  await audit(db, actor, 'assistant.ask', 'assistant', id, { q: q.slice(0, 200) })
  return { id, answer, facts, missing }
}

// ── automatic sequences ─────────────────────────────────────────────────────
// What "automatic" means here, precisely:
//   - A prospect is only queued when it has an email address and is not opted out.
//   - Step 1 is drafted from the recorded facts, checked against the same
//     compliance gate as a manual approval, then sent.
//   - A follow-up is only drafted when no reply has arrived after the wait.
//   - The daily cap, the master switch and a per-business deduplicate are checked
//     for every single message. A failure on one prospect never stops the run.
//   - Every action is written to the audit log and to the prospect's activity feed.

function sequenceSettings(settings) {
  return {
    enabled: settings.autosend_enabled === 'true',
    maxStep: Math.max(1, Math.min(4, num(settings.autosend_max_step, 2))),
    waitDays: Math.max(1, Math.min(60, num(settings.autosend_wait_days, 4))),
  }
}

// Picks the prospects that are due for their next message, in priority order.
export async function dueForSequence(db, settings) {
  const seq = sequenceSettings(settings)
  if (!seq.enabled) return []
  const prospects = await db.prepare(`SELECT p.* FROM agency_prospects p
    WHERE p.opted_out = 0
      AND p.email IS NOT NULL AND p.email != ''
      AND p.status NOT IN ('won', 'lost', 'not_interested', 'responded')
    ORDER BY p.lead_score DESC, p.created_at ASC LIMIT 200`).all()

  const due = []
  for (const prospect of prospects.results || []) {
    const sent = await db.prepare(`SELECT * FROM agency_outreach
      WHERE prospect_id = ? AND direction = 'outbound' AND status IN ('sent', 'replied') ORDER BY step ASC`).bind(prospect.id).all()
    const rows = sent.results || []
    const replied = rows.some(r => r.status === 'replied')
    if (replied) continue
    // Only the owner's own sequence steps count. A message recorded by hand with a
    // larger step number must not silently end a business's sequence.
    const lastStep = rows.length ? Math.max(0, ...rows.map(r => num(r.step)).filter(n => n >= 1 && n <= 4)) : 0
    if (lastStep >= seq.maxStep) continue
    // A message that is mid-flight, or whose outcome is unknown, locks the business
    // so nothing is ever double-sent. A failed attempt does not lock it: the next run
    // retries, and the send reports the real reason each time.
    const pending = await db.prepare(`SELECT id FROM agency_outreach WHERE prospect_id = ? AND status IN ('draft', 'approved', 'sending', 'unknown')`).bind(prospect.id).all()
    if ((pending.results || []).length) continue

    if (lastStep === 0) {
      due.push({ prospect, step: 1 })
    } else {
      const lastSent = rows.filter(r => r.sent_at).sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at)))[0]
      if (!lastSent) continue
      // Parsed in application code, so the wait is exact and testable without SQL date maths.
      const sentAt = new Date(String(lastSent.sent_at).replace(' ', 'T') + 'Z')
      const waited = Number.isFinite(sentAt.getTime()) ? (Date.now() - sentAt.getTime()) / 86400000 : 0
      if (waited >= seq.waitDays) due.push({ prospect, step: lastStep + 1 })
    }
  }
  return due
}

// Runs the sequence. Returns a full account of what happened to each business.
export async function runSequences(db, env, { limit = 50, actor = 'sequence', dryRun = false } = {}) {
  const settings = await getSettings(db)
  const seq = sequenceSettings(settings)
  const report = { ran: 0, sent: 0, skipped: 0, failed: 0, details: [], reasons: [], enabled: seq.enabled }

  if (!seq.enabled) {
    report.reasons.push('Automatic sending is switched off in Settings.')
    return report
  }
  if (settings.outreach_sending_enabled !== 'true') {
    report.reasons.push('The master sending switch is off, so nothing can be sent.')
    return report
  }

  const due = (await dueForSequence(db, settings)).slice(0, Math.max(1, Math.min(200, limit)))
  report.ran = due.length

  for (const item of due) {
    const { prospect, step } = item
    const label = `${prospect.company_name} (step ${step})`
    try {
      if (dryRun) { report.details.push({ company: prospect.company_name, step, action: 'would send', to: prospect.email }); continue }

      // Draft from the recorded facts.
      const generated = buildOutreach(prospect, await db.prepare('SELECT * FROM agency_research WHERE prospect_id = ?').bind(prospect.id).first(), step, 'email')
      const id = uuid()
      await db.prepare(`INSERT INTO agency_outreach (id, prospect_id, channel, direction, step, subject, body, status, recipient)
        VALUES (?, ?, 'email', 'outbound', ?, ?, ?, 'draft', ?)`)
        .bind(id, prospect.id, step, generated.subject, generated.body, str(prospect.email, 200)).run()

      // The same compliance gate as a manual approval.
      const problems = []
      if (!/unsubscribe/i.test(generated.body)) problems.push('no unsubscribe line')
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(prospect.email || ''))) problems.push('no valid email address')
      if (problems.length) {
        await db.prepare(`UPDATE agency_outreach SET status = 'failed', error = ? WHERE id = ?`).bind('compliance: ' + problems.join('; '), id).run()
        report.skipped += 1
        report.details.push({ company: prospect.company_name, step, action: 'held for review', reason: problems.join('; ') })
        continue
      }
      await db.prepare(`UPDATE agency_outreach SET status = 'approved', approved_by = ?, approved_at = datetime('now'), compliance_checked = 1 WHERE id = ?`)
        .bind(actor, id).run()

      const result = await sendOutreach(db, env, { id }, actor)
      report.sent += 1
      report.details.push({ company: prospect.company_name, step, action: 'sent', to: result.to, messageId: result.messageId })
    } catch (error) {
      const message = error.message || String(error)
      // A cap or a missing mailbox is a whole-run condition, not one business's problem.
      if (/daily limit/i.test(message) || /switched off/i.test(message)) {
        report.reasons.push(message)
        break
      }
      report.failed += 1
      report.details.push({ company: prospect.company_name, step, action: 'failed', reason: message })
    }
  }

  await audit(db, actor, 'sequence.run', 'system', null, { ran: report.ran, sent: report.sent, failed: report.failed, skipped: report.skipped })
  return report
}

// ── sending ─────────────────────────────────────────────────────────────────
// A send only happens when every gate passes. Each gate failure is reported as
// itself, so the reason is never hidden behind a generic error.
async function sendOutreach(db, env, payload, actor) {
  const id = str(payload.id, 60)
  const row = await db.prepare('SELECT * FROM agency_outreach WHERE id = ?').bind(id).first()
  if (!row) throw new Error('Outreach message not found.')
  if (row.status === 'sent') throw new Error('This message has already been sent. Duplicates are blocked.')
  if (row.status !== 'approved') throw new Error('Only an approved message can be sent. Approve it first.')

  const settings = await getSettings(db)
  if (settings.outreach_sending_enabled !== 'true') {
    throw new Error('Sending is switched off. Turn on "Allow approved outreach to be sent automatically" in Settings.')
  }

  const prospect = await db.prepare('SELECT * FROM agency_prospects WHERE id = ?').bind(row.prospect_id).first()
  if (!prospect) throw new Error('Prospect not found.')
  if (prospect.opted_out) throw new Error('This prospect has opted out and must not be contacted again.')

  const recipient = str(row.recipient, 200) || str(prospect.email, 200)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(recipient)) throw new Error('There is no valid email address on file for this prospect.')

  // Daily cap, counted from what was actually sent today.
  const sentToday = await db.prepare(`SELECT COUNT(*) AS n FROM agency_outreach WHERE status = 'sent' AND substr(sent_at, 1, 10) = substr(datetime('now'), 1, 10)`).first()
  const limit = Math.max(1, num(settings.outreach_daily_limit, 30))
  if (num(sentToday?.n) >= limit) throw new Error(`The daily limit of ${limit} messages has been reached. Nothing more will be sent today.`)

  const duplicate = await db.prepare(`SELECT id FROM agency_outreach WHERE prospect_id = ? AND status = 'sent' AND step = ? AND id != ?`)
    .bind(prospect.id, row.step, id).first()
  if (duplicate) throw new Error('Step ' + row.step + ' has already been sent to this business.')

  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new Error('Gmail is not connected on the Worker. Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_TOKEN_ENCRYPTION_KEY, then connect the mailbox.')
  }

  let token, from
  try {
    const auth = await accessToken(db, env)
    token = auth.token
    from = auth.email
  } catch (error) {
    throw new Error('Gmail could not be authorised: ' + (error.message || String(error)))
  }

  const mime = [
    `From: ${from}`,
    `To: ${recipient}`,
    `Subject: ${String(row.subject || '').replace(/[\r\n]+/g, ' ')}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    String(row.body || ''),
  ].join('\r\n')
  const encoded = btoa(unescape(encodeURIComponent(mime))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

  // The message is marked in flight before the request, so a crash cannot cause a
  // second send. If Gmail does not answer cleanly, the row stays "unknown" and
  // will not be retried automatically.
  await db.prepare(`UPDATE agency_outreach SET status = 'sending', recipient = ? WHERE id = ?`).bind(recipient, id).run()

  let response
  try {
    response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ raw: encoded }),
    })
  } catch (error) {
    await db.prepare(`UPDATE agency_outreach SET status = 'unknown', error = ? WHERE id = ?`).bind('network: ' + (error.message || String(error)), id).run()
    throw new Error('The send may not have gone through (' + (error.message || String(error)) + '). It is locked as unknown and will not be retried automatically.')
  }

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300)
    await db.prepare(`UPDATE agency_outreach SET status = 'failed', error = ? WHERE id = ?`).bind(`HTTP ${response.status}: ${detail}`, id).run()
    throw new Error(`Gmail refused the message (HTTP ${response.status}): ${detail}`)
  }

  const result = await response.json().catch(() => ({}))
  const messageId = result.id || null
  await db.prepare(`UPDATE agency_outreach SET status = 'sent', sent_at = datetime('now'), provider_message_id = ?, error = NULL WHERE id = ?`)
    .bind(messageId, id).run()
  await db.prepare(`UPDATE agency_prospects SET status = ?, last_contact_at = datetime('now'),
    next_follow_up_at = datetime('now', '+3 days'), updated_at = datetime('now') WHERE id = ?`)
    .bind(['discovered', 'researching', 'qualified', 'ready_for_outreach'].includes(prospect.status) ? 'contacted' : prospect.status, prospect.id).run()
  await activity(db, 'prospect', prospect.id, 'email_sent', row.subject || 'Outreach sent', `To ${recipient}`, actor, { messageId })
  await audit(db, actor, 'outreach.send', 'prospect', prospect.id, { id, recipient, messageId })
  return { ok: true, status: 'sent', to: recipient, messageId, note: 'Gmail accepted the message. A reply appears in your inbox, not in this dashboard.' }
}

// Tailoring with Workers AI: the model may only rephrase the facts that are on
// file. If it is unavailable, or its answer contains a number that is not in the
// source material, the template draft is kept instead.
async function tailorDraft(db, env, payload, actor) {
  const id = str(payload.id, 60)
  const row = await db.prepare('SELECT * FROM agency_outreach WHERE id = ?').bind(id).first()
  if (!row) throw new Error('Outreach message not found.')
  if (row.status !== 'draft') throw new Error('Only a draft can be rewritten.')
  const prospect = await db.prepare('SELECT * FROM agency_prospects WHERE id = ?').bind(row.prospect_id).first()
  const research = await db.prepare('SELECT * FROM agency_research WHERE prospect_id = ?').bind(row.prospect_id).first()
  const observations = jsonArray(research?.observations).filter(o => o.verified).map(o => o.text)
  const opportunity = jsonArray(research?.opportunities)[0]

  if (!env.AI) {
    return { ok: true, tailored: false, reason: 'Workers AI is not available, so the template draft was kept. It is already tailored from the recorded facts.' }
  }

  const facts = {
    company: prospect?.company_name,
    industry: prospect?.industry,
    city: prospect?.city,
    country: prospect?.country,
    verifiedObservations: observations,
    recommendedService: research?.recommended_service || null,
    opportunity: opportunity?.text || null,
    sender: 'Coherence Mlambo, Mlambo I.T. Solutions, https://mlamboitsolutions.netlify.app/',
  }

  let answer = ''
  try {
    const result = await env.AI.run('@cf/meta/llama-3-8b-instruct', {
      messages: [
        { role: 'system', content: 'You write short B2B cold emails. Use ONLY the facts given. Never invent numbers, clients, results, awards or claims. Keep it under 150 words. Keep the final unsubscribe line exactly as given. Reply with the email body only.' },
        { role: 'user', content: JSON.stringify({ facts, currentDraft: row.body }) },
      ],
      max_tokens: 500,
    })
    answer = String(result.response || result.output || '').trim()
  } catch { answer = '' }

  if (answer.length < 60) {
    return { ok: true, tailored: false, reason: 'The AI answer was unusable, so the template draft was kept.' }
  }
  // Guard: any number in the answer must already appear in the source material.
  const source = JSON.stringify(facts) + row.body
  const invented = (answer.match(/\d[\d,.%]*/g) || []).filter(n => !source.includes(n.replace(/[,%]/g, '')) && !source.includes(n))
  if (invented.length) {
    return { ok: true, tailored: false, reason: 'The AI answer contained figures that are not on file (' + invented.slice(0, 3).join(', ') + '), so the template draft was kept.' }
  }
  if (!/unsubscribe/i.test(answer)) answer += '\n\nReply "unsubscribe" to be removed.';

  await db.prepare(`UPDATE agency_outreach SET body = ?, error = NULL WHERE id = ?`).bind(answer.slice(0, 6000), id).run()
  await audit(db, actor, 'outreach.tailor', 'prospect', row.prospect_id, { id })
  return { ok: true, tailored: true, body: answer }
}

// ── CSV ─────────────────────────────────────────────────────────────────────
function toCsv(rows) {
  if (!rows.length) return ''
  const cols = Object.keys(rows[0])
  const escape = (value) => {
    const s = value === null || value === undefined ? '' : String(value)
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  return [cols.join(','), ...rows.map(row => cols.map(c => escape(row[c])).join(','))].join('\n')
}

function parseCsv(text) {
  const lines = String(text || '').split(/\r?\n/).filter(l => l.trim())
  if (lines.length < 2) return []
  const split = (line) => {
    const out = []
    let cur = ''
    let quoted = false
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') { cur += '"'; i += 1 } else quoted = !quoted
      } else if (ch === ',' && !quoted) { out.push(cur); cur = '' } else cur += ch
    }
    out.push(cur)
    return out
  }
  const header = split(lines[0]).map(h => h.trim().toLowerCase().replace(/\s+/g, '_'))
  return lines.slice(1).map(line => {
    const cells = split(line)
    const row = {}
    header.forEach((h, i) => { row[h] = (cells[i] || '').trim() })
    return row
  })
}

// ── router ──────────────────────────────────────────────────────────────────
export async function handleAgency(request, env, ctx, identity) {
  const db = env.RECRUITMENT_DB
  if (!db) return json({ ok: false, error: 'Database binding RECRUITMENT_DB is missing.' }, 503)
  const url = new URL(request.url)
  const path = url.pathname.replace(/^\/api\/agency/, '') || '/'
  const method = request.method
  const actor = identity || 'unknown'
  let payload = {}
  if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
    try { payload = await request.json() } catch { payload = {} }
  }
  const settings = await getSettings(db)
  const currency = str(url.searchParams.get('currency'), 3) || str(payload.currency, 3) || settings.base_currency || 'ZAR'

  try {
    // Command centre
    if (path === '/command-centre') return json({ ok: true, ...(await commandCentre(db, settings, currency)) })

    // Manual briefing run (cron-secret call from a terminal); the same briefing the
    // 09:00, 16:00 and 21:00 SAST crons send to Telegram and Gmail.
    if (path === '/gmail/status' && method === 'GET') {
      const { gmailConnectionStatus } = await import('./recruitment-gmail.js')
      return json({ ok: true, gmail: await gmailConnectionStatus(db) })
    }

    if (path === '/reply/sync' && method === 'POST') {
      const report = await syncReplies(db, env, { days: num(payload.days, 14), limit: num(payload.limit, 50), actor })
      return json({ ok: true, ...report })
    }

    if (path === '/briefing/send' && method === 'POST') {
      const { buildBriefing, sendBriefing } = await import('./agency-reports.js')
      const briefing = await buildBriefing(db, { weekly: Boolean(payload.weekly) })
      return json({ ok: true, title: briefing.title, ...(await sendBriefing(env, briefing, db)) })
    }

    // Prospects
    if (path === '/discovery' && method === 'POST') {
      const result = await discoverProspects(db, env, payload, actor, { createProspect })
      if (!result.ok) return json({ ok: false, error: result.error }, result.status)
      await audit(db, actor, 'prospect.discover', 'prospect', null, { found: result.body.found, skipped: result.body.skipped })
      return json({ ok: true, ...result.body })
    }
    if (path === '/discovery/options' && method === 'GET') {
      return json({ ok: true, markets: COUNTRIES, industries: TARGET_INDUSTRIES, configured: Boolean(env.GOOGLE_PLACES_API_KEY) })
    }
    if (path === '/sequence/run' && method === 'POST') {
      const report = await runSequences(db, env, { limit: num(payload.limit, 50), actor, dryRun: Boolean(payload.dryRun) })
      return json({ ok: true, ...report })
    }
    if (path === '/sequence/preview' && method === 'GET') {
      const settings = await getSettings(db)
      const due = await dueForSequence(db, settings)
      return json({
        ok: true,
        enabled: sequenceSettings(settings).enabled,
        maxStep: sequenceSettings(settings).maxStep,
        waitDays: sequenceSettings(settings).waitDays,
        due: due.length,
        rows: due.slice(0, 50).map(d => ({ company: d.prospect.company_name, email: d.prospect.email, step: d.step, score: d.prospect.lead_score })),
      })
    }
    if (path === '/prospects/import' && method === 'POST') {
      const rows = Array.isArray(payload.rows) ? payload.rows : parseCsv(payload.csv)
      if (!rows.length) return json({ ok: false, error: 'No rows found. Send { csv: "..." } or { rows: [...] }.' }, 400)
      let imported = 0
      const failed = []
      for (const row of rows) {
        try { await createProspect(db, env, { ...row, source: 'csv' }, actor); imported += 1 } catch (error) { failed.push({ row: row.company_name || row.company, error: error.message }) }
      }
      await audit(db, actor, 'prospect.import', 'prospect', null, { imported, failed: failed.length })

      // If automatic sending is on and this import asked for it, the sequence runs
      // straight away. Its report is returned with the import, so the owner sees
      // exactly what went out and what was held back, in the same answer.
      let sequence = null
      if (imported && payload.autosend) {
        sequence = await runSequences(db, env, { limit: Math.min(imported, 50), actor })
      }
      return json({ ok: true, imported, failed, sequence })
    }

    if (path === '/prospects/export') {
      const rows = (await db.prepare('SELECT * FROM agency_prospects ORDER BY discovery_date DESC').all()).results
      return new Response(toCsv(rows), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="prospects.csv"' } })
    }

    if (path === '/prospects/template') {
      const csv = toCsv([{
        company_name: 'Example Dental Studio', country: 'US', region: 'Texas', city: 'Austin',
        industry: 'Dental Practice', business_size: 'small', website: 'https://example.com',
        contact_name: 'Jane Doe', contact_role: 'Practice Manager', email: 'jane@example.com',
        phone: '+1 555 0100', linkedin_url: '', description: 'Family dental practice.',
        est_deal_value: 35000, currency: 'ZAR',
      }])
      return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="prospect-template.csv"' } })
    }

    // Prospects

    if (path === '/prospects' && method === 'GET') return json({ ok: true, ...(await listProspects(db, url)) })

    if (path === '/prospects' && method === 'POST') return json({ ok: true, ...(await createProspect(db, env, payload, actor)) }, 201)

    if (path.startsWith('/prospects/') && method === 'GET') {
      const id = path.split('/')[2]
      const prospect = await db.prepare('SELECT * FROM agency_prospects WHERE id = ?').bind(id).first()
      if (!prospect) return json({ ok: false, error: 'Prospect not found.' }, 404)
      const research = await db.prepare('SELECT * FROM agency_research WHERE prospect_id = ?').bind(id).first()
      const timeline = (await db.prepare('SELECT * FROM agency_activities WHERE entity_type = ? AND entity_id = ? ORDER BY occurred_at DESC LIMIT 100').bind('prospect', id).all()).results
      const outreach = (await db.prepare('SELECT * FROM agency_outreach WHERE prospect_id = ? ORDER BY created_at DESC').bind(id).all()).results
      const deals = (await db.prepare('SELECT * FROM agency_deals WHERE prospect_id = ?').bind(id).all()).results
      return json({ ok: true, prospect, research, timeline, outreach, deals })
    }

    if (path.startsWith('/prospects/') && method === 'PATCH') {
      const id = path.split('/')[2]
      const prospect = await db.prepare('SELECT * FROM agency_prospects WHERE id = ?').bind(id).first()
      if (!prospect) return json({ ok: false, error: 'Prospect not found.' }, 404)
      const fields = ['company_name', 'website', 'country', 'region', 'city', 'industry', 'business_size', 'description',
        'contact_name', 'contact_role', 'email', 'phone', 'linkedin_url', 'priority', 'status', 'next_follow_up_at', 'description']
      const sets = []
      const params = []
      for (const field of fields) {
        if (payload[field] !== undefined) {
          sets.push(`${field} = ?`)
          params.push(field === 'next_follow_up_at' ? iso(payload[field]) : str(payload[field], 2000) || null)
        }
      }
      if (payload.status !== undefined && !PROSPECT_STAGES.includes(payload.status)) {
        return json({ ok: false, error: 'Unknown status: ' + payload.status }, 400)
      }
      if (!sets.length) return json({ ok: false, error: 'Nothing to update.' }, 400)
      sets.push("updated_at = datetime('now')")
      await db.prepare(`UPDATE agency_prospects SET ${sets.join(', ')} WHERE id = ?`).bind(...params, id).run()
      if (payload.status && payload.status !== prospect.status) {
        await activity(db, 'prospect', id, 'stage_change', `Stage: ${prospect.status} → ${payload.status}`, null, actor)
      }
      await audit(db, actor, 'prospect.update', 'prospect', id, payload)
      return json({ ok: true })
    }

    if (path.startsWith('/prospects/') && path.endsWith('/note') && method === 'POST') {
      const id = path.split('/')[2]
      const prospect = await db.prepare('SELECT id FROM agency_prospects WHERE id = ?').bind(id).first()
      if (!prospect) return json({ ok: false, error: 'Prospect not found.' }, 404)
      const body = str(payload.body, 4000)
      if (body.length < 2) return json({ ok: false, error: 'Write the note first.' }, 400)
      await activity(db, 'prospect', id, str(payload.kind, 30) || 'note', str(payload.subject, 200) || 'Note', body, actor)
      await db.prepare("UPDATE agency_prospects SET updated_at = datetime('now') WHERE id = ?").bind(id).run()
      return json({ ok: true })
    }
    // Business intelligence
    if (path.startsWith('/prospects/') && path.endsWith('/research') && method === 'POST') {
      const id = path.split('/')[2]
      const result = await researchProspect(db, env, id, actor)
      return json({ ok: true, ...result })
    }

    // Outreach
    if (path === '/outreach' && method === 'GET') {
      const status = str(url.searchParams.get('status'), 30)
      const rows = await db.prepare(`SELECT o.*, p.company_name, p.email, p.country FROM agency_outreach o
        LEFT JOIN agency_prospects p ON p.id = o.prospect_id
        ${status ? 'WHERE o.status = ?' : ''} ORDER BY o.created_at DESC LIMIT 200`).bind(...(status ? [status] : [])).all()
      const stats = await db.prepare(`SELECT status, COUNT(*) AS n FROM agency_outreach GROUP BY status`).all()
      return json({ ok: true, rows: rows.results || [], stats: stats.results || [] })
    }
    if (path === '/outreach' && method === 'POST') return json({ ok: true, ...(await createOutreach(db, env, payload, actor)) }, 201)
    if (path === '/outreach/tailor' && method === 'POST') return json({ ok: true, ...(await tailorDraft(db, env, payload, actor)) })
    if (path === '/outreach/sending-status' && method === 'GET') {
      const settings = await getSettings(db)
      const sentToday = await db.prepare(`SELECT COUNT(*) AS n FROM agency_outreach WHERE status = 'sent' AND substr(sent_at, 1, 10) = substr(datetime('now'), 1, 10)`).first()
      let mailbox = null
      try { mailbox = (await accessToken(db, env)).email } catch { mailbox = null }
      return json({
        ok: true,
        enabled: settings.outreach_sending_enabled === 'true',
        limit: num(settings.outreach_daily_limit, 30),
        sentToday: num(sentToday?.n),
        mailbox,
        gmailConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      })
    }
    if (path === '/outreach/approve' && method === 'POST') return json({ ok: true, ...(await approveOutreach(db, env, payload, actor)) })
    if (path === '/outreach/status' && method === 'POST') return json({ ok: true, ...(await markOutreach(db, payload, actor)) })
    if (path === '/outreach/send' && method === 'POST') return json({ ok: true, ...(await sendOutreach(db, env, payload, actor)) })
    if (path === '/outreach/tailor' && method === 'POST') return json({ ok: true, ...(await tailorDraft(db, env, payload, actor)) })
    if (path === '/outreach/sending-status' && method === 'GET') {
      const settings = await getSettings(db)
      const sentToday = await db.prepare(`SELECT COUNT(*) AS n FROM agency_outreach WHERE status = 'sent' AND substr(sent_at, 1, 10) = substr(datetime('now'), 1, 10)`).first()
      let mailbox = null
      try { mailbox = (await accessToken(db, env)).email } catch { mailbox = null }
      return json({
        ok: true,
        enabled: settings.outreach_sending_enabled === 'true',
        limit: num(settings.outreach_daily_limit, 30),
        sentToday: num(sentToday?.n),
        mailbox,
        gmailConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      })
    }

    // Deals
    if (path === '/deals' && method === 'GET') {
      const rows = await db.prepare(`SELECT d.*, p.company_name FROM agency_deals d LEFT JOIN agency_prospects p ON p.id = d.prospect_id ORDER BY d.updated_at DESC`).all()
      const list = rows.results || []
      const summary = {
        open: list.filter(d => !['won', 'lost'].includes(d.stage)).length,
        won: list.filter(d => d.stage === 'won').length,
        lost: list.filter(d => d.stage === 'lost').length,
        value: round2(list.filter(d => !['won', 'lost'].includes(d.stage)).reduce((s, d) => s + convert(d.value, d.currency || 'ZAR', currency, settings), 0)),
        wonValue: round2(list.filter(d => d.stage === 'won').reduce((s, d) => s + convert(d.value, d.currency || 'ZAR', currency, settings), 0)),
      }
      return json({ ok: true, rows: list, summary, currency })
    }
    if (path === '/deals' && method === 'POST') return json({ ok: true, ...(await createDeal(db, payload, actor)) }, 201)
    if (path === '/deals/update' && method === 'POST') return json({ ok: true, ...(await updateDeal(db, payload, actor)) })
    if (path === '/deals/convert' && method === 'POST') return json({ ok: true, ...(await convertDeal(db, payload, actor)) })

    // Proposals
    if (path === '/proposals' && method === 'GET') {
      const rows = await db.prepare(`SELECT id, reference, title, client_name, status, valid_until, created_at, pricing FROM agency_proposals ORDER BY created_at DESC`).all()
      return json({ ok: true, rows: rows.results || [] })
    }
    if (path === '/proposals' && method === 'POST') return json({ ok: true, ...(await createProposal(db, settings, payload, actor)) }, 201)
    if (path.startsWith('/proposals/') && method === 'GET') {
      const id = path.split('/')[2]
      const row = await db.prepare('SELECT * FROM agency_proposals WHERE id = ?').bind(id).first()
      if (!row) return json({ ok: false, error: 'Proposal not found.' }, 404)
      return json({ ok: true, proposal: row, company: settings.company_name, website: settings.company_website })
    }
    if (path === '/proposals/status' && method === 'POST') {
      const id = str(payload.id, 60)
      const status = str(payload.status, 20)
      if (!['draft', 'sent', 'accepted', 'declined', 'expired'].includes(status)) return json({ ok: false, error: 'Unknown status.' }, 400)
      const stamp = new Date().toISOString()
      await db.prepare(`UPDATE agency_proposals SET status = ?,
        sent_at = COALESCE(?, sent_at), accepted_at = COALESCE(?, accepted_at), updated_at = datetime('now') WHERE id = ?`)
        .bind(status, status === 'sent' ? stamp : null, status === 'accepted' ? stamp : null, id).run()
      await audit(db, actor, 'proposal.status', 'proposal', id, { status })
      return json({ ok: true })
    }

    // Clients
    if (path === '/clients' && method === 'GET') {
      const rows = await db.prepare('SELECT * FROM agency_clients ORDER BY created_at DESC').all()
      return json({ ok: true, rows: rows.results || [] })
    }
    if (path.startsWith('/clients/') && method === 'GET') {
      const id = path.split('/')[2]
      const client = await db.prepare('SELECT * FROM agency_clients WHERE id = ?').bind(id).first()
      if (!client) return json({ ok: false, error: 'Client not found.' }, 404)
      const projects = (await db.prepare('SELECT * FROM agency_projects WHERE client_id = ?').bind(id).all()).results
      const invoices = (await db.prepare('SELECT * FROM agency_invoices WHERE client_id = ? ORDER BY created_at DESC').bind(id).all()).results
      const timeline = (await db.prepare('SELECT * FROM agency_activities WHERE entity_type = ? AND entity_id = ? ORDER BY occurred_at DESC LIMIT 50').bind('client', id).all()).results
      return json({ ok: true, client, projects, invoices, timeline })
    }
    if (path === '/clients/note' && method === 'POST') {
      await activity(db, 'client', str(payload.client_id, 60), str(payload.kind, 30) || 'note', str(payload.subject, 200) || 'Note', str(payload.body, 4000), actor)
      return json({ ok: true })
    }

    // Projects
    if (path === '/projects' && method === 'GET') {
      const rows = await db.prepare(`SELECT p.*, c.company_name FROM agency_projects p LEFT JOIN agency_clients c ON c.id = p.client_id ORDER BY p.created_at DESC`).all()
      return json({ ok: true, rows: rows.results || [] })
    }
    if (path === '/projects' && method === 'POST') {
      const name = str(payload.name, 200)
      const clientId = str(payload.client_id, 60)
      if (!name) return json({ ok: false, error: 'A project name is required.' }, 400)
      if (!clientId) return json({ ok: false, error: 'A client is required.' }, 400)
      const id = uuid()
      await db.prepare(`INSERT INTO agency_projects (id, client_id, name, scope, stage, start_date, expected_completion, value, currency)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, clientId, name, str(payload.scope, 3000) || null, str(payload.stage, 30) || 'planning',
          iso(payload.start_date), iso(payload.expected_completion), num(payload.value), str(payload.currency, 3) || 'ZAR').run()
      await audit(db, actor, 'project.create', 'project', id, { name })
      return json({ ok: true, id }, 201)
    }
    if (path.startsWith('/projects/') && path.split('/').length === 3 && method === 'GET') {
      const id = path.split('/')[2]
      const project = await db.prepare('SELECT * FROM agency_projects WHERE id = ?').bind(id).first()
      if (!project) return json({ ok: false, error: 'Project not found.' }, 404)
      const tasks = (await db.prepare('SELECT * FROM agency_tasks WHERE project_id = ? ORDER BY created_at').bind(id).all()).results
      const client = await db.prepare('SELECT * FROM agency_clients WHERE id = ?').bind(project.client_id).first()
      return json({ ok: true, project, tasks, client })
    }
    if (path.startsWith('/projects/') && method === 'PATCH') {
      const id = path.split('/')[2]
      const sets = []
      const params = []
      for (const field of ['name', 'scope', 'stage', 'start_date', 'expected_completion', 'dev_status', 'testing_status', 'deployment_status', 'outstanding', 'internal_notes']) {
        if (payload[field] !== undefined) {
          sets.push(`${field} = ?`)
          params.push(/date/.test(field) ? iso(payload[field]) : str(payload[field], 3000) || null)
        }
      }
      if (payload.stage && !PROJECT_STAGES.includes(payload.stage)) return json({ ok: false, error: 'Unknown stage.' }, 400)
      if (!sets.length) return json({ ok: false, error: 'Nothing to update.' }, 400)
      sets.push("updated_at = datetime('now')")
      await db.prepare(`UPDATE agency_projects SET ${sets.join(', ')} WHERE id = ?`).bind(...params, id).run()
      await audit(db, actor, 'project.update', 'project', id, payload)
      return json({ ok: true })
    }
    if (path === '/tasks' && method === 'POST') {
      const id = uuid()
      await db.prepare('INSERT INTO agency_tasks (id, project_id, title, detail, milestone, due_date) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, str(payload.project_id, 60), str(payload.title, 200), str(payload.detail, 2000) || null,
          str(payload.milestone, 120) || null, iso(payload.due_date)).run()
      return json({ ok: true, id }, 201)
    }
    if (path === '/tasks/status' && method === 'POST') {
      const status = str(payload.status, 20)
      if (!['todo', 'doing', 'done', 'blocked'].includes(status)) return json({ ok: false, error: 'Unknown status.' }, 400)
      await db.prepare('UPDATE agency_tasks SET status = ?, completed_at = ? WHERE id = ?')
        .bind(status, status === 'done' ? new Date().toISOString() : null, str(payload.id, 60)).run()
      return json({ ok: true })
    }

    // Monitoring
    if (path === '/monitoring' && method === 'GET') {
      const integrations = (await db.prepare(`SELECT i.*, c.company_name FROM agency_integrations i LEFT JOIN agency_clients c ON c.id = i.client_id ORDER BY i.created_at DESC`).all()).results
      const runs = (await db.prepare(`SELECT r.*, i.name FROM agency_runs r LEFT JOIN agency_integrations i ON i.id = r.integration_id ORDER BY r.ran_at DESC LIMIT 50`).all()).results
      const failed = runs.filter(r => r.status === 'failed').length
      return json({ ok: true, integrations, runs, failed, note: 'A system is only shown as healthy after a recorded successful check. Anything never tested stays "not configured".' })
    }
    if (path === '/monitoring' && method === 'POST') {
      const id = uuid()
      await db.prepare('INSERT INTO agency_integrations (id, client_id, project_id, name, kind, provider, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, str(payload.client_id, 60) || null, str(payload.project_id, 60) || null, str(payload.name, 200),
          str(payload.kind, 30) || 'api', str(payload.provider, 100) || null, 'not_configured', str(payload.notes, 2000) || null).run()
      return json({ ok: true, id }, 201)
    }
    if (path === '/monitoring/check' && method === 'POST') {
      const id = str(payload.id, 60)
      const row = await db.prepare('SELECT * FROM agency_integrations WHERE id = ?').bind(id).first()
      if (!row) return json({ ok: false, error: 'Integration not found.' }, 404)
      const started = Date.now()
      let status = 'configured'
      let error = null
      if (row.health_url) {
        try {
          const res = await fetch(row.health_url, { signal: AbortSignal.timeout(8000) })
          status = res.ok ? 'healthy' : 'degraded'
          if (!res.ok) error = 'HTTP ' + res.status
        } catch (e) { status = 'failing'; error = e.message }
      } else {
        error = 'No health URL is recorded for this integration, so it cannot be tested automatically.'
      }
      await db.prepare(`UPDATE agency_integrations SET status = ?, last_checked_at = datetime('now'), last_error = ? WHERE id = ?`).bind(status, error, id).run()
      await db.prepare('INSERT INTO agency_runs (id, integration_id, status, duration_ms, error) VALUES (?, ?, ?, ?, ?)')
        .bind(uuid(), id, error ? 'failed' : 'success', Date.now() - started, error).run()
      return json({ ok: true, status, error })
    }

    // Finance
    if (path === '/finance' && method === 'GET') {
      const invoices = (await db.prepare(`SELECT i.*, c.company_name FROM agency_invoices i LEFT JOIN agency_clients c ON c.id = i.client_id ORDER BY i.created_at DESC`).all()).results
      const expenses = (await db.prepare('SELECT * FROM agency_expenses ORDER BY incurred_at DESC LIMIT 200').all()).results
      const received = invoices.filter(i => i.status === 'paid').reduce((s, i) => s + convert(i.amount, i.currency, currency, settings), 0)
      const outstanding = invoices.filter(i => ['sent', 'overdue'].includes(i.status)).reduce((s, i) => s + convert(i.amount, i.currency, currency, settings), 0)
      const spend = expenses.reduce((s, e) => s + convert(e.amount, e.currency, currency, settings), 0)
      const recurringSpend = expenses.filter(e => e.recurring).reduce((s, e) => s + convert(e.amount, e.currency, currency, settings), 0)
      const mrr = (await db.prepare("SELECT mrr, currency FROM agency_clients WHERE status = 'active'").all()).results
        .reduce((s, c) => s + convert(c.mrr, c.currency, currency, settings), 0)
      return json({
        ok: true, currency, invoices, expenses,
        totals: { received: round2(received), outstanding: round2(outstanding), spend: round2(spend), recurringSpend: round2(recurringSpend), mrr: round2(mrr), net: round2(received - spend) },
        note: 'Received is money recorded as paid. Projected revenue is never counted here.',
      })
    }
    if (path === '/finance/invoice' && method === 'POST') {
      const id = uuid()
      const reference = str(payload.reference, 40) || `INV-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9000) + 1000)}`
      await db.prepare(`INSERT INTO agency_invoices (id, client_id, project_id, reference, kind, amount, currency, status, issued_at, due_at, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, str(payload.client_id, 60) || null, str(payload.project_id, 60) || null, reference,
          str(payload.kind, 20) || 'one_time', num(payload.amount), str(payload.currency, 3) || 'ZAR',
          str(payload.status, 20) || 'draft', iso(payload.issued_at), iso(payload.due_at), str(payload.notes, 2000) || null).run()
      await audit(db, actor, 'invoice.create', 'invoice', id, { reference, amount: num(payload.amount) })
      return json({ ok: true, id, reference }, 201)
    }
    if (path === '/finance/invoice/status' && method === 'POST') {
      const status = str(payload.status, 20)
      if (!['draft', 'sent', 'paid', 'overdue', 'void'].includes(status)) return json({ ok: false, error: 'Unknown status.' }, 400)
      await db.prepare('UPDATE agency_invoices SET status = ?, paid_at = COALESCE(?, paid_at) WHERE id = ?')
        .bind(status, status === 'paid' ? new Date().toISOString() : null, str(payload.id, 60)).run()
      await audit(db, actor, 'invoice.status', 'invoice', str(payload.id, 60), { status })
      return json({ ok: true })
    }
    if (path === '/finance/expense' && method === 'POST') {
      const id = uuid()
      await db.prepare('INSERT INTO agency_expenses (id, category, vendor, description, amount, currency, recurring, incurred_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, str(payload.category, 40) || 'other', str(payload.vendor, 120) || null, str(payload.description, 500) || null,
          num(payload.amount), str(payload.currency, 3) || 'ZAR', payload.recurring ? 1 : 0, iso(payload.incurred_at) || new Date().toISOString()).run()
      await audit(db, actor, 'expense.create', 'expense', id, { amount: num(payload.amount) })
      return json({ ok: true, id }, 201)
    }

    // Marketing
    if (path === '/campaigns' && method === 'GET') {
      const rows = (await db.prepare('SELECT * FROM agency_campaigns ORDER BY created_at DESC').all()).results
      return json({ ok: true, rows })
    }
    if (path === '/campaigns' && method === 'POST') {
      const name = str(payload.name, 200)
      if (!name) return json({ ok: false, error: 'A campaign name is required.' }, 400)
      const id = uuid()
      await db.prepare(`INSERT INTO agency_campaigns (id, name, channel, country, industry, objective, budget, currency, start_date, end_date, status, content)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, name, str(payload.channel, 30) || 'linkedin', str(payload.country, 2) || null,
          str(payload.industry, 120) || null, str(payload.objective, 300) || null, num(payload.budget),
          str(payload.currency, 3) || 'ZAR', iso(payload.start_date), iso(payload.end_date),
          str(payload.status, 20) || 'draft', JSON.stringify(jsonArray(payload.content))).run()
      return json({ ok: true, id }, 201)
    }
    if (path === '/campaigns/update' && method === 'POST') {
      const id = str(payload.id, 60)
      await db.prepare(`UPDATE agency_campaigns SET status = ?, spend = ?, leads_generated = ?, conversions = ?, updated_at = datetime('now') WHERE id = ?`)
        .bind(str(payload.status, 20) || 'draft', num(payload.spend), num(payload.leads_generated), num(payload.conversions), id).run()
      return json({ ok: true })
    }
    if (path === '/campaigns/generate' && method === 'POST') {
      const channel = str(payload.channel, 30) || 'linkedin'
      const industry = str(payload.industry, 120) || 'home services businesses'
      const country = COUNTRIES[str(payload.country, 2).toUpperCase()] || 'your market'
      const assets = buildCampaignContent(channel, industry, country)
      return json({ ok: true, channel, industry, country, assets })
    }

    // Assistant
    if (path === '/assistant' && method === 'POST') return json({ ok: true, ...(await assistant(db, env, payload.question, actor)) })
    if (path === '/assistant' && method === 'GET') {
      const rows = (await db.prepare('SELECT * FROM agency_assistant ORDER BY created_at DESC LIMIT 20').all()).results
      return json({ ok: true, rows })
    }

    // Settings
    if (path === '/settings' && method === 'GET') return json({ ok: true, settings, countries: COUNTRIES, industries: TARGET_INDUSTRIES, currencies: CURRENCIES })
    if (path === '/settings' && method === 'POST') {
      const allowed = Object.keys(settings)
      for (const [key, value] of Object.entries(payload)) {
        if (!allowed.includes(key)) continue
        await db.prepare(`UPDATE agency_settings SET value = ?, updated_at = datetime('now') WHERE key = ?`).bind(String(value), key).run()
      }
      await audit(db, actor, 'settings.update', 'settings', null, payload)
      return json({ ok: true, settings: await getSettings(db) })
    }

    // Setup / status of external credentials
    if (path === '/integrations/status') {
      return json({
        ok: true,
        integrations: [
          { key: 'google_places', name: 'Google Places API', purpose: 'Discover real businesses by industry and city in US/UK/ZA.', credentials: ['GOOGLE_PLACES_API_KEY'], configured: Boolean(env.GOOGLE_PLACES_API_KEY) },
          { key: 'apollo', name: 'Apollo.io', purpose: 'Find decision-maker names and verified business emails.', credentials: ['APOLLO_API_KEY'], configured: Boolean(env.APOLLO_API_KEY) },
          { key: 'gmail', name: 'Gmail (sending)', purpose: 'Send approved outreach from your own mailbox.', credentials: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_TOKEN_ENCRYPTION_KEY'], configured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) },
          { key: 'ai', name: 'Workers AI', purpose: 'Assistant answers and message drafting.', credentials: [], configured: Boolean(env.AI) },
          { key: 'telegram', name: 'Telegram', purpose: 'Daily business briefings.', credentials: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'], configured: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) },
        ],
      })
    }

    return json({ ok: false, error: 'Unknown agency route: ' + path }, 404)
  } catch (error) {
    console.error('agency route failed', path, error)
    return json({ ok: false, error: error.message || String(error) }, 400)
  }
}

// Campaign copy, generated from the service and market. No claims about results
// that have not happened, and no invented statistics.
function buildCampaignContent(channel, industry, country) {
  const promise = 'answer every enquiry in seconds, qualify it, and book the appointment'
  const base = [
    { label: 'Headline', text: `${industry} in ${country}: stop losing enquiries to a slow reply` },
    { label: 'Subhead', text: `Mlambo I.T. Solutions builds AI automation that ${promise} — without hiring more admin staff.` },
    { label: 'Body', text: `Most ${industry} lose work not because of price, but because an enquiry waits. We connect your website, inbox and calendar so every enquiry is answered, qualified and booked automatically.` },
    { label: 'Call to action', text: 'Book a free 15-minute review' },
  ]
  if (channel === 'facebook' || channel === 'instagram') {
    return [...base, { label: 'Primary text', text: `If someone messages your ${industry} at 9pm, who answers? With our automation, they get a reply in seconds and a booking link — even while you sleep.` }]
  }
  if (channel === 'google') {
    return [
      { label: 'Headline 1', text: `AI Automation for ${industry}` },
      { label: 'Headline 2', text: 'Book More Appointments' },
      { label: 'Headline 3', text: 'Built for ${country}'.replace('${country}', country) },
      { label: 'Description', text: `Automate enquiry replies, qualification and booking for your ${industry}. Free 15-minute process review.` },
    ]
  }
  return base
}
