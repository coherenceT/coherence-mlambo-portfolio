import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import './dashboard.css'

type Job = {
  id: string
  source: string
  url: string
  title: string
  company: string
  location: string
  market: string
  employment_type: string
  salary_text: string
  match_score: number
  status: string
  eligibility_status: string
  discovered_at: string
}

type Overview = {
  ok: boolean
  configured: boolean
  agent: { status: string; dailyLimit: number; sentToday: number }
  counts: { discovered: number; shortlisted: number; applied: number; needsReview: number; draftsWaiting?: number; atsWaiting?: number; failed?: number }
  integrations: {
    gmail: boolean
    gmailEmail: string | null
    database: boolean
    access: boolean
    jobSources: boolean
    workersAI: boolean
  }
}

type Application = {
  id: string
  job_id: string
  status: string
  recipient_email: string | null
  gmail_draft_id: string | null
  apply_url?: string | null
  job_url?: string | null
  submitted_at: string | null
  created_at: string
  job_title: string | null
  company: string | null
  cover_letter?: string | null
}

type Activity = { time: string; text: string; kind: 'info' | 'good' | 'fail' }

const SOURCE_COLORS: Record<string, string> = {
  remotive: '#a78bfa',
  arbeitnow: '#fb923c',
  jobicy: '#2dd4bf',
  himalayas: '#818cf8',
  remoteok: '#4ade80',
  adzuna: '#6aa6ff',
}

const sourceColor = (source: string) => SOURCE_COLORS[source.split('-')[0]] ?? '#93a0b4'

function eligibilityBadge(status: string): { label: string; color: string; bg: string } {
  switch (status) {
    case 'likely_eligible': return { label: 'Eligible', color: '#2ee6a8', bg: 'rgba(46,230,168,0.14)' }
    case 'review_required': return { label: 'Review', color: '#ffb224', bg: 'rgba(255,178,36,0.14)' }
    case 'ineligible': return { label: 'Ineligible', color: '#ff5d5d', bg: 'rgba(255,93,93,0.14)' }
    default: return { label: 'Unknown', color: '#8e9bb0', bg: 'rgba(142,155,176,0.14)' }
  }
}

function statusBadge(status: string): { label: string; color: string; bg: string } {
  switch (status) {
    case 'shortlisted': return { label: 'Shortlisted', color: '#7fb0ff', bg: 'rgba(76,141,255,0.16)' }
    case 'discovered': return { label: 'Discovered', color: '#8e9bb0', bg: 'rgba(142,155,176,0.13)' }
    case 'not_suitable': return { label: 'Not suitable', color: '#ff8a8a', bg: 'rgba(255,93,93,0.12)' }
    default: return { label: status.replace(/_/g, ' '), color: '#8e9bb0', bg: 'rgba(142,155,176,0.13)' }
  }
}

function scoreColor(score: number) {
  if (score >= 70) return '#2ee6a8'
  if (score >= 40) return '#ffb224'
  return '#8e9bb0'
}

function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  } catch { return iso }
}

function secondsAgo(date: Date) {
  const s = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000))
  if (s < 5) return 'just now'
  if (s < 60) return `${s}s ago`
  return `${Math.floor(s / 60)}m ago`
}

