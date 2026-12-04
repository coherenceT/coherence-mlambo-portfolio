/**
 * Prospect discovery through the Google Places API (Places API v1).
 *
 * Rules this file keeps:
 *  - No key, no invention. Without GOOGLE_PLACES_API_KEY nothing is created and
 *    the response says exactly what is missing.
 *  - Only what Google actually returns is stored: name, address, phone, website,
 *    rating, review count, opening status. Nothing is guessed or enriched.
 *  - A business that is already in the database (same domain, or same name and
 *    city) is skipped, so repeat runs never duplicate a prospect.
 *  - Free-tier friendly: one Text Search per city+industry (20 results each) and
 *    no Place Details calls unless explicitly asked for.
 */

const TEXT_SEARCH = 'https://places.googleapis.com/v1/places:searchText'

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.addressComponents',
  'places.websiteUri',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.rating',
  'places.userRatingCount',
  'places.businessStatus',
  'places.googleMapsUri',
  'nextPageToken',
].join(',')

// Market → the country Google reports in addressComponents, plus a default region label.
const MARKETS = {
  US: { country: 'United States', region: '' },
  UK: { country: 'United Kingdom', region: '' },
  ZA: { country: 'South Africa', region: '' },
}

// Industry → search terms. The search text is what Google matches against, so it
// uses the words a business owner would use, not the internal category name.
const INDUSTRY_QUERIES = {
  'HVAC & Home Services': ['HVAC contractor', 'air conditioning repair'],
  'Roofing & Plumbing': ['roofing contractor', 'plumber'],
  'Dental Practice': ['dentist'],
  'Cosmetic & Aesthetic Clinic': ['aesthetic clinic', 'cosmetic clinic'],
  'Medical Practice': ['medical clinic', 'family doctor'],
  'Real Estate Agency': ['real estate agency'],
  'Law Firm': ['law firm', 'attorney'],
  'Accounting Firm': ['accounting firm', 'bookkeeper'],
  Automotive: ['car repair workshop', 'auto body shop'],
  'Professional Services': ['business consultant'],
}

const round2 = (n) => Math.round(n * 100) / 100

function domainOf(url) {
  if (!url) return ''
  try {
    return new URL(url.startsWith('http') ? url : 'https://' + url).hostname.replace(/^www\./, '').toLowerCase()
  } catch { return '' }
}

function componentOf(place, type) {
  for (const c of place.addressComponents || []) {
    if ((c.types || []).includes(type)) return c.longText || c.shortText || ''
  }
  return ''
}

// Turns one Google place into a prospect record. Only returned fields are used.
function toProspect(place, { market, industry, query }) {
  const city = componentOf(place, 'locality') || componentOf(place, 'postal_town') || componentOf(place, 'administrative_area_level_2')
  const region = componentOf(place, 'administrative_area_level_1')
  const website = place.websiteUri || ''
  const name = place.displayName?.text || ''
  return {
    company_name: name,
    website,
    domain: domainOf(website),
    country: market,
    region,
    city,
    industry,
    phone: place.nationalPhoneNumber || place.internationalPhoneNumber || '',
    description: [
      place.formattedAddress ? `Address: ${place.formattedAddress}.` : '',
      place.rating ? `Google rating ${place.rating} from ${place.userRatingCount || 0} reviews.` : '',
      place.businessStatus ? `Business status: ${place.businessStatus}.` : '',
    ].filter(Boolean).join(' '),
    source: 'google_places',
    source_ref: place.id || '',
    google_place_id: place.id || '',
    google_rating: place.rating ?? null,
    google_reviews: place.userRatingCount ?? null,
    google_maps_url: place.googleMapsUri || '',
    google_query: query,
  }
}

