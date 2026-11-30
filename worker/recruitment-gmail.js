const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.compose'];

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
async function accessToken(db, env) {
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
export async function createApplicationDraft(db, env, { jobId, recipient, actor, overrideReview = false }) {
  if (!validEmail(recipient)) throw new Error('Enter a valid employer or recruiter application email address.');
  const job = await db.prepare('SELECT id, title, company, location, market, description, match_score, eligibility_status, url FROM recruitment_jobs WHERE id = ?').bind(jobId).first();
  if (!job) throw new Error('Job listing not found.');
  if (job.eligibility_status === 'ineligible') throw new Error('This role is marked ineligible and cannot receive an application draft.');
  if (!overrideReview && (job.eligibility_status === 'review_required' || job.eligibility_status === 'unknown')) {
    throw new Error('Eligibility is marked as ' + job.eligibility_status + '. Confirm manual review before creating an application draft, or set overrideReview to true.');
  }
  if (job.match_score < 60) throw new Error('This role does not meet the minimum 60% match threshold (current score: ' + job.match_score + '%).');
  const prior = await db.prepare('SELECT id, status FROM recruitment_applications WHERE job_id = ?').bind(jobId).first();
  if (prior) throw new Error('An application record already exists for this job (status: ' + prior.status + '). Duplicate blocked.');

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

  // If Gmail is NOT connected, create draft record in D1 for review
  if (!connection.connected) {
    await db.prepare(`INSERT INTO recruitment_applications (id, job_id, status, cover_letter, recipient_email, sent_to_email)
      VALUES (?, ?, 'draft_pending_gmail', ?, ?, ?)`)
      .bind(applicationId, jobId, body, recipient, recipient).run();
    await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
      .bind(actor, 'application_draft_saved_db', JSON.stringify({ applicationId, jobId, recipient, note: 'Saved in database; Gmail sync pending.' })).run();
    return {
      applicationId,
      draftId: null,
      recipient,
      subject,
      coverLetter: body,
      attachedCvUrl: 'https://coherence-mlambo.st10448252.workers.dev/Coherence-Mlambo-CV.pdf',
      status: 'draft_pending_gmail',
      message: 'Application draft created and saved to database. Connect Gmail to automatically push drafts to your Gmail drafts folder.',
    };
  }

  // If Gmail IS connected, create draft in Gmail + D1
  const { token, email } = await accessToken(db, env);
  const isMcp = actor === 'chatgpt' || actor === 'chatgpt-primary' || actor.startsWith('chatgpt') || actor.startsWith('mcp') || actor === 'system';
  const allowed = [actor.toLowerCase(), 'mcoherence@gmail.com', 'st10448252@vcconnect.edu.za'];
  if (!isMcp && !allowed.includes(email.toLowerCase())) {
    throw new Error('The connected Gmail account is not recognized. Reconnect Gmail.');
  }

  await db.prepare(`INSERT INTO recruitment_applications (id, job_id, status, cover_letter, recipient_email, sent_to_email)
    VALUES (?, ?, 'preparing', ?, ?, ?)`)
    .bind(applicationId, jobId, body, recipient, recipient).run();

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
  const application = await db.prepare(`SELECT a.id, a.job_id, a.status, a.gmail_draft_id, a.recipient_email, j.eligibility_status
    FROM recruitment_applications a JOIN recruitment_jobs j ON j.id = a.job_id WHERE a.id = ?`).bind(applicationId).first();
  if (!application || application.status !== 'draft' || !application.gmail_draft_id) throw new Error('Only an existing, unsent Gmail draft can be submitted.');
  if (application.eligibility_status === 'ineligible') throw new Error('Role is marked ineligible and cannot be submitted.');
  const lock = await db.prepare("UPDATE recruitment_applications SET status = 'sending', updated_at = datetime('now') WHERE id = ? AND status = 'draft'").bind(applicationId).run();
  if (!(lock.meta?.changes > 0)) throw new Error('This application is already being processed or has already been sent.');
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const counter = await db.prepare(`INSERT INTO recruitment_submission_days (day_sa, sent_count) VALUES (?, 1)
    ON CONFLICT(day_sa) DO UPDATE SET sent_count = sent_count + 1, updated_at = datetime('now')
    WHERE sent_count < 50 RETURNING sent_count`).bind(day).first();
  if (!counter) {
    await db.prepare("UPDATE recruitment_applications SET status = 'draft' WHERE id = ? AND status = 'sending'").bind(applicationId).run();
    throw new Error('Daily application limit of 50 has been reached.');
  }
  try {
    const { token, email } = await accessToken(db, env);
    const isMcp = actor === 'chatgpt' || actor === 'chatgpt-primary' || actor.startsWith('chatgpt') || actor.startsWith('mcp') || actor === 'system';
    const allowed = [actor.toLowerCase(), 'mcoherence@gmail.com', 'st10448252@vcconnect.edu.za'];
    if (!isMcp && !allowed.includes(email.toLowerCase())) throw new Error('The connected Gmail account is not recognized.');
    const response = await fetch(GMAIL_API + '/drafts/send', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ id: application.gmail_draft_id }),
    });
    const result = await response.json();
    if (!response.ok || !result.id) throw new Error(result.error?.message || 'Gmail send failed.');
    await db.prepare("UPDATE recruitment_applications SET status = 'sent', gmail_message_id = ?, submitted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?")
      .bind(result.id, applicationId).run();
    await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
      .bind(actor, 'gmail_application_sent', JSON.stringify({ applicationId, jobId: application.job_id, recipient: application.recipient_email })).run();
    return { sent: true, applicationId, recipient: application.recipient_email, sentToday: counter.sent_count };
  } catch (error) {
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
  for (const job of jobs) {
    // Only auto-draft when a genuine email address is explicitly provided in the job description.
    // Never guess unverified careers@ or recruitment@ mailboxes to avoid bounce rates on your personal Gmail.
    const emailMatch = (job.description || '').match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (!emailMatch) continue;
    const recipient = emailMatch[0];
    try {
      await createApplicationDraft(db, env, {
        jobId: job.id,
        recipient,
        actor: 'system',
        overrideReview: true,
      });
      drafted++;
    } catch (e) {
      console.error('Failed to auto-draft for job', job.id, e);
    }
  }
  return { drafted, total: jobs.length };
}

export async function autoApply(db, env) {
  const connection = await gmailConnectionStatus(db);
  if (!connection.connected) return { sent: 0, drafted: 0, error: 'Gmail not connected' };

  // First sync any existing pending drafts and auto-draft for newly shortlisted jobs
  await syncPendingDrafts(db, env);
  await autoDraftForShortlisted(db, env);

  // Find ready drafts waiting to be sent
  const pending = await db.prepare(`
    SELECT a.id, a.recipient_email, j.title, j.company
    FROM recruitment_applications a
    JOIN recruitment_jobs j ON j.id = a.job_id
    WHERE a.status = 'draft' AND a.gmail_draft_id IS NOT NULL
    LIMIT 20
  `).all();

  const drafts = pending.results || [];
  let sent = 0;
  const errors = [];

  for (const draft of drafts) {
    try {
      const result = await sendApplicationDraft(db, env, {
        applicationId: draft.id,
        actor: 'system',
      });
      if (result.sent) sent++;
    } catch (err) {
      errors.push({ id: draft.id, company: draft.company, error: err.message });
      console.error('Failed to auto-send application', draft.id, err);
    }
  }

  return { sent, totalAttempted: drafts.length, errors };
}