function clock(date: Date) {
  return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export default function DashboardPage() {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [jobs, setJobs] = useState<Job[]>([])
  const [loading, setLoading] = useState(true)
  const [authError, setAuthError] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [query, setQuery] = useState('')
  const [queue, setQueue] = useState<Application[]>([])

  const [statusFilter, setStatusFilter] = useState<string>('shortlisted')
  const [eligibilityFilter, setEligibilityFilter] = useState<string>('all')

  const toastTimer = useRef<number | null>(null)
  const [, setTick] = useState(0)

  useEffect(() => {
    const t = window.setInterval(() => setTick(n => n + 1), 1000)
    return () => window.clearInterval(t)
  }, [])

  const log = useCallback((text: string, kind: Activity['kind'] = 'info') => {
    setActivity(prev => [{ time: clock(new Date()), text, kind }, ...prev].slice(0, 40))
  }, [])

  const showToast = useCallback((text: string, ok: boolean) => {
    setToast({ text, ok })
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 7000)
  }, [])

  const fetchData = useCallback(async (silent = true) => {
    try {
      const [ovRes, jobsRes, appRes] = await Promise.all([
        fetch('/api/dashboard/overview', { credentials: 'same-origin' }),
        fetch('/api/dashboard/jobs?limit=100', { credentials: 'same-origin' }),
        fetch('/api/dashboard/applications', { credentials: 'same-origin' }),
      ])

      if (ovRes.status === 401 || ovRes.status === 403 || jobsRes.status === 401 || jobsRes.status === 403) {
        setAuthError(true)
        setLoading(false)
        return
      }

      const ovData: Overview = await ovRes.json()
      const jobsData: { jobs?: Job[] } = await jobsRes.json()
      const appData: { applications?: Application[] } = appRes.ok ? await appRes.json() : {}

      setOverview(ovData)
      setJobs(jobsData.jobs ?? [])
      setQueue(appData.applications ?? [])
      setLastUpdated(new Date())
      setAuthError(false)
      if (!silent) log('Data refreshed from the live database.', 'good')
    } catch {
      if (!silent) showToast('Could not reach the worker. Showing the last known data.', false)
    } finally {
      setLoading(false)
    }
  }, [log, showToast])

  useEffect(() => {
    fetchData()
    const interval = window.setInterval(() => fetchData(), 30_000)
    return () => window.clearInterval(interval)
  }, [fetchData])

  const run = async (key: string, url: string, label: string, body?: Record<string, string>) => {
    setBusy(key)
    log(label + ' started…')
    try {
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      const data = await res.json().catch(() => ({}))
      const text: string = data.message ?? data.error ?? (res.ok ? 'Done.' : 'Request failed.')
      showToast(text, res.ok)
      log(text, res.ok ? 'good' : 'fail')
      await fetchData()
    } catch {
      showToast('Network error — the worker did not answer.', false)
      log(label + ' failed: network error.', 'fail')
    } finally {
      setBusy(null)
    }
  }

  const draftFor = (job: Job) => {
    const guess = job.company.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24)
    const recipient = window.prompt(
      `Create a tailored Gmail draft for "${job.title}" at ${job.company}.\n\nPaste the employer / recruiter email address from the listing:`,
      guess ? `careers@${guess}.com` : ''
    )
    if (!recipient) return
    run('draft-' + job.id, '/api/dashboard/applications/draft', `Draft for ${job.company}`, {
      jobId: job.id,
      recipientEmail: recipient.trim(),
    })
  }

  const skipDraft = (app: Application) => {
    if (!window.confirm(`Skip ${app.job_title || 'this application'} at ${app.company || 'the employer'}? The draft will not be sent.`)) return
    run('skip-' + app.id, '/api/dashboard/applications/skip', `Skip ${app.company || 'application'}`, { applicationId: app.id })
  }

  const sendDraft = (app: Application) => {
    const who = app.recipient_email || 'the employer'
    const review = `Role: ${app.job_title || 'Unknown role'} at ${app.company || 'Unknown company'}\nTo: ${who}\n\n${app.cover_letter || 'Cover letter unavailable.'}\n\nSend this application? It leaves Gmail and cannot be recalled.`
    if (!window.confirm(review)) return
    run('send-' + app.id, '/api/dashboard/applications/send', `Send to ${app.company || who}`, { applicationId: app.id })
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return jobs.filter(j => {
      const statusOk =
        statusFilter === 'all' ||
        (statusFilter === 'shortlisted' && j.status === 'shortlisted') ||
        (statusFilter === 'discovered' && j.status === 'discovered') ||
        (statusFilter === 'not_suitable' && j.status === 'not_suitable')
      const eligOk =
        eligibilityFilter === 'all' ||
        (eligibilityFilter === 'eligible' && j.eligibility_status === 'likely_eligible') ||
        (eligibilityFilter === 'review' && j.eligibility_status === 'review_required') ||
        (eligibilityFilter === 'ineligible' && j.eligibility_status === 'ineligible')
      const queryOk = !q || j.title.toLowerCase().includes(q) || j.company.toLowerCase().includes(q) || j.location.toLowerCase().includes(q)
      return statusOk && eligOk && queryOk
    })
  }, [jobs, statusFilter, eligibilityFilter, query])

  const sourceCounts = useMemo(() => jobs.reduce<Record<string, number>>((acc, j) => {
    acc[j.source] = (acc[j.source] ?? 0) + 1
    return acc
  }, {}), [jobs])

  const readyCount = jobs.filter(j => j.status === 'shortlisted' && j.eligibility_status === 'likely_eligible').length
  const reviewCount = jobs.filter(j => j.status === 'shortlisted' && j.eligibility_status !== 'likely_eligible').length

  if (authError) {
    return (
      <div className="rc">
        <div className="rc-gate">
          <div className="rc-gate-card">
            <div style={{ fontSize: '2.4rem', marginBottom: '0.8rem' }}>🔐</div>
            <h2 style={{ fontFamily: "'Space Grotesk', sans-serif", margin: '0 0 0.5rem' }}>Authentication required</h2>
            <p style={{ color: 'var(--rc-muted)', lineHeight: 1.6, margin: 0 }}>
              Open this dashboard through your Cloudflare Access login.
            </p>
          </div>
        </div>
      </div>
    )
  }

  const ag = overview?.agent
  const counts = overview?.counts
  const integrations = overview?.integrations
  const quotaPct = ag ? Math.min(100, (ag.sentToday / Math.max(ag.dailyLimit, 1)) * 100) : 0

  return (
    <div className="rc">
      {/* Header */}
      <header className="rc-top">
        <div className="rc-top-inner">
          <div className="rc-brand">
            <div className="rc-mark">🤖</div>
            <div>
              <h1 className="rc-title">Recruitment Command Centre</h1>
              <p className="rc-sub">
                {lastUpdated ? `Live · synced ${secondsAgo(lastUpdated)}` : 'Connecting…'} · auto-refresh 30s
              </p>
            </div>
          </div>
          <span className="rc-live"><span className="rc-pulse" /> Live</span>
          <button className={`rc-btn ${loading ? 'spin' : ''}`} onClick={() => fetchData(false)} disabled={loading}>
            ↻ Refresh
          </button>
        </div>
      </header>

      <main className="rc-main">
        {/* Stats */}
        <div className="rc-stats">
          <Stat label="Discovered" value={counts?.discovered ?? '—'} icon="🔍" accent="rgba(142,155,176,0.9)"
            foot={`${Object.keys(sourceCounts).length} sources`} />
          <Stat label="Shortlisted" value={counts?.shortlisted ?? '—'} icon="⭐" accent="rgba(76,141,255,0.95)"
            foot={`${readyCount} ready to apply`} />
          <Stat label="Applications sent" value={counts?.applied ?? '—'} icon="📨" accent="rgba(46,230,168,0.95)"
            foot={counts?.applied ? 'confirmed by Gmail' : 'none yet'} />
          <Stat label="Needs review" value={counts?.needsReview ?? '—'} icon="👁" accent="rgba(255,178,36,0.95)"
            foot={`${reviewCount} eligibility checks`} />
          <div className="rc-stat" style={{ ['--rc-accent' as string]: 'rgba(76,141,255,0.85)' }}>
            <div className="rc-stat-label"><span>📊</span> Today's quota</div>
            <div className="rc-stat-value">{ag ? `${ag.sentToday} / ${ag.dailyLimit}` : '—'}</div>
            <div className="rc-bar"><span style={{ width: `${quotaPct}%` }} /></div>
            <div className="rc-stat-foot">South African time</div>
          </div>
        </div>

        {/* Controls */}
        <section className="rc-panel">
          <div className="rc-panel-head">
            <h2 className="rc-panel-title">Agent controls</h2>
            <div className="rc-agent">
              <span className={`rc-dot ${ag?.status === 'running' ? 'on' : ag?.status === 'paused' ? 'off' : 'dead'}`} />
              {ag ? ag.status : 'unknown'}
            </div>
            <div className="rc-spacer" />
            <div className="rc-controls">
              <button className="rc-btn" disabled={busy !== null}
                onClick={() => run('control', '/api/dashboard/control', ag?.status === 'paused' ? 'Resume agent' : 'Pause agent',
                  { action: ag?.status === 'paused' ? 'start' : 'pause' })}>
                {ag?.status === 'paused' ? '▶ Resume' : '⏸ Pause'}
              </button>
              <button className={`rc-btn ${busy === 'discover' ? 'spin' : ''}`} disabled={busy !== null}
                onClick={() => run('discover', '/api/dashboard/discover', 'Discovery run', { force: 'true' })}>
                🔍 Discover
              </button>
              <button className={`rc-btn ${busy === 'match' ? 'spin' : ''}`} disabled={busy !== null}
                onClick={() => run('match', '/api/dashboard/match', 'AI matching')}>
                🤖 AI Match
              </button>
              <button className={`rc-btn primary ${busy === 'draft' ? 'spin' : ''}`} disabled={busy !== null}
                onClick={() => run('draft', '/api/dashboard/applications/auto-draft', 'Auto-draft')}>
                📝 Auto-Draft
              </button>
              <button className={`rc-btn go ${busy === 'apply' ? 'spin' : ''}`} disabled={busy !== null}
                onClick={() => run('apply', '/api/dashboard/applications/auto-apply', 'Auto-apply')}>
                ⚡ Auto-Apply
              </button>
              <button className={`rc-btn ghost ${busy === 'report' ? 'spin' : ''}`} disabled={busy !== null}
                onClick={() => run('report', '/api/dashboard/report/test', 'Telegram report test')}>
                📧 Test report
              </button>
            </div>
          </div>

          {/* Pipeline */}
          <div className="rc-pipe">
            <div className="rc-pipe-step"><b>{counts?.discovered ?? '—'}</b><span>Discovered</span></div>
            <div className="rc-pipe-step"><b>{counts?.shortlisted ?? '—'}</b><span>Shortlisted</span></div>
            <div className="rc-pipe-step"><b>{readyCount}</b><span>Eligible &amp; ready</span></div>
            <div className="rc-pipe-step"><b>{counts?.applied ?? '—'}</b><span>Sent via Gmail</span></div>
            <div className="rc-pipe-step"><b>{ag ? `${ag.sentToday}/${ag.dailyLimit}` : '—'}</b><span>Daily slots used</span></div>
          </div>

          {Object.keys(sourceCounts).length > 0 && (
            <div className="rc-chips" style={{ marginTop: '0.85rem' }}>
              {Object.entries(sourceCounts).sort((a, b) => b[1] - a[1]).map(([src, n]) => (
                <span key={src} className="rc-badge" style={{ color: sourceColor(src), background: `${sourceColor(src)}22`, borderColor: `${sourceColor(src)}44` }}>
                  {src} <strong>{n}</strong>
                </span>
              ))}
            </div>
          )}
        </section>

        {/* Jobs */}
        <section className="rc-panel">
          <div className="rc-panel-head">
            <h2 className="rc-panel-title">Jobs <small>{filtered.length} shown of {jobs.length}</small></h2>
          </div>

          <div className="rc-filters" style={{ marginBottom: '0.85rem' }}>
            <div className="rc-chips">
              {([['shortlisted', 'Shortlisted'], ['discovered', 'Discovered'], ['not_suitable', 'Not suitable'], ['all', 'All']] as const).map(([key, label]) => (
                <button key={key} className={`rc-chip ${statusFilter === key ? 'on' : ''}`} onClick={() => setStatusFilter(key)}>{label}</button>
              ))}
            </div>
            <div className="rc-chips">
              {([['all', 'Any eligibility'], ['eligible', 'Eligible'], ['review', 'Review'], ['ineligible', 'Ineligible']] as const).map(([key, label]) => (
                <button key={key} className={`rc-chip ${eligibilityFilter === key ? 'on' : ''}`} onClick={() => setEligibilityFilter(key)}>{label}</button>
              ))}
            </div>
            <input className="rc-search" placeholder="Search title, company or location…" value={query} onChange={e => setQuery(e.target.value)} />
          </div>

          <div className="rc-table-wrap">
            {filtered.length === 0 ? (
              <div className="rc-empty">
                <div style={{ fontSize: '2.2rem', marginBottom: '0.5rem' }}>📭</div>
                Nothing matches these filters.
              </div>
            ) : (
              <table className="rc-table">
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Source</th>
                    <th>Location</th>
                    <th>Match</th>
                    <th>Eligibility</th>
                    <th>Status</th>
                    <th>Added</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(job => {
                    const el = eligibilityBadge(job.eligibility_status)
                    const st = statusBadge(job.status)
                    return (
                      <tr key={job.id}>
                        <td>
                          <div className="rc-job-title">{job.title}</div>
                          <div className="rc-job-company">{job.company}</div>
                        </td>
                        <td>
                          <span className="rc-badge" style={{ color: sourceColor(job.source), background: `${sourceColor(job.source)}1f`, borderColor: `${sourceColor(job.source)}3d` }}>
                            {job.source}
                          </span>
                        </td>
                        <td style={{ color: 'var(--rc-muted)', fontSize: '0.8rem', maxWidth: 190 }}>{job.location || '—'}</td>
                        <td>
                          <div className="rc-score">
                            <span style={{ color: scoreColor(job.match_score), fontWeight: 700, fontSize: '0.82rem', minWidth: 34 }}>
                              {job.match_score ? `${Math.round(job.match_score)}%` : '—'}
                            </span>
                            <span className="rc-score-bar">
                              <span style={{ width: `${Math.min(100, job.match_score || 0)}%`, background: scoreColor(job.match_score) }} />
                            </span>
                          </div>
                        </td>
                        <td><span className="rc-badge" style={{ color: el.color, background: el.bg }}>{el.label}</span></td>
                        <td><span className="rc-badge" style={{ color: st.color, background: st.bg }}>{st.label}</span></td>
                        <td style={{ color: 'var(--rc-muted)', fontSize: '0.78rem', whiteSpace: 'nowrap' }}>{formatDate(job.discovered_at)}</td>
                        <td>
                          <div className="rc-actions">
                            <button className={`rc-btn tiny ${busy === 'draft-' + job.id ? 'spin' : ''}`} disabled={busy !== null}
                              onClick={() => draftFor(job)} title="Create a tailored Gmail draft">
                              Draft
                            </button>
                            <a className="rc-link" href={job.url} target="_blank" rel="noopener noreferrer">View ↗</a>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* Submission queue */}
        <section className="rc-panel">
          <div className="rc-panel-head">
            <h2 className="rc-panel-title">Submission queue <small>{queue.length} records</small></h2>
            <div className="rc-spacer" />
            <span className="rc-badge" style={{ color: '#7fb0ff', background: 'rgba(76,141,255,0.16)' }}>
              {queue.filter(a => a.status === 'draft').length} drafts to send
            </span>
            <span className="rc-badge" style={{ color: '#ffb224', background: 'rgba(255,178,36,0.14)' }}>
              {queue.filter(a => a.status === 'ready').length} on employer pages
            </span>
          </div>
          {queue.length === 0 ? (
            <p style={{ color: 'var(--rc-muted)', fontSize: '0.84rem', margin: 0 }}>
              No applications prepared yet. Run <strong>Auto-Draft</strong> to prepare applications for shortlisted roles —
              only roles whose listing publishes a hiring email or an employer application page are used.
            </p>
          ) : (
            <div className="rc-table-wrap">
              <table className="rc-table">
                <thead>
                  <tr><th>Role</th><th>Channel</th><th>Status</th><th>Prepared</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {queue.slice(0, 12).map(app => {
                    const st = statusBadge(app.status)
                    const isEmail = Boolean(app.recipient_email)
                    return (
                      <tr key={app.id}>
                        <td>
                          <div className="rc-job-title">{app.job_title || 'Unknown role'}</div>
                          <div className="rc-job-company">{app.company || '—'}</div>
                        </td>
                        <td style={{ color: 'var(--rc-muted)', fontSize: '0.8rem' }}>{isEmail ? app.recipient_email : 'Employer application page'}</td>
                        <td><span className="rc-badge" style={{ color: st.color, background: st.bg }}>{st.label}</span></td>
                        <td style={{ color: 'var(--rc-muted)', fontSize: '0.78rem', whiteSpace: 'nowrap' }}>{formatDate(app.created_at)}</td>
                        <td>
                          {app.status === 'draft' && isEmail ? (
                            <div className="rc-actions">
                              <button className={`rc-btn tiny ${busy === 'send-' + app.id ? 'spin' : ''}`} disabled={busy !== null} onClick={() => sendDraft(app)}>
                                Review &amp; Send
                              </button>
                              <button className="rc-btn tiny ghost" disabled={busy !== null} onClick={() => skipDraft(app)}>
                                Skip
                              </button>
                            </div>
                          ) : app.status === 'ready' ? (
                            app.apply_url || app.job_url ? (
                              <a className="rc-link" href={(app.apply_url || app.job_url) as string} target="_blank" rel="noopener noreferrer">Apply ↗</a>
                            ) : (
                              <span style={{ color: 'var(--rc-muted)', fontSize: '0.76rem' }}>No application link</span>
                            )
                          ) : (
                            <span style={{ color: 'var(--rc-muted)', fontSize: '0.76rem' }}>{st.label}</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Activity + integrations */}
        <div style={{ display: 'grid', gap: '1.1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
          <section className="rc-panel">
            <div className="rc-panel-head">
              <h2 className="rc-panel-title">Activity <small>this session</small></h2>
              <div className="rc-spacer" />
              {activity.length > 0 && (
                <button className="rc-btn tiny ghost" onClick={() => setActivity([])}>Clear</button>
              )}
            </div>
            {activity.length === 0 ? (
              <p style={{ color: 'var(--rc-muted)', fontSize: '0.84rem', margin: 0 }}>
                Actions you run here appear with their result. The feed is not a database log — it clears on reload.
              </p>
            ) : (
              <div className="rc-feed">
                {activity.map((a, i) => (
                  <div key={i} className={`rc-feed-item ${a.kind === 'fail' ? 'fail' : a.kind === 'good' ? 'good' : ''}`}>
                    <span className="rc-feed-time">{a.time}</span>
                    <span className="rc-feed-text">{a.text}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rc-panel">
            <div className="rc-panel-head"><h2 className="rc-panel-title">Integrations</h2></div>
            <div className="rc-integs">
              <Integ label="Gmail" ok={integrations?.gmail ?? false} detail={integrations?.gmailEmail ?? undefined}
                action={!integrations?.gmail ? <a className="rc-link" href="/api/recruitment/oauth/google/start">Connect ↗</a> : undefined} />
              <Integ label="Database" ok={integrations?.database ?? false} />
              <Integ label="Workers AI" ok={integrations?.workersAI ?? false} />
              <Integ label="Job sources" ok={integrations?.jobSources ?? false} />
              <Integ label="Access auth" ok={integrations?.access ?? false} />
            </div>
          </section>
        </div>
      </main>

      {toast && <div className={`rc-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.text}</div>}
    </div>
  )
}

/* ── Sub-components ── */

function Stat({ label, value, icon, accent, foot }: { label: string; value: string | number; icon: string; accent: string; foot?: string }) {
  return (
    <div className="rc-stat" style={{ ['--rc-accent' as string]: accent }}>
      <div className="rc-stat-label"><span>{icon}</span> {label}</div>
      <div className="rc-stat-value">{value}</div>
      {foot && <div className="rc-stat-foot">{foot}</div>}
    </div>
  )
}

function Integ({ label, ok, detail, action }: { label: string; ok: boolean; detail?: string; action?: React.ReactNode }) {
  return (
    <div className="rc-integ">
      <span className="rc-dot" style={{ background: ok ? '#2ee6a8' : '#ff5d5d', marginTop: 5, flexShrink: 0 }} />
      <div>
        <b>{label}</b>
        {detail && <small>{detail}</small>}
        <span className={ok ? 'ok' : 'bad'}>{ok ? 'Connected' : 'Not connected'}</span>
        {action && <div style={{ marginTop: 4 }}>{action}</div>}
      </div>
    </div>
  )
}
