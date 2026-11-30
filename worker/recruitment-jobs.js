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
  'frontend', 'fullstack', 'full-stack', 'junior', 'entry level', 'graduate',
  'node', 'nodejs', 'rest', 'json', 'firebase', 'flutter',
]

const AGENT_UA = 'Mozilla/5.0 (compatible; CoherenceRecruitmentAgent/1.0; +https://coherence-mlambo.st10448252.workers.dev)'
const FETCH_HEADERS = { 'User-Agent': AGENT_UA, 'Accept': 'application/json' }

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const safeText = (value, max = 12000) =>
  typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''

const safeUrl = (value) => {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:') return url.toString()
    if (url.protocol === 'http:' && url.hostname.split('.').includes('adzuna')) {
      url.protocol = 'https:'
      return url.toString()
    }
    return ''
  } catch { return '' }
}

function checkEligibility(location, description, market) {
  const text = ((location || '') + ' ' + (description || '')).toLowerCase()
  if (/south africa|worldwide|anywhere|global|emea|africa|remote.worldwide|open to all/i.test(text)) return 'likely_eligible'
  if (/usa only|us only|united states only|american citizen|must reside in|must be located in|authorized to work in the (us|uk|eu)/i.test(text)) return 'ineligible'
  if (market === 'Remote international') return 'review_required'
  return 'unknown'
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

const FISHY_OR_NON_DEV = /coach|virtual assistant|data entry|transcription|tutor|survey|crypto|erc-20|token|trading|forex|web3|blockchain|gambling|casino|betting|game client qa|annotation|content moderator|sales executive|account executive|monetization|marketing manager/i

const SENIOR_ROLES = /senior|sr\.|lead|principal|staff|director|head of|vp |vice president|chief|architect|manager|exec/i

const TECH_MATCH = /developer|frontend|fullstack|full-stack|backend|web|mobile|software engineer|react|php|kotlin|android|ui\/ux|support|it support|helpdesk|technician|junior|graduate|entry.level/i

function scoreJob(job) {
  const title = (job.title || '').toLowerCase()
  const text = (job.title + ' ' + (job.description || '') + ' ' + (job.tags || []).join(' ')).toLowerCase()
  const matched = SKILLS.filter(skill => text.includes(skill))

  // Exclude non-dev or fishy positions
  if (FISHY_OR_NON_DEV.test(title) || FISHY_OR_NON_DEV.test(text)) {
    return { score: 0, isUnsuitable: true, matched: [] }
  }

  // Strict Senior / Lead filtering: exclude senior, staff, lead, principal, architect, director
  if (SENIOR_ROLES.test(title)) {
    return { score: 10, isUnsuitable: true, matched }
  }

  // Must match relevant tech focus
  if (!TECH_MATCH.test(title)) {
    return { score: 15, isUnsuitable: true, matched }
  }

  // Base score from matched candidate tech skills
  let score = Math.min(50, matched.length * 10)

  // Prioritize Junior, Graduate, Entry-level, and Mid-level roles
  if (/junior|jr\.|graduate|entry.level|intern|associate/i.test(title)) score += 35
  if (/developer|frontend|fullstack|full-stack|web|mobile|software engineer|react|php|kotlin|it support|technical support/i.test(title)) score += 20

  // Remote, Worldwide, EMEA, or South Africa prioritization
  if (/worldwide|remote.worldwide|anywhere|global|south africa|emea/i.test(text)) score += 10

  return { score: Math.max(0, Math.min(100, score)), isUnsuitable: false, matched }
}

// ---------------------------------------------------------------------------
// saveJob
// ---------------------------------------------------------------------------

async function saveJob(db, job) {
  const url = safeUrl(job.url)
  if (!url || !job.title || !job.company) return false
  const title = job.title.toLowerCase()
  if (FISHY_OR_NON_DEV.test(title)) return false // completely skip fishy roles

  const id = crypto.randomUUID()
  const { score, isUnsuitable, matched } = scoreJob(job)
  const eligibility = job.eligibility || checkEligibility(job.location, job.description, job.market)
  const status = (eligibility === 'ineligible' || isUnsuitable) ? 'not_suitable' : score >= 60 ? 'shortlisted' : 'discovered'
  const result = await db.prepare(`INSERT OR IGNORE INTO recruitment_jobs
    (id, source, source_job_id, url, title, company, location, market, description, employment_type, salary_text, eligibility_status, match_score, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, job.source, String(job.sourceId || ''), url,
      safeText(job.title, 240), safeText(job.company, 180),
      safeText(job.location, 240), job.market,
      safeText(job.description, 10000), safeText(job.type, 100),
      safeText(job.salary, 120), eligibility, score, status).run()
  return (result.meta?.changes || 0) > 0
}

// ---------------------------------------------------------------------------
// Fetch sources
// ---------------------------------------------------------------------------

async function fetchAdzuna(country, term, env) {
  const params = new URLSearchParams({
    app_id: env.ADZUNA_APP_ID, app_key: env.ADZUNA_APP_KEY,
    results_per_page: '20', what: term, 'content-type': 'application/json',
    max_days_old: '14', sort_by: 'date',
  })
  const response = await fetch(`https://api.adzuna.com/v1/api/jobs/${country.code}/search/1?${params}`, {
    headers: { ...FETCH_HEADERS, accept: 'application/json' }, signal: AbortSignal.timeout(12000),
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
  const response = await fetch('https://remotive.com/api/remote-jobs?category=software-dev&limit=100', {
    headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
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

async function fetchArbeitnow() {
  const response = await fetch('https://www.arbeitnow.com/api/job-board-api', {
    headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`Arbeitnow returned HTTP ${response.status}`)
  const data = await response.json()
  // Only include remote jobs
  const DEV_KEYWORDS = /developer|engineer|programmer|frontend|fullstack|full.stack|backend|mobile|javascript|typescript|react|node|php|kotlin|android|html|css|api|support|technical/i
  return (data.data || [])
    .filter(item => item.remote === true || DEV_KEYWORDS.test(item.title) || (item.tags || []).some(t => DEV_KEYWORDS.test(t)))
    .filter(item => item.remote === true)
    .map(item => ({
      source: 'arbeitnow', sourceId: item.slug, url: item.url, title: item.title,
      company: item.company_name || 'Undisclosed employer',
      location: item.location || 'Remote', market: 'Remote international',
      description: item.description, type: (item.job_types || []).join(', '),
      salary: '', tags: item.tags || [],
      eligibility: 'review_required',
    }))
}

async function fetchJobicy() {
  const response = await fetch('https://jobicy.com/api/v2/remote-jobs?count=50&tag=developer', {
    headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`Jobicy returned HTTP ${response.status}`)
  const data = await response.json()
  return (data.jobs || []).map(item => {
    const geo = (item.jobGeo || '').toLowerCase()
    let eligibility = 'review_required'
    if (geo === 'worldwide' || geo === 'africa') eligibility = 'likely_eligible'
    else if (geo === 'usa') eligibility = 'ineligible'
    const salaryParts = [item.annualSalaryMin, item.annualSalaryMax].filter(Boolean)
    return {
      source: 'jobicy', sourceId: String(item.id), url: item.url, title: item.jobTitle,
      company: item.companyName || 'Undisclosed employer',
      location: item.jobGeo || 'Remote', market: 'Remote international',
      description: item.jobDescription, type: item.jobType || '',
      salary: salaryParts.length ? salaryParts.join('–') : '',
      tags: item.jobIndustry ? [item.jobIndustry] : [],
      eligibility,
    }
  })
}

async function fetchHimalayas() {
  const response = await fetch('https://himalayas.app/jobs/api?limit=100', {
    headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`Himalayas returned HTTP ${response.status}`)
  const data = await response.json()
  return (data.jobs || []).map(item => {
    const restrictions = item.locationRestrictions || []
    let eligibility = 'review_required'
    if (restrictions.length === 0 || restrictions.some(r => /worldwide/i.test(r))) {
      eligibility = 'likely_eligible'
    } else if (restrictions.length > 0 && !restrictions.some(r => /south africa|africa|worldwide|anywhere|global/i.test(r))) {
      eligibility = 'ineligible'
    }
    // Extract last path segment of applicationLink as sourceId
    let sourceId = ''
    try {
      const parts = new URL(item.applicationLink).pathname.split('/').filter(Boolean)
      sourceId = parts[parts.length - 1] || ''
    } catch { sourceId = safeText(item.applicationLink, 80) }
    const salaryParts = [item.minSalary, item.maxSalary].filter(Boolean)
    return {
      source: 'himalayas', sourceId, url: item.applicationLink, title: item.title,
      company: item.companyName || 'Undisclosed employer',
      location: restrictions.join(', ') || 'Remote', market: 'Remote international',
      description: item.excerpt, type: item.employmentType || '',
      salary: salaryParts.length ? salaryParts.join('–') : '',
      eligibility,
    }
  })
}

async function fetchRemoteOK() {
  const response = await fetch('https://remoteok.com/api', {
    headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`RemoteOK returned HTTP ${response.status}`)
  const data = await response.json()
  // First element is a legal notice object — skip items without .position or .company
  return (data || [])
    .filter(item => item.position && item.company)
    .map(item => {
      const loc = (item.location || '').toLowerCase()
      let eligibility = 'likely_eligible'
      if (!loc || loc === 'worldwide') eligibility = 'likely_eligible'
      else if (/usa only|us only|united states only/i.test(loc)) eligibility = 'ineligible'
      else eligibility = 'review_required'
      const salaryParts = [item.salary_min, item.salary_max].filter(Boolean)
      return {
        source: 'remoteok', sourceId: String(item.id), url: item.url, title: item.position,
        company: item.company || 'Undisclosed employer',
        location: item.location || 'Worldwide', market: 'Remote international',
        description: item.description, type: '',
        salary: salaryParts.length ? salaryParts.join('–') : '',
        tags: item.tags || [],
        eligibility,
      }
    })
}

// ---------------------------------------------------------------------------
// discoverJobs
// ---------------------------------------------------------------------------

export async function discoverJobs(db, env, force = false) {
  const today = new Date().toISOString().slice(0, 10)
  if (!force) {
    const previous = await db.prepare("SELECT id FROM recruitment_source_runs WHERE run_date = ? AND status = 'completed' LIMIT 1").bind(today).first()
    if (previous) return { limited: true, inserted: 0, message: 'Discovery has already run today. Try again tomorrow.' }
  }

  const runId = crypto.randomUUID()
  try {
    await db.prepare("INSERT INTO recruitment_source_runs (id, run_date, status) VALUES (?, ?, 'running')").bind(runId, today).run()
  } catch {
    return { limited: true, inserted: 0, message: 'A discovery run is already in progress or has completed today.' }
  }

  let inserted = 0, checked = 0
  const errors = []

  try {
    // Build Adzuna promises (only if credentials are present)
    const adzunaTasks = (env.ADZUNA_APP_ID && env.ADZUNA_APP_KEY)
      ? COUNTRIES.flatMap(c => TERMS.map(t =>
          fetchAdzuna(c, t, env).then(async jobs => {
            for (const j of jobs) if (await saveJob(db, j)) inserted++
            checked += jobs.length
          })
        ))
      : [Promise.reject(new Error('Adzuna credentials missing; add ADZUNA_APP_ID and ADZUNA_APP_KEY as Worker secrets.'))]

    // Run all sources concurrently
    const sourceResults = await Promise.allSettled([
      fetchRemotive().then(async jobs => { for (const j of jobs) if (await saveJob(db, j)) inserted++; checked += jobs.length }),
      fetchArbeitnow().then(async jobs => { for (const j of jobs) if (await saveJob(db, j)) inserted++; checked += jobs.length }),
      fetchJobicy().then(async jobs => { for (const j of jobs) if (await saveJob(db, j)) inserted++; checked += jobs.length }),
      fetchHimalayas().then(async jobs => { for (const j of jobs) if (await saveJob(db, j)) inserted++; checked += jobs.length }),
      fetchRemoteOK().then(async jobs => { for (const j of jobs) if (await saveJob(db, j)) inserted++; checked += jobs.length }),
      ...adzunaTasks,
    ])

    for (const r of sourceResults) {
      if (r.status === 'rejected') errors.push(String(r.reason?.message || r.reason))
    }

    await db.prepare("UPDATE recruitment_source_runs SET status = 'completed', checked_count = ?, inserted_count = ?, details = ?, completed_at = datetime('now') WHERE id = ?")
      .bind(checked, inserted, JSON.stringify(errors), runId).run()
    return { limited: false, inserted, checked, errors }
  } catch (error) {
    await db.prepare("UPDATE recruitment_source_runs SET status = 'failed', details = ?, completed_at = datetime('now') WHERE id = ?")
      .bind(String(error.message || error), runId).run()
    throw error
  }
}

// ---------------------------------------------------------------------------
// listJobs
// ---------------------------------------------------------------------------

export async function listJobs(db, url) {
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 30))
  const status = safeText(url.searchParams.get('status') || '', 30)
  const rows = status
    ? await db.prepare('SELECT id, source, url, title, company, location, market, employment_type, salary_text, match_score, status, eligibility_status, discovered_at FROM recruitment_jobs WHERE status = ? ORDER BY match_score DESC, discovered_at DESC LIMIT ?').bind(status, limit).all()
    : await db.prepare('SELECT id, source, url, title, company, location, market, employment_type, salary_text, match_score, status, eligibility_status, discovered_at FROM recruitment_jobs ORDER BY match_score DESC, discovered_at DESC LIMIT ?').bind(limit).all()
  return rows.results || []
}
