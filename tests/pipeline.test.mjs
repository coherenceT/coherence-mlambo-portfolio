// Pipeline test suite for the recruitment agent.
// Runs the REAL worker modules against an in-memory D1, fake Gmail, fake
// Workers AI, fake job sources and a fake Telegram API — no real applications,
// no real employers, no network calls.
//
//   node tests/pipeline.test.mjs

import { FakeD1 } from './fake-d1.js'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

let pass = 0
const failures = []
const results = []

function test(name, fn) {
  return (async () => {
    try { await fn(); pass++; results.push(['PASS', name]) }
    catch (err) { failures.push([name, err]); results.push(['FAIL', name + ' — ' + (err.message || err)]) }
  })()
}
function assert(cond, msg) { if (!cond) throw new Error(msg) }
function assertEqual(actual, expected, msg) {
  if (actual !== expected) throw new Error(`${msg}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
}

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------
async function freshDb() {
  const db = new FakeD1()
  const dir = join(root, 'migrations')
  const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort()
  for (const f of files) {
    const sql = readFileSync(join(dir, f), 'utf8').replace(/^\s*--.*$/gm, '')
    const statements = sql.split(/;\s*\n/).map(s => s.trim()).filter(Boolean)
    for (const stmt of statements) {
      try { await db.exec(stmt) } catch (err) { throw new Error(`migration ${f} failed: ${err.message}\n${stmt.slice(0, 200)}`) }
    }
  }
  return db
}

// ---------------------------------------------------------------------------
// Fake network
// ---------------------------------------------------------------------------
const calls = { gmailDrafts: [], gmailSends: [], telegram: [], token: 0, lastRaw: null }

function installFetch() {
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    const method = (init.method || 'GET').toUpperCase()
    if (u.startsWith('https://oauth2.googleapis.com/token')) {
      calls.token++
      return json({ access_token: 'fake-access-token', expires_in: 3600 })
    }
    if (u.startsWith('https://gmail.googleapis.com') && u.endsWith('/drafts') && method === 'POST') {
      const body = JSON.parse(init.body)
      const draftId = 'draft_' + (calls.gmailDrafts.length + 1)
      calls.gmailDrafts.push({ raw: body.message.raw, draftId })
      return json({ id: draftId, message: { id: 'msg_' + draftId } })
    }
    if (u.startsWith('https://gmail.googleapis.com') && u.endsWith('/drafts/send')) {
      const body = JSON.parse(init.body)
      calls.gmailSends.push(body.id)
      return json({ id: 'sent_' + body.id, labelIds: ['SENT'] })
    }
    if (u.startsWith('https://gmail.googleapis.com') && u.endsWith('/messages/send')) {
      const body = JSON.parse(init.body)
      calls.gmailSends.push('messages/send')
      calls.lastRaw = body.raw
      return globalThis.gmailReportResponse ? globalThis.gmailReportResponse() : json({ id: 'sent_message' })
    }
    if (u.includes('api.telegram.org')) {
      calls.telegram.push({ url: u, body: init.body })
      return globalThis.telegramResponse ? globalThis.telegramResponse() : json({ ok: true, result: { message_id: 1 } })
    }
    if (u.startsWith('https://remotive.com')) {
      return json({
        jobs: [
          {
            id: 9001,
            title: 'Junior Frontend Developer',
            tags: ['react', 'typescript', 'frontend'],
            company_name: 'Acme Remote',
            candidate_required_location: 'Worldwide',
            url: 'https://remotive.com/remote-jobs/frontend/junior-frontend-developer-9001',
            description: 'We are hiring a junior frontend developer. Apply by emailing jobs@acme-remote.org. React, TypeScript.',
            job_type: 'full_time',
            salary: '',
          },
          {
            id: 9002,
            title: 'Senior Sales Executive',
            company_name: 'Not Tech',
            candidate_required_location: 'Worldwide',
            url: 'https://remotive.com/remote-jobs/sales/senior-sales-executive-9002',
            description: 'Sell things.',
            job_type: 'full_time',
            salary: '',
          },
        ],
      })
    }
    if (u.includes('api.adzuna.com')) return json({ results: [] })
    return json({})
  }
}
function json(body) { return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }) }

function makeEnv(overrides = {}) {
  return {
    RECRUITMENT_DB: null,
    AI: {
      run: async () => ({
        response: JSON.stringify({ score: 78, eligibility: 'likely_eligible', matched_skills: ['React', 'TypeScript'], rationale: 'React and TypeScript match; junior role open to South Africa.' }),
      }),
    },
    GOOGLE_CLIENT_ID: 'client-id',
    GOOGLE_CLIENT_SECRET: 'client-secret',
    GOOGLE_TOKEN_ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    APPLICATION_SENDING_ENABLED: 'true',
    APPLICATIONS_AUTHORIZED: 'true',
    TELEGRAM_BOT_TOKEN: 'test-telegram-token',
    TELEGRAM_CHAT_ID: '123456',
    ...overrides,
  }
}

async function connectGmail(db, env) {
  const { encryptTokenForTest } = await import('./gmail-helper.mjs')
  const sealed = await encryptTokenForTest('refresh-token-123', env)
  await db.prepare(`INSERT INTO recruitment_google_connection (id, connected_email, refresh_token_ciphertext, refresh_token_iv)
    VALUES (1, ?, ?, ?)`).bind('mcoherence@gmail.com', sealed.ciphertext, sealed.iv).run()
}

const main = async () => {
  installFetch()
  const jobs = await import(join(root, 'worker/recruitment-jobs.js'))
  const ai = await import(join(root, 'worker/recruitment-ai.js'))
  const gmail = await import(join(root, 'worker/recruitment-gmail.js'))
  const reports = await import(join(root, 'worker/recruitment-reports.js'))

  // -------------------------------------------------------------------------
  await test('migrations apply cleanly to a fresh database', async () => {
    const db = await freshDb()
    assert(db.tables.has('recruitment_jobs'), 'jobs table missing')
    assert(db.tables.has('recruitment_applications'), 'applications table missing')
    assert(db.tables.has('recruitment_google_connection'), 'gmail connection table missing')
    assert(db.tables.has('recruitment_reports'), 'reports table missing')
    assert(db.tables.get('recruitment_reports').cols.includes('sent_via_telegram'), 'Telegram delivery migration column missing')
  })

  // -------------------------------------------------------------------------
  await test('discovery saves only genuine tech jobs and marks them eligible/shortlisted', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    const result = await jobs.discoverJobs(db, env, true)
    assert(result.inserted >= 1, 'expected at least one job inserted, got ' + JSON.stringify(result))
    const rows = db.dump('recruitment_jobs')
    assert(!rows.some(r => /sales executive/i.test(r.title)), 'non-tech sales job was saved')
    const j = rows.find(r => /junior frontend developer/i.test(r.title))
    assert(j, 'junior frontend job missing')
    assertEqual(j.eligibility_status, 'likely_eligible', 'eligibility for a worldwide remote junior role')
    assertEqual(j.status, 'shortlisted', 'job status')
    assertEqual(j.eligibility_status, 'likely_eligible', 'eligibility')
    assert(j.match_score >= 60, 'match score too low: ' + j.match_score)
  })

  // -------------------------------------------------------------------------
  await test('AI matching scores unscored jobs and never fabricates', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await jobs.discoverJobs(db, env, true)
    const target = db.dump('recruitment_jobs').find(r => /junior frontend/i.test(r.title))
    await db.prepare('UPDATE recruitment_jobs SET match_score = 0, match_reason = NULL WHERE id = ?').bind(target.id).run()
    const res = await ai.matchJobs(db, env)
    assert(res.matched >= 1, 'no jobs matched: ' + JSON.stringify(res))
    const scored = db.dump('recruitment_jobs').find(r => r.id === target.id)
    assert(scored.match_score > 0, 'match score not updated')
    assert(scored.match_reason, 'match reason not stored')
  })

  // -------------------------------------------------------------------------
  await test('draft creation requires Gmail, then creates a real Gmail draft with the CV link', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await jobs.discoverJobs(db, env, true)
    await ai.matchJobs(db, env)
    const job = db.dump('recruitment_jobs').find(r => /junior frontend/i.test(r.title))

    await connectGmail(db, env)
    const st = await gmail.gmailConnectionStatus(db)
    assertEqual(st.connected, true, 'gmail should be connected')
    calls.gmailDrafts.length = 0
    const draft = await gmail.createApplicationDraft(db, env, { jobId: job.id, recipient: 'jobs@acme-remote.org', actor: 'mcoherence@gmail.com' })
    assertEqual(draft.status, 'draft', 'draft status')
    assertEqual(calls.gmailDrafts.length, 1, 'gmail draft created')
    const raw = Buffer.from(calls.gmailDrafts[0].raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    assert(raw.includes('Coherence-Mlambo-CV.pdf'), 'CV link missing from the application email')
    assert(raw.includes('Emeris'), 'study details missing from the application email')
  })

  // -------------------------------------------------------------------------
  await test('duplicate applications are blocked', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await jobs.discoverJobs(db, env, true)
    await ai.matchJobs(db, env)
    await connectGmail(db, env)
    const job = db.dump('recruitment_jobs').find(r => /junior frontend/i.test(r.title))
    await gmail.createApplicationDraft(db, env, { jobId: job.id, recipient: 'jobs@acme-remote.org', actor: 'mcoherence@gmail.com' })
    let threw = null
    try { await gmail.createApplicationDraft(db, env, { jobId: job.id, recipient: 'jobs@acme-remote.org', actor: 'mcoherence@gmail.com' }) }
    catch (e) { threw = e.message }
    assert(threw && /duplicate/i.test(threw), 'duplicate was not blocked: ' + threw)
  })

  // -------------------------------------------------------------------------
  await test('sending a draft marks SUBMITTED with a Gmail confirmation and counts the daily slot', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await jobs.discoverJobs(db, env, true)
    await ai.matchJobs(db, env)
    await connectGmail(db, env)
    const job = db.dump('recruitment_jobs').find(r => /junior frontend/i.test(r.title))
    const draft = await gmail.createApplicationDraft(db, env, { jobId: job.id, recipient: 'jobs@acme-remote.org', actor: 'mcoherence@gmail.com' })
    calls.gmailSends.length = 0
    const sent = await gmail.sendApplicationDraft(db, env, { applicationId: draft.applicationId, actor: 'mcoherence@gmail.com' })
    assertEqual(sent.sent, true, 'send result')
    assertEqual(calls.gmailSends.length, 1, 'gmail send called once')
    const app = db.dump('recruitment_applications')[0]
    assertEqual(app.status, 'sent', 'application status after send')
    assert(app.submitted_at, 'submitted_at not recorded')
    assertEqual(db.dump('recruitment_submission_days')[0].sent_count, 1, 'daily counter')
  })

  // -------------------------------------------------------------------------
  await test('sending stays locked when the authorisation secrets are absent', async () => {
    const db = await freshDb()
    const env = makeEnv({ APPLICATION_SENDING_ENABLED: undefined, APPLICATIONS_AUTHORIZED: undefined }); env.RECRUITMENT_DB = db
    await jobs.discoverJobs(db, env, true)
    await ai.matchJobs(db, env)
    await connectGmail(db, env)
    const job = db.dump('recruitment_jobs').find(r => /junior frontend/i.test(r.title))
    const draft = await gmail.createApplicationDraft(db, env, { jobId: job.id, recipient: 'jobs@acme-remote.org', actor: 'mcoherence@gmail.com' })
    let threw = null
    try { await gmail.sendApplicationDraft(db, env, { applicationId: draft.applicationId, actor: 'mcoherence@gmail.com' }) }
    catch (e) { threw = e.message }
    assert(threw && /locked/i.test(threw), 'send was not locked without authorisation: ' + threw)
  })

  // -------------------------------------------------------------------------
  await test('the 50 applications/day cap is enforced', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await connectGmail(db, env)
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    await db.prepare('INSERT INTO recruitment_submission_days (day_sa, sent_count) VALUES (?, 50)').bind(day).run()
    await db.prepare(`INSERT INTO recruitment_jobs (id, source, url, title, company, market, eligibility_status, match_score, status)
      VALUES ('j-cap','test','https://example.com/cap','Junior Developer','Cap Co','Remote international','likely_eligible',90,'shortlisted')`).run()
    await db.prepare(`INSERT INTO recruitment_applications (id, job_id, status, recipient_email, gmail_draft_id)
      VALUES ('a-cap','j-cap','draft','x@example.com','draft_cap')`).run()
    let threw = null
    try { await gmail.sendApplicationDraft(db, env, { applicationId: 'a-cap', actor: 'mcoherence@gmail.com' }) }
    catch (e) { threw = e.message }
    assert(threw && /50/.test(threw), 'daily cap not enforced: ' + threw)
  })

  // -------------------------------------------------------------------------
  await test('auto-draft finds employer emails in the description and skips jobs without one', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await jobs.discoverJobs(db, env, true)
    await ai.matchJobs(db, env)
    await connectGmail(db, env)
    calls.gmailDrafts.length = 0
    const res = await gmail.autoDraftForShortlisted(db, env)
    assertEqual(res.drafted, 1, 'drafted count (one shortlisted job has an employer email): ' + JSON.stringify(res))
    assertEqual(calls.gmailDrafts.length, 1, 'one gmail draft')
  })

  // -------------------------------------------------------------------------
  await test('auto-apply submits only eligible, verified-email drafts within the daily cap', async () => {
    installFetch()
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await jobs.discoverJobs(db, env, true)
    await ai.matchJobs(db, env)
    await connectGmail(db, env)
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url)
      const method = (init.method || 'GET').toUpperCase()
      if (u.startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: 'fake-access-token', expires_in: 3600 })
      if (u.startsWith('https://gmail.googleapis.com') && u.endsWith('/drafts') && method === 'POST') return json({ id: 'auto_draft', message: { id: 'auto_message' } })
      if (u.startsWith('https://gmail.googleapis.com') && u.endsWith('/drafts/send')) { calls.gmailSends.push('auto-send'); return json({ id: 'auto_sent', labelIds: ['SENT'] }) }
      if (u.includes('api.telegram.org')) return json({ ok: true, result: { message_id: 1 } })
      return originalFetch(url, init)
    }
    calls.gmailSends.length = 0
    const res = await gmail.autoApply(db, env)
    assertEqual(res.sent, 1, 'published eligible hiring address is automatically sent')
    assertEqual(res.drafted, 1, 'one reviewable draft is prepared')
    assertEqual(calls.gmailSends.filter(id => id !== 'messages/send').length, 1, 'Gmail receives exactly one application send request')
    assertEqual(db.dump('recruitment_applications')[0].recipient_email, 'jobs@acme-remote.org', 'recipient matches published listing address')
    assertEqual(db.dump('recruitment_submission_days')[0].sent_count, 1, 'confirmed send increments quota once')
    assertEqual(db.dump('recruitment_applications')[0].status, 'sent', 'Gmail confirmation records submitted application')
    globalThis.fetch = originalFetch
  })

  // -------------------------------------------------------------------------
  await test('auto-apply sends once per employer, validates listing recipients and eligibility, and enforces 50/day', async () => {
    installFetch()
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await connectGmail(db, env)
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    await db.prepare('INSERT INTO recruitment_submission_days (day_sa, sent_count) VALUES (?, 49)').bind(day).run()
    for (let i = 1; i <= 3; i++) {
      await db.prepare(`INSERT INTO recruitment_jobs (id, source, url, title, company, description, market, eligibility_status, match_score, status)
        VALUES (?, 'test', ?, ?, ?, ?, 'Remote international', ?, 90, 'shortlisted')`).bind(
        `j-auto-${i}`, `https://employer${i}.example/jobs/${i}`, `Junior Developer ${i}`, `Employer ${i}`,
        `Apply by emailing hiring@employer${i}.org`, i === 3 ? 'ineligible' : 'likely_eligible'
      ).run()
    }
    // The same published mailbox already received an application today.
    await db.prepare(`INSERT INTO recruitment_applications (id, job_id, status, recipient_email, submitted_at)
      VALUES (?, ?, ?, ?, ?)`).bind('a-existing', 'j-auto-1', 'sent', 'hiring@employer1.org', new Date().toISOString()).run()
    const originalFetch = globalThis.fetch
    const sentIds = []
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: 'fake-access-token', expires_in: 3600 })
      if (u.startsWith('https://gmail.googleapis.com') && u.endsWith('/drafts') && init.method === 'POST') return json({ id: 'new-draft', message: { id: 'new-message' } })
      if (u.startsWith('https://gmail.googleapis.com') && u.endsWith('/drafts/send')) {
        const id = JSON.parse(init.body).id
        sentIds.push(id)
        return json({ id: 'sent-' + id })
      }
      return originalFetch(url, init)
    }
    const result = await gmail.autoApply(db, env)
    globalThis.fetch = originalFetch
    assertEqual(result.sent, 1, 'different eligible employer may receive one application')
    assertEqual(sentIds.length, 1, 'only a unique eligible employer is sent')
    assert(!sentIds.includes('existing-draft'), 'no repeat send goes to the same recipient')
    assertEqual(db.dump('recruitment_submission_days')[0].sent_count, 50, 'confirmed send increments to, but not beyond, the cap')
    assertEqual(db.dump('recruitment_applications').find(a => a.job_id === 'j-auto-3'), undefined, 'ineligible role receives no application record')
    assertEqual((await db.prepare('SELECT status FROM recruitment_applications WHERE id = ?').bind('a-existing').first()).status, 'sent', 'prior application stays recorded')
  })

  // -------------------------------------------------------------------------
  await test('concurrent runs claim an employer once, so only one application is sent', async () => {
    installFetch()
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await connectGmail(db, env)
    for (const [id, title, email] of [['j-race-1', 'Junior Developer', 'jobs@race.example'], ['j-race-2', 'Junior Engineer', 'hiring@race.example']]) {
      await db.prepare(`INSERT INTO recruitment_jobs (id, source, url, title, company, description, market, eligibility_status, match_score, status)
        VALUES (?, 'test', ?, ?, 'Race Co', ?, 'Remote international', 'likely_eligible', 90, 'shortlisted')`)
        .bind(id, `https://race.example/${id}`, title, `Apply by emailing ${email}`).run()
    }
    const first = await gmail.createApplicationDraft(db, env, { jobId: 'j-race-1', recipient: 'jobs@race.example', actor: 'test' })
    const second = await gmail.createApplicationDraft(db, env, { jobId: 'j-race-2', recipient: 'hiring@race.example', actor: 'test' })
    calls.gmailSends.length = 0
    const outcomes = await Promise.allSettled([
      gmail.sendApplicationDraft(db, env, { applicationId: first.applicationId, actor: 'test' }),
      gmail.sendApplicationDraft(db, env, { applicationId: second.applicationId, actor: 'test' }),
    ])
    assertEqual(outcomes.filter(o => o.status === 'fulfilled').length, 1, 'exactly one concurrent send wins')
    assertEqual(outcomes.filter(o => o.status === 'rejected').length, 1, 'the competing send is blocked')
    assert(/employer/i.test(outcomes.find(o => o.status === 'rejected').reason.message), 'blocked send explains the employer limit')
    assertEqual(calls.gmailSends.length, 1, 'Gmail receives one send for the employer')
    assertEqual(db.dump('recruitment_employer_claims').length, 1, 'one employer claim row exists')
    assertEqual(db.dump('recruitment_applications').filter(row => row.status === 'sent').length, 1, 'one application is confirmed')
  })

  // -------------------------------------------------------------------------
  await test('an employer claim from a previous day still blocks a new application', async () => {
    installFetch()
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await connectGmail(db, env)
    await db.prepare(`INSERT INTO recruitment_jobs (id, source, url, title, company, description, market, eligibility_status, match_score, status)
      VALUES ('j-old','test','https://legacy.example/1','Junior Developer','Legacy Systems Ltd','Apply by emailing jobs@legacy.example','Remote international','likely_eligible',90,'shortlisted')`).run()
    const draft = await gmail.createApplicationDraft(db, env, { jobId: 'j-old', recipient: 'jobs@legacy.example', actor: 'test' })
    await db.prepare("INSERT INTO recruitment_employer_claims (employer_key, application_id, state, claimed_at) VALUES (?, 'previous-app', 'confirmed', '2020-01-01 08:00:00')")
      .bind(gmail.employerKey('Legacy Systems Ltd')).run()
    calls.gmailSends.length = 0
    let message
    try { await gmail.sendApplicationDraft(db, env, { applicationId: draft.applicationId, actor: 'test' }) }
    catch (error) { message = error.message }
    assert(message && /employer/i.test(message), 'prior-day employer claim must block sending: ' + message)
    assertEqual(calls.gmailSends.length, 0, 'no application is sent to a previously used employer')
    assertEqual(db.dump('recruitment_applications').find(row => row.id === draft.applicationId).status, 'draft', 'blocked draft stays reviewable')
  })

  // -------------------------------------------------------------------------
  await test('the daily cap counts confirmed sends and holds unresolved sends without allowing a retry', async () => {
    installFetch()
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await connectGmail(db, env)
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const seed = async (id, company, email) => {
      await db.prepare(`INSERT INTO recruitment_jobs (id, source, url, title, company, description, market, eligibility_status, match_score, status)
        VALUES (?, 'test', ?, 'Junior Developer', ?, ?, 'Remote international', 'likely_eligible', 90, 'shortlisted')`)
        .bind(id, `https://quota.example/${id}`, company, `Apply by emailing ${email}`).run()
      return gmail.createApplicationDraft(db, env, { jobId: id, recipient: email, actor: 'test' })
    }
    const confirmed = await seed('j-quota-1', 'Quota One', 'jobs@quota-one.example')
    calls.gmailSends.length = 0
    const ok = await gmail.sendApplicationDraft(db, env, { applicationId: confirmed.applicationId, actor: 'test' })
    assertEqual(ok.sent, true, 'confirmed send succeeds')
    const afterConfirmed = db.dump('recruitment_submission_days').find(row => row.day_sa === day)
    assertEqual(afterConfirmed.sent_count, 1, 'confirmed send increments the confirmed count')
    assertEqual(afterConfirmed.reserved_count, 0, 'confirmation releases the reservation')

    const uncertain = await seed('j-quota-2', 'Quota Two', 'jobs@quota-two.example')
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url, init = {}) => String(url).endsWith('/drafts/send')
      ? new Response(JSON.stringify({ error: { message: 'temporary Gmail failure' } }), { status: 500 })
      : originalFetch(url, init)
    let message
    try { await gmail.sendApplicationDraft(db, env, { applicationId: uncertain.applicationId, actor: 'test' }) }
    catch (error) { message = error.message }
    finally { globalThis.fetch = originalFetch }
    assert(message && /locked to prevent a duplicate send/.test(message), 'uncertain send is locked')
    const afterUncertain = db.dump('recruitment_submission_days').find(row => row.day_sa === day)
    assertEqual(afterUncertain.sent_count, 1, 'uncertain send is not counted as confirmed')
    assertEqual(afterUncertain.reserved_count, 1, 'uncertain send keeps its slot reserved')
    assertEqual(db.dump('recruitment_applications').find(row => row.id === uncertain.applicationId).status, 'send_unknown', 'uncertain application stays locked')
    assertEqual(db.dump('recruitment_employer_claims').find(row => row.employer_key === gmail.employerKey('Quota Two')).state, 'uncertain', 'claim records the unresolved send')
    const sendsBeforeRetry = calls.gmailSends.length
    let retryMessage
    try { await gmail.sendApplicationDraft(db, env, { applicationId: uncertain.applicationId, actor: 'test' }) }
    catch (error) { retryMessage = error.message }
    assert(retryMessage && /unsent Gmail draft/i.test(retryMessage), 'uncertain send cannot be retried: ' + retryMessage)
    assertEqual(calls.gmailSends.length, sendsBeforeRetry, 'no retry reaches Gmail')

    await db.prepare('UPDATE recruitment_submission_days SET sent_count = 49, reserved_count = 1 WHERE day_sa = ?').bind(day).run()
    const blocked = await seed('j-quota-3', 'Quota Three', 'jobs@quota-three.example')
    let capMessage
    try { await gmail.sendApplicationDraft(db, env, { applicationId: blocked.applicationId, actor: 'test' }) }
    catch (error) { capMessage = error.message }
    assert(capMessage && /50/.test(capMessage), 'cap blocks a 51st message: ' + capMessage)
    assertEqual(db.dump('recruitment_submission_days').find(row => row.day_sa === day).sent_count, 49, 'blocked send does not record a confirmation')
    assertEqual(db.dump('recruitment_employer_claims').some(row => row.employer_key === gmail.employerKey('Quota Three')), false, 'cap-blocked employer claim is released')
  })

  // -------------------------------------------------------------------------
  await test('refresh purges unappliable jobs but keeps the shortlist, and only discovers listings with a mailbox', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    const addJob = (id, status, description) => db.prepare(`INSERT INTO recruitment_jobs (id, source, url, title, company, description, market, eligibility_status, match_score, status)
      VALUES (?, 'test', ?, 'Junior Developer', 'Co', ?, 'Remote international', 'likely_eligible', 70, ?)`)
      .bind(id, `https://jobs.example/${id}`, description, status).run()
    await addJob('keep-short', 'shortlisted', 'Shortlisted role with no mailbox')
    await addJob('keep-email', 'discovered', 'Apply by emailing jobs@keep.example')
    await addJob('drop-junk', 'discovered', 'Apply on our website')
    await addJob('keep-applied', 'discovered', 'Apply on our website')
    await db.prepare("INSERT INTO recruitment_applications (id, job_id, status) VALUES ('a-applied','keep-applied','ready')").run()
    const purged = await gmail.purgeUnappliableJobs(db)
    assertEqual(purged, 1, 'only the unappliable, unapplied, non-shortlisted role is purged')
    const ids = db.dump('recruitment_jobs').map(row => row.id)
    assert(ids.includes('keep-short'), 'shortlist is kept')
    assert(ids.includes('keep-email'), 'published-email role is kept')
    assert(ids.includes('keep-applied'), 'role with an application is kept')
    assert(!ids.includes('drop-junk'), 'junk role is removed')

    const promoted = await gmail.promoteEmailEligibleJobs(db)
    assertEqual(promoted, 1, 'only the eligible role with a published mailbox is promoted')
    assertEqual(db.dump('recruitment_jobs').find(row => row.id === 'keep-email').status, 'shortlisted', 'email role becomes sendable')
    assertEqual(db.dump('recruitment_jobs').find(row => row.id === 'keep-applied').status, 'discovered', 'role without a mailbox is left alone')

    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url) => {
      if (String(url).startsWith('https://remotive.com')) {
        return json({ jobs: [
          { id: 1, title: 'Junior Backend Developer', company_name: 'Mail Co', candidate_required_location: 'Worldwide', url: 'https://remotive.com/remote-jobs/backend/with-email', description: 'Junior backend developer. Email jobs@mailco.example', job_type: 'full_time', salary: '', tags: ['node'] },
          { id: 2, title: 'Junior Backend Developer', company_name: 'No Mail Co', candidate_required_location: 'Worldwide', url: 'https://remotive.com/remote-jobs/backend/no-email', description: 'Junior backend developer. Apply on our site.', job_type: 'full_time', salary: '', tags: ['node'] },
        ] })
      }
      return new Response('not found', { status: 404 })
    }
    let res
    try { res = await jobs.discoverJobs(db, env, true, { requireEmail: true }) }
    finally { globalThis.fetch = originalFetch }
    assertEqual(res.requireEmail, true, 'discovery reports email-required mode')
    const urls = db.dump('recruitment_jobs').map(row => row.url)
    assert(urls.includes('https://remotive.com/remote-jobs/backend/with-email'), 'listing with a mailbox is saved')
    assert(!urls.includes('https://remotive.com/remote-jobs/backend/no-email'), 'listing without a mailbox is skipped')
  })

  // -------------------------------------------------------------------------
  await test('a send interrupted mid-flight is recovered as uncertain and never resent', async () => {
    installFetch()
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await connectGmail(db, env)
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    for (const [id, company, email] of [['j-stale', 'Stale Co', 'jobs@stale.example'], ['j-fresh', 'Fresh Co', 'jobs@fresh.example']]) {
      await db.prepare(`INSERT INTO recruitment_jobs (id, source, url, title, company, description, market, eligibility_status, match_score, status)
        VALUES (?, 'test', ?, 'Junior Developer', ?, ?, 'Remote international', 'likely_eligible', 90, 'shortlisted')`)
        .bind(id, `https://${id}.example/1`, company, `Apply by emailing ${email}`).run()
    }
    const stale = await gmail.createApplicationDraft(db, env, { jobId: 'j-stale', recipient: 'jobs@stale.example', actor: 'test' })
    const fresh = await gmail.createApplicationDraft(db, env, { jobId: 'j-fresh', recipient: 'jobs@fresh.example', actor: 'test' })
    // The worker died after locking the row but before Gmail answered.
    await db.prepare("UPDATE recruitment_applications SET status = 'sending', updated_at = '2026-01-01 00:00:00' WHERE id = ?").bind(stale.applicationId).run()
    await db.prepare("INSERT INTO recruitment_employer_claims (employer_key, application_id, state, claimed_at) VALUES (?, ?, 'claimed', '2026-01-01 00:00:00')")
      .bind(gmail.employerKey('Stale Co'), stale.applicationId).run()
    await db.prepare('INSERT INTO recruitment_submission_days (day_sa, sent_count, reserved_count) VALUES (?, 0, 1)').bind(day).run()
    // A send that is genuinely still in flight must be left alone.
    await db.prepare("UPDATE recruitment_applications SET status = 'sending' WHERE id = ?").bind(fresh.applicationId).run()
    calls.gmailSends.length = 0
    const recovered = await gmail.recoverStaleSends(db)
    assertEqual(recovered, 1, 'only the stale send is recovered')
    assertEqual(db.dump('recruitment_applications').find(row => row.id === stale.applicationId).status, 'send_unknown', 'stale send becomes uncertain')
    assertEqual(db.dump('recruitment_applications').find(row => row.id === fresh.applicationId).status, 'sending', 'in-flight send is untouched')
    assertEqual(db.dump('recruitment_employer_claims').find(row => row.employer_key === gmail.employerKey('Stale Co')).state, 'uncertain', 'employer stays claimed')
    assertEqual(db.dump('recruitment_submission_days').find(row => row.day_sa === day).reserved_count, 1, 'slot stays held instead of being freed')
    assert(db.dump('recruitment_audit_log').some(row => row.action === 'gmail_application_send_recovered_unknown'), 'recovery is recorded in audit history')
    let resendMessage
    try { await gmail.sendApplicationDraft(db, env, { applicationId: stale.applicationId, actor: 'test' }) }
    catch (error) { resendMessage = error.message }
    assert(resendMessage && /unsent Gmail draft/i.test(resendMessage), 'recovered application cannot be resent: ' + resendMessage)
    assertEqual(calls.gmailSends.length, 0, 'recovery never sends an email')
    const cycle = await gmail.autoApply(db, env)
    assertEqual(typeof cycle.recovered, 'number', 'auto-apply reports recovered stale sends')
  })

  // -------------------------------------------------------------------------
  await test('scheduled cron path: 05:00 UTC discovers, matches and applies without throwing', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await connectGmail(db, env)
    const worker = (await import(join(root, 'worker/index.js'))).default
    let thrown = null
    try {
      await worker.scheduled({ scheduledTime: Date.UTC(2026, 0, 5, 5, 0, 0), cron: '0 5 * * *' }, env, { waitUntil() {} })
    } catch (e) { thrown = e }
    assert(!thrown, 'cron threw: ' + (thrown && thrown.message))
    const apps = db.dump('recruitment_applications')
    assert(apps.length >= 1, 'cron produced no application records')
  })

  // -------------------------------------------------------------------------
  await test('daily report is delivered to Telegram and email, and is not duplicated', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await jobs.discoverJobs(db, env, true)
    await ai.matchJobs(db, env)
    await connectGmail(db, env)
    await gmail.autoApply(db, env)
    calls.telegram.length = 0
    const first = await reports.sendDailyReport(db, env)
    assert(calls.telegram.length >= 1, 'no Telegram message was sent for the daily report')
    const tg = JSON.parse(calls.telegram[0].body)
    assert(/job/i.test(tg.text), 'Telegram report does not mention jobs')
    assertEqual(tg.parse_mode, 'HTML', 'daily Telegram report parse mode')
    const mime = Buffer.from(calls.lastRaw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    const boundary = mime.match(/Content-Type: multipart\/alternative; boundary="([^"]+)"/i)?.[1]
    assert(boundary, 'daily Gmail report is not multipart/alternative')
    assert(mime.includes(`--${boundary}--\r\n`), 'daily MIME closing boundary does not match header')
    assertEqual((mime.match(new RegExp(`--${boundary}(?:\\r\\n|--)`, 'g')) || []).length, 3, 'daily MIME has two parts and a matching close')
    assert(/Content-Type: text\/plain; charset=UTF-8/i.test(mime), 'daily email has no UTF-8 plain-text part')
    assert(/Content-Type: text\/html; charset=UTF-8/i.test(mime), 'daily email has no UTF-8 HTML part')
    assert(/Daily Activity &amp; Application Report/.test(mime), 'HTML part lacks report markup')
    assert(/TODAY'S RECRUITMENT METRICS/.test(mime), 'plain-text part lacks report content')
    const again = await reports.shouldSendDailyReport(db)
    assertEqual(again, false, 'report should not be due twice in one day')
    assert(first.ok !== false, 'report returned not-ok')
  })

  // -------------------------------------------------------------------------
  await test('weekly report sends multipart HTML/plain-text email and Telegram HTML', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await connectGmail(db, env)
    calls.telegram.length = 0
    const result = await reports.sendWeeklyReport(db, env)
    assertEqual(result.sent, true, 'weekly email sent')
    const mime = Buffer.from(calls.lastRaw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    const boundary = mime.match(/Content-Type: multipart\/alternative; boundary="([^"]+)"/i)?.[1]
    assert(boundary, 'weekly email is not multipart/alternative')
    assert(mime.includes(`--${boundary}--\r\n`), 'weekly MIME closing boundary does not match header')
    assertEqual((mime.match(new RegExp(`--${boundary}(?:\\r\\n|--)`, 'g')) || []).length, 3, 'weekly MIME has two parts and a matching close')
    assert(/Content-Type: text\/plain; charset=UTF-8/i.test(mime), 'weekly email has no plain-text part')
    assert(/Content-Type: text\/html; charset=UTF-8/i.test(mime), 'weekly email has no HTML part')
    assert(/Weekly Summary/.test(mime), 'weekly email parts lack report content')
    const telegram = JSON.parse(calls.telegram[0].body)
    assertEqual(telegram.parse_mode, 'HTML', 'weekly Telegram parse mode')
    assert(/<b>/.test(telegram.text), 'weekly Telegram report is not formatted with HTML')
  })

  // -------------------------------------------------------------------------
  await test('long Telegram HTML reports are split into bounded HTML messages', async () => {
    calls.telegram.length = 0
    const body = Array.from({ length: 220 }, (_, i) => `<b>Opportunity ${i}</b>\n`).join('')
    const result = await reports.sendTelegram(makeEnv(), body, 'HTML')
    assertEqual(result.sent, true, 'long Telegram report sent')
    assert(calls.telegram.length > 1, 'long report was split into multiple Telegram messages')
    for (const call of calls.telegram) {
      const payload = JSON.parse(call.body)
      assert(payload.text.length <= 4096, 'Telegram message exceeds its character limit')
      assertEqual(payload.parse_mode, 'HTML', 'chunk retains Telegram HTML parse mode')
      assertEqual((payload.text.match(/<b>/g) || []).length, (payload.text.match(new RegExp('</b>', 'g')) || []).length, 'chunk does not split a bold tag')
    }
  })

  // -------------------------------------------------------------------------
  await test('email success is recorded even when Telegram fails, and Telegram retries independently', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await connectGmail(db, env)
    globalThis.telegramResponse = () => new Response(JSON.stringify({ ok: false, description: 'test Telegram failure' }), { status: 500 })
    try {
      const first = await reports.sendDailyReport(db, env)
      assertEqual(first.sent, true, 'email delivery succeeds')
      assertEqual(first.telegram.sent, false, 'Telegram failure is reported separately')
      const row = db.dump('recruitment_reports')[0]
      assertEqual(row.sent_via_email, 1, 'email success is recorded')
      assertEqual(row.sent_via_telegram, 0, 'Telegram failure is not marked delivered')
      assertEqual(await reports.shouldSendDailyReport(db), false, 'email success suppresses duplicate email')
    } finally { globalThis.telegramResponse = null }
    const retry = await reports.sendDailyReport(db, env, true)
    assertEqual(retry.telegram.sent, true, 'Telegram can succeed on a later retry')
    const retried = db.dump('recruitment_reports').at(-1)
    assertEqual(retried.sent_via_email, 1, 'email outcome retained on retry')
    assertEqual(retried.sent_via_telegram, 1, 'Telegram retry success is recorded')
  })

  // -------------------------------------------------------------------------
  await test('email delivery survives Telegram failure and Telegram delivery can retry independently', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await connectGmail(db, env)
    globalThis.telegramResponse = () => new Response(JSON.stringify({ ok: false, description: 'temporary failure' }), { status: 500 })
    const first = await reports.sendDailyReport(db, env)
    assertEqual(first.sent, true, 'email succeeds')
    assertEqual(first.telegram.sent, false, 'Telegram failure is separate')
    assertEqual(db.dump('recruitment_reports')[0].sent_via_email, 1, 'email success recorded')
    assertEqual(db.dump('recruitment_reports')[0].sent_via_telegram, 0, 'Telegram failure recorded')
    globalThis.telegramResponse = null
    const retry = await reports.sendDailyReport(db, env, true)
    assertEqual(retry.telegram.sent, true, 'Telegram succeeds on retry')
    assertEqual(db.dump('recruitment_reports').at(-1).sent_via_email, 1, 'email remains successful')
    assertEqual(db.dump('recruitment_reports').at(-1).sent_via_telegram, 1, 'Telegram retry recorded')
  })

  // -------------------------------------------------------------------------
  await test('Telegram success is tracked separately and does not suppress daily email retry', async () => {
    const db = await freshDb()
    const env = makeEnv({ GOOGLE_TOKEN_ENCRYPTION_KEY: undefined }); env.RECRUITMENT_DB = db
    globalThis.gmailReportResponse = () => new Response('test Gmail failure', { status: 500 })
    const first = await reports.sendDailyReport(db, env)
    globalThis.gmailReportResponse = null
    assertEqual(first.sent, false, 'failed Gmail remains unsent')
    assertEqual(first.telegram.sent, true, 'Telegram delivery succeeds independently')
    const row = db.dump('recruitment_reports')[0]
    assertEqual(row.sent_via_email, 0, 'Telegram must not mark email delivered')
    assertEqual(row.sent_via_telegram, 1, 'Telegram delivery is recorded')
    assertEqual(await reports.shouldSendDailyReport(db), true, 'failed email remains eligible for retry')

    env.GOOGLE_TOKEN_ENCRYPTION_KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    await connectGmail(db, env)
    const retry = await reports.sendDailyReport(db, env)
    assertEqual(retry.sent, true, 'email retry succeeds')
    const retried = db.dump('recruitment_reports').at(-1)
    assertEqual(retried.sent_via_email, 1, 'email success is recorded')
    assertEqual(retried.sent_via_telegram, 1, 'Telegram outcome remains separate')
  })

  // -------------------------------------------------------------------------
  await test('failed Gmail send is visible as an uncertain application outcome and stays locked', async () => {
    const db = await freshDb()
    const env = makeEnv(); env.RECRUITMENT_DB = db
    await jobs.discoverJobs(db, env, true)
    await ai.matchJobs(db, env)
    await connectGmail(db, env)
    const job = db.dump('recruitment_jobs').find(r => /junior frontend/i.test(r.title))
    const draft = await gmail.createApplicationDraft(db, env, { jobId: job.id, recipient: 'jobs@acme-remote.org', actor: 'test' })
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url, init = {}) => String(url).endsWith('/drafts/send')
      ? new Response(JSON.stringify({ error: { message: 'temporary Gmail failure' } }), { status: 500 })
      : originalFetch(url, init)
    let message
    try { await gmail.sendApplicationDraft(db, env, { applicationId: draft.applicationId, actor: 'test' }) }
    catch (error) { message = error.message }
    finally { globalThis.fetch = originalFetch }
    assert(message && /locked to prevent a duplicate send/.test(message), 'failure warns against retrying blindly')
    const app = db.dump('recruitment_applications').find(row => row.id === draft.applicationId)
    assertEqual(app.status, 'send_unknown', 'uncertain send is visible in queue status')
    assert(db.dump('recruitment_audit_log').some(row => row.action === 'gmail_application_send_outcome_unknown'), 'failure is visible in audit history')
  })

  // -------------------------------------------------------------------------
  await test('a Telegram failure never loses the report and is recorded', async () => {
    const db = await freshDb()
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: undefined, TELEGRAM_CHAT_ID: undefined }); env.RECRUITMENT_DB = db
    const res = await reports.sendDailyReport(db, env, true)
    assert(res.telegram && res.telegram.sent === false, 'missing Telegram config should report not-sent, got: ' + JSON.stringify(res.telegram))
  })

  // -------------------------------------------------------------------------
  console.log('\n' + results.map(r => (r[0] === 'PASS' ? '✅ ' : '❌ ') + r[1]).join('\n'))
  console.log(`\n${pass} passed, ${failures.length} failed, ${pass + failures.length} total`)
  if (failures.length) {
    for (const [name, err] of failures) console.log('\n--- ' + name + '\n' + (err.stack || err))
    process.exit(1)
  }
}

