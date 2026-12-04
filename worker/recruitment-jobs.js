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
  'node', 'nodejs', 'rest', 'json', 'firebase', 'flutter', 'wordpress', 'web developer',
  'software engineer', 'mobile developer', 'developer',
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

// Locations that are not a place an application can be made from: an employer
// that only says "In-Office" or "Hybrid" has told us nothing usable.
const VAGUE_LOCATION = /^(in.?office|hybrid|remote|on.?site|not specified)?$/i
const HARD_BLOCK_LOCATION = /united states|\busa\b|\bus\b|\bu\.s\.|canada|americas|north america|south america|apac|india|australia|singapore|japan|brazil|mexico|poland|germany|france|spain|italy|netherlands|ireland|israel|ontario|california|new york|texas|boston|denver|chicago|seattle|san francisco|austin|toronto|dublin|paris|berlin|munich|london|bangalore|tokyo|sydney|washington|virginia|maryland|massachusetts|georgia|florida|illinois|colorado|oregon|arizona|pennsylvania|ohio|michigan|utah|new jersey|north carolina/i
// "Home based - Worldwide" is open; "Home Based - Americas" is not: home-based only
// counts when the same line also names worldwide/EMEA/Africa.
const OPEN_LOCATION = /worldwide|anywhere|global|emea|africa|south africa|anywhere in the world/i

// A location line that names a country the candidate has no work authorisation for.
// Kept out of HARD_BLOCK_LOCATION because that one also decides whole-market rows.
const FOREIGN_COUNTRY_LOCATION = /united states|\busa\b|\bu\.s\.|canada|mexico|brazil|australia|new zealand|india|singapore|japan|south korea|philippines|nigeria|kenya|ghana|egypt|pakistan|bangladesh|indonesia|malaysia|vietnam|israel|uae|saudi/i

// "Remote, U.S.-based" names a country, so the role is not open to the candidate.
// Checked before OPEN_LOCATION, because the word "remote" is not a permission.
const REGION_REQUIRES_OTHER_COUNTRY = /\b(?:us|u\.s\.|usa|united states|canada|canadian|uk|united kingdom|emea only|eu only|europe only|australia|australian|new zealand|india|singapore|japan|latam|latin america|apac|americas)\b[\s-]*(?:based|only|residents?|residency)|(?:based|residents?|residency|located)\s+(?:in|within)\s+(?:the\s+)?(?:us|u\.s\.|usa|united states|canada|uk|united kingdom|australia|new zealand|eu|europe|india|singapore|japan|latam|apac)/i