export async function discoverProspects(db, env, payload, actor, helpers) {
  const { createProspect } = helpers
  const apiKey = env.GOOGLE_PLACES_API_KEY
  if (!apiKey) {
    return {
      ok: false,
      status: 400,
      error: 'GOOGLE_PLACES_API_KEY is not set on the Worker, so no search can be run. Add it with: wrangler secret put GOOGLE_PLACES_API_KEY',
    }
  }

  const market = String(payload.country || '').toUpperCase()
  if (!MARKETS[market]) return { ok: false, status: 400, error: 'Pick a market: US, UK or ZA.' }

  const industry = String(payload.industry || '').trim()
  if (!INDUSTRY_QUERIES[industry]) return { ok: false, status: 400, error: 'Pick one of the target industries.' }

  const cities = (Array.isArray(payload.cities) ? payload.cities : String(payload.cities || '').split(','))
    .map(c => String(c).trim()).filter(Boolean).slice(0, 10)
  if (!cities.length) return { ok: false, status: 400, error: 'Add at least one city or region to search.' }

  const limit = Math.min(60, Math.max(1, Number(payload.limit) || 20))
  const maxPages = payload.deep ? 3 : 1

  const found = []
  const skipped = []
  const errors = []

  for (const city of cities) {
    for (const query of INDUSTRY_QUERIES[industry]) {
      let pageToken = ''
      for (let page = 0; page < maxPages; page += 1) {
        const body = {
          textQuery: `${query} in ${city}, ${MARKETS[market].country}`,
          maxResultCount: 20,
        }
        if (pageToken) body.pageToken = pageToken
        let data
        try {
          const res = await fetch(TEXT_SEARCH, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'X-Goog-Api-Key': apiKey,
              'X-Goog-FieldMask': FIELD_MASK,
            },
            body: JSON.stringify(body),
          })
          if (!res.ok) {
            const text = (await res.text()).slice(0, 300)
            errors.push(`Google answered HTTP ${res.status} for "${query}" in ${city}: ${text}`)
            break
          }
          data = await res.json()
        } catch (error) {
          errors.push(`Could not reach Google for "${query}" in ${city}: ${error.message || String(error)}`)
          break
        }

        for (const place of data.places || []) {
          if (found.length >= limit) break
          const prospect = toProspect(place, { market, industry, query })

          // Deduplicate against what is already stored and against this same run.
          const byDomain = prospect.domain
            ? await db.prepare('SELECT id FROM agency_prospects WHERE domain = ?').bind(prospect.domain).first()
            : null
          const byName = await db.prepare('SELECT id FROM agency_prospects WHERE company_name = ? AND country = ? AND city IS ?')
            .bind(prospect.company_name, market, prospect.city || null).first()
          const inRun = found.some(f => (prospect.domain && f.domain === prospect.domain) ||
            (!prospect.domain && f.company_name === prospect.company_name && f.city === prospect.city))

          if (byDomain || byName || inRun) {
            skipped.push({ company_name: prospect.company_name, reason: byDomain ? 'domain already on file' : byName ? 'same business and city on file' : 'duplicate in this search' })
            continue
          }

          try {
            await createProspect(db, env, {
              ...prospect,
              // Google gives no email, so nothing is invented. The website is the
              // route to a contact address, and the prospect is marked accordingly.
              email: '',
              business_size: '',
              est_deal_value: 0,
              currency: 'ZAR',
            }, actor)
            found.push(prospect)
          } catch (error) {
            skipped.push({ company_name: prospect.company_name, reason: error.message })
          }
        }

        pageToken = data.nextPageToken || ''
        if (!pageToken || found.length >= limit) break
      }
      if (found.length >= limit) break
    }
    if (found.length >= limit) break
  }

  return {
    ok: true,
    status: 200,
    body: {
      found: found.length,
      skipped: skipped.length,
      errors,
      prospects: found.map(f => ({
        company_name: f.company_name,
        city: f.city,
        website: f.website,
        phone: f.phone,
        rating: f.google_rating,
        reviews: f.google_reviews,
        hasEmail: false,
      })),
      skippedDetail: skipped.slice(0, 20),
      note: found.length
        ? 'Google Places returns no email address, so every new prospect is stored without one. Open each one, check its site, and record a contact before drafting outreach.'
        : 'No new businesses were added. That usually means the city or industry is already covered, or Google returned no results for that query.',
    },
  }
}
