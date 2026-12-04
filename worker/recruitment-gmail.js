const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
// gmail.readonly lets the reply sync see what came back, so a follow-up is never
// sent to a business that has already answered.
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.compose', 'https://www.googleapis.com/auth/gmail.readonly'];

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const enc = new TextEncoder();
const b64url = (bytes) => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
};
const unb64url = (value) => {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
};
const random = (length = 32) => {
  const bytes = new Uint8Array(length); crypto.getRandomValues(bytes); return bytes;
};
const sha256 = async (value) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(value)));
const safeHeader = (value) => String(value || '').replace(/[\r\n]+/g, ' ').trim();
const validEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);

// Many employers do not publish a mailbox; they take applications through an ATS.
// A job-board listing URL is not an application route, an ATS one is.
const ATS_HOSTS = [
  'greenhouse.io', 'lever.co', 'ashbyhq.com', 'workable.com', 'teamtailor.com', 'recruitee.com',
  'bamboohr.com', 'smartrecruiters.com', 'jobvite.com', 'applytojob.com', 'myworkdayjobs.com',
  'workday.com', 'icims.com', 'taleo.net', 'successfactors.com', 'personio.de', 'personio.com',
  'zohorecruit.com', 'breezy.hr', 'comeet.com', 'jazzhr.com', 'hirehive.com', 'pinpointhq.com',
  'hirewithgoogle.com', 'jobs.lever.co', 'apply.workable.com', 'recruiting.paylocity.com',
  'hire.lever.co', 'boards.greenhouse.io', 'jobs.ashbyhq.com', 'careers-page.com',
]

// Bounces land on the candidate's own mailbox, so a guessed address costs a real
// bounced message and a lost application. Only addresses the listing publishes are used,
// and anything that is clearly not a hiring mailbox is dropped.
const GENERIC_LOCAL = /^(info|hello|hi|contact|enquiries|enquiry|support|help|admin|office|team|mail|sales|marketing|press|media|billing|accounts|privacy|legal|webmaster|postmaster|abuse|noreply|no-reply|donotreply|notifications?|alerts?|system)$/i
const HIRING_LOCAL = /^(jobs|job|careers?|recruit(ing|ment)?|hiring|talent|hr|people|apply|applications?|vacanc(y|ies)|work|joinus|join)$/i
const JOB_BOARD_HOSTS = /(^|\.)(remoteok\.com|remotive\.com|jobicy\.com|himalayas\.app|arbeitnow\.com|adzuna\.[a-z.]+|linkedin\.com|indeed\.[a-z.]+|pnet\.co\.za|wellfound\.com|glassdoor\.[a-z.]+|weworkremotely\.com|stackoverflow\.com)$/i

// Finds an employer ATS application URL written inside a listing's text.
// Only hosts that are genuinely an employer application system qualify; a link back
// to the job board itself never does.
export function atsLinkIn(description) {
  const text = String(description || '');
  const urls = text.match(/https?:\/\/[^\s"'<>)\]]+/g) || [];
  for (const raw of urls) {
    try {
      const url = new URL(raw.replace(/[.,;:]+$/, ''));
      const host = url.hostname.replace(/^www\./, '');
      if (JOB_BOARD_HOSTS.test(host)) continue;
      if (ATS_HOSTS.some(h => host === h || host.endsWith('.' + h))) return url.toString();
    } catch { /* not a URL */ }
  }
  return null;
}

// Stable employer identity: the same employer normalises to one key, so the database can
// enforce a single application per employer across concurrent runs and later days.
export function employerKey(company) {
  return String(company || '').normalize('NFKC').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Where this listing accepts an application: an ATS / employer application page, else an employer mailbox.
export function applicationChannel(job) {
  const email = employerEmail(job.description);
  const raw = String(job.url || '');
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, '');
    const isAts = ATS_HOSTS.some(h => host === h || host.endsWith('.' + h));
    const isBoard = JOB_BOARD_HOSTS.test(host);
    if (isAts && !isBoard) return { kind: 'ats', url: url.toString(), email };
    // A job board page is not an application route, but the listing often carries the
    // employer's own application page in its text. That page is the real channel.
    if (isBoard) {
      const linked = atsLinkIn(job.description);
      if (linked) return { kind: 'ats', url: linked, email };
      if (email) return { kind: 'email', email, url: null };
      return { kind: 'listing', email: null, url: url.toString() };
    }
  } catch { /* unparsable URL: fall through to email */ }
  if (email) return { kind: 'email', email, url: null };
  return { kind: 'none', email: null, url: null };
}

// Pulls a real employer application mailbox out of a job listing.
// Rejects the candidate's own address and anything that looks like an asset filename.
function employerEmail(description) {
  const text = String(description || '');
  const own = /(mlamboitbrothers|mcoherence|st10448252)@/i;
  const found = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  const clean = [];
  for (const candidate of found) {
    const email = candidate.replace(/[.,;:)]+$/, '');
    if (own.test(email)) continue;
    if (/\.(png|jpe?g|gif|webp|svg|css|js)$/i.test(email)) continue;
    if (/^(noreply|no-reply|donotreply)@/i.test(email)) continue;
    // Placeholder / example domains are never real mailboxes.
    if (/@(example\.(com|org|net)|domain\.com|email\.com|yourcompany\.com|company\.com|test\.com)$/i.test(email)) continue;
    clean.push(email);
  }
  // Prefer an address that is clearly a hiring mailbox, then any non-generic one.
  const hiring = clean.find(e => HIRING_LOCAL.test(e.split('@')[0]));
  if (hiring) return hiring;
  const specific = clean.find(e => !GENERIC_LOCAL.test(e.split('@')[0]));
  return specific || null;
}

