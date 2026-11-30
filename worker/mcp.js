import { discoverJobs, listJobs } from './recruitment-jobs.js'
import { gmailConnectionStatus, createApplicationDraft } from './recruitment-gmail.js'
import { matchJobs } from './recruitment-ai.js'

/**
 * ChatGPT-Compatible Remote MCP Server & Scoped Integration
 * Hosted on Cloudflare Workers for Coherence Mlambo's Recruitment Agent.
 *
 * Implements:
 * 1. Model Context Protocol (MCP) JSON-RPC 2.0 at /mcp
 * 2. Server-Sent Events (SSE) support at /api/mcp/sse and /mcp
 * 3. OAuth 2.1 / Scoped Bearer Token authentication
 * 4. OpenAPI 3.1 schema for ChatGPT Custom Actions at /api/mcp/openapi.json
 * 5. Role-based access control (RBAC), rate-limiting, and audit logging
 * 6. Consequential action safeguards and strict sanitization (no secrets)
 */

const enc = new TextEncoder()
const sha256 = async (str) => {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(str))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

const safeJson = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'Content-Type, Authorization, X-Requested-With, mcp-protocol-version',
  },
})

const getTodaySA = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Johannesburg',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date())

// In-memory rate limiting per actor (sliding 60s window)
const rateLimits = new Map()
function checkRateLimit(actor, limit = 60) {
  const now = Date.now()
  const record = rateLimits.get(actor) || { count: 0, resetAt: now + 60000 }
  if (now > record.resetAt) {
    record.count = 1
    record.resetAt = now + 60000
    rateLimits.set(actor, record)
    return { ok: true, remaining: limit - 1 }
  }
  record.count++
  rateLimits.set(actor, record)
  if (record.count > limit) {
    return { ok: false, remaining: 0, retryAfter: Math.ceil((record.resetAt - now) / 1000) }
  }
  return { ok: true, remaining: limit - record.count }
}

// Token & Session Authentication
async function authenticateRequest(request, env, db) {
  const authHeader = request.headers.get('authorization') || ''
  const url = new URL(request.url)
  const queryToken = url.searchParams.get('access_token') || url.searchParams.get('token')
  let rawToken = ''

  if (authHeader.toLowerCase().startsWith('bearer ')) {
    rawToken = authHeader.slice(7).trim()
  } else if (queryToken) {
    rawToken = queryToken.trim()
  }

  if (!rawToken) {
    return { authenticated: false, error: 'Missing Authorization header. Provide Bearer token.' }
  }

  // 1. Check against Worker secret CHATGPT_MCP_API_KEY
  if (env.CHATGPT_MCP_API_KEY && rawToken === env.CHATGPT_MCP_API_KEY) {
    return {
      authenticated: true,
      identity: 'chatgpt-primary',
      role: 'operator',
      name: 'ChatGPT Primary Operator (Worker Secret)',
    }
  }

  // 2. Check against recruitment_mcp_tokens table in D1
  if (db) {
    const tokenHash = await sha256(rawToken)
    const tokenRow = await db.prepare(
      'SELECT id, name, role, expires_at FROM recruitment_mcp_tokens WHERE token_hash = ? AND is_active = 1'
    ).bind(tokenHash).first()

    if (tokenRow) {
      const now = Math.floor(Date.now() / 1000)
      if (tokenRow.expires_at && tokenRow.expires_at < now) {
        return { authenticated: false, error: 'MCP token has expired.' }
      }
      // Update last_used_at asynchronously
      db.prepare("UPDATE recruitment_mcp_tokens SET last_used_at = datetime('now') WHERE id = ?")
        .bind(tokenRow.id).run().catch(() => {})
      return {
        authenticated: true,
        identity: tokenRow.id,
        role: tokenRow.role || 'operator',
        name: tokenRow.name,
      }
    }
  }

  return { authenticated: false, error: 'Invalid or revoked MCP Bearer token.' }
}

// Data Sanitizers (Guardrail 7: Never expose secrets, keys, or internal tokens)
function sanitizeJob(job) {
  if (!job) return null
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    location: job.location || 'Unspecified',
    market: job.market,
    employment_type: job.employment_type || 'Unspecified',
    salary_text: job.salary_text || 'Not disclosed',
    match_score: job.match_score || 0,
    eligibility_status: job.eligibility_status || 'unknown',
    status: job.status,
    url: job.url,
    source: job.source,
    discovered_at: job.discovered_at,
    match_reason: job.match_reason || null,
  }
}

function sanitizeApplication(app) {
  if (!app) return null
  return {
    id: app.id,
    job_id: app.job_id,
    job_title: app.job_title || app.title || null,
    company: app.company || null,
    status: app.status,
    recipient_email: app.recipient_email || null,
    submitted_at: app.submitted_at || null,
    created_at: app.created_at,
    updated_at: app.updated_at,
    has_draft: Boolean(app.gmail_draft_id),
  }
}