// A country or region that names somewhere other than South Africa. Paired with a
// qualifying word ("-based", "only", "residents", "Remote (US)") it is the employer
// saying who may hold the role, so "remote" elsewhere in the same line does not open it.
const FOREIGN_SCOPE = /(?:^|[\s,(\/-])(?:the\s+)?(?:united states|u\.?s\.?a?\.?|usa|canada|canadian|uk|united kingdom|britain|ireland|emea|eu|europe|european union|australia|new zealand|india|singapore|japan|south korea|china|brazil|mexico|latam|latin america|apac|amer|americas|north america|south america|africa|asia|middle east|israel|uae|dubai|saudi arabia|nigeria|kenya|ghana|egypt|pakistan|bangladesh|indonesia|malaysia|vietnam|philippines|germany|france|spain|italy|netherlands|poland|portugal|romania|czechia|czech republic|sweden|norway|denmark|finland|switzerland|austria|belgium|greece|turkey)(?=[\s,)\/-]|$)/i
const FOREIGN_SCOPE_QUALIFIER = /based|only|residents?|residency|citizens?|work\s+authori[sz]ation|remote\s*\(|\((?:us|usa|uk|eu|emea)\)/i
// A bare country or region on the location line ("UK", "Europe", "United Kingdom / Europe")
// names a market the candidate cannot work in. South African cities are listed so they
// are never mistaken for a foreign one.
const FOREIGN_COUNTRY_ONLY = /^(?:the\s+)?(?:united states|u\.?s\.?a?\.?|usa|canada|uk|united kingdom|great britain|britain|ireland|emea|eu|europe|european union|australia|new zealand|india|singapore|japan|south korea|china|brazil|mexico|latam|latin america|apac|amer|americas|north america|south america|asia|middle east|israel|uae|dubai|saudi arabia|nigeria|kenya|ghana|egypt|pakistan|bangladesh|indonesia|malaysia|vietnam|philippines|germany|france|spain|italy|netherlands|poland|portugal|romania|czechia|czech republic|sweden|norway|denmark|finland|switzerland|austria|belgium|greece|turkey)(?:\s*(?:,|\/|&|and|\||\+|-)\s*(?:the\s+)?(?:united states|u\.?s\.?a?\.?|usa|canada|uk|united kingdom|great britain|britain|ireland|emea|eu|europe|australia|new zealand|india|singapore|japan|south korea|china|brazil|mexico|latam|latin america|apac|amer|americas|north america|south america|asia|middle east|israel|uae|saudi arabia|nigeria|kenya|ghana|egypt|pakistan|bangladesh|indonesia|malaysia|vietnam|philippines|germany|france|spain|italy|netherlands|poland|portugal|romania|czechia|sweden|norway|denmark|finland|switzerland|austria|belgium|greece|turkey))*$/i
const SOUTH_AFRICA_CITY = /johannesburg|pretoria|tshwane|cape town|durban|port elizabeth|gqeberha|bloemfontein|east london|stellenbosch|centurion|soweto|sandton|midrand|pietermaritzburg|polokwane|nelspruit|mbombela|kimberley|rustenburg/i
// "Africa Only" is open to a South African applicant; every other region tag is not.
const AFRICA_OPEN = /^(?:africa|africa only|anywhere in africa)$/i

function restrictedToOtherRegion(place) {
  const line = String(place || '').trim()
  if (!line || /south africa/i.test(line) || SOUTH_AFRICA_CITY.test(line) || AFRICA_OPEN.test(line)) return false
  // A bare country or a list of countries ("UK", "Europe", "United Kingdom / Europe") is a
  // market restriction on its own, with no qualifier needed.
  if (FOREIGN_COUNTRY_ONLY.test(line)) return true
  if (!FOREIGN_SCOPE.test(line)) return false
  // "Anywhere in the World", "Worldwide", "Global" name no restriction at all.
  if (/worldwide|anywhere in the world|\bglobal\b/i.test(line) && !FOREIGN_SCOPE_QUALIFIER.test(line)) return false
  // "Remote, AMER" / "Remote (US)" put the region after "remote": still a restriction.
  if (/^remote\b/i.test(line)) return !/emea|africa|south africa|worldwide|global|anywhere/i.test(line)
  // A bare city ("Berlin", "Palo Alto, CA") is a place, not a permission: the city and
  // hard-block lists below decide those.
  if (FOREIGN_SCOPE_QUALIFIER.test(line)) return true
  // "Berlin", "Lisbon", "Palo Alto, CA": a city in another country is not a market the
  // candidate can work from. Kept as its own list so a bare city never reads as open.
  return FOREIGN_CITY.test(line) && !/remote|worldwide|anywhere/i.test(line)
}
const FOREIGN_CITY = /\b(?:berlin|munich|hamburg|paris|lyon|london|manchester|edinburgh|dublin|cork|madrid|barcelona|lisbon|porto|amsterdam|rotterdam|brussels|vienna|zurich|geneva|stockholm|oslo|copenhagen|helsinki|warsaw|krakow|prague|brno|budapest|bucharest|cluj|sofia|athens|istanbul|milan|rome|turin|tallinn|vilnius|riga|kyiv|tel aviv|dubai|abu dhabi|riyadh|doha|cairo|lagos|nairobi|accra|kampala|kigali|mumbai|delhi|pune|hyderabad|chennai|bengaluru|karachi|lahore|dhaka|colombo|manila|jakarta|kuala lumpur|bangkok|ho chi minh|hanoi|seoul|tokyo|osaka|shanghai|beijing|shenzhen|taipei|hong kong|sydney|melbourne|brisbane|perth|auckland|toronto|vancouver|montreal|ottawa|new york|san francisco|seattle|austin|boston|chicago|denver|los angeles|atlanta|miami|dallas|palo alto|mountain view|sunnyvale|san jose|washington|philadelphia|phoenix|san diego|salt lake city|sao paulo|s\u00e3o paulo|mexico city|buenos aires|bogota|bogot\u00e1|lima|santiago)\b/i

export function checkEligibility(location, description, market) {
  const place = String(location || '')
  const text = (place + ' ' + (description || '')).toLowerCase()
  // A location line naming another country is a restriction even when it also says
  // "remote" or "worldwide" somewhere in the body text.
  if (restrictedToOtherRegion(place)) return 'ineligible'
  if (FOREIGN_COUNTRY_LOCATION.test(place) && !/south africa/i.test(place)) {
    const openDespiteCountry = /worldwide|anywhere in the world|global/i.test(place)
    if (!openDespiteCountry) return 'ineligible'
  }
  if (REGION_REQUIRES_OTHER_COUNTRY.test(place)) return 'ineligible'
  if (/usa only|us only|united states only|american citizen|must reside in|must be located in|authorized to work in the (us|uk|eu)/i.test(text)) return 'ineligible'
  // A named country or city outside the candidate's reach, with nothing opening it up, is ineligible.
  // A named city that is not in South Africa is a location the candidate cannot work from.
  if (/\b(bucharest|cluj|warsaw|krakow|prague|lisbon|porto|madrid|barcelona|milan|rome|amsterdam|rotterdam|brussels|vienna|zurich|stockholm|oslo|copenhagen|helsinki|tallinn|vilnius|riga|budapest|athens|istanbul|cairo|lagos|nairobi|accra|kampala|kigali|dubai|abu dhabi|riyadh|tel aviv|mumbai|delhi|pune|hyderabad|chennai|bengaluru|karachi|lahore|dhaka|colombo|manila|jakarta|kuala lumpur|bangkok|ho chi minh|hanoi|seoul|shanghai|beijing|shenzhen|taipei|hong kong)\b/i.test(place)
    && !/south africa/i.test(place)) return 'ineligible'
  if (HARD_BLOCK_LOCATION.test(place) && !OPEN_LOCATION.test(place)) return 'ineligible'
  if (/south africa|worldwide|anywhere|global|emea|africa|remote.worldwide|open to all/i.test(text)) return 'likely_eligible'
  // A home-based line on its own names no reachable market unless it says where.
  if (/home.?based/i.test(place) && /worldwide|emea|africa|anywhere/i.test(place)) return 'likely_eligible'
  // "In-Office" / "Hybrid" alone is not a location: it must be reviewed, never assumed.
  if (VAGUE_LOCATION.test(place.trim())) return 'review_required'
  if (market === 'Remote international') return 'review_required'
  return 'unknown'
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

const FISHY_OR_NON_DEV = /coach|virtual assistant|data entry|transcription|tutor|survey|crypto|erc-20|token|trading|forex|web3|blockchain|gambling|casino|betting|game client qa|annotation|content moderator|sales executive|account executive|monetization|marketing manager|external audit|detergent|phosphates|premiere video|google ads|patient care|customer success|creative strategist|accounting|recruiter|copywriter|writer|sales/i

const EXECUTIVE_OR_DIRECTOR = /director|head of|vp |vice president|chief|principal architect|engineering manager/i

// Titles that ask for more than 0-2 years. These are never auto-applied to.
const SENIOR_LEVEL = /\b(senior|sr\.?|staff|principal|lead|architect|manager|iii|iv|expert|specialist ii)\b/i

const TECH_MATCH = /developer|frontend|fullstack|full-stack|backend|web|mobile|software engineer|react|php|wordpress|kotlin|android|ui\/ux|support|it support|helpdesk|technician|junior|graduate|entry.level|programmer/i

function scoreJob(job) {
  const title = (job.title || '').toLowerCase()
  const text = (job.title + ' ' + (job.description || '') + ' ' + (job.tags || []).join(' ')).toLowerCase()
  const matched = SKILLS.filter(skill => text.includes(skill))

  // Exclude non-dev or fishy positions
  if (FISHY_OR_NON_DEV.test(title)) {
    return { score: 0, isUnsuitable: true, matched: [] }
  }

  // Drop high-level executive directors
  if (EXECUTIVE_OR_DIRECTOR.test(title)) {
    return { score: 10, isUnsuitable: true, matched }
  }

  // Must match tech focus
  if (!TECH_MATCH.test(title)) {
    return { score: 15, isUnsuitable: true, matched }
  }

  // Seniority gate: a title asking for senior years is not a junior/graduate application,
  // however well the stack matches. Kept separate from the stack score so the ranking stays honest.
  if (SENIOR_LEVEL.test(title)) {
    return { score: Math.min(20, matched.length * 5), isUnsuitable: true, matched }
  }

  let score = Math.min(50, matched.length * 10)

  // Prioritize Junior, Graduate, Entry-level
  if (/junior|jr\.|graduate|entry.level|intern|associate/i.test(title)) score += 35
  // Relevant developer titles
  if (/developer|frontend|fullstack|full-stack|web|mobile|react|php|wordpress|kotlin|android|support|technician/i.test(title)) score += 25
  // Senior role deduction (deduct points so junior/mid ranks higher, but don't discard if tech stack matches)
  if (/senior|sr\.|lead|staff/i.test(title)) score -= 15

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
  // ONLY save genuine tech jobs; completely skip non-tech or fishy jobs
  if (FISHY_OR_NON_DEV.test(title) || !TECH_MATCH.test(title)) return false

  const id = crypto.randomUUID()
  const { score, isUnsuitable, matched } = scoreJob(job)
  const eligibility = job.eligibility || checkEligibility(job.location, job.description, job.market)
  const status = (eligibility === 'ineligible' || isUnsuitable) ? 'not_suitable' : score >= 45 ? 'shortlisted' : 'discovered'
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
  const response = await fetch('https://remotive.com/api/remote-jobs?category=software-dev&limit=500', {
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

// ---------------------------------------------------------------------------
// We Work Remotely — RSS, no key. Their terms ask for attribution back to the
// feed, which the saved listing URL already is (the canonical weworkremotely.com
// job page). Programming, support and design categories cover the candidate's roles.
// ---------------------------------------------------------------------------
const WWR_FEEDS = [
  'https://weworkremotely.com/categories/remote-programming-jobs.rss',
  'https://weworkremotely.com/categories/remote-customer-support-jobs.rss',
]

// Minimal RSS reader: no dependency, tolerant of CDATA and entities.
function readRss(xml, tag) {
  const out = []
  const items = String(xml || '').match(/<item>([\s\S]*?)<\/item>/gi) || []
  for (const raw of items) {
    const get = (name) => {
      const m = raw.match(new RegExp('<' + name + '[^>]*>([\\s\\S]*?)<\\/' + name + '>', 'i'))
      return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : ''
    }
    const title = get('title')
    const link = get('link')
    if (!title || !link) continue
    // WWR puts "Company: Role" in the title.
    const split = title.split(/:(.+)/)
    out.push({
      company: (split.length > 1 ? split[0] : '').trim() || 'Undisclosed employer',
      title: (split.length > 1 ? split[1] : title).trim(),
      link,
      region: get('region'),
      type: get('type'),
      description: get('description'),
      pubDate: get('pubDate'),
    })
  }
  return out
}

async function fetchWeWorkRemotely() {
  const results = []
  for (const feed of WWR_FEEDS) {
    let xml
    try {
      const response = await fetch(feed, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000) })
      if (!response.ok) continue
      xml = await response.text()
    } catch { continue }
    for (const item of readRss(xml, 'item')) {
      results.push({
        source: 'weworkremotely',
        sourceId: item.link.split('/').filter(Boolean).slice(-1)[0] || '',
        url: item.link,
        title: item.title,
        company: item.company,
        location: item.region || 'Remote',
        market: 'Remote international',
        description: item.description,
        type: item.type || '',
        salary: '',
        tags: [],
        // Feed often leaves <region> empty: fall back to the "Headquarters:" line the
        // listing body carries, otherwise "Remote" hides a country restriction.
        eligibility: checkEligibility(
          item.region || (String(item.description || '').match(/Headquarters:([^<]*)/i) || [])[1] || '',
          '',
          'Remote international',
        ),
      })
    }
  }
  return results
}

// ---------------------------------------------------------------------------
// Employer ATS boards (Greenhouse) — the only sources that publish a real
// application URL. Job boards link back to themselves, which is not an
// application route, and guessing an employer mailbox bounces.
// ---------------------------------------------------------------------------
const GREENHOUSE_BOARDS = [
  'cloudflare', 'gitlab', 'canonical', 'discord', 'elastic', 'mongodb', 'twilio',
  'datadog', 'stripe', 'monzo', 'gocardless', 'remotecom', 'buffer', 'doist',
]

// Locations that a South African applicant can realistically work from.
const ACCESSIBLE_LOCATION = /worldwide|anywhere|global|emea|europe|africa|south africa|remote|home.?based|hybrid|anywhere in the world/i
// Locations that need work authorisation the candidate does not have.
const BLOCKED_LOCATION = /united states|usa|u\.s\.|canada|india|australia|singapore|japan|brazil|mexico|ontario|california|new york|texas|boston|denver|chicago|seattle|san francisco|austin|toronto|dublin|paris|berlin|munich|london|uk only|emea only \(uk\)/i

async function fetchGreenhouse() {
  const results = []
  for (const board of GREENHOUSE_BOARDS) {
    let data
    try {
      const response = await fetch(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`, {
        headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) continue
      data = await response.json()
    } catch { continue }
    for (const item of data.jobs || []) {
      const title = String(item.title || '')
      // Junior / graduate / intern level, technical, and not a senior track.
      if (!/junior|graduate|entry.level|intern|trainee|associate/i.test(title)) continue
      if (/senior|staff|principal|lead|manager|director|vp|head of/i.test(title)) continue
      if (!/develop|engineer|software|support|web|frontend|backend|programmer|qa|test|data|it support|technician/i.test(title)) continue
      const location = (item.location && item.location.name) || ''
      const eligibility = checkEligibility(location, '', 'Remote international')
      const description = [title, location, String(item.content || '').replace(/<[^>]*>/g, ' ')]
        .join(' ')
      results.push({
        source: 'greenhouse', sourceId: String(item.id), url: item.absolute_url, title,
        company: String(data.name || board), location: location || 'Not specified',
        market: 'Remote international', description, type: '',
        salary: '', eligibility,
      })
    }
  }
  return results
}

// ---------------------------------------------------------------------------
// Additional employer ATS boards: Lever, Ashby, Workable, SmartRecruiters,
// Teamtailor (RSS) and Breezy. Each publishes its jobs through a public
// endpoint, and every listing URL is the employer's own application page
// (recognised by the ATS host list in recruitment-gmail.js), so these are real
// application routes — not job-board links.
//
// Board slugs are best-effort defaults for remote-friendly employers. A board
// that does not exist returns 404 and is skipped, so this list can be extended
// freely without breaking the run.
// ---------------------------------------------------------------------------

// Shared title gate: technical, junior/graduate/intern friendly, not senior.
// Junior alone is not enough ("Junior Operations Supervisor"), and warehouse/ops
// roles are excluded; the title must name a real technical discipline.
function isJuniorTechnicalTitle(title) {
  const t = String(title || '')
  if (/senior|staff|principal|lead|manager|director|vp|head of|architect/i.test(t)) return false
  if (/operations|warehouse|forklift|driver|supervisor|logistics|fulfil|retail|store|barista|cook|chef|cleaner|guard|technician ii/i.test(t)) return false
  return /develop|engineer|software|programmer|frontend|backend|full.?stack|web|mobile|data|qa|test|support engineer|it support|helpdesk|technician|devops|cloud|sysadmin|site reliability|machine learning/i.test(t)
}

const LEVER_BOARDS = ['gopuff', 'wealthfront']
// Boards verified live 2026-12-03 (api.ashbyhq.com/posting-api/job-board/<board> = 200).
// supabase and resend alone publish ~90 postings; most are remote with a region in the
// location line, which checkEligibility() now reads honestly.
const ASHBY_BOARDS = ['linear', 'openai', 'ramp', 'vercel', 'posthog', 'sardine', 'opensea', 'airbyte', 'supabase', 'resend', 'clerk', 'tldraw', 'buffer']
const WORKABLE_BOARDS = ['huggingface', 'remote', 'toggl']
const SMARTRECRUITERS_BOARDS = ['Bosch', 'Visa', 'Ubisoft', 'Square', 'McDonalds', 'Atos']
const TEAMTAILOR_BOARDS = ['career', 'qred']
const BREEZY_BOARDS = ['breezy', 'jobs']

async function fetchLever() {
  const results = []
  for (const board of LEVER_BOARDS) {
    let data
    try {
      const response = await fetch(`https://api.lever.co/v0/postings/${board}?mode=json`, {
        headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) continue
      data = await response.json()
    } catch { continue }
    for (const item of Array.isArray(data) ? data : []) {
      const title = String(item.text || '')
      if (!isJuniorTechnicalTitle(title)) continue
      const location = (item.categories && item.categories.location) || ''
      const description = [title, location, String(item.descriptionPlain || item.description || '').replace(/<[^>]*>/g, ' ')].join(' ')
      results.push({
        source: 'lever', sourceId: String(item.id || ''), url: item.hostedUrl || item.applyUrl,
        title, company: String(board), location: location || 'Not specified',
        market: 'Remote international', description, type: (item.categories && item.categories.commitment) || '',
        salary: '', eligibility: checkEligibility(location, '', 'Remote international'),
      })
    }
  }
  return results.filter(r => r.eligibility !== 'ineligible')
}

async function fetchAshby() {
  const results = []
  for (const board of ASHBY_BOARDS) {
    let data
    try {
      const response = await fetch(`https://api.ashbyhq.com/posting-api/job-board/${board}`, {
        headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) continue
      data = await response.json()
    } catch { continue }
    for (const item of Array.isArray(data.jobs) ? data.jobs : []) {
      const title = String(item.title || '')
      if (!isJuniorTechnicalTitle(title)) continue
      const location = String(item.location || '')
      const description = [title, location, String(item.descriptionPlain || item.descriptionHtml || '').replace(/<[^>]*>/g, ' ')].join(' ')
      results.push({
        // Ashby's jobUrl is only the posting page; applyUrl is the employer's actual
        // application form. Prefer the form — a posting page is not an application route.
        source: 'ashby', sourceId: String(item.id || ''), url: item.applyUrl || item.jobUrl,
        title, company: String(board), location: location || 'Not specified',
        market: 'Remote international', description, type: String(item.employmentType || ''),
        salary: '', eligibility: checkEligibility(location, '', 'Remote international'),
      })
    }
  }
  return results.filter(r => r.eligibility !== 'ineligible')
}

async function fetchWorkable() {
  const results = []
  for (const board of WORKABLE_BOARDS) {
    let data
    try {
      const response = await fetch(`https://apply.workable.com/api/v1/widget/accounts/${board}?details=true`, {
        headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) continue
      data = await response.json()
    } catch { continue }
    for (const item of data.jobs || []) {
      const title = String(item.title || '')
      if (!isJuniorTechnicalTitle(title)) continue
      const loc = item.location && typeof item.location === 'object'
        ? [item.location.city, item.location.country].filter(Boolean).join(', ')
        : String(item.location || '')
      const description = [title, loc, String(item.description || '').replace(/<[^>]*>/g, ' ')].join(' ')
      results.push({
        source: 'workable', sourceId: String(item.shortcode || ''), url: item.url,
        title, company: String(data.name || board), location: loc || 'Not specified',
        market: 'Remote international', description, type: '',
        salary: '', eligibility: checkEligibility(loc, '', 'Remote international'),
      })
    }
  }
  return results.filter(r => r.eligibility !== 'ineligible')
}

async function fetchSmartRecruiters() {
  const results = []
  for (const board of SMARTRECRUITERS_BOARDS) {
    let data
    try {
      const response = await fetch(`https://api.smartrecruiters.com/v1/companies/${board}/postings?limit=100`, {
        headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) continue
      data = await response.json()
    } catch { continue }
    for (const item of data.content || []) {
      const title = String(item.name || '')
      if (!isJuniorTechnicalTitle(title)) continue
      const loc = item.location
        ? [item.location.city, item.location.country].filter(Boolean).join(', ')
        : ''
      const description = [title, loc].join(' ')
      results.push({
        source: 'smartrecruiters', sourceId: String(item.id || ''), url: item.ref,
        title, company: String((item.company && item.company.name) || board), location: loc || 'Not specified',
        market: 'Remote international', description, type: '',
        salary: '', eligibility: checkEligibility(loc, '', 'Remote international'),
      })
    }
  }
  return results.filter(r => r.eligibility !== 'ineligible')
}

async function fetchTeamtailor() {
  const results = []
  for (const board of TEAMTAILOR_BOARDS) {
    let xml
    try {
      const response = await fetch(`https://${board}.teamtailor.com/jobs.rss`, {
        headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) continue
      xml = await response.text()
    } catch { continue }
    for (const item of readRss(xml, 'item')) {
      if (!isJuniorTechnicalTitle(item.title)) continue
      results.push({
        source: 'teamtailor', sourceId: item.link.split('/').filter(Boolean).slice(-1)[0] || '',
        url: item.link, title: item.title, company: board,
        location: item.region || 'Not specified', market: 'Remote international',
        description: item.description, type: item.type || '', salary: '',
        eligibility: checkEligibility(item.region, '', 'Remote international'),
      })
    }
  }
  return results.filter(r => r.eligibility !== 'ineligible')
}

async function fetchBreezy() {
  const results = []
  for (const board of BREEZY_BOARDS) {
    let data
    try {
      const response = await fetch(`https://${board}.breezy.hr/json`, {
        headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) continue
      data = await response.json()
    } catch { continue }
    for (const item of Array.isArray(data) ? data : []) {
      const title = String(item.name || '')
      if (!isJuniorTechnicalTitle(title)) continue
      const loc = (item.location && (item.location.name || item.location.city)) || ''
      const description = [title, loc, String(item.description || '').replace(/<[^>]*>/g, ' ')].join(' ')
      results.push({
        source: 'breezy', sourceId: String(item._id || ''), url: item.url,
        title, company: board, location: loc || 'Not specified',
        market: 'Remote international', description, type: (item.type && item.type.name) || '',
        salary: '', eligibility: checkEligibility(loc, '', 'Remote international'),
      })
    }
  }
  return results.filter(r => r.eligibility !== 'ineligible')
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
  const response = await fetch('https://jobicy.com/api/v2/remote-jobs?count=100&tag=developer', {
    headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`Jobicy returned HTTP ${response.status}`)
  const data = await response.json()
  return (data.jobs || []).map(item => {
    // Jobicy publishes salaryMin/salaryMax (annualSalaryMin/Max do not exist).
    const salaryParts = [item.salaryMin, item.salaryMax].filter(Boolean)
    return {
      source: 'jobicy', sourceId: String(item.id), url: item.url, title: item.jobTitle,
      company: item.companyName || 'Undisclosed employer',
      location: item.jobGeo || 'Remote', market: 'Remote international',
      description: item.jobDescription, type: item.jobType || '',
      salary: salaryParts.length ? [item.salaryCurrency, salaryParts.join('–'), item.salaryPeriod].filter(Boolean).join(' ') : '',
      tags: item.jobIndustry ? [item.jobIndustry] : [],
      // Jobicy requires the canonical jobicy.com URL to be kept; eligibility comes from its geo field.
      eligibility: checkEligibility(item.jobGeo, '', 'Remote international'),
    }
  })
}

async function fetchHimalayas() {
  // The API returns at most 20 records per request, so page through it.
  const pages = [0, 20, 40, 60, 80, 100, 120]
  const responses = await Promise.all(pages.map(offset =>
    fetch(`https://himalayas.app/jobs/api?limit=20&offset=${offset}`, {
      headers: FETCH_HEADERS, signal: AbortSignal.timeout(15000),
    }).then(r => (r.ok ? r.json() : { jobs: [] })).catch(() => ({ jobs: [] }))
  ))
  const data = { jobs: responses.flatMap(r => r.jobs || []) }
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

export async function discoverJobs(db, env, force = false, { requireEmail = true } = {}) {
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
  // Email-required mode is used by the refresh flow: only keep listings that publish a
  // hiring mailbox, because those are the only ones auto-apply can submit to.
  const PUBLISHED_EMAIL = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/
  const save = async (job) => {
    if (requireEmail && !PUBLISHED_EMAIL.test(String(job.description || ''))) return false
    return saveJob(db, job)
  }

  try {
    // Build Adzuna promises (only if credentials are present)
    const adzunaTasks = (env.ADZUNA_APP_ID && env.ADZUNA_APP_KEY)
      ? COUNTRIES.flatMap(c => TERMS.map(t =>
          fetchAdzuna(c, t, env).then(async jobs => {
            for (const j of jobs) if (await save(j)) inserted++
            checked += jobs.length
          })
        ))
      : [Promise.reject(new Error('Adzuna credentials missing; add ADZUNA_APP_ID and ADZUNA_APP_KEY as Worker secrets.'))]

    // Run all sources concurrently
    const sourceResults = await Promise.allSettled([
      fetchRemotive().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      fetchArbeitnow().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      fetchJobicy().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      fetchHimalayas().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      fetchRemoteOK().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      fetchGreenhouse().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      fetchLever().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      fetchAshby().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      fetchWorkable().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      fetchSmartRecruiters().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      fetchTeamtailor().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      fetchBreezy().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      fetchWeWorkRemotely().then(async jobs => { for (const j of jobs) if (await save(j)) inserted++; checked += jobs.length }),
      ...adzunaTasks,
    ])

    for (const r of sourceResults) {
      if (r.status === 'rejected') errors.push(String(r.reason?.message || r.reason))
    }

    await db.prepare("UPDATE recruitment_source_runs SET status = 'completed', checked_count = ?, inserted_count = ?, details = ?, completed_at = datetime('now') WHERE id = ?")
      .bind(checked, inserted, JSON.stringify(errors), runId).run()
    return { limited: false, inserted, checked, requireEmail, errors }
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
