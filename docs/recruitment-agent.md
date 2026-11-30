# Recruitment Agent

A private recruitment workspace added alongside the public portfolio. The initial scaffold deliberately starts paused and does not send email or scrape job boards.

## Runtime requirements

1. Create a dedicated Cloudflare D1 database for recruitment data.
2. Add it to the Worker as the `RECRUITMENT_DB` binding (keep the existing `DB` binding for portfolio contact messages).
3. Apply `migrations/0001_recruitment.sql` to that database.
4. Configure Cloudflare Access for the `/recruitment*` and `/api/recruitment/*` paths. Use an allow policy for your own identity. Create a self-hosted Access application and note its audience tag.
5. Set Worker variables/secrets:
   - `ACCESS_TEAM_DOMAIN`: your Access team domain, e.g. `https://your-team.cloudflareaccess.com`
   - `ACCESS_AUD`: the Access application audience tag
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