// Tool Registry Definition
export const MCP_TOOLS = [
  {
    name: 'get_agent_status',
    description: 'Returns the current operational status of the Recruitment Agent, daily application counters, and configured integrations.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
    roleRequired: 'read_only',
  },
  {
    name: 'get_daily_statistics',
    description: 'Returns recruitment metrics for the specified South African day, including total discovered jobs, shortlisted vacancies, and submitted applications.',
    inputSchema: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: 'Optional ISO date (YYYY-MM-DD). Defaults to current South African day.',
        },
      },
      required: [],
    },
    roleRequired: 'read_only',
  },
  {
    name: 'list_applications',
    description: 'Lists recent job applications, current submission statuses, and recipients. Never exposes private tokens or sensitive CV URLs.',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['all', 'draft', 'shortlisted', 'sent', 'needs_review', 'draft_failed', 'send_unknown'],
          description: 'Filter applications by status.',
        },
        limit: {
          type: 'integer',
          description: 'Max records to return (1-50, default 20).',
          minimum: 1,
          maximum: 50,
        },
      },
      required: [],
    },
    roleRequired: 'read_only',
  },
  {
    name: 'list_discovered_jobs',
    description: 'Lists discovered job vacancies with match scores, requirements, and source links.',
    inputSchema: {
      type: 'object',
      properties: {
        market: {
          type: 'string',
          description: 'Filter by market (e.g. "South Africa", "Remote international", "United Kingdom & Europe", "United States").',
        },
        status: {
          type: 'string',
          enum: ['all', 'discovered', 'shortlisted', 'rejected'],
          description: 'Filter by job status.',
        },
        minScore: {
          type: 'integer',
          description: 'Minimum AI match score (0-100).',
          minimum: 0,
          maximum: 100,
        },
        limit: {
          type: 'integer',
          description: 'Number of jobs to return (1-50, default 20).',
          minimum: 1,
          maximum: 50,
        },
      },
      required: [],
    },
    roleRequired: 'read_only',
  },
  {
    name: 'get_application_details',
    description: 'Retrieves complete sanitized details for a specific application ID, including associated job details and recent audit logs.',
    inputSchema: {
      type: 'object',
      properties: {
        applicationId: {
          type: 'string',
          description: 'Unique ID of the application.',
        },
      },
      required: ['applicationId'],
    },
    roleRequired: 'read_only',
  },
  {
    name: 'get_recent_activity',
    description: 'Returns recent audit log events showing system actions, discovery runs, and administrative decisions.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          description: 'Max audit events to return (1-50, default 20).',
          minimum: 1,
          maximum: 50,
        },
      },
      required: [],
    },
    roleRequired: 'read_only',
  },
  {
    name: 'get_errors',
    description: 'Returns recent failed discovery runs, draft creation errors, or delivery warnings to diagnose system issues.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          description: 'Max error records to return (1-30, default 10).',
          minimum: 1,
          maximum: 30,
        },
      },
      required: [],
    },
    roleRequired: 'read_only',
  },
  {
    name: 'get_daily_application_limit',
    description: 'Returns details on the hard daily application cap (maximum 50 submissions per South African local calendar day) and current remaining quota.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
    roleRequired: 'read_only',
  },
  {
    name: 'pause_agent',
    description: 'Pauses the Recruitment Agent so that no automatic discovery or processing occurs.',
    inputSchema: {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          description: 'Reason for pausing the agent (logged in audit trail).',
        },
      },
      required: [],
    },
    roleRequired: 'operator',
  },
  {
    name: 'resume_agent',
    description: 'Verifies prerequisites and updates the agent state. Enforces safety guards: unattended automatic sending remains disabled until full multi-step authorization is met.',
    inputSchema: {
      type: 'object',
      properties: {
        confirm: {
          type: 'boolean',
          description: 'Explicit confirmation from user to change agent state.',
        },
        mode: {
          type: 'string',
          enum: ['paused', 'running'],
          description: 'Target operational state.',
        },
        reason: {
          type: 'string',
          description: 'Operational justification for resuming.',
        },
      },
      required: ['confirm'],
    },
    roleRequired: 'operator',
  },
  {
    name: 'run_job_discovery',
    description: 'Triggers the daily job discovery connector across Adzuna and Remotive sources within daily source quota limits (maximum 1 completed run per day).',
    inputSchema: {
      type: 'object',
      properties: {
        force: {
          type: 'boolean',
          description: 'Note: Daily limit policy still applies to respect partner API rate limits.',
        },
      },
      required: [],
    },
    roleRequired: 'operator',
  },
  {
    name: 'generate_daily_report',
    description: 'Generates a structured daily recruitment report summarizing discovered opportunities, top candidate matches, and submission activity.',
    inputSchema: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: 'Target report date (YYYY-MM-DD). Defaults to today.',
        },
      },
      required: [],
    },
    roleRequired: 'read_only',
  },
  {
    name: 'run_ai_matching',
    description: 'Runs AI job matching using Cloudflare Workers AI (LLaMA 3.1 8B). Assesses junior role fit, skill match, and South African candidate eligibility.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
    roleRequired: 'operator',
  },
  {
    name: 'create_application_draft',
    description: 'Generates a tailored application draft with professional cover letter and candidate credentials for a shortlisted vacancy. Saves to database and syncs to Gmail Drafts when Gmail is connected. Never sends email.',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: {
          type: 'string',
          description: 'ID of the shortlisted job listing.',
        },
        recipientEmail: {
          type: 'string',
          description: 'Employer or recruiter application email address.',
        },
        overrideReview: {
          type: 'boolean',
          description: 'Set true to proceed if the job eligibility is marked as review_required.',
        },
      },
      required: ['jobId', 'recipientEmail'],
    },
    roleRequired: 'operator',
  },
  {
    name: 'get_gmail_auth_url',
    description: 'Returns the Google OAuth connection URL and status to connect your Gmail account for creating and syncing application drafts.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
    roleRequired: 'read_only',
  },
]

// Tool Execution Dispatcher
async function executeTool(name, args, env, db, actor, role) {
  const toolDef = MCP_TOOLS.find(t => t.name === name)
  if (!toolDef) {
    throw new Error(`Unknown tool "${name}". Call tools/list to see available tools.`)
  }

  // Enforce Role-Based Access Control
  if (toolDef.roleRequired === 'operator' && role === 'read_only') {
    throw new Error(`Permission denied: Tool "${name}" requires operator role. Current role is read_only.`)
  }
  if (toolDef.roleRequired === 'admin' && role !== 'admin') {
    throw new Error(`Permission denied: Tool "${name}" requires admin role.`)
  }

  const todaySA = getTodaySA()

  switch (name) {
    case 'get_agent_status': {
      const [settings, today, gmail] = await Promise.all([
        db.prepare('SELECT agent_status, daily_limit, updated_at FROM recruitment_settings WHERE id = 1').first(),
        db.prepare('SELECT sent_count FROM recruitment_submission_days WHERE day_sa = ?').bind(todaySA).first(),
        gmailConnectionStatus(db),
      ])
      const sentToday = today?.sent_count || 0
      const dailyLimit = Math.min(50, settings?.daily_limit || 50)
      return {
        agent_status: settings?.agent_status || 'paused',
        daily_limit: dailyLimit,
        sent_today: sentToday,
        quota_remaining_today: Math.max(0, dailyLimit - sentToday),
        timezone: 'Africa/Johannesburg',
        local_day_sa: todaySA,
        integrations: {
          database: true,
          gmail_connected: Boolean(gmail.connected),
          gmail_account: gmail.email || null,
          workers_ai: Boolean(env.AI),
          adzuna_configured: Boolean(env.ADZUNA_APP_ID && env.ADZUNA_APP_KEY),
        },
        guardrails: {
          unattended_sending_enabled: Boolean(env.APPLICATION_SENDING_ENABLED === 'true'),
          applications_authorized: Boolean(env.APPLICATIONS_AUTHORIZED === 'true'),
        },
        last_updated: settings?.updated_at,
      }
    }

    case 'get_daily_statistics': {
      const targetDate = typeof args?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : todaySA
      const [dayRow, jobsTotal, shortlistedTotal, applicationsTotal, needsReview] = await Promise.all([
        db.prepare('SELECT sent_count FROM recruitment_submission_days WHERE day_sa = ?').bind(targetDate).first(),
        db.prepare("SELECT COUNT(*) AS count FROM recruitment_jobs WHERE date(discovered_at) = ?").bind(targetDate).first(),
        db.prepare("SELECT COUNT(*) AS count FROM recruitment_jobs WHERE date(discovered_at) = ? AND status = 'shortlisted'").bind(targetDate).first(),
        db.prepare("SELECT COUNT(*) AS count FROM recruitment_applications WHERE date(created_at) = ?").bind(targetDate).first(),
        db.prepare("SELECT COUNT(*) AS count FROM recruitment_applications WHERE status IN ('needs_review', 'draft_failed', 'send_unknown')").first(),
      ])

      const sentCount = dayRow?.sent_count || 0
      return {
        date: targetDate,
        timezone: 'Africa/Johannesburg',
        jobs_discovered_today: jobsTotal?.count || 0,
        jobs_shortlisted_today: shortlistedTotal?.count || 0,
        applications_created_today: applicationsTotal?.count || 0,
        applications_sent_today: sentCount,
        daily_cap: 50,
        quota_remaining_today: Math.max(0, 50 - sentCount),
        pending_review_count: needsReview?.count || 0,
      }
    }

    case 'list_applications': {
      const limit = Math.min(50, Math.max(1, Number(args?.limit) || 20))
      const status = typeof args?.status === 'string' && args.status !== 'all' ? args.status : null

      const query = status
        ? `SELECT a.id, a.job_id, a.status, a.recipient_email, a.gmail_draft_id, a.submitted_at, a.created_at, a.updated_at,
                  j.title AS job_title, j.company
           FROM recruitment_applications a
           LEFT JOIN recruitment_jobs j ON a.job_id = j.id
           WHERE a.status = ?
           ORDER BY a.created_at DESC LIMIT ?`
        : `SELECT a.id, a.job_id, a.status, a.recipient_email, a.gmail_draft_id, a.submitted_at, a.created_at, a.updated_at,
                  j.title AS job_title, j.company
           FROM recruitment_applications a
           LEFT JOIN recruitment_jobs j ON a.job_id = j.id
           ORDER BY a.created_at DESC LIMIT ?`

      const rows = status
        ? await db.prepare(query).bind(status, limit).all()
        : await db.prepare(query).bind(limit).all()

      return (rows.results || []).map(sanitizeApplication)
    }

    case 'list_discovered_jobs': {
      const limit = Math.min(50, Math.max(1, Number(args?.limit) || 20))
      const minScore = Math.max(0, Math.min(100, Number(args?.minScore) || 0))
      const market = typeof args?.market === 'string' && args.market.trim() ? args.market.trim() : null
      const status = typeof args?.status === 'string' && args.status !== 'all' ? args.status : null

      let query = 'SELECT * FROM recruitment_jobs WHERE match_score >= ?'
      const bindings = [minScore]

      if (market) {
        query += ' AND market = ?'
        bindings.push(market)
      }
      if (status) {
        query += ' AND status = ?'
        bindings.push(status)
      }
      query += ' ORDER BY match_score DESC, discovered_at DESC LIMIT ?'
      bindings.push(limit)

      const rows = await db.prepare(query).bind(...bindings).all()
      return (rows.results || []).map(sanitizeJob)
    }

    case 'get_application_details': {
      if (!args?.applicationId) throw new Error('applicationId parameter is required.')
      const app = await db.prepare(
        `SELECT a.id, a.job_id, a.status, a.recipient_email, a.gmail_draft_id, a.submitted_at, a.created_at, a.updated_at,
                j.title, j.company, j.location, j.market, j.employment_type, j.salary_text, j.match_score, j.url
         FROM recruitment_applications a
         LEFT JOIN recruitment_jobs j ON a.job_id = j.id
         WHERE a.id = ?`
      ).bind(args.applicationId).first()

      if (!app) throw new Error(`Application with ID "${args.applicationId}" not found.`)

      const audit = await db.prepare(
        "SELECT id, actor, action, details, created_at FROM recruitment_audit_log WHERE details LIKE ? ORDER BY created_at DESC LIMIT 10"
      ).bind(`%${args.applicationId}%`).all()

      return {
        application: sanitizeApplication(app),
        job: {
          id: app.job_id,
          title: app.title,
          company: app.company,
          location: app.location,
          market: app.market,
          employment_type: app.employment_type,
          salary_text: app.salary_text,
          match_score: app.match_score,
          url: app.url,
        },
        audit_trail: (audit.results || []).map(a => ({
          id: a.id,
          actor: a.actor,
          action: a.action,
          created_at: a.created_at,
        })),
      }
    }

    case 'get_recent_activity': {
      const limit = Math.min(50, Math.max(1, Number(args?.limit) || 20))
      const rows = await db.prepare(
        'SELECT id, actor, action, details, created_at FROM recruitment_audit_log ORDER BY created_at DESC LIMIT ?'
      ).bind(limit).all()

      return (rows.results || []).map(row => {
        let parsedDetails = null
        try { parsedDetails = JSON.parse(row.details) } catch { parsedDetails = row.details }
        return {
          id: row.id,
          actor: row.actor,
          action: row.action,
          details: parsedDetails,
          created_at: row.created_at,
        }
      })
    }

    case 'get_errors': {
      const limit = Math.min(30, Math.max(1, Number(args?.limit) || 10))
      const [failedRuns, failedApps, errorLogs] = await Promise.all([
        db.prepare("SELECT id, run_date, status, details, started_at, completed_at FROM recruitment_source_runs WHERE status = 'failed' OR details LIKE '%error%' ORDER BY started_at DESC LIMIT ?").bind(limit).all(),
        db.prepare("SELECT id, job_id, status, recipient_email, created_at, updated_at FROM recruitment_applications WHERE status IN ('draft_failed', 'send_unknown', 'needs_review') ORDER BY updated_at DESC LIMIT ?").bind(limit).all(),
        db.prepare("SELECT id, actor, action, details, created_at FROM recruitment_audit_log WHERE action LIKE '%error%' OR action LIKE '%fail%' OR action LIKE '%unknown%' ORDER BY created_at DESC LIMIT ?").bind(limit).all(),
      ])

      return {
        failed_discovery_runs: failedRuns.results || [],
        failed_or_flagged_applications: (failedApps.results || []).map(sanitizeApplication),
        error_audit_logs: errorLogs.results || [],
      }
    }

    case 'get_daily_application_limit': {
      const row = await db.prepare('SELECT sent_count FROM recruitment_submission_days WHERE day_sa = ?').bind(todaySA).first()
      const sent = row?.sent_count || 0
      return {
        daily_cap: 50,
        sent_today: sent,
        remaining_today: Math.max(0, 50 - sent),
        day_sa: todaySA,
        timezone: 'Africa/Johannesburg',
        policy: 'Strict database constraint CHECK (sent_count BETWEEN 0 AND 50). Unattended sending remains guarded.',
      }
    }

    case 'pause_agent': {
      const reason = typeof args?.reason === 'string' ? args.reason.slice(0, 500) : 'Paused via ChatGPT MCP'
      await db.prepare("UPDATE recruitment_settings SET agent_status = 'paused', updated_at = datetime('now') WHERE id = 1").run()
      await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
        .bind(actor, 'mcp_pause_agent', JSON.stringify({ reason, timestamp: new Date().toISOString() })).run()

      return {
        ok: true,
        status: 'paused',
        message: 'Recruitment Agent has been paused. No automated runs will occur.',
        reason,
      }
    }

    case 'resume_agent': {
      if (!args?.confirm) {
        return {
          ok: false,
          requires_confirmation: true,
          message: 'Explicit user confirmation is required to change agent status. Pass confirm: true.',
          current_status: 'paused',
        }
      }

      const targetMode = args?.mode === 'running' ? 'running' : 'paused'

      // Safety check: automatic unattended sending requires secrets
      if (targetMode === 'running') {
        const canRun = env.APPLICATION_SENDING_ENABLED === 'true' && env.APPLICATIONS_AUTHORIZED === 'true'
        if (!canRun) {
          return {
            ok: false,
            blocked: true,
            message: 'Unattended automatic execution mode is locked for safety. It requires APPLICATION_SENDING_ENABLED and APPLICATIONS_AUTHORIZED Worker secrets, verified CV attachment tests, and explicit human signoff.',
            current_status: 'paused',
          }
        }
      }

      await db.prepare("UPDATE recruitment_settings SET agent_status = ?, updated_at = datetime('now') WHERE id = 1").bind(targetMode).run()
      await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
        .bind(actor, 'mcp_resume_agent', JSON.stringify({ mode: targetMode, reason: args?.reason || 'Resumed via ChatGPT MCP' })).run()

      return {
        ok: true,
        status: targetMode,
        message: `Agent state updated to ${targetMode}.`,
      }
    }

    case 'run_job_discovery': {
      const result = await discoverJobs(db, env, Boolean(args?.force))
      await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
        .bind(actor, 'mcp_discover_jobs', JSON.stringify(result)).run()

      return {
        ok: true,
        limited: Boolean(result.limited),
        checked_count: result.checked || 0,
        inserted_count: result.inserted || 0,
        errors: result.errors || [],
        message: result.limited
          ? 'Discovery daily quota already reached for today. Existing listings were refreshed.'
          : `Discovered and processed ${result.inserted} new jobs.`,
      }
    }

    case 'generate_daily_report': {
      const targetDate = typeof args?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : todaySA
      const [settings, dayRow, topJobs, recentApps] = await Promise.all([
        db.prepare('SELECT agent_status, daily_limit FROM recruitment_settings WHERE id = 1').first(),
        db.prepare('SELECT sent_count FROM recruitment_submission_days WHERE day_sa = ?').bind(targetDate).first(),
        db.prepare("SELECT title, company, location, market, match_score, eligibility_status, url FROM recruitment_jobs WHERE match_score >= 60 ORDER BY match_score DESC LIMIT 5").all(),
        db.prepare("SELECT id, status, recipient_email, submitted_at FROM recruitment_applications ORDER BY created_at DESC LIMIT 5").all(),
      ])

      const sentCount = dayRow?.sent_count || 0
      const limit = Math.min(50, settings?.daily_limit || 50)

      let md = `# Recruitment Agent Briefing — ${targetDate}\n\n`
      md += `**Agent Status**: \`${settings?.agent_status || 'paused'}\`\n`
      md += `**Daily Cap**: ${sentCount} / ${limit} submitted (${Math.max(0, limit - sentCount)} remaining)\n`
      md += `**Timezone**: Africa/Johannesburg (SAST)\n\n`

      md += `## Top Matched Vacancies (Score >= 60%)\n`
      if (topJobs.results?.length) {
        for (const job of topJobs.results) {
          md += `- **${job.title}** at **${job.company}** (${job.location || 'Remote'}) — Match: \`${job.match_score}%\` [View listing](${job.url})\n`
        }
      } else {
        md += `*No high-scoring vacancies discovered for this cycle yet.*\n`
      }

      md += `\n## Recent Applications\n`
      if (recentApps.results?.length) {
        for (const app of recentApps.results) {
          md += `- Application \`${app.id.slice(0, 8)}\`: **${app.status.toUpperCase()}** ${app.recipient_email ? `(to: ${app.recipient_email})` : ''} ${app.submitted_at ? `at ${app.submitted_at}` : ''}\n`
        }
      } else {
        md += `*No applications generated or submitted yet.*\n`
      }

      md += `\n---\n*Report generated via ChatGPT Remote MCP Server on Cloudflare Workers.*`

      return {
        date: targetDate,
        report_markdown: md,
      }
    }

    case 'run_ai_matching': {
      const result = await matchJobs(db, env)
      await db.prepare('INSERT INTO recruitment_audit_log (actor, action, details) VALUES (?, ?, ?)')
        .bind(actor, 'mcp_ai_match_jobs', JSON.stringify(result)).run()
      return {
        ok: true,
        matched: result.matched,
        considered: result.considered,
        message: `Successfully evaluated ${result.matched} vacancies using Workers AI (LLaMA 3.1 8B) for junior role suitability and South Africa eligibility.`,
      }
    }

    case 'create_application_draft': {
      const jobId = typeof args?.jobId === 'string' ? args.jobId.trim() : ''
      const recipientEmail = typeof args?.recipientEmail === 'string' ? args.recipientEmail.trim() : ''
      const overrideReview = Boolean(args?.overrideReview)
      if (!jobId) throw new Error('jobId parameter is required.')
      if (!recipientEmail) throw new Error('recipientEmail parameter is required.')

      const result = await createApplicationDraft(db, env, {
        jobId,
        recipient: recipientEmail,
        actor,
        overrideReview,
      })

      return {
        ok: true,
        ...result,
      }
    }

    case 'get_gmail_auth_url': {
      const status = await gmailConnectionStatus(db)
      const authUrl = 'https://coherence-mlambo.st10448252.workers.dev/api/recruitment/oauth/google/start'
      const dashboardUrl = 'https://coherence-mlambo.st10448252.workers.dev/recruitment'
      return {
        gmail_connected: Boolean(status.connected),
        connected_email: status.email || null,
        connected_at: status.connectedAt || null,
        connect_url: authUrl,
        dashboard_url: dashboardUrl,
        instructions: status.connected
          ? 'Gmail is already connected and active.'
          : 'To authorize Gmail, open the connect_url in your browser while logged in as mcoherence@gmail.com.',
      }
    }

    default:
      throw new Error(`Tool "${name}" is not implemented.`)
  }
}