// True when the listing itself publishes an address an application may be sent to.
export function hasVerifiedApplicationEmail(job) {
  return Boolean(employerEmail(job && job.description));
}

async function encryptionKey(env) {
  if (!env.GOOGLE_TOKEN_ENCRYPTION_KEY) throw new Error('Missing GOOGLE_TOKEN_ENCRYPTION_KEY Worker secret.');
  const raw = unb64url(env.GOOGLE_TOKEN_ENCRYPTION_KEY);
  if (raw.length !== 32) throw new Error('GOOGLE_TOKEN_ENCRYPTION_KEY must be a base64url-encoded 32-byte key.');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function encryptToken(token, env) {
  const iv = random(12), key = await encryptionKey(env);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(token));
  return { ciphertext: b64url(new Uint8Array(ciphertext)), iv: b64url(iv) };
}
async function decryptToken(row, env) {
  const key = await encryptionKey(env);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64url(row.refresh_token_iv) }, key, unb64url(row.refresh_token_ciphertext));
  return new TextDecoder().decode(plain);
}
// The agency OS reuses the same Gmail connection, so this is exported rather than
// duplicated. It returns the access token and the connected mailbox address.
export async function accessToken(db, env) {
  const row = await db.prepare('SELECT connected_email, refresh_token_ciphertext, refresh_token_iv FROM recruitment_google_connection WHERE id = 1').first();
  if (!row) throw new Error('Gmail is not connected. Connect Gmail from the Recruitment dashboard first.');
  const refreshToken = await decryptToken(row, env);
  const response = await fetch(GOOGLE_TOKEN, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: refreshToken, grant_type: 'refresh_token' }),
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) throw new Error('Google could not refresh the Gmail connection. Reconnect Gmail.');
  return { token: data.access_token, email: row.connected_email };
}
function requireGoogleConfig(env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_TOKEN_ENCRYPTION_KEY) {
    throw new Error('Google OAuth is not configured. Add the required Worker secrets before connecting Gmail.');
  }
}
export async function googleOAuthStart(request, env, db, actor) {
  requireGoogleConfig(env);
  const state = b64url(random(32));
  const verifier = b64url(random(48));
  const challenge = b64url(await sha256(verifier));
  const stateHash = b64url(await sha256(state));
  await db.prepare('DELETE FROM recruitment_google_oauth_states WHERE expires_at < ?').bind(Math.floor(Date.now() / 1000)).run();
  await db.prepare('INSERT INTO recruitment_google_oauth_states (state_hash, actor_email, code_verifier, expires_at) VALUES (?, ?, ?, ?)')
    .bind(stateHash, actor, verifier, Math.floor(Date.now() / 1000) + 600).run();
  const redirectUri = new URL('/api/recruitment/oauth/google/callback', request.url).toString();
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code',
    scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent',
    include_granted_scopes: 'true', state, code_challenge: challenge, code_challenge_method: 'S256',
  });
  return Response.redirect(GOOGLE_AUTH + '?' + params.toString(), 302);
}
export async function googleOAuthCallback(request, env, db, actor) {
  requireGoogleConfig(env);
  const url = new URL(request.url);
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  const error = url.searchParams.get('error');
  if (error) return new Response('Google authorisation was cancelled or denied. Return to the Recruitment dashboard and try again.', { status: 400 });
  if (!state || !code) return new Response('Missing OAuth state or authorisation code.', { status: 400 });
  const stateHash = b64url(await sha256(state));
  const saved = await db.prepare('SELECT actor_email, code_verifier, expires_at FROM recruitment_google_oauth_states WHERE state_hash = ?').bind(stateHash).first();
  await db.prepare('DELETE FROM recruitment_google_oauth_states WHERE state_hash = ?').bind(stateHash).run();
  if (!saved || saved.actor_email.toLowerCase() !== actor.toLowerCase() || saved.expires_at < Math.floor(Date.now() / 1000)) {
    return new Response('OAuth state validation failed. Restart Gmail connection from the dashboard.', { status: 400 });
  }
  const redirectUri = new URL('/api/recruitment/oauth/google/callback', request.url).toString();
  const tokenResponse = await fetch(GOOGLE_TOKEN, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: saved.code_verifier,
    }),
  });
  const tokens = await tokenResponse.json();
  if (!tokenResponse.ok || !tokens.access_token) return new Response('Google token exchange failed. Check the OAuth client and exact redirect URI.', { status: 400 });
  const userResponse = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { authorization: 'Bearer ' + tokens.access_token } });
  const profile = await userResponse.json();
  if (!userResponse.ok || !profile.email || profile.verified_email !== true) return new Response('Could not verify the connected Google account email.', { status: 400 });
  const allowed = [actor.toLowerCase(), 'mcoherence@gmail.com', 'st10448252@vcconnect.edu.za'];
  if (!allowed.includes(profile.email.toLowerCase())) {
    return new Response('The Google account (' + safeHeader(profile.email) + ') is not authorized. Sign in with mcoherence@gmail.com.', { status: 403 });
  }
  if (!tokens.refresh_token) return new Response('Google did not return an offline refresh token. Revoke this app in your Google Account and reconnect with consent.', { status: 400 });
  const encrypted = await encryptToken(tokens.refresh_token, env);
  await db.prepare(`INSERT INTO recruitment_google_connection (id, connected_email, refresh_token_ciphertext, refresh_token_iv, updated_at)
    VALUES (1, ?, ?, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET connected_email=excluded.connected_email, refresh_token_ciphertext=excluded.refresh_token_ciphertext, refresh_token_iv=excluded.refresh_token_iv, updated_at=datetime('now')`)
    .bind(profile.email, encrypted.ciphertext, encrypted.iv).run();
  await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
    .bind(actor, 'gmail_oauth_connected', JSON.stringify({ email: profile.email, scopes: SCOPES })).run();
  return Response.redirect(new URL('/recruitment?gmail=connected', request.url).toString(), 302);
}
export async function gmailConnectionStatus(db) {
  const row = await db.prepare('SELECT connected_email, updated_at FROM recruitment_google_connection WHERE id = 1').first();
  return row ? { connected: true, email: row.connected_email, connectedAt: row.updated_at } : { connected: false, email: null, connectedAt: null };
}
export async function createApplicationDraft(db, env, { jobId, recipient, applyUrl = null, channelKind = null, actor, overrideReview = false }) {
  const channelLink = applyUrl && /^https:\/\//i.test(applyUrl) ? applyUrl : null;
  if (!channelLink && !validEmail(recipient)) throw new Error('Enter a valid employer or recruiter application email address, or an https application page.');
  const job = await db.prepare('SELECT id, title, company, location, market, description, match_score, eligibility_status, url FROM recruitment_jobs WHERE id = ?').bind(jobId).first();
  if (!job) throw new Error('Job listing not found.');
  if (job.eligibility_status === 'ineligible') throw new Error('This role is marked ineligible and cannot receive an application draft.');
  if (!overrideReview && (job.eligibility_status === 'review_required' || job.eligibility_status === 'unknown')) {
    throw new Error('Eligibility is marked as ' + job.eligibility_status + '. Confirm manual review before creating an application draft, or set overrideReview to true.');
  }
  if (job.match_score < 60) throw new Error('This role does not meet the minimum 60% match threshold (current score: ' + job.match_score + '%).');
  const prior = await db.prepare('SELECT id, status FROM recruitment_applications WHERE job_id = ?').bind(jobId).first();
  if (prior) throw new Error('An application record already exists for this job (status: ' + prior.status + '). Duplicate blocked.');
  const channelRecipient = channelLink ? null : recipient;

  const applicationId = crypto.randomUUID();
  const subject = 'Application: ' + safeHeader(job.title) + ' - Coherence Mlambo';
  const body = [
    'Dear Hiring Team,', '',
    'I am writing to apply for the ' + job.title + ' position at ' + job.company + '.',
    '',
    'I am currently studying towards the IIE Bachelor of Computer and Information Sciences in Application Development at Emeris in Pietermaritzburg (February 2025 – November 2027; currently in my second year). I also completed a Higher Certificate in Mobile Application and Web Development (February – November 2024).',
    '',
    'Through my freelance development work with Mlambo I.T. Solutions, I have worked on website and application projects and client requirements. My technical toolkit includes HTML, CSS, JavaScript, TypeScript, PHP, MySQL, React, React Native, Kotlin, Expo, Android Studio, Git and API integration.',
    '',
    'I would welcome the opportunity to discuss how my current studies and practical development experience could contribute to your team.',
    '',
    'Kind regards,', 'Coherence Tasimba Mlambo',
    '+27 61 483 7443', 'GitHub: https://github.com/coherenceT',
    'Portfolio: https://coherence-mlambo.st10448252.workers.dev',
    'CV: https://coherence-mlambo.st10448252.workers.dev/Coherence-Mlambo-CV.pdf',
    '', 'Vacancy: ' + job.url,
  ].join('\r\n');

  const connection = await gmailConnectionStatus(db);

  // Gmail is the only delivery channel. Without it nothing can be submitted,
  // so fail loudly instead of parking a record that will never be sent.
  if (!connection.connected) {
    throw new Error('Gmail is not connected, so no application can be drafted or submitted. Connect Gmail from the Recruitment dashboard first.');
  }

  // If Gmail IS connected, create draft in Gmail + D1
  const { token, email } = await accessToken(db, env);
  // The connected mailbox is the user's own: the OAuth consent is the authorisation.
  if (!email) throw new Error('The Gmail connection is missing an account email. Reconnect Gmail.');

  // ATS channel: there is no mailbox to draft to. The employer takes the application
  // through its own application page, which needs the candidate's hands (sign-in, CAPTCHA,
  // employer-specific questions). Record it as ready for submission instead of pretending.
  if (channelLink) {
    // The channel is recorded with the record, so the dashboard and the report can tell
    // an employer ATS page apart from a job-board listing the application is reached through.
    const linkChannel = String(channelKind || 'ats');
    await db.prepare(`INSERT INTO recruitment_applications (id, job_id, status, cover_letter, recipient_email, apply_url, channel)
      VALUES (?, ?, 'ready', ?, NULL, ?, ?)`)
      .bind(applicationId, jobId, body, channelLink, linkChannel).run();
    await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
      .bind(actor, 'application_ready_' + linkChannel, JSON.stringify({ applicationId, jobId, applyUrl: channelLink })).run();
    return {
      applicationId,
      channel: linkChannel,
      applyUrl: channelLink,
      coverLetter: body,
      status: 'ready',
      message: linkChannel === 'listing'
        ? 'This job was found on a job board that does not publish an application address. The link opens the listing; follow it to the employer page to apply. Nothing is sent by email for this one.'
        : 'This employer takes applications through its own application page. Open it and submit with the prepared cover letter — nothing is sent by email for this one.',
    };
  }

  await db.prepare(`INSERT INTO recruitment_applications (id, job_id, status, cover_letter, recipient_email, sent_to_email, apply_url)
    VALUES (?, ?, 'preparing', ?, ?, ?, ?)`)
    .bind(applicationId, jobId, body, recipient, recipient, job.url || null).run();

  try {
    const mime = [
      'To: ' + safeHeader(recipient),
      'Subject: =?UTF-8?B?' + btoa(unescape(encodeURIComponent(subject))) + '?=',
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: 8bit', '', body,
    ].join('\r\n');
    const raw = b64url(enc.encode(mime));
    const response = await fetch(GMAIL_API + '/drafts', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { raw } }),
    });
    const result = await response.json();
    if (!response.ok || !result.id) throw new Error('Gmail draft creation failed: ' + (result.error?.message || response.status));
    await db.prepare("UPDATE recruitment_applications SET status = 'draft', gmail_draft_id = ?, gmail_message_id = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(result.id, result.message?.id || null, applicationId).run();
    await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
      .bind(actor, 'gmail_application_draft_created', JSON.stringify({ applicationId, jobId, recipient, gmailDraftId: result.id })).run();
    return {
      applicationId,
      draftId: result.id,
      recipient,
      subject,
      coverLetter: body,
      attachedCvUrl: 'https://coherence-mlambo.st10448252.workers.dev/Coherence-Mlambo-CV.pdf',
      status: 'draft',
      message: 'Draft successfully created in your Gmail account. Review it in Gmail Drafts before sending.',
    };
  } catch (error) {
    await db.prepare("UPDATE recruitment_applications SET status = 'draft_failed', updated_at = datetime('now') WHERE id = ?").bind(applicationId).run();
    throw error;
  }
}
export async function sendApplicationDraft(db, env, { applicationId, actor }) {
  if (env.APPLICATION_SENDING_ENABLED !== 'true' || env.APPLICATIONS_AUTHORIZED !== 'true') {
    throw new Error('Sending is locked. It requires separate explicit authorisation and APPLICATION_SENDING_ENABLED=true in Worker secrets.');
  }
  const application = await db.prepare(`SELECT a.id, a.job_id, a.status, a.gmail_draft_id, a.recipient_email, j.eligibility_status, j.company
    FROM recruitment_applications a JOIN recruitment_jobs j ON j.id = a.job_id WHERE a.id = ?`).bind(applicationId).first();
  if (!application || application.status !== 'draft' || !application.gmail_draft_id) throw new Error('Only an existing, unsent Gmail draft can be submitted.');
  if (application.eligibility_status !== 'likely_eligible') throw new Error('Role is not explicitly marked likely eligible and cannot be submitted.');
  const key = employerKey(application.company);
  if (!key) throw new Error('Employer is unknown, so one application per employer cannot be guaranteed.');
  // Legacy submissions predate the claim ledger, so still check terminal rows for them.
  const priorApplications = await db.prepare(`SELECT j.company FROM recruitment_applications a JOIN recruitment_jobs j ON j.id = a.job_id
    WHERE a.status IN ('sent', 'sending', 'send_unknown') AND a.id <> ?`).bind(applicationId).all();
  for (const prior of priorApplications.results || []) {
    if (employerKey(prior.company) === key) throw new Error('An application has already been sent or is unresolved for this employer.');
  }
  const lock = await db.prepare("UPDATE recruitment_applications SET status = 'sending', updated_at = datetime('now') WHERE id = ? AND status = 'draft'").bind(applicationId).run();
  if (!(lock.meta?.changes > 0)) throw new Error('This application is already being processed or has already been sent.');
  // The employer key is the primary key, so exactly one concurrent run can claim it and
  // the claim survives into later days.
  const claim = await db.prepare("INSERT OR IGNORE INTO recruitment_employer_claims (employer_key, application_id, state) VALUES (?, ?, 'claimed')").bind(key, applicationId).run();
  if (!(claim.meta?.changes > 0)) {
    await db.prepare("UPDATE recruitment_applications SET status = 'draft' WHERE id = ? AND status = 'sending'").bind(applicationId).run();
    throw new Error('An application has already been sent, claimed, or left unresolved for this employer.');
  }
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  // Reserve one slot before sending. sent_count counts confirmed sends; reserved_count
  // holds in-flight and unresolved sends so the 50-message ceiling still holds.
  const reserved = await db.prepare(`INSERT INTO recruitment_submission_days (day_sa, sent_count, reserved_count) VALUES (?, 0, 1)
    ON CONFLICT(day_sa) DO UPDATE SET reserved_count = reserved_count + 1, updated_at = datetime('now')
    WHERE sent_count + reserved_count < 50 RETURNING reserved_count`).bind(day).first();
  if (!reserved) {
    await db.prepare("UPDATE recruitment_applications SET status = 'draft' WHERE id = ? AND status = 'sending'").bind(applicationId).run();
    await db.prepare("DELETE FROM recruitment_employer_claims WHERE application_id = ? AND state = 'claimed'").bind(applicationId).run();
    throw new Error('Daily application limit of 50 confirmed sends has been reached.');
  }
  try {
    const { token } = await accessToken(db, env);
    const response = await fetch(GMAIL_API + '/drafts/send', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ id: application.gmail_draft_id }),
    });
    const result = await response.json();
    if (!response.ok || !result.id) throw new Error(result.error?.message || 'Gmail send failed.');
    await db.prepare("UPDATE recruitment_applications SET status = 'sent', gmail_message_id = ?, submitted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?")
      .bind(result.id, applicationId).run();
    // Only a confirmed send moves the reservation into the confirmed count.
    await db.prepare("UPDATE recruitment_submission_days SET sent_count = sent_count + 1, reserved_count = reserved_count - 1, updated_at = datetime('now') WHERE day_sa = ?").bind(day).run();
    await db.prepare("UPDATE recruitment_employer_claims SET state = 'confirmed', updated_at = datetime('now') WHERE employer_key = ? AND state = 'claimed'").bind(key).run();
    const confirmed = await db.prepare('SELECT sent_count FROM recruitment_submission_days WHERE day_sa = ?').bind(day).first();
    await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
      .bind(actor, 'gmail_application_sent', JSON.stringify({ applicationId, jobId: application.job_id, recipient: application.recipient_email })).run();
    return { sent: true, applicationId, recipient: application.recipient_email, sentToday: confirmed?.sent_count ?? 1 };
  } catch (error) {
    // Keep the reservation and the claim: Gmail may have delivered it, so the slot stays
    // spent and the application can never be retried automatically or manually.
    await db.prepare("UPDATE recruitment_employer_claims SET state = 'uncertain', updated_at = datetime('now') WHERE employer_key = ? AND state = 'claimed'").bind(key).run();
    await db.prepare("UPDATE recruitment_applications SET status = 'send_unknown', updated_at = datetime('now') WHERE id = ? AND status = 'sending'").bind(applicationId).run();
    await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
      .bind(actor, 'gmail_application_send_outcome_unknown', JSON.stringify({ applicationId, reason: String(error.message || error) })).run();
    throw new Error('Gmail did not confirm the result. This application is locked to prevent a duplicate send. Check Gmail Sent before taking any further action.');
  }
}

