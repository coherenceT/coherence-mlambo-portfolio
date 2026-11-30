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

## Current implementation status

- Adzuna and Remotive job discovery are implemented; discovery is manual and limited to one run per day.
- Workers AI job matching is implemented; match scores and eligibility remain advisory.
- Gmail OAuth and review-only Gmail draft creation are implemented on the feature branch described below.
- A guarded draft-send endpoint and South African local-day 50-send counter are implemented, but sending remains locked unless two separate Worker secrets are explicitly enabled.
- Fully automatic scheduled applications are not implemented. The dashboard Start control remains blocked until the CV attachment workflow, scheduled execution, full tests and explicit authorisation are completed.

Do not set the agent to running manually in D1.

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


## Gmail OAuth and application drafts (implemented on feature branch)

The Gmail integration uses Google's server-side OAuth 2.0 authorization-code flow with PKCE, an expiring single-use state value, and offline access. The requested scopes are `openid`, `email`, and `https://www.googleapis.com/auth/gmail.compose`. The Gmail compose scope is used because the workflow must create reviewable drafts before any sending is enabled. The connected Google email may differ from the authenticated Cloudflare Access email. Cloudflare Access controls dashboard access; Google OAuth independently controls the connected Gmail mailbox.

### Google Cloud setup

1. In Google Cloud Console, create/select a project and enable the **Gmail API**.
2. Configure Google Auth Platform branding and an External audience for this personal workspace. Add the Gmail account you will connect as a test user while the app is in Testing.
3. Create an OAuth Client ID of type **Web application**.
4. Add this exact authorised redirect URI:
   `https://coherence-mlambo.st10448252.workers.dev/api/recruitment/oauth/google/callback`
5. Do not commit or share the client secret. Store it as a Cloudflare Worker secret.

### Cloudflare Worker secrets

Add these under Workers & Pages > coherence-mlambo > Settings > Variables and Secrets:

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_TOKEN_ENCRYPTION_KEY`

Generate a fresh 32-byte encryption key locally (do not use a password or reuse another secret):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Store the output directly as the `GOOGLE_TOKEN_ENCRYPTION_KEY` secret. The Worker encrypts the Gmail refresh token using AES-256-GCM before storing it in D1. The encryption key itself is not stored in D1 or Git.

### Apply the new migration

After this branch is merged, apply migration 0004 to the existing remote recruitment database:

```bash
npx wrangler d1 migrations apply recruitment-agent --remote
```

This creates short-lived OAuth state storage, the encrypted Gmail connection record, and the South African local-day submission counter. It also adds Gmail draft identifiers to application records.

### Connect Gmail and test drafts

After deploying the feature branch and adding the secrets, sign in to Cloudflare Access and open the Recruitment dashboard. Choose **Connect Gmail** and approve the requested permissions. Choose the Gmail account you want the agent to use. It can be different from your Cloudflare Access login; the Access identity remains the dashboard operator and audit-log actor.

The dashboard can then create Gmail drafts for jobs that have:
- an AI match score of at least 65;
- an eligibility assessment of `likely_eligible`;
- no existing application record.

You must enter the employer's actual application email address. The draft is placed in Gmail Drafts and is **not sent**. The current draft implementation does not attach the PDF CV automatically; attach the reviewed CV manually before sending. Do not guess an employer email address from a job-board URL.

### Sending safeguards

A guarded send endpoint exists for a previously created draft, but it refuses to send unless both Worker secrets `APPLICATION_SENDING_ENABLED=true` and `APPLICATIONS_AUTHORIZED=true` are explicitly configured. Neither secret should be set during the draft-testing phase. The endpoint also requires an eligibility status of `likely_eligible`, locks the application against concurrent duplicate sends, and atomically reserves one of 50 South African local-day submission slots. A sent application is recorded with a timestamp and audit entry.

Automatic mode remains disabled: the dashboard start action intentionally rejects activation until a verified CV attachment workflow, scheduled execution, full integration tests, and explicit user authorisation are complete. Draft creation is not proof of sending.

### Google OAuth testing caveat

Google states that refresh tokens issued to an External OAuth app left in Testing expire after seven days when Gmail scopes are requested. Testing is suitable for initial connection checks, but it is not a durable production configuration. Before relying on unattended operation, review the app's publishing and verification requirements and Google's OAuth policies. A personal-use exception may apply to a single-user app, but confirm the current project status in Google Cloud Console.

References:
- Google OAuth web-server flow: https://developers.google.com/identity/protocols/oauth2/web-server
- Google OAuth refresh-token expiry: https://developers.google.com/identity/protocols/oauth2
- Google sensitive-scope verification: https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification
