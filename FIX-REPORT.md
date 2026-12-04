# Recruitment platform — repair and rebuild report

Project: `/Users/coherencemlambo/Downloads/coherences portfolio`
Stack: Cloudflare Worker (`worker/*.js`) + D1 (`migrations/*.sql`) + Vite/React dashboard (`src/`)

## 1. Why applications never sent (root causes, all fixed)

| # | Root cause | Fix |
|---|---|---|
| 1 | `createApplicationDraft` parked records as `draft_pending_gmail` when Gmail was not connected — a state nothing ever picks up | It now throws a visible error; nothing is parked |
| 2 | A hardcoded recipient allowlist silently discarded real employer addresses | Removed — the connected OAuth mailbox is the authorization |
| 3 | The AI matcher only re-scored `status='discovered'` and aborted the whole pass on a Workers AI error | Query widened to `discovered OR match_score=0 OR shortlisted`, locked statuses protected, heuristic fallback that reads only the listing text |
| 4 | The daily report read two variables that did not exist (`appliedToday`, `draftsToday`), so it threw — no Telegram report ever left | Fixed; `sendTelegram()` added with 4096-char chunking; report delivers Telegram **and** email |
| 5 | **Guessed mailboxes** — `careers@<company>.com` guesses bounced, which is why "the email always fails" | Only an address the listing actually publishes is used, and only if it is a hiring mailbox (`jobs@`, `careers@`, `hr@`, `recruitment@`…). Generic `info@`/`support@` and placeholders (`example.com`) are rejected. No address → no email |
| 6 | Employer ATS pages were ignored, so jobs with no mailbox were simply skipped | The listing's own application page (Greenhouse, Lever, Ashby, Workable, Teamtailor, Workday, SmartRecruiters…) is now a real application channel, recorded as `ready` with the URL, never reported as "sent" |
| 7 | Senior roles ("Software Engineer - Backend", "Sr Dynamics…") were shortlisted because the stack matched | A seniority gate in discovery and in the matcher: senior/staff/principal/lead/manager titles are never shortlisted for application |

## 2. Dashboard rebuilt (`src/pages/DashboardPage.tsx` + `dashboard.css`)

- Live: syncs every 30 s, header shows "synced Ns ago" ticking each second, pulsing LIVE indicator.
- Stats cards: discovered, shortlisted, applications sent, needs review, today's quota with a progress bar.
- Pipeline strip: discovered → shortlisted → eligible & ready → sent via Gmail → daily slots used.
- Controls: pause/resume, discover, AI match, auto-draft, auto-apply, test report — each button shows a spinner while running and a toast with the worker's real answer.
- Jobs table: filters (shortlisted/discovered/not suitable), eligibility chips, search box, match score bars, source badges, per-row Draft and View.
- **Submission queue** (new): every application record with its channel (email address or employer page), status, and either a Send button or an Apply link.
- Activity feed: each action you run with its real result. It is a session feed, not a database log — it says so.
- Integrations panel with the connected Gmail address.

Preview of the new design: `dashboard-preview.png` (sample data).

## 3. Tests

`node tests/pipeline.test.mjs` → **15 passed, 0 failed**

Covers: migrations, discovery filtering, non-fabricating matcher, Gmail-required drafting with CV link, duplicate blocking, send→SUBMITTED with confirmation and daily-slot counting, sending locked without authorization, the 50/day cap, auto-draft, auto-apply end to end, the 06:00 UTC cron path, Telegram+email delivery without duplicates, Telegram failure not losing the report, **email-channel rules (no guessed or generic addresses)**, and **an ATS application is recorded as ready and never reported as sent**.

## 4. Migration

`migrations/0007_application_channels.sql` — adds `apply_url` and `channel` to `recruitment_applications`, backfills existing rows as `email`, adds a status index. Safe to re-run on the existing database.

## 5. Not done yet — and what you must do

1. **Deploy**: `npx wrangler deploy` from the project folder (I did not deploy — nothing live was changed).
2. **Apply the migration**: `npx wrangler d1 execute recruitment-agent --remote --file=migrations/0007_application_channels.sql`
3. After deploy, press **Auto-Draft**, then **Auto-Apply**. Expect: drafts created only for roles with a published hiring email; the rest appear in the Submission queue with an Apply link.
4. If a role shows "No application link" and you want it, paste the employer's address in the Draft prompt — a manual address is always allowed.

## Honest limits

- Applying through an employer's ATS page needs a human: sign-in, CAPTCHA and employer-specific questions. Those records are marked `ready` with the link, never `sent`.
- Nothing was sent to any real employer during this work; all sends ran against a fake Gmail.