export async function syncPendingDrafts(db, env) {
  const connection = await gmailConnectionStatus(db);
  if (!connection.connected) return { synced: 0, error: 'Gmail not connected' };
  const rows = await db.prepare("SELECT id, job_id, cover_letter, recipient_email FROM recruitment_applications WHERE status = 'draft_pending_gmail'").all();
  const pending = rows.results || [];
  let synced = 0;
  const { token } = await accessToken(db, env);
  for (const app of pending) {
    try {
      const job = await db.prepare("SELECT title, company FROM recruitment_jobs WHERE id = ?").bind(app.job_id).first();
      const subject = 'Application: ' + safeHeader(job?.title || 'Developer') + ' - Coherence Mlambo';
      const mime = [
        'To: ' + safeHeader(app.recipient_email),
        'Subject: =?UTF-8?B?' + btoa(unescape(encodeURIComponent(subject))) + '?=',
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: 8bit', '', app.cover_letter,
      ].join('\r\n');
      const raw = b64url(enc.encode(mime));
      const response = await fetch(GMAIL_API + '/drafts', {
        method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ message: { raw } }),
      });
      const result = await response.json();
      if (response.ok && result.id) {
        await db.prepare("UPDATE recruitment_applications SET status = 'draft', gmail_draft_id = ?, gmail_message_id = ?, updated_at = datetime('now') WHERE id = ?")
          .bind(result.id, result.message?.id || null, app.id).run();
        synced++;
      }
    } catch (e) {
      console.error('Failed to sync draft', app.id, e);
    }
  }
  return { synced, total: pending.length };
}

