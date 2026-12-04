# Live status — deployed and running

Worker: https://coherence-mlambo.st10448252.workers.dev
Version deployed: fa91fc96 (migration 0007 applied to the live D1)

## What is now live

**Job sources (all working, tested live):** RemoteOK, Remotive, Jobicy, Himalayas,
Arbeitnow, **We Work Remotely** (RSS, new) and **employer Greenhouse boards** (new).
Greenhouse is the only class of source that publishes a *real application URL*, so it is
where applications can actually be completed.

**Fixes made this session**
- Jobicy: salary read from the fields that exist (`salaryMin`/`salaryMax`), canonical job URL kept.
- Himalayas: API returns at most 20 per request — the pipeline now pages (0/20/40/60) instead of asking for 100 and getting one page.
- We Work Remotely: new RSS source, no key needed.
- Greenhouse: new source, junior/graduate/intern technical roles only, seniority and non-SA locations filtered out.
- Employer application pages are read out of a listing's own text (`atsLinkIn`), so a RemoteOK/Himalayas listing that links to `boards.greenhouse.io/...` is queued against the employer page, not the board.
- Eligibility: "Home based - Worldwide" is eligible; "Home Based - Americas" and named foreign cities are ineligible; "In-Office"/"Hybrid" alone is review, never assumed.
- Matcher: the location line is the employer's own answer — when it is plainly open, a model's default "review_required" no longer wins. Previously-rejected rows are now re-read when no application exists, so a corrected rule reaches old listings.
- Titles: sales, telephone/outbound, appointment setter, office assistant, HR/organisational development, manufacturing, electrical, annotation/translation and similar non-technical roles are never shortlisted.

**Schedule (Worker cron is UTC; SAST = UTC+2)**
- `0 5 * * *` = 07:00 SAST — discover → AI match → auto-apply
- `0 7 * * *` = 09:00 SAST — morning report
- `0 14 * * *` = 16:00 SAST — afternoon report (weekly report on Sunday)
Report sends are guarded by `shouldSendDailyReport`, so a second trigger cannot duplicate.

**Tested live:** discovery (479 listings checked, 81 inserted), AI match, auto-draft,
daily report (`sent: true`), migration, deploy, dashboard load through Cloudflare Access.

## Two hard limits you must know

1. **Telegram is not configured.** `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are not set on
   the Worker, so the report goes out by email only and says so. Give me the bot token and
   your chat id and I will store them as Worker secrets; then both channels deliver.
2. **A job board page is not an application route, and most boards do not carry the
   employer's page.** RemoteOK, Remotive, Jobicy and Himalayas link back to themselves
   (verified live: 0 of 100 RemoteOK listings expose an external `apply_url`). For those the
   application is queued as **"follow this link"**, never as sent. The only fully
   completable applications are employer ATS boards (Greenhouse today), which is why the
   Greenhouse source was added.

## What still needs your hands

- Employer ATS pages: verified live that Greenhouse's public submit endpoint returns
  `captcha-failed` — submitting there needs you in a browser. Those applications are
  prepared (`status = ready`) with the employer URL and the cover letter.
- Every "listing" channel item in the Submission queue is a link for you to follow.

## Current live numbers

327 jobs discovered · 5 shortlisted · 4 prepared applications waiting on employer pages ·
0 sent (nothing has been emailed to any employer; all sends in testing used a fake Gmail).
