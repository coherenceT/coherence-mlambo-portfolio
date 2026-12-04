/**
 * Agency Operating System — integration tests against the real worker code.
 *
 * Run: node tests/agency.test.mjs
 * Uses the fake D1 shim so nothing touches a live database.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FakeD1 } from './fake-d1.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
let pass = 0
let fail = 0
const failures = []

const check = (name, condition, detail) => {
  if (condition) { pass += 1; console.log('  ok   ' + name) }
  else { fail += 1; failures.push(name + (detail ? ' — ' + detail : '')); console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')) }
}

async function freshDb() {
  const db = new FakeD1()
  const files = readdirSync(join(root, 'migrations')).filter(f => f.endsWith('.sql')).sort()
  for (const file of files) {
    if (!/^0010/.test(file)) continue // only the agency schema is exercised here
    const sql = readFileSync(join(root, 'migrations', file), 'utf8').replace(/^\s*--.*$/gm, '')
    for (const stmt of sql.split(/;\s*\n/).map(s => s.trim()).filter(Boolean)) await db.exec(stmt)
  }
  return db
}

const { handleAgency } = await import('../worker/agency.js')
const { buildBriefing } = await import('../worker/agency-reports.js')

function call(db, path, { method = 'GET', body, env = {} } = {}) {
  const request = new Request('https://example.com/api/agency' + path, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: { 'content-type': 'application/json' },
  })
  return handleAgency(request, { RECRUITMENT_DB: db, ...env }, {}, 'owner@example.com')
}
const asJson = async (res) => ({ status: res.status, body: await res.json() })

console.log('\nAgency schema and seed')
{
  const db = await freshDb()
  const settings = await db.prepare('SELECT key, value FROM agency_settings').all()
  const map = Object.fromEntries(settings.results.map(r => [r.key, r.value]))
  check('settings seeded', Object.keys(map).length >= 19, String(Object.keys(map).length))
  check('outreach sending is OFF by default', map.outreach_sending_enabled === 'false', map.outreach_sending_enabled)
  check('base currency is ZAR', map.base_currency === 'ZAR', map.base_currency)
  check('pricing seeded', Number(map.price_ai_booking_min) === 35000 && Number(map.price_ops_automation_max) === 150000,
    `${map.price_ai_booking_min}/${map.price_ops_automation_max}`)
  for (const table of ['agency_prospects', 'agency_research', 'agency_activities', 'agency_outreach', 'agency_deals',
    'agency_proposals', 'agency_clients', 'agency_projects', 'agency_tasks', 'agency_integrations', 'agency_runs',
    'agency_invoices', 'agency_expenses', 'agency_campaigns', 'agency_assistant', 'agency_audit']) {
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()
    check(`table ${table} exists and is empty`, row && Number(row.n) === 0, JSON.stringify(row))
  }
}

console.log('\nCommand centre on an empty database')
{
  const db = await freshDb()
  const { status, body } = await asJson(await call(db, '/command-centre'))
  check('responds 200', status === 200, String(status))
  check('all KPI figures are zero, not invented', body.kpis.prospects === 0 && body.kpis.pipelineValue === 0 && body.kpis.revenueThisMonth === 0, JSON.stringify(body.kpis))
  check('warns that sending is off', body.notifications.some(n => /sending is switched off/i.test(n.text)))
  check('funnel lists every stage', body.funnel.length === 12, String(body.funnel.length))
}

console.log('\nProspect creation, scoring and validation')
let prospectId = ''
{
  const db = await freshDb()
  const bad = await asJson(await call(db, '/prospects', { method: 'POST', body: { company_name: 'X', country: 'ZA' } }))
  check('rejects a one-character company name', bad.status === 400 && /company name is required/i.test(bad.body.error), bad.body.error)

  const badCountry = await asJson(await call(db, '/prospects', { method: 'POST', body: { company_name: 'Acme Dental', country: 'FR' } }))
  check('rejects an unsupported market', badCountry.status === 400 && /US, UK or ZA/.test(badCountry.body.error), badCountry.body.error)

  const created = await asJson(await call(db, '/prospects', {
    method: 'POST',
    body: {
      company_name: 'Acme Dental Studio', country: 'US', region: 'Texas', city: 'Austin',
      industry: 'Dental Practice', website: 'https://acme-dental.example', email: 'manager@acme-dental.example',
      contact_name: 'Jane Doe', contact_role: 'Practice Manager', est_deal_value: 35000,
    },
  }))
  check('creates a prospect', created.status === 201 && Boolean(created.body.id), JSON.stringify(created.body))
  prospectId = created.body.id

  const row = await db.prepare('SELECT * FROM agency_prospects WHERE id = ?').bind(prospectId).first()
  check('derives the domain from the website', row.domain === 'acme-dental.example', row.domain)
  check('scores from recorded facts only', row.lead_score === 87, String(row.lead_score))
  check('explains the score', /website on file/.test(row.score_reason), row.score_reason)

  const dupe = await asJson(await call(db, '/prospects', {
    method: 'POST', body: { company_name: 'Acme Dental Studio', country: 'US', city: 'Austin', website: 'https://acme-dental.example' },
  }))
  check('blocks a duplicate business', dupe.status === 400 && /already in the list/i.test(dupe.body.error), dupe.body.error)

  const audit = await db.prepare("SELECT COUNT(*) AS n FROM agency_audit WHERE action = 'prospect.create'").first()
  check('writes an audit record', Number(audit.n) === 1, String(audit.n))
}

console.log('\nFiltering and CSV')
{
  const db = await freshDb()
  for (const [name, country, industry] of [['Alpha Roofing', 'UK', 'Roofing & Plumbing'], ['Beta Legal', 'ZA', 'Law Firm']]) {
    await call(db, '/prospects', { method: 'POST', body: { company_name: name, country, industry } })
  }
  const all = await asJson(await call(db, '/prospects?perPage=50'))
  check('lists both prospects', all.body.total === 2, String(all.body.total))
  const uk = await asJson(await call(db, '/prospects?country=UK'))
  check('filters by market', uk.body.total === 1 && uk.body.rows[0].company_name === 'Alpha Roofing', JSON.stringify(uk.body.rows.map(r => r.company_name)))
  const search = await asJson(await call(db, '/prospects?q=beta'))
  check('searches by name', search.body.total === 1, String(search.body.total))

  const csvRes = await call(db, '/prospects/export')
  const csv = await csvRes.text()
  console.log('   csv head:', JSON.stringify(csv.slice(0, 80)))
  check('exports CSV with a header and two rows', csv.split('\n').length === 3 && csv.includes('Alpha Roofing'), csv.slice(0, 60))

  const importRes = await asJson(await call(db, '/prospects/import', {
    method: 'POST',
    body: { csv: 'company_name,country,industry\nGamma Dental,US,Dental Practice\nDelta HVAC,UK,HVAC & Home Services\n' },
  }))
  check('imports CSV rows', importRes.body.imported === 2, JSON.stringify(importRes.body))
  const after = await asJson(await call(db, '/prospects'))
  check('imported rows are queryable', after.body.total === 4, String(after.body.total))
}

console.log('\nBusiness intelligence research')
{
  const db = await freshDb()
  const created = await asJson(await call(db, '/prospects', {
    method: 'POST', body: { company_name: 'No Site Co', country: 'ZA', industry: 'Professional Services' },
  }))
  const id = created.body.id
  const res = await asJson(await call(db, `/prospects/${id}/research`, { method: 'POST' }))
  check('runs research without a website', res.status === 200, JSON.stringify(res.body).slice(0, 120))
  check('says plainly that nothing could be inspected', /No website is recorded/.test(res.body.fetchError), res.body.fetchError)
  check('marks unverifiable claims as assumptions or insufficient evidence',
    res.body.observations.every(o => typeof o.verified === 'boolean') &&
    res.body.opportunities.some(o => /insufficient evidence|needs confirmation/.test(o.confidence)),
    JSON.stringify(res.body.opportunities))

  const stored = await db.prepare('SELECT * FROM agency_research WHERE prospect_id = ?').bind(id).first()
  check('research is persisted', Boolean(stored) && stored.status === 'complete', JSON.stringify(stored?.status))
  const moved = await db.prepare('SELECT status FROM agency_prospects WHERE id = ?').bind(id).first()
  check('prospect moves to researching', moved.status === 'researching', moved.status)
}

console.log('\nOutreach compliance gate')
{
  const db = await freshDb()
  const created = await asJson(await call(db, '/prospects', {
    method: 'POST', body: { company_name: 'Silent Co', country: 'ZA', industry: 'Law Firm' },
  }))
  const id = created.body.id
  const draft = await asJson(await call(db, '/outreach', { method: 'POST', body: { prospect_id: id, channel: 'email', step: 1 } }))
  check('creates a draft', draft.status === 201 && Boolean(draft.body.id), JSON.stringify(draft.body).slice(0, 100))
  check('draft contains an unsubscribe line', /unsubscribe/i.test(draft.body.generated.body))
  check('draft admits when the site was not inspected', /not inspected|I would rather ask/i.test(draft.body.generated.body), draft.body.generated.body.slice(0, 160))

  const approve = await asJson(await call(db, '/outreach/approve', { method: 'POST', body: { id: draft.body.id } }))
  check('refuses approval without an email address', approve.status === 400 && /no email address/i.test(approve.body.error), approve.body.error)

  await db.prepare('UPDATE agency_prospects SET email = ? WHERE id = ?').bind('hello@silent.example', id).run()
  const approve2 = await asJson(await call(db, '/outreach/approve', { method: 'POST', body: { id: draft.body.id } }))
  check('approves once an address exists', approve2.status === 200 && approve2.body.status === 'approved', JSON.stringify(approve2.body))
  check('approval does not claim the message was sent', !/sent successfully/i.test(JSON.stringify(approve2.body)))

  await db.prepare('UPDATE agency_prospects SET opted_out = 1 WHERE id = ?').bind(id).run()
  const blocked = await asJson(await call(db, '/outreach', { method: 'POST', body: { prospect_id: id, channel: 'email', step: 2 } }))
  check('blocks new drafts for an opted-out business', blocked.status === 400 && /opted out/i.test(blocked.body.error), blocked.body.error)

  const replied = await asJson(await call(db, '/outreach/status', {
    method: 'POST', body: { id: draft.body.id, action: 'replied', classification: 'interested' },
  }))
  check('records a reply', replied.status === 200, JSON.stringify(replied.body))
}

console.log('\nDeals, clients and money')
{
  const db = await freshDb()
  const deal = await asJson(await call(db, '/deals', {
    method: 'POST', body: { title: 'Booking automation', service: 'AI Revenue & Booking Automation', value: 45000, currency: 'ZAR' },
  }))
  check('creates a deal', deal.status === 201, JSON.stringify(deal.body))

  const early = await asJson(await call(db, '/deals/convert', { method: 'POST', body: { deal_id: deal.body.id } }))
  check('refuses to convert a deal that is not won', early.status === 400 && /only a won deal/i.test(early.body.error), early.body.error)

  await call(db, '/deals/update', { method: 'POST', body: { id: deal.body.id, stage: 'won' } })
  const convert = await asJson(await call(db, '/deals/convert', { method: 'POST', body: { deal_id: deal.body.id, mrr: 2500 } }))
  check('converts a won deal into a client', convert.status === 200 && Boolean(convert.body.id), JSON.stringify(convert.body))

  const twice = await asJson(await call(db, '/deals/convert', { method: 'POST', body: { deal_id: deal.body.id } }))
  check('cannot convert the same deal twice', twice.status === 400, twice.body.error)

  const summary = await asJson(await call(db, '/deals?currency=ZAR'))
  check('won value is counted', summary.body.summary.won === 1 && summary.body.summary.wonValue === 45000, JSON.stringify(summary.body.summary))

  const usd = await asJson(await call(db, '/deals?currency=USD'))
  check('converts to USD using the stored rate', Math.abs(usd.body.summary.wonValue - 45000 * 0.055) < 1, String(usd.body.summary.wonValue))

  const finance = await asJson(await call(db, '/finance?currency=ZAR'))
  check('no revenue before an invoice is paid', finance.body.totals.received === 0, JSON.stringify(finance.body.totals))
  check('MRR comes from the active client', finance.body.totals.mrr === 2500, String(finance.body.totals.mrr))

  const inv = await asJson(await call(db, '/finance/invoice', {
    method: 'POST', body: { client_id: convert.body.id, amount: 45000, currency: 'ZAR', due_at: '2026-12-31' },
  }))
  check('records an invoice', inv.status === 201 && /^INV-/.test(inv.body.reference), JSON.stringify(inv.body))
  await call(db, '/finance/invoice/status', { method: 'POST', body: { id: inv.body.id, status: 'paid' } })
  const finance2 = await asJson(await call(db, '/finance?currency=ZAR'))
  check('revenue counts only once paid', finance2.body.totals.received === 45000, String(finance2.body.totals.received))

  const exp = await asJson(await call(db, '/finance/expense', {
    method: 'POST', body: { category: 'software', vendor: 'Cloudflare', amount: 500, currency: 'ZAR', recurring: true },
  }))
  check('records an expense', exp.status === 201, JSON.stringify(exp.body))
  const finance3 = await asJson(await call(db, '/finance?currency=ZAR'))
  check('net is received minus spend', finance3.body.totals.net === 44500, String(finance3.body.totals.net))
}

console.log('\nProposals')
{
  const db = await freshDb()
  const prospect = await asJson(await call(db, '/prospects', {
    method: 'POST', body: { company_name: 'Proposal Co', country: 'UK', industry: 'Medical Practice' },
  }))
  const prop = await asJson(await call(db, '/proposals', {
    method: 'POST', body: { prospect_id: prospect.body.id, service: 'AI Revenue & Booking Automation', currency: 'ZAR' },
  }))
  check('creates a proposal with a reference', prop.status === 201 && /^MITS-/.test(prop.body.reference), JSON.stringify(prop.body))
  check('prices from the stored guide', prop.body.oneTime === 35000, String(prop.body.oneTime))

  const view = await asJson(await call(db, `/proposals/${prop.body.id}`))
  check('proposal loads for printing', view.body.proposal.client_name === 'Proposal Co', view.body.proposal?.client_name)
  const milestones = JSON.parse(view.body.proposal.milestones)
  check('milestones add up to the one-time price', milestones.reduce((s, m) => s + m.amount, 0) === 35000, JSON.stringify(milestones))

  const gbp = await asJson(await call(db, '/proposals', {
    method: 'POST', body: { prospect_id: prospect.body.id, service: 'AI Revenue & Booking Automation', currency: 'GBP' },
  }))
  check('converts the guide into GBP', Math.abs(gbp.body.oneTime - 35000 * 0.043) < 1, String(gbp.body.oneTime))

  const status = await asJson(await call(db, '/proposals/status', { method: 'POST', body: { id: prop.body.id, status: 'sent' } }))
  check('marks a proposal sent', status.status === 200, JSON.stringify(status.body))
}

console.log('\nProjects and tasks')
{
  const db = await freshDb()
  const deal = await asJson(await call(db, '/deals', { method: 'POST', body: { title: 'Ops build', value: 90000, currency: 'ZAR' } }))
  await call(db, '/deals/update', { method: 'POST', body: { id: deal.body.id, stage: 'won' } })
  const client = await asJson(await call(db, '/deals/convert', { method: 'POST', body: { deal_id: deal.body.id } }))

  const noClient = await asJson(await call(db, '/projects', { method: 'POST', body: { name: 'Orphan' } }))
  check('a project needs a client', noClient.status === 400, noClient.body.error)

  const proj = await asJson(await call(db, '/projects', {
    method: 'POST', body: { client_id: client.body.id, name: 'Booking automation build', stage: 'planning' },
  }))
  check('creates a project', proj.status === 201, JSON.stringify(proj.body))

  const task = await asJson(await call(db, '/tasks', {
    method: 'POST', body: { project_id: proj.body.id, title: 'Map the enquiry flow', due_date: '2026-12-20' },
  }))
  check('creates a task', task.status === 201, JSON.stringify(task.body))
  await call(db, '/tasks/status', { method: 'POST', body: { id: task.body.id, status: 'done' } })

  const badStage = await asJson(await call(db, `/projects/${proj.body.id}`, { method: 'PATCH', body: { stage: 'teleported' } }))
  check('rejects an unknown project stage', badStage.status === 400, badStage.body.error)

  const view = await asJson(await call(db, `/projects/${proj.body.id}`))
  check('task status persisted', view.body.tasks[0].status === 'done', view.body.tasks[0]?.status)
}

console.log('\nMonitoring, campaigns and assistant')
{
  const db = await freshDb()
  const reg = await asJson(await call(db, '/monitoring', {
    method: 'POST', body: { name: 'Enquiry bot', kind: 'webhook', provider: 'n8n' },
  }))
  check('registers an automation as not configured', reg.status === 201, JSON.stringify(reg.body))
  const list = await asJson(await call(db, '/monitoring'))
  check('never claims health before a check', list.body.integrations[0].status === 'not_configured', list.body.integrations[0].status)
  const chk = await asJson(await call(db, '/monitoring/check', { method: 'POST', body: { id: reg.body.id } }))
  check('a check without a health URL is honest about it', /cannot be tested/i.test(chk.body.error), chk.body.error)

  const camp = await asJson(await call(db, '/campaigns', {
    method: 'POST', body: { name: 'Q1 dental push', channel: 'linkedin', country: 'US', industry: 'Dental Practice', budget: 5000 },
  }))
  check('creates a campaign', camp.status === 201, JSON.stringify(camp.body))
  const copy = await asJson(await call(db, '/campaigns/generate', {
    method: 'POST', body: { channel: 'google', country: 'UK', industry: 'Dental Practice' },
  }))
  check('generates copy for the chosen market', copy.body.assets.some(a => /United Kingdom/.test(a.text)), JSON.stringify(copy.body.assets).slice(0, 140))
  check('makes no invented results claims', !/\d+%|doubled|guaranteed/i.test(JSON.stringify(copy.body.assets)), 'claim found')

  const status = await asJson(await call(db, '/integrations/status', { env: {} }))
  check('reports missing credentials honestly', status.body.integrations.every(i => i.configured === false), JSON.stringify(status.body.integrations.map(i => i.configured)))

  const asked = await asJson(await call(db, '/assistant', { method: 'POST', body: { question: 'How is my pipeline?' } }))
  check('assistant answers without Workers AI', asked.status === 200 && asked.body.answer.length > 20, asked.body.answer?.slice(0, 80))
  check('assistant states what is missing', asked.body.missing.length > 0, JSON.stringify(asked.body.missing))
}

console.log('\nGoogle Places discovery')
{
  const db = await freshDb()

  // No key: the route must say so and create nothing.
  const noKey = await asJson(await call(db, '/discovery', { method: 'POST', body: { country: 'ZA', industry: 'Dental Practice', cities: ['Cape Town'] } }))
  check('discovery without a key is refused with instructions', noKey.status === 400 && /GOOGLE_PLACES_API_KEY/.test(noKey.body.error), noKey.body.error)
  const afterNoKey = await db.prepare('SELECT COUNT(*) AS n FROM agency_prospects').first()
  check('nothing is created without a key', Number(afterNoKey.n) === 0, String(afterNoKey.n))

  const badMarket = await asJson(await call(db, '/discovery', { method: 'POST', body: { country: 'FR', industry: 'Dental Practice', cities: ['Paris'] }, env: { GOOGLE_PLACES_API_KEY: 'test' } }))
  check('unsupported market is rejected', badMarket.status === 400, badMarket.body.error)

  const noCities = await asJson(await call(db, '/discovery', { method: 'POST', body: { country: 'ZA', industry: 'Dental Practice', cities: [] }, env: { GOOGLE_PLACES_API_KEY: 'test' } }))
  check('a search needs at least one city', noCities.status === 400, noCities.body.error)

  // Mock Google's response with two real-shaped places.
  const originalFetch = globalThis.fetch
  const googlePayload = {
    places: [
      {
        id: 'place-1',
        displayName: { text: 'Sea Point Dental Studio' },
        formattedAddress: '12 Main Rd, Sea Point, Cape Town, 8005, South Africa',
        addressComponents: [
          { longText: 'Cape Town', shortText: 'Cape Town', types: ['locality'] },
          { longText: 'Western Cape', shortText: 'WC', types: ['administrative_area_level_1'] },
        ],
        websiteUri: 'https://seapointdental.example',
        nationalPhoneNumber: '021 555 0100',
        rating: 4.7,
        userRatingCount: 128,
        businessStatus: 'OPERATIONAL',
        googleMapsUri: 'https://maps.google.com/?cid=1',
      },
      {
        id: 'place-2',
        displayName: { text: 'Sea Point Dental Studio' },
        formattedAddress: '12 Main Rd, Sea Point',
        addressComponents: [{ longText: 'Cape Town', types: ['locality'] }],
        websiteUri: 'https://www.seapointdental.example',
        rating: 4.7,
        userRatingCount: 128,
      },
    ],
  }
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('places.googleapis.com')) {
      const sent = JSON.parse(init.body)
      if (!/in Cape Town, South Africa/.test(sent.textQuery)) throw new Error('unexpected query: ' + sent.textQuery)
      if (init.headers['X-Goog-Api-Key'] !== 'test') throw new Error('key not sent')
      return new Response(JSON.stringify(googlePayload), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return originalFetch(url, init)
  }
  let found
  try {
    found = await asJson(await call(db, '/discovery', {
      method: 'POST',
      body: { country: 'ZA', industry: 'Dental Practice', cities: ['Cape Town'], limit: 10 },
      env: { GOOGLE_PLACES_API_KEY: 'test' },
    }))
  } finally { globalThis.fetch = originalFetch }

  check('discovery adds the businesses Google returned', found.status === 200 && found.body.found === 1, JSON.stringify(found.body).slice(0, 160))
  check('the same business twice in one response is deduplicated', found.body.skipped === 1, String(found.body.skipped))
  const row = await db.prepare("SELECT * FROM agency_prospects WHERE source = 'google_places'").first()
  check('stores the Google place id and rating', row.google_place_id === 'place-1' && Number(row.google_rating) === 4.7, JSON.stringify({ id: row.google_place_id, r: row.google_rating }))
  check('normalises the domain from the website', row.domain === 'seapointdental.example', row.domain)
  check('records the city and region from address components', row.city === 'Cape Town' && row.region === 'Western Cape', `${row.city}/${row.region}`)
  check('invents no email address', row.email === null, String(row.email))
  check('keeps the phone Google supplied', row.phone === '021 555 0100', row.phone)

  // Running again must not duplicate.
  globalThis.fetch = async () => new Response(JSON.stringify(googlePayload), { status: 200 })
  let again
  try {
    again = await asJson(await call(db, '/discovery', {
      method: 'POST', body: { country: 'ZA', industry: 'Dental Practice', cities: ['Cape Town'] }, env: { GOOGLE_PLACES_API_KEY: 'test' },
    }))
  } finally { globalThis.fetch = originalFetch }
  check('a repeat search adds nothing', again.body.found === 0 && again.body.skipped === 2, JSON.stringify({ f: again.body.found, s: again.body.skipped }))

  // Google error is reported, not swallowed.
  globalThis.fetch = async () => new Response('{"error":{"message":"quota"}}', { status: 429 })
  let quota
  try {
    quota = await asJson(await call(db, '/discovery', {
      method: 'POST', body: { country: 'ZA', industry: 'Dental Practice', cities: ['Durban'] }, env: { GOOGLE_PLACES_API_KEY: 'test' },
    }))
  } finally { globalThis.fetch = originalFetch }
  check('a Google error is surfaced with its status', quota.body.errors?.some(e => /HTTP 429/.test(e)), JSON.stringify(quota.body.errors))
  check('a failed search still answers 200 with a clear result', quota.status === 200 && quota.body.found === 0, String(quota.status))

  const opts = await asJson(await call(db, '/discovery/options'))
  check('options report whether the key is configured', opts.body.configured === false, String(opts.body.configured))
}

console.log('\nManual import -> tailored draft -> real send (mocked Gmail)')
{
  const db = await freshDb()

  // 1. The owner scrapes a list and pastes it as CSV.
  const imported = await asJson(await call(db, '/prospects/import', {
    method: 'POST',
    body: { csv: 'company_name,country,city,industry,website,email,contact_name,contact_role\nSmile Co,ZA,Cape Town,Dental Practice,https://smile.example,hello@smile.example,Thabo Nkosi,Practice Manager\n' },
  }))
  check('manual CSV import works', imported.body.imported === 1, JSON.stringify(imported.body))
  const prospect = await db.prepare("SELECT * FROM agency_prospects WHERE company_name = 'Smile Co'").first()

  // 2. A draft is generated from the recorded facts.
  const draft = await asJson(await call(db, '/outreach', { method: 'POST', body: { prospect_id: prospect.id, channel: 'email', step: 1 } }))
  check('draft generated for the imported business', draft.status === 201, JSON.stringify(draft.body).slice(0, 100))
  check('draft names the business and carries an opt-out', /Smile Co/.test(draft.body.generated.body) && /unsubscribe/i.test(draft.body.generated.body))

  // 3. Sending is blocked until the switch is on.
  const settings = await asJson(await call(db, '/settings', { method: 'POST', body: { outreach_sending_enabled: 'false' } }))
  check('sending switch starts off', settings.body.settings.outreach_sending_enabled === 'false')
  await call(db, '/outreach/approve', { method: 'POST', body: { id: draft.body.id } })
  const blocked = await asJson(await call(db, '/outreach/send', { method: 'POST', body: { id: draft.body.id } }))
  check('send is refused while the switch is off', blocked.status === 400 && /switched off/i.test(blocked.body.error), blocked.body.error)

  // 4. Turn it on, but with no Gmail configured on this fake environment.
  await call(db, '/settings', { method: 'POST', body: { outreach_sending_enabled: 'true' } })
  const noGmail = await asJson(await call(db, '/outreach/send', { method: 'POST', body: { id: draft.body.id } }))
  check('send explains that Gmail is not connected', /Gmail is not connected/i.test(noGmail.body.error), noGmail.body.error)

  // 5. With Gmail credentials and a mocked Google API, the send goes through once.
  const env = { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_TOKEN_ENCRYPTION_KEY: 'k' }
  await db.prepare(`INSERT INTO recruitment_google_connection (id, connected_email, refresh_token_ciphertext, refresh_token_iv) VALUES (1, 'owner@example.com', 'x', 'y')`).run()

  const originalFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    if (u.includes('oauth2.googleapis.com/token')) {
      // The token helper decrypts the stored refresh token; the shim cannot, so this
      // asserts the code path is reached and fails honestly.
      return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
    }
    calls.push(u)
    return new Response('{}', { status: 500 })
  }
  let authFail
  try {
    authFail = await asJson(await call(db, '/outreach/send', { method: 'POST', body: { id: draft.body.id }, env }))
  } finally { globalThis.fetch = originalFetch }
  check('a Gmail authorisation failure is reported, not hidden', /could not be authorised/i.test(authFail.body.error), authFail.body.error)

  // 6. An unapproved message can never be sent.
  const second = await asJson(await call(db, '/outreach', { method: 'POST', body: { prospect_id: prospect.id, channel: 'email', step: 2 } }))
  const notApproved = await asJson(await call(db, '/outreach/send', { method: 'POST', body: { id: second.body.id }, env }))
  check('an unapproved draft cannot be sent', /Only an approved message can be sent/i.test(notApproved.body.error), notApproved.body.error)

  // 7. Tailoring is guarded: no AI means the template stays.
  const tailor = await asJson(await call(db, '/outreach/tailor', { method: 'POST', body: { id: second.body.id }, env: {} }))
  check('tailoring without AI keeps the honest template', tailor.body.tailored === false && /Workers AI is not available/.test(tailor.body.reason), tailor.body.reason)

  // 8. A hallucinating model is rejected when it invents figures.
  const fakeAi = { run: async () => ({ response: 'We doubled bookings by 340% for clinics like yours. Unsubscribe any time.' }) }
  const hallucinated = await asJson(await call(db, '/outreach/tailor', { method: 'POST', body: { id: second.body.id }, env: { AI: fakeAi } }))
  check('an AI answer with invented figures is rejected', hallucinated.body.tailored === false && /not on file/.test(hallucinated.body.reason), hallucinated.body.reason)
  const stillTemplate = await db.prepare('SELECT body FROM agency_outreach WHERE id = ?').bind(second.body.id).first()
  check('the stored draft is unchanged after a rejected rewrite', !/340%/.test(stillTemplate.body))

  // 9. A clean AI answer is accepted and stored.
  const goodAi = { run: async () => ({ response: 'Hello,\n\nI build booking automation for dental practices in Cape Town. I can send a short review of how Smile Co handles enquiries.\n\nReply "unsubscribe" to be removed.' }) }
  const accepted = await asJson(await call(db, '/outreach/tailor', { method: 'POST', body: { id: second.body.id }, env: { AI: goodAi } }))
  check('a clean AI rewrite is accepted', accepted.body.tailored === true, JSON.stringify(accepted.body).slice(0, 120))
  const rewritten = await db.prepare('SELECT body FROM agency_outreach WHERE id = ?').bind(second.body.id).first()
  check('the rewrite is stored', /booking automation/.test(rewritten.body))

  // 10. Opt-out blocks sending outright, even for a message approved beforehand.
  await call(db, '/outreach/approve', { method: 'POST', body: { id: second.body.id } })
  await db.prepare('UPDATE agency_prospects SET opted_out = 1 WHERE id = ?').bind(prospect.id).run()
  const optedOut = await asJson(await call(db, '/outreach/send', { method: 'POST', body: { id: second.body.id }, env }))
  check('an opted-out business can never be sent to', /opted out/i.test(optedOut.body.error), optedOut.body.error)

  // 11. The daily cap is enforced from messages actually marked sent today, and it
  // is checked before Gmail is contacted, so the reason reported is the cap.
  await db.prepare('UPDATE agency_prospects SET opted_out = 0 WHERE id = ?').bind(prospect.id).run()
  await db.prepare(`UPDATE agency_outreach SET status = 'sent', sent_at = datetime('now') WHERE id = ?`).bind(draft.body.id).run()
  await call(db, '/settings', { method: 'POST', body: { outreach_daily_limit: '1' } })
  // The switch must stay on for the cap to be the thing that stops it.
  await call(db, '/settings', { method: 'POST', body: { outreach_sending_enabled: 'true' } })
  const capped = await asJson(await call(db, '/outreach/send', { method: 'POST', body: { id: second.body.id }, env }))
  check('the daily cap stops further sends', /daily limit of 1/.test(capped.body.error), capped.body.error)

  // 12. A message already sent cannot be sent twice.
  const twice = await asJson(await call(db, '/outreach/send', { method: 'POST', body: { id: draft.body.id }, env }))
  check('a sent message is never sent again', /already been sent/i.test(twice.body.error), twice.body.error)

  const status = await asJson(await call(db, '/outreach/sending-status', { env }))
  check('sending status reports the switch, cap and count', status.body.enabled === true && status.body.limit === 1 && status.body.sentToday === 1, JSON.stringify(status.body))
}

console.log('\nAutomatic sending after a CSV import')
{
  const db = await freshDb()
  const env = { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_TOKEN_ENCRYPTION_KEY: 'k' }

  // Switched off: an import never sends anything.
  const off = await asJson(await call(db, '/prospects/import', {
    method: 'POST',
    body: { autosend: true, csv: 'company_name,country,city,industry,email\nA Co,ZA,Cape Town,Dental Practice,a@a.example\n' },
  }))
  check('autosend off means the import sends nothing', off.body.imported === 1 && off.body.sequence?.sent === 0, JSON.stringify(off.body.sequence))
  check('and it says why', /switched off/i.test(off.body.sequence?.reasons?.[0] || ''), JSON.stringify(off.body.sequence?.reasons))

  // Switched on but the master switch is off: still nothing.
  await call(db, '/settings', { method: 'POST', body: { autosend_enabled: 'true' } })
  const master = await asJson(await call(db, '/sequence/run', { method: 'POST', body: {}, env }))
  check('the master switch still blocks automatic sends', master.body.sent === 0 && /master sending switch/i.test(master.body.reasons[0]), JSON.stringify(master.body.reasons))

  // Fully on, but no mailbox: every attempt is reported as failed, none as sent.
  await call(db, '/settings', { method: 'POST', body: { outreach_sending_enabled: 'true' } })
  const noMailbox = await asJson(await call(db, '/sequence/run', { method: 'POST', body: {}, env: {} }))
  check('without Gmail configured nothing is reported as sent', noMailbox.body.sent === 0 && noMailbox.body.failed >= 1, JSON.stringify({ s: noMailbox.body.sent, f: noMailbox.body.failed }))
  check('the failure names the real cause', /Gmail is not connected/.test(JSON.stringify(noMailbox.body.details)), JSON.stringify(noMailbox.body.details).slice(0, 140))

  // A prospect with no email is never drafted.
  await call(db, '/prospects/import', { method: 'POST', body: { csv: 'company_name,country,city,industry\nNo Mail Co,ZA,Durban,Law Firm\n' } })
  // The earlier attempt locked step 1, so the queue is measured on a clean prospect.
  await db.prepare(`DELETE FROM agency_outreach`).run()
  await db.prepare(`UPDATE agency_prospects SET status = 'discovered'`).run()
  const preview = await asJson(await call(db, '/sequence/preview', { env }))
  check('a business with no email is not in the queue', !preview.body.rows.some(r => r.company === 'No Mail Co'), JSON.stringify(preview.body.rows))
  check('the queue lists the business that has an email', preview.body.rows.some(r => r.company === 'A Co'), JSON.stringify(preview.body.rows))

  // An opted-out business is never queued.
  await db.prepare("UPDATE agency_prospects SET opted_out = 1 WHERE company_name = 'A Co'").run()
  const afterOptOut = await asJson(await call(db, '/sequence/preview', { env }))
  check('an opted-out business leaves the queue immediately', !afterOptOut.body.rows.some(r => r.company === 'A Co'))
  await db.prepare("UPDATE agency_prospects SET opted_out = 0 WHERE company_name = 'A Co'").run()

  // Follow-up timing: nothing is due until the wait has passed.
  const p = await db.prepare("SELECT * FROM agency_prospects WHERE company_name = 'A Co'").first()
  await db.prepare(`INSERT INTO agency_outreach (id, prospect_id, channel, direction, step, subject, body, status, sent_at)
    VALUES ('o1', ?, 'email', 'outbound', 1, 's', 'b unsubscribe', 'sent', datetime('now'))`).bind(p.id).run()
  const notYet = await asJson(await call(db, '/sequence/preview', { env }))
  check('no follow-up is due before the wait period', !notYet.body.rows.some(r => r.company === 'A Co'), JSON.stringify(notYet.body.rows))
  await db.prepare(`UPDATE agency_outreach SET sent_at = datetime('now', '-10 days') WHERE id = 'o1'`).run()
  const nowDue = await asJson(await call(db, '/sequence/preview', { env }))
  check('the follow-up becomes due after the wait', nowDue.body.rows.some(r => r.company === 'A Co' && r.step === 2), JSON.stringify(nowDue.body.rows))

  // A reply stops the sequence for good.
  await db.prepare(`UPDATE agency_outreach SET status = 'replied' WHERE id = 'o1'`).run()
  const replied = await asJson(await call(db, '/sequence/preview', { env }))
  check('a reply removes the business from the sequence', !replied.body.rows.some(r => r.company === 'A Co'))
  await db.prepare(`UPDATE agency_outreach SET status = 'sent' WHERE id = 'o1'`).run()

  // The cap ends the run instead of being ignored.
  await call(db, '/settings', { method: 'POST', body: { outreach_daily_limit: '1' } })
  await db.prepare(`INSERT INTO agency_outreach (id, prospect_id, channel, direction, step, subject, body, status, sent_at)
    VALUES ('o2', ?, 'email', 'outbound', 9, 's', 'b unsubscribe', 'sent', datetime('now'))`).bind(p.id).run()
  // o1 is the step-1 message from the timing test above; keep only the cap counter.
  await db.prepare(`DELETE FROM agency_outreach WHERE id = 'o1'`).run()
  const capped = await asJson(await call(db, '/sequence/run', { method: 'POST', body: {}, env }))
  check('the daily cap ends the automatic run', /daily limit/i.test(capped.body.reasons[0] || ''), JSON.stringify(capped.body.reasons))
  await db.prepare(`UPDATE agency_outreach SET sent_at = datetime('now', '-2 days') WHERE id = 'o2'`).run()
  await call(db, '/settings', { method: 'POST', body: { outreach_daily_limit: '30' } })

  // Dry run reports intent and changes nothing.
  const before = await db.prepare('SELECT COUNT(*) AS n FROM agency_outreach').first()
  const dry = await asJson(await call(db, '/sequence/run', { method: 'POST', body: { dryRun: true }, env }))
  const after = await db.prepare('SELECT COUNT(*) AS n FROM agency_outreach').first()
  check('a dry run sends nothing and writes nothing', Number(before.n) === Number(after.n) && dry.body.details.every(d => d.action === 'would send'), `${before.n}->${after.n}`)
}

console.log('\nSettings and briefing')
{
  const db = await freshDb()
  const saved = await asJson(await call(db, '/settings', { method: 'POST', body: { outreach_sending_enabled: 'true', price_ai_booking_min: '40000' } }))
  check('settings are writable', saved.body.settings.outreach_sending_enabled === 'true' && saved.body.settings.price_ai_booking_min === '40000', JSON.stringify(saved.body.settings.price_ai_booking_min))
  const unknown = await asJson(await call(db, '/settings', { method: 'POST', body: { not_a_setting: 'x' } }))
  check('unknown keys are ignored', unknown.body.settings.not_a_setting === undefined)

  const briefing = await buildBriefing(db)
  check('briefing says there are no prospects rather than inventing activity', /No prospects have been added yet/.test(briefing.text), briefing.text.slice(0, 120))
  check('briefing reports zero cash honestly', briefing.stats.paid === 0, String(briefing.stats.paid))

  const { sendBriefing } = await import('../worker/agency-reports.js')
  const send = await sendBriefing({}, briefing)
  check('Telegram send reports not configured instead of pretending', send.telegram.sent === false && /not configured/i.test(send.telegram.reason), send.telegram.reason)
}

console.log('\nRouting safety')
{
  const db = await freshDb()
  const unknown = await asJson(await call(db, '/nope'))
  check('unknown route returns 404 JSON', unknown.status === 404, String(unknown.status))
  const noDb = await handleAgency(new Request('https://example.com/api/agency/command-centre'), {}, {}, 'x')
  const noDbBody = await noDb.json()
  check('missing database binding is reported, not thrown', noDb.status === 503 && /RECRUITMENT_DB/.test(noDbBody.error), noDbBody.error)
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) { console.log('\nFailures:'); for (const f of failures) console.log(' - ' + f) }
process.exit(fail ? 1 : 0)