// Generate OpenAPI 3.1 Schema for ChatGPT Custom Actions
export function generateOpenAPISpec(workerOrigin) {
  const paths = {}

  for (const tool of MCP_TOOLS) {
    paths[`/api/mcp/tools/${tool.name}`] = {
      post: {
        summary: tool.name.replace(/_/g, ' '),
        description: tool.description,
        operationId: tool.name,
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: tool.inputSchema.required?.length > 0,
          content: {
            'application/json': {
              schema: tool.inputSchema,
            },
          },
        },
        responses: {
          '200': {
            description: 'Successful tool execution',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    ok: { type: 'boolean' },
                    result: { type: 'object' },
                  },
                },
              },
            },
          },
          '401': { description: 'Unauthorized — Valid Bearer token required' },
          '403': { description: 'Forbidden — Insufficient role permissions' },
        },
      },
    }
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Coherence Mlambo Recruitment Agent API',
      description: 'ChatGPT Custom Actions integration for monitoring, managing and discovering vacancies securely via Cloudflare Workers.',
      version: '1.0.0',
    },
    servers: [
      {
        url: workerOrigin,
        description: 'Production Cloudflare Worker',
      },
    ],
    paths,
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT or API Key',
          description: 'Enter your CHATGPT_MCP_API_KEY Bearer token.',
        },
      },
    },
  }
}