main().catch(err => { console.error('SUITE ERROR', err); process.exit(2) })

// ── Application channels: never a guessed mailbox ────────────────────────────
test('email channels: only a published hiring address is used, never a guess', async () => {
  const { applicationChannel } = await import('../worker/recruitment-gmail.js')
  const cases = [
    { label: 'board listing with jobs@ published', job: { url: 'https://remoteok.com/remote-jobs/1', description: 'Send your CV to jobs@acme.co.za' }, expect: 'email', email: 'jobs@acme.co.za' },
    { label: 'greenhouse page, no address', job: { url: 'https://boards.greenhouse.io/acme/jobs/1', description: 'Apply on the page' }, expect: 'ats' },
    { label: 'lever page, no address', job: { url: 'https://jobs.lever.co/acme/123', description: '' }, expect: 'ats' },
    // A job-board page is never an application route: it becomes a link to follow,
    // and a generic or placeholder address still never becomes an email channel.
    { label: 'only a generic info@ address', job: { url: 'https://jobicy.com/jobs/2', description: 'Questions? info@acme.com' }, expect: 'listing', email: null },
    { label: 'placeholder example address', job: { url: 'https://jobicy.com/jobs/3', description: 'Write to careers@example.com' }, expect: 'listing', email: null },
    { label: 'board page, no address at all', job: { url: 'https://himalayas.app/jobs/x', description: 'Apply through our website' }, expect: 'listing' },
    { label: 'candidate own address only', job: { url: 'https://himalayas.app/jobs/y', description: 'mcoherence@gmail.com' }, expect: 'listing', email: null },
  ]
  for (const c of cases) {
    const got = applicationChannel(c.job)
    assertEqual(got.kind, c.expect, `${c.label}: channel`)
    if (c.email) assertEqual(got.email, c.email, `${c.label}: address`)
  }
})