export async function autoDraftForShortlisted(db, env) {
  const connection = await gmailConnectionStatus(db);
  if (!connection.connected) return { drafted: 0, error: 'Gmail not connected' };
  const shortlisted = await db.prepare(`
    SELECT j.id, j.title, j.company, j.location, j.market, j.description, j.match_score, j.eligibility_status, j.url
    FROM recruitment_jobs j
    LEFT JOIN recruitment_applications a ON a.job_id = j.id
    WHERE j.status = 'shortlisted' AND a.id IS NULL
    LIMIT 10
  `).all();
  const jobs = shortlisted.results || [];
  let drafted = 0;
  const skipped = [];
  const channels = [];
  for (const job of jobs) {
    // Never guess a careers@ or recruitment@ mailbox: an application goes to an address the
    // listing actually publishes, or to the employer's own ATS application page.
    const channel = applicationChannel(job);
    if (channel.kind === 'listing') {
      // Keep it in the queue as a link to follow on the employer's page. Never reported as sent.
      const created = await createApplicationDraft(db, env, {
        jobId: job.id, recipient: '', applyUrl: channel.url, channelKind: channel.kind, actor: 'auto-draft',
      }).catch(error => ({ error: error.message }));
      if (created && created.error) skipped.push({ jobId: job.id, company: job.company, reason: created.error });
      else { channels.push({ jobId: job.id, company: job.company, channel: 'listing' }); drafted++; }
      continue;
    }
    if (channel.kind === 'none') {
      skipped.push({ jobId: job.id, company: job.company, reason: 'no_published_email_or_ats_page' });
      continue;
    }
    try {
      // An employer ATS page that also publishes a hiring address gets an email
      // application (sendable), not just a manual link. Only fall back to the
      // ready/link queue when no address was published.
      const byEmail = channel.kind === 'email' || (channel.kind === 'ats' && Boolean(channel.email))
      await createApplicationDraft(db, env, {
        jobId: job.id,
        recipient: channel.email || '',
        applyUrl: byEmail ? null : channel.url,
        channelKind: byEmail ? 'email' : channel.kind,
        actor: 'system',
        // Only skip the review gate when the listing itself shows the role is open to SA/remote applicants.
        overrideReview: job.eligibility_status === 'likely_eligible',
      });
      drafted++;
      channels.push({ jobId: job.id, company: job.company, channel: byEmail ? 'email' : channel.kind });
    } catch (e) {
      skipped.push({ jobId: job.id, company: job.company, reason: String(e.message || e) });
      console.error('Failed to auto-draft for job', job.id, e);
    }
  }
  return { drafted, total: jobs.length, skipped, channels };
}

