const TERMS = ['developer', 'IT support']
const COUNTRIES = [
  { code: 'za', market: 'South Africa' },
  { code: 'gb', market: 'United Kingdom & Europe' },
  { code: 'us', market: 'United States' },
  { code: 'de', market: 'United Kingdom & Europe' },
  { code: 'fr', market: 'United Kingdom & Europe' },
  { code: 'nl', market: 'United Kingdom & Europe' },
]
const SKILLS = [
  'javascript', 'typescript', 'react', 'react native', 'html', 'css', 'php',
  'mysql', 'kotlin', 'android', 'git', 'github', 'expo', 'mobile app',
  'web development', 'ui/ux', 'cloudflare', 'api', 'support desk', 'technical support',
]
const safeText = (value, max = 12000) => typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''
const safeUrl = (value) => {
  try { const url = new URL(value); if (url.protocol === 'https:') return url.toString(); if (url.protocol === 'http:' && url.hostname.split('.').includes('adzuna')) { url.protocol = 'https:'; return url.toString() } return '' } catch { return '' }
}
function scoreJob(job) {
  const text = (job.title + ' ' + job.description + ' ' + (job.tags || []).join(' ')).toLowerCase()
  const matched = SKILLS.filter(skill => text.includes(skill))
  const title = job.title.toLowerCase()
  let score = Math.min(70, matched.length * 12)
  if (/junior|graduate|entry.level|intern|associate/i.test(title)) score += 15
  if (/senior|lead|principal|manager|director/i.test(title)) score -= 35
  if (/developer|engineer|programmer|technical support|help.?desk/i.test(title)) score += 15
  if (/visa sponsorship|relocation support/i.test(text)) score += 5
  return { score: Math.max(0, Math.min(100, score)), matched }
}
async function saveJob(db, job) {
  const url = safeUrl(job.url)
  if (!url || !job.title || !job.company) return false
  const id = crypto.randomUUID()
  const { score } = scoreJob(job)
  const result = await db.prepare(`INSERT OR IGNORE INTO recruitment_jobs
    (id, source, source_job_id, url, title, company, location, market, description, employment_type, salary_text, eligibility_status, match_score, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, job.source, String(job.sourceId || ''), url, safeText(job.title, 240), safeText(job.company, 180),
      safeText(job.location, 240), job.market, safeText(job.description, 10000), safeText(job.type, 100),
      safeText(job.salary, 120), 'unknown', score, score >= 60 ? 'shortlisted' : 'discovered').run()
  return (result.meta?.changes || 0) > 0
}
async function fetchAdzuna(country, term, env) {
  const params = new URLSearchParams({
    app_id: env.ADZUNA_APP_ID, app_key: env.ADZUNA_APP_KEY,
    results_per_page: '20', what: term, 'content-type': 'application/json',
    max_days_old: '14', sort_by: 'date',
  })
  const response = await fetch(`https://api.adzuna.com/v1/api/jobs/${country.code}/search/1?${params}`, {
    headers: { accept: 'application/json' }, signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw new Error(`Adzuna ${country.code} returned HTTP ${response.status}`)
  const data = await response.json()
  return (data.results || []).map(item => ({
    source: 'adzuna-' + country.code, sourceId: item.id, url: item.redirect_url, title: item.title,
    company: item.company?.display_name || 'Undisclosed employer',
    location: item.location?.display_name || country.market, market: country.market,
    description: item.description, type: [item.contract_time, item.contract_type].filter(Boolean).join(' · '),
    salary: item.salary_min || item.salary_max ? [item.salary_min, item.salary_max].filter(Boolean).join('–') : '',
  }))
}
async function fetchRemotive() {
  const response = await fetch('https://remotive.com/api/remote-jobs?limit=100', {
    headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`Remotive returned HTTP ${response.status}`)
  const data = await response.json()
  return (data.jobs || []).map(item => ({
    source: 'remotive', sourceId: item.id, url: item.url, title: item.title,
    company: item.company_name || 'Undisclosed employer',
    location: item.candidate_required_location || 'Remote', market: 'Remote international',
    description: item.description, type: item.job_type || '',
    salary: item.salary || '', tags: item.tags || [],
  }))
}
export async function discoverJobs(db, env) {
  const today = new Date().toISOString().slice(0, 10)
  const previous = await db.prepare("SELECT id FROM recruitment_source_runs WHERE run_date = ? AND status = 'completed' LIMIT 1").bind(today).first()
  if (previous) return { limited: true, inserted: 0, message: 'Discovery has already run today. Try again tomorrow.' }

  const runId = crypto.randomUUID()
  try {
    await db.prepare("INSERT INTO recruitment_source_runs (id, run_date, status) VALUES (?, ?, 'running')").bind(runId, today).run()
  } catch {
    return { limited: true, inserted: 0, message: 'A discovery run is already in progress or has completed today.' }
  }
  let inserted = 0, checked = 0
  const errors = []
  try {
    if (env.ADZUNA_APP_ID && env.ADZUNA_APP_KEY) {
      for (const country of COUNTRIES) {
        for (const term of TERMS) {
          try {
            const jobs = await fetchAdzuna(country, term, env)
            checked += jobs.length
            for (const job of jobs) if (await saveJob(db, job)) inserted++
          } catch (error) { errors.push(String(error.message || error)) }
        }
      }
    } else errors.push('Adzuna credentials missing; add ADZUNA_APP_ID and ADZUNA_APP_KEY as Worker secrets.')

    try {
      const remotiveJobs = await fetchRemotive()
      checked += remotiveJobs.length
      for (const job of remotiveJobs) if (await saveJob(db, job)) inserted++
    } catch (error) { errors.push(String(error.message || error)) }

    await db.prepare("UPDATE recruitment_source_runs SET status = 'completed', checked_count = ?, inserted_count = ?, details = ?, completed_at = datetime('now') WHERE id = ?")
      .bind(checked, inserted, JSON.stringify(errors), runId).run()
    return { limited: false, inserted, checked, errors }
  } catch (error) {
    await db.prepare("UPDATE recruitment_source_runs SET status = 'failed', details = ?, completed_at = datetime('now') WHERE id = ?")
      .bind(String(error.message || error), runId).run()
    throw error
  }
}
export async function listJobs(db, url) {
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 30))
  const status = safeText(url.searchParams.get('status') || '', 30)
  const rows = status
    ? await db.prepare('SELECT id, source, url, title, company, location, market, employment_type, salary_text, match_score, status, eligibility_status, discovered_at FROM recruitment_jobs WHERE status = ? ORDER BY match_score DESC, discovered_at DESC LIMIT ?').bind(status, limit).all()
    : await db.prepare('SELECT id, source, url, title, company, location, market, employment_type, salary_text, match_score, status, eligibility_status, discovered_at FROM recruitment_jobs ORDER BY match_score DESC, discovered_at DESC LIMIT ?').bind(limit).all()
  return rows.results || []
}