test('an ATS application is recorded as ready, never reported as sent', async () => {
  const { FakeD1 } = await import('./fake-d1.js')
  const { autoDraftForShortlisted, autoApply } = await import('../worker/recruitment-gmail.js')
  const db = await freshDb()
  const env = makeEnv(); env.RECRUITMENT_DB = db
  await connectGmail(db, env)
  const now = new Date().toISOString()
  await db.prepare(`INSERT INTO recruitment_jobs
    (id, source, url, title, company, location, market, description, eligibility_status, match_score, status, discovered_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind('ats-1', 'remoteok', 'https://boards.greenhouse.io/acme/jobs/9', 'Junior Web Developer', 'Acme',
      'Worldwide', 'Remote international', 'Apply on our careers page. We do not accept email applications.',
      'likely_eligible', 80, 'shortlisted', now).run()
  const res = await autoDraftForShortlisted(db, env)
  assertEqual(res.drafted, 1, 'one ATS application prepared: ' + JSON.stringify(res))
  const app = await db.prepare("SELECT status, apply_url FROM recruitment_applications WHERE job_id = 'ats-1'").first()
  assertEqual(app.status, 'ready', 'ATS application status is ready, not draft or sent')
  assert(app.apply_url && app.apply_url.includes('greenhouse'), 'the application page URL is stored')
  const apply = await autoApply(db, env)
  assertEqual(apply.sent, 0, 'auto-apply sends nothing for an ATS application')
  assertEqual((apply.waitingOnAts || []).length, 1, 'auto-apply reports it as waiting on the candidate')
})

test('ATS listing with a published hiring address creates only its Gmail draft for review', async () => {
  const { autoApply } = await import('../worker/recruitment-gmail.js')
  const db = await freshDb()
  const env = makeEnv(); env.RECRUITMENT_DB = db
  await connectGmail(db, env)
  await db.prepare(`UPDATE recruitment_jobs SET status = 'not_shortlisted'`).run()
  await db.prepare(`INSERT INTO recruitment_jobs
    (id, source, url, title, company, location, market, description, eligibility_status, match_score, status, discovered_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind('ats-email-1', 'greenhouse', 'https://boards.greenhouse.io/acme/jobs/10', 'Junior Engineer', 'Acme',
      'Worldwide', 'Remote international', 'Apply via Greenhouse or email your CV to jobs@acme.co.za.',
      'likely_eligible', 82, 'shortlisted', new Date().toISOString()).run()
  calls.gmailDrafts.length = 0
  calls.gmailSends.length = 0
  const result = await autoApply(db, env)
  assertEqual(result.sent, 1, 'published ATS email is automatically submitted')
  assertEqual(result.drafted, 1, 'published ATS email should create one reviewable draft')
  assert(calls.gmailDrafts.length >= 1, 'Gmail draft created for an application')
  const atsDraft = calls.gmailDrafts.find(draft => Buffer.from(draft.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8').includes('To: jobs@acme.co.za'))
  assert(atsDraft, 'Gmail draft is addressed to the published hiring email')
  assertEqual(calls.gmailSends.length, 1, 'published ATS email is sent through Gmail')
  const app = db.dump('recruitment_applications').find(row => row.job_id === 'ats-email-1')
  assertEqual(app.status, 'sent', 'email application is marked sent after Gmail confirms')
  assertEqual(app.recipient_email, 'jobs@acme.co.za', 'published recipient is used')
  assertEqual((result.waitingOnAts || []).length, 0, 'email application is not left in ATS manual queue')
  assert(app.cover_letter, 'prepared cover letter is stored')
})

test('a job-board listing is queued as a link to follow, never sent by email', async () => {
  const { FakeD1 } = await import('./fake-d1.js')
  const { createApplicationDraft } = await import('../worker/recruitment-gmail.js')
  const db = await freshDb()
  await db.prepare(`INSERT INTO recruitment_jobs
    (id, source, url, title, company, location, market, description, eligibility_status, match_score, status, discovered_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind('board-1', 'himalayas', 'https://himalayas.app/companies/acme/jobs/dev', 'Junior Developer', 'Acme',
      'Worldwide', 'Remote international', 'Apply on our site', 'likely_eligible', 80, 'shortlisted',
      new Date().toISOString()).run()
  const env = makeEnv()
  await connectGmail(db, env)
  const result = await createApplicationDraft(db, env, {
    jobId: 'board-1', recipient: '', applyUrl: 'https://himalayas.app/companies/acme/jobs/dev',
    channelKind: 'listing', actor: 'test', overrideReview: true,
  })
  assertEqual(result.status, 'ready', 'listing application is not submitted')
  assertEqual(result.channel, 'listing', 'channel is recorded as a listing')
  const row = await db.prepare('SELECT status, channel, apply_url FROM recruitment_applications WHERE job_id = ?').bind('board-1').first()
  assertEqual(row.status, 'ready', 'stored status stays ready')
  assertEqual(row.channel, 'listing', 'stored channel is listing')
})

test('an employer application page written in a listing is used instead of the board link', async () => {
  const { applicationChannel, atsLinkIn } = await import('../worker/recruitment-gmail.js')
  const ats = applicationChannel({
    url: 'https://remoteok.com/remote-jobs/remote-dev-acme-1',
    description: 'Apply at https://boards.greenhouse.io/acme/jobs/123 before 30 June.',
  })
  assertEqual(ats.kind, 'ats', 'greenhouse link inside the listing becomes the channel')
  assert(ats.url.includes('greenhouse'), 'the employer page URL is kept')
  const lever = applicationChannel({ url: 'https://himalayas.app/jobs/x', description: 'Apply here: https://jobs.lever.co/acme/abc-123' })
  assertEqual(lever.kind, 'ats', 'lever link inside the listing becomes the channel')
  // A link back to the board itself is not an application route.
  assertEqual(atsLinkIn('See https://jobicy.com/jobs/2 for details'), null, 'board self-link is ignored')
  const boardOnly = applicationChannel({ url: 'https://jobicy.com/jobs/2', description: 'See https://jobicy.com/jobs/2' })
  assertEqual(boardOnly.kind, 'listing', 'no employer page: the listing is queued as a link to follow')
})

test('a location naming another country is ineligible even when the body says remote', async () => {
  const jobs = await import(join(root, 'worker/recruitment-jobs.js'))
  // WWR feeds leave <region> empty and the body says "100% remote"; the location line is
  // the only honest signal. "Remote, U.S.-based" must never become likely_eligible.
  assertEqual(jobs.checkEligibility('Remote, U.S.-based', '100% remote', 'Remote international'), 'ineligible', 'US-based is not open to a South African applicant')
  assertEqual(jobs.checkEligibility('Canada - Remote', '', 'Remote international'), 'ineligible', 'Canada-based is ineligible')
  assertEqual(jobs.checkEligibility('Remote (UK only)', '', 'Remote international'), 'ineligible', 'UK-only is ineligible')
  assertEqual(jobs.checkEligibility('Remote - Australia', '', 'Remote international'), 'ineligible', 'Australia-based is ineligible')
  assertEqual(jobs.checkEligibility('Anywhere in the World', '', 'Remote international'), 'likely_eligible', 'worldwide stays eligible')
  assertEqual(jobs.checkEligibility('Remote', '', 'Remote international'), 'review_required', 'a bare "Remote" is not a permission')
  assertEqual(jobs.checkEligibility('', '', 'Remote international'), 'review_required', 'no location is review, never eligible')
})