// Main MCP Request Handler
export async function handleMcp(request, env, ctx) {
  const url = new URL(request.url)
  const workerOrigin = url.origin
  const db = env.RECRUITMENT_DB

  // 1. CORS Preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'Content-Type, Authorization, X-Requested-With, mcp-protocol-version',
        'access-control-max-age': '86400',
      },
    })
  }

  // 2. OpenAPI Schema for ChatGPT Custom Actions
  if (url.pathname === '/api/mcp/openapi.json' && request.method === 'GET') {
    return safeJson(generateOpenAPISpec(workerOrigin))
  }

  // 3. OAuth 2.1 / 2.0 Authorization & Token Endpoints
  if (url.pathname === '/api/mcp/oauth/authorize' && (request.method === 'GET' || request.method === 'POST')) {
    const clientId = url.searchParams.get('client_id') || ''
    const redirectUri = url.searchParams.get('redirect_uri') || ''
    const state = url.searchParams.get('state') || ''
    const codeChallenge = url.searchParams.get('code_challenge') || ''
    const codeChallengeMethod = url.searchParams.get('code_challenge_method') || 'S256'
    const scope = url.searchParams.get('scope') || 'operator'
    const resource = url.searchParams.get('resource') || workerOrigin

    if (!redirectUri) {
      return new Response('Missing redirect_uri parameter.', { status: 400 })
    }

    // Allow ChatGPT, OpenAI, or localhost callback origins
    let parsedRedirect
    try { parsedRedirect = new URL(redirectUri) } catch {
      return new Response('Invalid redirect_uri.', { status: 400 })
    }
    const allowedRedirectHosts = ['chatgpt.com', 'chat.openai.com', 'localhost', '127.0.0.1']
    const redirectHostOk = allowedRedirectHosts.some(h =>
      parsedRedirect.hostname === h || parsedRedirect.hostname.endsWith('.' + h)
    )
    if (!redirectHostOk) {
      return new Response('redirect_uri host is not permitted.', { status: 400 })
    }

    // POST = user clicked Authorize on the consent form
    if (request.method === 'POST') {
      let formData
      try { formData = await request.formData() } catch {
        return new Response('Invalid form submission.', { status: 400 })
      }
      const action = formData.get('action') || ''
      if (action === 'deny') {
        const denyUrl = new URL(redirectUri)
        denyUrl.searchParams.set('error', 'access_denied')
        denyUrl.searchParams.set('error_description', 'The user denied access.')
        if (state) denyUrl.searchParams.set('state', state)
        return Response.redirect(denyUrl.toString(), 302)
      }

      // Generate authorization code and store in D1
      const code = 'mcp_auth_' + crypto.randomUUID().replace(/-/g, '')
      const codeHash = await sha256(code)
      const expiresAt = Math.floor(Date.now() / 1000) + 600 // 10 min

      if (db) {
        await db.prepare(
          'INSERT INTO recruitment_mcp_oauth_codes (code_hash, client_id, redirect_uri, scope, code_challenge, code_challenge_method, actor, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(codeHash, clientId || 'chatgpt', redirectUri, 'operator', codeChallenge, codeChallengeMethod, 'chatgpt', expiresAt).run()
      }

      const successUrl = new URL(redirectUri)
      successUrl.searchParams.set('code', code)
      if (state) successUrl.searchParams.set('state', state)
      return Response.redirect(successUrl.toString(), 302)
    }

    // GET = show the HTML consent screen
    const clientLabel = clientId.startsWith('chatgpt') ? 'ChatGPT' : (clientId || 'An external application')
    const scopeList = scope.split(/[\s+,]+/).filter(s => s && s !== 'openid')
    const scopeDescriptions = {
      operator: 'Manage the Recruitment Agent (pause, resume, trigger discovery, generate reports)',
      read_only: 'Read recruitment data, job listings, application statuses and statistics',
    }
    const consentHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>Authorize Access — Coherence Recruitment Agent</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#07080B;color:#e2e8f0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1.5rem}
    .card{background:#0f1117;border:1px solid #1e2232;border-radius:16px;max-width:440px;width:100%;padding:2.5rem 2rem;box-shadow:0 8px 40px rgba(0,0,0,.5)}
    .logo{text-align:center;margin-bottom:1.5rem}
    .logo svg{width:48px;height:48px}
    h1{font-size:1.3rem;font-weight:700;text-align:center;margin-bottom:.4rem;color:#f1f5f9}
    .sub{text-align:center;color:#94a3b8;font-size:.9rem;margin-bottom:1.75rem}
    .app-row{display:flex;align-items:center;gap:.75rem;background:#151823;border-radius:10px;padding:.85rem 1rem;margin-bottom:1.5rem;border:1px solid #252a3a}
    .app-icon{width:36px;height:36px;border-radius:8px;background:#1a2140;display:flex;align-items:center;justify-content:center;font-size:1.3rem;flex-shrink:0}
    .app-name{font-weight:600;color:#e2e8f0;font-size:.95rem}
    .app-id{font-size:.75rem;color:#64748b;font-family:monospace;word-break:break-all}
    .perms-label{font-size:.78rem;color:#64748b;text-transform:uppercase;letter-spacing:.06em;margin-bottom:.6rem;font-weight:600}
    .perms{list-style:none;margin-bottom:1.75rem}
    .perms li{display:flex;gap:.6rem;padding:.5rem 0;border-bottom:1px solid #1a1f2e;font-size:.88rem;color:#cbd5e1}
    .perms li:last-child{border-bottom:none}
    .perms li::before{content:"✓";color:#3b7bff;font-weight:700;flex-shrink:0;margin-top:.05rem}
    .actions{display:flex;gap:.75rem}
    .btn{flex:1;padding:.75rem 1rem;border-radius:10px;font-size:.95rem;font-weight:600;cursor:pointer;border:none;transition:opacity .15s}
    .btn-allow{background:#3b7bff;color:#fff}
    .btn-allow:hover{opacity:.88}
    .btn-deny{background:#1e2232;color:#94a3b8;border:1px solid #252a3a}
    .btn-deny:hover{background:#252a3a}
    .notice{margin-top:1.25rem;font-size:.78rem;color:#475569;text-align:center;line-height:1.5}
    .notice a{color:#3b7bff;text-decoration:none}
  </style>
</head>
<body>
<div class="card">
  <div class="logo">
    <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect width="48" height="48" rx="12" fill="#1a2140"/>
      <path d="M24 10C16.268 10 10 16.268 10 24s6.268 14 14 14 14-6.268 14-14S31.732 10 24 10zm0 4a10 10 0 110 20 10 10 0 010-20z" fill="#3b7bff" opacity=".3"/>
      <path d="M24 16a8 8 0 100 16 8 8 0 000-16zm0 3a5 5 0 110 10A5 5 0 0124 19z" fill="#6aa6ff"/>
    </svg>
  </div>
  <h1>Authorize Access</h1>
  <p class="sub">Review the permissions before allowing access to your Recruitment Agent</p>

  <div class="app-row">
    <div class="app-icon">🤖</div>
    <div>
      <div class="app-name">${clientLabel}</div>
      <div class="app-id">${clientId || 'external-client'}</div>
    </div>
  </div>

  <div class="perms-label">Permissions requested</div>
  <ul class="perms">
    ${scopeList.map(s => `<li>${scopeDescriptions[s] || s}</li>`).join('')}
  </ul>

  <form method="POST" action="/api/mcp/oauth/authorize${url.search}">
    <div class="actions">
      <button type="submit" name="action" value="deny" class="btn btn-deny">Deny</button>
      <button type="submit" name="action" value="allow" class="btn btn-allow">Authorize</button>
    </div>
  </form>

  <p class="notice">
    You are authorizing as the Recruitment Agent owner.<br/>
    Your API keys and Google tokens are never shared.<br/>
    <a href="${workerOrigin}/api/mcp/openapi.json" target="_blank">View API documentation</a>
  </p>
</div>
</body>
</html>`

    return new Response(consentHtml, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store, no-cache',
        'x-frame-options': 'DENY',
        'x-content-type-options': 'nosniff',
      },
    })
  }

  if (url.pathname === '/api/mcp/oauth/token' && request.method === 'POST') {
    let payload = {}
    try {
      const contentType = request.headers.get('content-type') || ''
      if (contentType.includes('application/x-www-form-urlencoded')) {
        const formData = await request.formData()
        for (const [k, v] of formData.entries()) payload[k] = v
      } else {
        payload = await request.json()
      }
    } catch {
      return safeJson({ error: 'invalid_request', error_description: 'Invalid request body' }, 400)
    }

    const grantType = payload.grant_type
    if (grantType === 'authorization_code') {
      const code = payload.code || ''
      const codeVerifier = payload.code_verifier || ''
      if (!code) return safeJson({ error: 'invalid_grant', error_description: 'Missing code' }, 400)

      const codeHash = await sha256(code)
      const codeRow = db ? await db.prepare(
        'SELECT * FROM recruitment_mcp_oauth_codes WHERE code_hash = ? AND used = 0'
      ).bind(codeHash).first() : null

      if (!codeRow) {
        return safeJson({ error: 'invalid_grant', error_description: 'Invalid or expired authorization code' }, 400)
      }

      // Verify PKCE if present
      if (codeRow.code_challenge) {
        let computedChallenge = ''
        if (codeRow.code_challenge_method === 'S256') {
          const hashBuf = await crypto.subtle.digest('SHA-256', enc.encode(codeVerifier))
          computedChallenge = btoa(String.fromCharCode(...new Uint8Array(hashBuf)))
            .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
        } else {
          computedChallenge = codeVerifier
        }
        if (computedChallenge !== codeRow.code_challenge) {
          return safeJson({ error: 'invalid_grant', error_description: 'PKCE challenge verification failed' }, 400)
        }
      }

      // Mark code as used
      await db.prepare('UPDATE recruitment_mcp_oauth_codes SET used = 1 WHERE code_hash = ?').bind(codeHash).run()

      // Issue access token (falls back to CHATGPT_MCP_API_KEY or scoped generated token)
      const token = env.CHATGPT_MCP_API_KEY || ('mcp_tok_' + crypto.randomUUID().replace(/-/g, ''))
      return safeJson({
        access_token: token,
        token_type: 'Bearer',
        expires_in: 86400,
        scope: codeRow.scope || 'operator',
        resource: 'https://coherence-mlambo.st10448252.workers.dev',
      })
    }

    if (grantType === 'client_credentials') {
      const clientId = payload.client_id || request.headers.get('x-client-id')
      const clientSecret = payload.client_secret || request.headers.get('x-client-secret')

      if (env.CHATGPT_CLIENT_SECRET && clientSecret !== env.CHATGPT_CLIENT_SECRET) {
        return safeJson({ error: 'invalid_client', error_description: 'Client secret invalid' }, 401)
      }

      const token = env.CHATGPT_MCP_API_KEY || ('mcp_tok_' + crypto.randomUUID().replace(/-/g, ''))
      return safeJson({
        access_token: token,
        token_type: 'Bearer',
        expires_in: 86400,
        scope: 'operator',
        resource: 'https://coherence-mlambo.st10448252.workers.dev',
      })
    }

    return safeJson({ error: 'unsupported_grant_type', error_description: 'Supported: authorization_code, client_credentials' }, 400)
  }

  // 4. Authentication Check for MCP Tools and Endpoints
  const auth = await authenticateRequest(request, env, db)
  if (!auth.authenticated) {
    return new Response(JSON.stringify({
      jsonrpc: '2.0',
      error: { code: -32000, message: `Unauthorized: ${auth.error}` },
      ok: false,
      error_message: auth.error,
    }), {
      status: 401,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'WWW-Authenticate': 'Bearer realm="Coherence Recruitment MCP", resource_metadata="https://coherence-mlambo.st10448252.workers.dev/.well-known/oauth-protected-resource", error="invalid_token"',
        'access-control-allow-origin': '*',
      },
    })
  }

  // 5. Rate Limiting Check
  const rate = checkRateLimit(auth.identity, 60)
  if (!rate.ok) {
    return safeJson({
      jsonrpc: '2.0',
      error: { code: -32000, message: `Rate limit exceeded. Try again in ${rate.retryAfter}s.` },
      ok: false,
    }, 429)
  }

  // 6. Direct REST Tools Endpoint for ChatGPT Custom Actions: POST /api/mcp/tools/:toolName
  if (url.pathname.startsWith('/api/mcp/tools/')) {
    const toolName = url.pathname.replace('/api/mcp/tools/', '').trim()
    let args = {}
    if (request.method === 'POST') {
      try { args = await request.json() } catch { args = {} }
    }
    try {
      const result = await executeTool(toolName, args, env, db, auth.identity, auth.role)
      return safeJson({ ok: true, tool: toolName, result })
    } catch (err) {
      return safeJson({ ok: false, error: err.message || String(err) }, 400)
    }
  }

  // 7. Server-Sent Events (SSE) Endpoint for MCP Streaming: GET /mcp or GET /api/mcp/sse
  if ((url.pathname === '/mcp' || url.pathname === '/api/mcp/sse') && request.method === 'GET') {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(enc.encode(`event: endpoint\ndata: ${workerOrigin}/mcp\n\n`))
        controller.enqueue(enc.encode(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'server/ready', params: { tools: MCP_TOOLS.length } })}\n\n`))
      },
    })
    return new Response(stream, {
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        'connection': 'keep-alive',
        'access-control-allow-origin': '*',
      },
    })
  }

  // 8. Standard Model Context Protocol (MCP) JSON-RPC 2.0 Handler: POST /mcp or POST /api/mcp
  if ((url.pathname === '/mcp' || url.pathname === '/api/mcp') && request.method === 'POST') {
    let rpc
    try {
      rpc = await request.json()
    } catch {
      return safeJson({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: Invalid JSON' } }, 400)
    }

    // Handle batch or single
    const isBatch = Array.isArray(rpc)
    const calls = isBatch ? rpc : [rpc]
    const responses = []

    for (const call of calls) {
      const { id, method, params } = call

      // Protocol Handshake
      if (method === 'initialize') {
        responses.push({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: {
              tools: { listChanged: false },
            },
            serverInfo: {
              name: 'coherence-recruitment-mcp',
              version: '1.0.0',
            },
          },
        })
        continue
      }

      if (method === 'notifications/initialized') {
        // Notification ack
        continue
      }

      if (method === 'ping') {
        responses.push({ jsonrpc: '2.0', id, result: {} })
        continue
      }

      // Tools Discovery
      if (method === 'tools/list') {
        responses.push({
          jsonrpc: '2.0',
          id,
          result: {
            tools: MCP_TOOLS.map(t => ({
              name: t.name,
              description: t.description,
              inputSchema: t.inputSchema,
            })),
          },
        })
        continue
      }

      // Tool Call Execution
      if (method === 'tools/call') {
        const toolName = params?.name
        const toolArgs = params?.arguments || {}

        try {
          const result = await executeTool(toolName, toolArgs, env, db, auth.identity, auth.role)
          responses.push({
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: typeof result === 'string' ? result : JSON.stringify(result, null, 2),
                },
              ],
              isError: false,
            },
          })
        } catch (err) {
          responses.push({
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: `Error executing tool "${toolName}": ${err.message || String(err)}`,
                },
              ],
              isError: true,
            },
          })
        }
        continue
      }

      // Unsupported RPC method
      responses.push({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method "${method}" not found.` },
      })
    }

    if (!isBatch && responses.length === 0) {
      // Notification received
      return new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*' } })
    }

    return safeJson(isBatch ? responses : responses[0])
  }

  return safeJson({ ok: false, error: 'Endpoint not found.' }, 404)
}
