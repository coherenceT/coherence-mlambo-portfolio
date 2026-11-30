# Recruitment Agent

A private recruitment workspace added alongside the public portfolio. The initial scaffold deliberately starts paused and does not send email or scrape job boards.

## Runtime requirements

1. Create a dedicated Cloudflare D1 database for recruitment data.
2. Add it to the Worker as the `RECRUITMENT_DB` binding (keep the existing `DB` binding for portfolio contact messages).
3. Apply `migrations/0001_recruitment.sql` to that database.
4. Configure two path-scoped Cloudflare Access applications so the public portfolio remains public. In Zero Trust > Access > Applications, create Self-hosted applications with these domains:\n   - `coherence-mlambo.st10448252.workers.dev/recruitment*`\n   - `coherence-mlambo.st10448252.workers.dev/api/recruitment/*`\n   Add an Allow policy for your own exact sign-in email address to both apps. Do **not** enable Worker-wide Access for this Worker, because that would also hide the public portfolio. Copy both application audience tags.
5. Set Worker variables/secrets:
   - `ACCESS_TEAM_DOMAIN`: your Access team domain, e.g. `https://your-team.cloudflareaccess.com`
   - `ACCESS_AUD`: both Access application audience tags, comma-separated
   - Gmail OAuth client credentials and refresh-token handling will be added in the Gmail integration stage; never commit them.
6. Build and deploy the Worker. Check `/api/recruitment/overview` while signed in through Access.

## Current scope

- Protected dashboard route and API middleware using Cloudflare Access JWT validation.
- Separate D1 schema for jobs, applications, settings and audit records.
- Paused-by-default agent state with start/pause/stop controls.
- Hard maximum daily cap of 50 in the database schema.
- Four target markets configured in the dashboard.

## Not yet active

Job-board connectors, ranking/model provider, CV/cover-letter generation, Gmail OAuth/send, scheduled discovery and actual application submission are not enabled in this scaffold. Start is intentionally rejected until a future worker implementation verifies all required services. Do not set the agent to running manually in D1.

## Job discovery

The discovery endpoint uses official APIs rather than scraping job-board pages:

- **Adzuna**: register for an app ID and key at https://developer.adzuna.com/overview. Add `ADZUNA_APP_ID` and `ADZUNA_APP_KEY` as Worker secrets. The first connector searches South Africa (ZA), UK (GB), USA (US), Germany (DE), France (FR) and the Netherlands (NL). Adzuna requires API credentials and has its own rate limits; follow its attribution and terms. See https://developer.adzuna.com/docs/search.
- **Remotive**: public remote-jobs API. Listings must link to the original Remotive URL and identify Remotive as the source. The API is delayed by 24 hours and its documentation advises no more than four requests per day. The current implementation runs once per day and shows source attribution. See https://remotive.com/remote-jobs/api.

Apply migrations in order: `0001_recruitment.sql`, `0002_recruitment_sources.sql`, then `0003_recruitment_ai_matching.sql`.

The first discovery run is manual. It is limited to one completed run per UTC day to respect source usage guidance. Job listings are stored privately and linked to their original source.

## AI matching

The dashboard's **AI match jobs** action uses a Cloudflare Workers AI binding and `@cf/meta/llama-3.1-8b-instruct`. The candidate profile in `worker/recruitment-ai.js` is a factual seed based on the portfolio and available CV information. It does not claim completed degree status or assume foreign work authorisation. Scores are decision support only; visa/work-authorisation and other eligibility questions remain for manual review.

Workers AI requires the `[ai]` binding in Wrangler (already declared in `wrangler.toml`) and an enabled Workers AI account. Model usage can incur charges; check Cloudflare's current pricing and limits before running repeated matching jobs. See https://developers.cloudflare.com/workers-ai/configuration/bindings/.

## Google Gmail OAuth (next integration)

Gmail is not yet connected to the Worker. The ChatGPT Gmail connector, if connected, is separate from Worker OAuth. The Worker integration needs a Google Cloud OAuth client, an authorised redirect URI on the deployed Worker, and secrets stored in Cloudflare (never in Git). Use the narrow `gmail.send` scope for sending. OAuth consent-screen publishing/testing requirements may apply to personal Gmail accounts.

## Provisioning checklist

### 1. Dedicated D1 database

From the repository root, run:

```bash
npx wrangler d1 create recruitment-agent
```

Copy the returned database ID, then add a second D1 binding to `wrangler.toml` (leave the existing `DB` binding unchanged):

```toml
[[d1_databases]]
binding = "RECRUITMENT_DB"
database_name = "recruitment-agent"
database_id = "PASTE_THE_NEW_DATABASE_ID"
migrations_dir = "migrations"
```

Apply the migrations:

```bash
npx wrangler d1 migrations apply recruitment-agent --remote
```

### 2. Cloudflare Access without hiding the portfolio

The deployed portfolio Worker is `coherence-mlambo.st10448252.workers.dev`. In Cloudflare Zero Trust > Access > Applications, create two Self-hosted applications with path-scoped domains:

- `coherence-mlambo.st10448252.workers.dev/recruitment*`
- `coherence-mlambo.st10448252.workers.dev/api/recruitment/*`

Use the same Allow policy for your exact sign-in email on both. Do not use the Worker-wide Access toggle: the public portfolio must remain public. Store the Access team issuer URL and both app audience tags in Worker secrets. `ACCESS_AUD` accepts a comma-separated list.

### 3. Job-source credentials

Create an Adzuna developer account at https://developer.adzuna.com/ and activate the API app. The signup flow currently shows 25 initial test calls and an API access plan of £8/month for 5,000 calls; check the live account page before subscribing. This personal job-search integration uses 12 Adzuna calls per daily run plus one Remotive request. Add `ADZUNA_APP_ID` and `ADZUNA_APP_KEY` as Worker secrets; do not put them in GitHub.

### 4. Worker secrets

In Workers & Pages > `coherence-mlambo` > Settings > Variables and Secrets, add the secrets. You can also use `npx wrangler secret put SECRET_NAME` from the repository. Never paste credentials into this chat or commit them.