// A Worker can be evicted between locking an application and recording Gmail's answer.
// Those rows stay 'sending', holding both a quota slot and the employer claim. Recover
// them as uncertain so the queue is honest; the claim and reservation are retained, so
// the application is never resent.
export async function recoverStaleSends(db, { olderThanMinutes = 15 } = {}) {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  const stale = await db.prepare("SELECT id FROM recruitment_applications WHERE status = 'sending' AND updated_at < ?").bind(cutoff).all();
  let recovered = 0;
  for (const row of stale.results || []) {
    await db.prepare("UPDATE recruitment_applications SET status = 'send_unknown', updated_at = datetime('now') WHERE id = ? AND status = 'sending'").bind(row.id).run();
    await db.prepare("UPDATE recruitment_employer_claims SET state = 'uncertain', updated_at = datetime('now') WHERE application_id = ? AND state = 'claimed'").bind(row.id).run();
    await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
      .bind('system', 'gmail_application_send_recovered_unknown', JSON.stringify({ applicationId: row.id, olderThanMinutes })).run();
    recovered++;
  }
  return recovered;
}

// Removes roles that auto-apply can never submit: not shortlisted, no application yet,
// and no hiring mailbox published in the listing. The shortlist and anything already
// applied to are always kept.
export async function purgeUnappliableJobs(db) {
  const rows = await db.prepare('SELECT id, url, description FROM recruitment_jobs WHERE status <> ?').bind('shortlisted').all();
  const apps = await db.prepare('SELECT job_id FROM recruitment_applications').all();
  const applied = new Set((apps.results || []).map(row => row.job_id));
  const doomed = [];
  for (const job of rows.results || []) {
    if (applied.has(job.id)) continue;
    if (applicationChannel(job).email) continue;
    doomed.push(job.id);
  }
  // Delete in batches: one statement per row would exhaust the subrequest budget.
  for (let i = 0; i < doomed.length; i += 40) {
    const chunk = doomed.slice(i, i + 40);
    await db.batch(chunk.map(id => db.prepare('DELETE FROM recruitment_jobs WHERE id = ?').bind(id)));
  }
  return doomed.length;
}

// A role that publishes a hiring mailbox and is assessed likely eligible is exactly what
// auto-apply can use, even when its keyword score missed the shortlist cutoff.
export async function promoteEmailEligibleJobs(db) {
  const rows = await db.prepare("SELECT id, url, description, eligibility_status FROM recruitment_jobs WHERE status = 'discovered'").all();
  const promote = (rows.results || []).filter(job => job.eligibility_status === 'likely_eligible' && applicationChannel(job).email);
  for (let i = 0; i < promote.length; i += 40) {
    await db.batch(promote.slice(i, i + 40).map(job => db.prepare("UPDATE recruitment_jobs SET status = 'shortlisted' WHERE id = ? AND status = 'discovered'").bind(job.id)));
  }
  return promote.length;
}

export async function autoApply(db, env) {
  const recovered = await recoverStaleSends(db);
  const promoted = await promoteEmailEligibleJobs(db);
  const connection = await gmailConnectionStatus(db);
  if (!connection.connected) return { sent: 0, drafted: 0, recovered, promoted, error: 'Gmail not connected' };

  await syncPendingDrafts(db, env);
  const preparation = await autoDraftForShortlisted(db, env);

  // Automatically submit only verified-email drafts for roles explicitly assessed as
  // likely eligible. ATS and job-board links require the candidate to complete forms,
  // account creation, CAPTCHA, and employer-specific questions, so they stay manual.
  const pending = await db.prepare(`
    SELECT a.id, a.recipient_email, a.gmail_draft_id, j.company, j.description, j.url, j.eligibility_status
    FROM recruitment_applications a JOIN recruitment_jobs j ON j.id = a.job_id
    WHERE a.status = 'draft' AND a.gmail_draft_id IS NOT NULL AND a.recipient_email IS NOT NULL
    ORDER BY a.created_at ASC LIMIT 10
  `).all();
  const errors = [...(preparation.skipped || [])];
  let sent = 0;
  const employersSent = new Set();
  // Read every claimed and terminal employer once: per-draft lookups would exhaust the
  // per-invocation subrequest budget once a run has many applications.
  const terminalRows = await db.prepare(`SELECT j.company FROM recruitment_applications a JOIN recruitment_jobs j ON j.id = a.job_id
    WHERE a.status IN ('sent', 'sending', 'send_unknown')`).all();
  const usedEmployers = new Set((terminalRows.results || []).map(row => employerKey(row.company)));
  const claimRows = await db.prepare('SELECT employer_key FROM recruitment_employer_claims').all();
  const claimedEmployers = new Set((claimRows.results || []).map(row => row.employer_key));
  for (const draft of pending.results || []) {
    const job = draft;
    if (job.eligibility_status !== 'likely_eligible') continue;
    if (!String(job.description || '').toLowerCase().includes(String(draft.recipient_email).toLowerCase())) {
      errors.push({ id: draft.id, company: job.company, reason: 'recipient_not_published_in_listing' });
      continue;
    }
    const channel = applicationChannel(job);
    const publishedEmail = channel.email && channel.email.toLowerCase();
    const recipient = String(draft.recipient_email || '').toLowerCase();
    if (!publishedEmail || recipient !== publishedEmail) {
      errors.push({ id: draft.id, company: job.company, reason: 'recipient_not_published_in_listing' });
      continue;
    }
    const key = employerKey(job.company);
    if (employersSent.has(key) || claimedEmployers.has(key) || usedEmployers.has(key)) {
      errors.push({ id: draft.id, company: job.company, reason: 'employer_already_applied' });
      continue;
    }
    try {
      const result = await sendApplicationDraft(db, env, { applicationId: draft.id, actor: 'system' });
      if (result.sent) { sent++; employersSent.add(key); }
    } catch (error) {
      errors.push({ id: draft.id, company: job.company, reason: String(error.message || error) });
    }
  }

  // Applications waiting on an employer's own application page remain visible for manual submission.
  const atsRows = await db.prepare("SELECT a.id, a.apply_url, j.company, j.title FROM recruitment_applications a LEFT JOIN recruitment_jobs j ON j.id = a.job_id WHERE a.status = 'ready' LIMIT 20").all();
  const waitingOnAts = (atsRows.results || []).map(r => ({ id: r.id, company: r.company, title: r.title, applyUrl: r.apply_url }));
  return { sent, totalAttempted: (pending.results || []).length, drafted: preparation.drafted || 0, totalPrepared: preparation.total || 0, recovered, promoted, errors, waitingOnAts };
}
