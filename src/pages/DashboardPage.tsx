import { useState, useEffect, useCallback } from 'react'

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
  counts: { discovered: number; shortlisted: number; applied: number; needsReview: number }
  integrations: {
    gmail: boolean
    gmailEmail: string | null
    database: boolean
    access: boolean
    jobSources: boolean
    workersAI: boolean
  }
}

const SOURCE_COLORS: Record<string, { bg: string; color: string }> = {
  remotive:   { bg: 'rgba(139,92,246,0.18)',  color: '#a78bfa' },
  arbeitnow:  { bg: 'rgba(249,115,22,0.18)',  color: '#fb923c' },
  jobicy:     { bg: 'rgba(20,184,166,0.18)',   color: '#2dd4bf' },
  himalayas:  { bg: 'rgba(99,102,241,0.18)',   color: '#818cf8' },
  remoteok:   { bg: 'rgba(34,197,94,0.18)',    color: '#4ade80' },
  adzuna:     { bg: 'rgba(59,123,255,0.18)',   color: '#6aa6ff' },
}

function sourceBadgeStyle(source: string) {
  const c = SOURCE_COLORS[source] ?? { bg: 'rgba(255,255,255,0.08)', color: '#93a0b4' }
  return { background: c.bg, color: c.color, border: `1px solid ${c.color}30` }
}

function eligibilityStyle(status: string): { background: string; color: string } {
  switch (status) {
    case 'likely_eligible':  return { background: 'rgba(34,197,94,0.15)',   color: '#22c55e' }
    case 'review_required':  return { background: 'rgba(245,158,11,0.15)',  color: '#f59e0b' }
    case 'ineligible':       return { background: 'rgba(239,68,68,0.15)',   color: '#ef4444' }
    default:                 return { background: 'rgba(255,255,255,0.07)', color: '#64748b' }
  }
}

function statusStyle(status: string): { background: string; color: string } {
  switch (status) {
    case 'shortlisted':   return { background: 'rgba(59,123,255,0.18)',  color: '#3b7bff' }
    case 'not_suitable':  return { background: 'rgba(239,68,68,0.15)',   color: '#ef4444' }
    default:              return { background: 'rgba(100,116,139,0.18)', color: '#64748b' }
  }
}

function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  } catch { return iso }
}

export default function DashboardPage() {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [jobs, setJobs] = useState<Job[]>([])
  const [loading, setLoading] = useState(true)
  const [authError, setAuthError] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null)

  // Filters
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [eligibilityFilter, setEligibilityFilter] = useState<string>('all')

  const fetchData = useCallback(async () => {
    try {
      const [ovRes, jobsRes] = await Promise.all([
        fetch('/api/dashboard/overview', { credentials: 'same-origin' }),
        fetch('/api/dashboard/jobs?limit=100', { credentials: 'same-origin' }),
      ])

      if (ovRes.status === 401 || ovRes.status === 403 || jobsRes.status === 401 || jobsRes.status === 403) {
        setAuthError(true)
        setLoading(false)
        return
      }

      const ovData: Overview = await ovRes.json()
      const jobsData: { jobs?: Job[] } = await jobsRes.json()

      setOverview(ovData)
      setJobs(jobsData.jobs ?? [])
      setLastUpdated(new Date())
      setAuthError(false)
    } catch {
      // network error — keep showing stale data
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchData()
    const interval = setInterval(fetchData, 60_000)
    return () => clearInterval(interval)
  }, [fetchData])

  const postAction = async (url: string, body?: Record<string, string>) => {
    try {
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      const data = await res.json()
      setNotice({ text: data.message ?? data.error ?? (res.ok ? 'Done.' : 'Error.'), ok: res.ok })
      fetchData()
    } catch (e) {
      setNotice({ text: 'Network error.', ok: false })
    }
    setTimeout(() => setNotice(null), 6000)
  }

  const handleDraftApplication = (jobId: string, company: string) => {
    const cleanCompany = company.toLowerCase().replace(/[^a-z0-9]/g, '') || 'company'
    const recipient = window.prompt(
      `Create tailored Gmail application draft for ${company}.\nEnter recipient / HR email:`,
      `careers@${cleanCompany}.com`
    )
    if (!recipient) return
    postAction('/api/dashboard/applications/draft', {
      jobId,
      recipientEmail: recipient.trim(),
    })
  }

  // Filtered jobs
  const filteredJobs = jobs.filter(j => {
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
    return statusOk && eligOk
  })

  // Source counts
  const sourceCounts = jobs.reduce<Record<string, number>>((acc, j) => {
    acc[j.source] = (acc[j.source] ?? 0) + 1
    return acc
  }, {})

  if (authError) {
    return (
      <div style={styles.centreScreen}>
        <div style={styles.authCard}>
          <div style={{ fontSize: '2.5rem', marginBottom: '1rem' }}>🔐</div>
          <h2 style={{ fontFamily: "'Space Grotesk', sans-serif", color: '#f2f5fa', marginBottom: '0.5rem' }}>
            Authentication Required
          </h2>
          <p style={{ color: '#93a0b4', lineHeight: 1.6 }}>
            Access this page through your Cloudflare Access login.
          </p>
        </div>
      </div>
    )
  }

  const ag = overview?.agent
  const counts = overview?.counts
  const integrations = overview?.integrations

  return (
    <div style={styles.page}>
      {/* ── Header ── */}
      <header style={styles.header}>
        <div style={styles.headerInner}>
          <div>
            <h1 style={styles.headerTitle}>🤖 Recruitment Command Centre</h1>
            {lastUpdated && (
              <p style={styles.headerSub}>Last updated: {lastUpdated.toLocaleTimeString()}</p>
            )}
          </div>
          <button style={styles.btnRefresh} onClick={fetchData} disabled={loading}>
            {loading ? 'Refreshing…' : '↻ Refresh'}
          </button>
        </div>
      </header>

      <main style={styles.main}>
        {/* ── Stats grid ── */}
        <div style={styles.statsGrid}>
          <StatCard label="Total Discovered" value={counts?.discovered ?? '—'} icon="🔍" />
          <StatCard label="Shortlisted" value={counts?.shortlisted ?? '—'} icon="⭐" accent />
          <StatCard label="Applications Sent" value={counts?.applied ?? '—'} icon="📨" />
          <StatCard label="Needs Review" value={counts?.needsReview ?? '—'} icon="👁" warn />
          <StatCard
            label="Today's Quota"
            value={ag ? `${ag.sentToday} / ${ag.dailyLimit}` : '—'}
            icon="📊"
            progress={ag ? ag.sentToday / Math.max(ag.dailyLimit, 1) : undefined}
          />
        </div>

        {/* ── Agent status bar ── */}
        {ag && (
          <div style={styles.agentBar}>
            <div style={styles.agentStatus}>
              <span style={{
                ...styles.dot,
                background: ag.status === 'running' ? '#22c55e' : ag.status === 'paused' ? '#f59e0b' : '#64748b',
              }} />
              <span style={{ color: '#f2f5fa', fontWeight: 600, textTransform: 'capitalize' as const }}>
                Agent: {ag.status}
              </span>
            </div>
            <div style={styles.agentActions}>
              <button
                style={styles.btnAction}
                onClick={() => postAction('/api/dashboard/control', { action: ag.status === 'paused' ? 'start' : 'pause' })}
              >
                {ag.status === 'paused' ? '▶ Resume' : '⏸ Pause'}
              </button>
              <button style={styles.btnAction} onClick={() => postAction('/api/dashboard/discover', { force: 'true' })}>
                🔍 Discover
              </button>
              <button style={styles.btnAction} onClick={() => postAction('/api/dashboard/match')}>
                🤖 AI Match
              </button>
              <button style={{ ...styles.btnAction, ...styles.btnPrimary }} onClick={() => postAction('/api/dashboard/applications/auto-draft')}>
                📝 Auto-Draft
              </button>
              <button style={{ ...styles.btnAction, ...styles.btnPrimary, background: '#16a34a', borderColor: '#22c55e' }} onClick={() => postAction('/api/dashboard/applications/auto-apply')}>
                ⚡ Auto-Apply (Send)
              </button>
              <button style={styles.btnAction} onClick={() => postAction('/api/dashboard/report/test')}>
                📧 Test Report
              </button>
            </div>
          </div>
        )}

        {/* ── Source badges ── */}
        {Object.keys(sourceCounts).length > 0 && (
          <div style={styles.sourceRow}>
            {Object.entries(sourceCounts).map(([src, count]) => (
              <span key={src} style={{ ...styles.sourcePill, ...sourceBadgeStyle(src) }}>
                {src} <strong>{count}</strong>
              </span>
            ))}
          </div>
        )}

        {/* ── Notice ── */}
        {notice && (
          <div style={{ ...styles.notice, borderColor: notice.ok ? '#22c55e' : '#ef4444', color: notice.ok ? '#4ade80' : '#f87171' }}>
            {notice.text}
          </div>
        )}

        {/* ── Filters ── */}
        <div style={styles.filterRow}>
          <div style={styles.filterGroup}>
            <span style={styles.filterLabel}>Status:</span>
            {(['all', 'shortlisted', 'discovered', 'not_suitable'] as const).map(f => (
              <button
                key={f}
                style={{ ...styles.filterTab, ...(statusFilter === f ? styles.filterTabActive : {}) }}
                onClick={() => setStatusFilter(f)}
              >
                {f === 'all' ? 'All' : f === 'not_suitable' ? 'Not Suitable' : f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
          <div style={styles.filterGroup}>
            <span style={styles.filterLabel}>Eligibility:</span>
            {(['all', 'eligible', 'review', 'ineligible'] as const).map(f => (
              <button
                key={f}
                style={{ ...styles.filterTab, ...(eligibilityFilter === f ? styles.filterTabActive : {}) }}
                onClick={() => setEligibilityFilter(f)}
              >
                {f === 'all' ? 'All' : f === 'eligible' ? 'Eligible' : f === 'review' ? 'Review' : 'Ineligible'}
              </button>
            ))}
          </div>
        </div>

        {/* ── Jobs table ── */}
        <div style={styles.card}>
          <div style={{ overflowX: 'auto' as const }}>
            {filteredJobs.length === 0 ? (
              <div style={styles.emptyState}>
                <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>📭</div>
                <p style={{ color: '#93a0b4' }}>No jobs match the current filters.</p>
              </div>
            ) : (
              <table style={styles.table}>
                <thead>
                  <tr>
                    {['Title / Company', 'Source', 'Location', 'Match %', 'Eligibility', 'Status', 'Date', 'Actions'].map(h => (
                      <th key={h} style={styles.th}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredJobs.map(job => (
                    <tr key={job.id} style={styles.tr}>
                      <td style={styles.td}>
                        <div style={styles.jobTitle}>{job.title}</div>
                        <div style={styles.jobCompany}>{job.company}</div>
                      </td>
                      <td style={styles.td}>
                        <span style={{ ...styles.badge, ...sourceBadgeStyle(job.source) }}>{job.source}</span>
                      </td>
                      <td style={{ ...styles.td, color: '#93a0b4', fontSize: '0.82rem' }}>{job.location || '—'}</td>
                      <td style={styles.td}>
                        <span style={{
                          ...styles.badge,
                          background: job.match_score >= 70
                            ? 'rgba(34,197,94,0.15)'
                            : job.match_score >= 40
                            ? 'rgba(245,158,11,0.15)'
                            : 'rgba(100,116,139,0.15)',
                          color: job.match_score >= 70 ? '#22c55e' : job.match_score >= 40 ? '#f59e0b' : '#64748b',
                        }}>
                          {job.match_score != null ? `${Math.round(job.match_score)}%` : '—'}
                        </span>
                      </td>
                      <td style={styles.td}>
                        <span style={{ ...styles.badge, ...eligibilityStyle(job.eligibility_status) }}>
                          {job.eligibility_status?.replace(/_/g, ' ') || 'unknown'}
                        </span>
                      </td>
                      <td style={styles.td}>
                        <span style={{ ...styles.badge, ...statusStyle(job.status) }}>
                          {job.status?.replace(/_/g, ' ') || '—'}
                        </span>
                      </td>
                      <td style={{ ...styles.td, color: '#93a0b4', fontSize: '0.82rem', whiteSpace: 'nowrap' as const }}>
                        {formatDate(job.discovered_at)}
                      </td>
                      <td style={styles.td}>
                        <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                          <button
                            style={styles.actionBtn}
                            onClick={() => handleDraftApplication(job.id, job.company)}
                            title="Create tailored application draft in your Gmail account"
                          >
                            Draft
                          </button>
                          <a
                            href={job.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={styles.actionBtnGhost}
                            title="Open original job posting"
                          >
                            View ↗
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* ── Integrations ── */}
        <div style={styles.card}>
          <h3 style={styles.sectionTitle}>Integrations</h3>
          <div style={styles.integrationsGrid}>
            <IntegrationItem
              label="Gmail"
              ok={integrations?.gmail ?? false}
              detail={integrations?.gmailEmail ?? undefined}
              action={!integrations?.gmail ? (
                <a
                  href="/api/recruitment/oauth/google/start"
                  style={{
                    display: 'inline-block',
                    marginTop: 6,
                    padding: '3px 10px',
                    borderRadius: 6,
                    background: '#3b7bff',
                    color: '#fff',
                    fontSize: '0.75rem',
                    textDecoration: 'none',
                    fontWeight: 600,
                  }}
                >
                  Connect Gmail ↗
                </a>
              ) : undefined}
            />
            <IntegrationItem label="Database" ok={integrations?.database ?? false} />
            <IntegrationItem label="Workers AI" ok={integrations?.workersAI ?? false} />
            <IntegrationItem label="Job Sources" ok={integrations?.jobSources ?? false} />
            <IntegrationItem label="Access Auth" ok={integrations?.access ?? false} />
          </div>
        </div>
      </main>
    </div>
  )
}

/* ── Sub-components ── */

function StatCard({
  label, value, icon, accent, warn, progress,
}: {
  label: string
  value: string | number
  icon: string
  accent?: boolean
  warn?: boolean
  progress?: number
}) {
  return (
    <div style={{
      ...styles.card,
      borderColor: accent ? 'rgba(59,123,255,0.35)' : warn ? 'rgba(245,158,11,0.3)' : undefined,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
        <span style={{ fontSize: '1.1rem' }}>{icon}</span>
        <span style={styles.statLabel}>{label}</span>
      </div>
      <div style={{ ...styles.statValue, color: accent ? '#6aa6ff' : warn ? '#f59e0b' : '#f2f5fa' }}>
        {value}
      </div>
      {progress !== undefined && (
        <div style={styles.progressTrack}>
          <div style={{ ...styles.progressBar, width: `${Math.min(progress * 100, 100)}%` }} />
        </div>
      )}
    </div>
  )
}

function IntegrationItem({ label, ok, detail, action }: { label: string; ok: boolean; detail?: string; action?: React.ReactNode }) {
  return (
    <div style={styles.integrationItem}>
      <span style={{ ...styles.dot, background: ok ? '#22c55e' : '#ef4444', flexShrink: 0 }} />
      <div>
        <div style={{ color: '#f2f5fa', fontSize: '0.88rem', fontWeight: 600 }}>{label}</div>
        {detail && <div style={{ color: '#93a0b4', fontSize: '0.78rem' }}>{detail}</div>}
        <div style={{ color: ok ? '#4ade80' : '#f87171', fontSize: '0.75rem' }}>{ok ? 'Connected' : 'Not configured'}</div>
        {action}
      </div>
    </div>
  )
}

/* ── Styles ── */

const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: '100vh',
    background: '#06070a',
    color: '#f2f5fa',
    fontFamily: "'Inter', sans-serif",
  },
  centreScreen: {
    minHeight: '100vh',
    background: '#06070a',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '1rem',
  },
  authCard: {
    background: 'rgba(255,255,255,0.042)',
    border: '1px solid rgba(255,255,255,0.09)',
    borderRadius: 18,
    padding: '2.5rem',
    textAlign: 'center',
    maxWidth: 420,
  },
  header: {
    background: '#0a0c12',
    borderBottom: '1px solid rgba(255,255,255,0.09)',
    padding: '1rem 1.5rem',
    position: 'sticky',
    top: 0,
    zIndex: 50,
  },
  headerInner: {
    maxWidth: 1300,
    margin: '0 auto',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '1rem',
    flexWrap: 'wrap',
  },
  headerTitle: {
    fontFamily: "'Space Grotesk', sans-serif",
    fontSize: '1.25rem',
    fontWeight: 700,
    color: '#f2f5fa',
    margin: 0,
  },
  headerSub: {
    color: '#93a0b4',
    fontSize: '0.78rem',
    margin: '0.15rem 0 0',
  },
  btnRefresh: {
    background: 'rgba(255,255,255,0.07)',
    border: '1px solid rgba(255,255,255,0.12)',
    borderRadius: 10,
    color: '#f2f5fa',
    padding: '0.45rem 1rem',
    cursor: 'pointer',
    fontSize: '0.85rem',
    fontFamily: "'Inter', sans-serif",
  },
  main: {
    maxWidth: 1300,
    margin: '0 auto',
    padding: '1.5rem',
    display: 'flex',
    flexDirection: 'column',
    gap: '1.25rem',
  },
  statsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
    gap: '1rem',
  },
  card: {
    background: 'rgba(255,255,255,0.042)',
    border: '1px solid rgba(255,255,255,0.09)',
    borderRadius: 14,
    padding: '1.25rem',
  },
  statLabel: {
    color: '#93a0b4',
    fontSize: '0.78rem',
    fontWeight: 500,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  statValue: {
    fontFamily: "'Space Grotesk', sans-serif",
    fontSize: '1.9rem',
    fontWeight: 700,
    lineHeight: 1.1,
    marginTop: '0.15rem',
  },
  progressTrack: {
    marginTop: '0.75rem',
    height: 5,
    background: 'rgba(255,255,255,0.08)',
    borderRadius: 99,
    overflow: 'hidden',
  },
  progressBar: {
    height: '100%',
    background: 'linear-gradient(90deg, #3b7bff, #6aa6ff)',
    borderRadius: 99,
    transition: 'width 0.4s ease',
  },
  agentBar: {
    background: 'rgba(255,255,255,0.042)',
    border: '1px solid rgba(255,255,255,0.09)',
    borderRadius: 14,
    padding: '1rem 1.25rem',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '1rem',
    flexWrap: 'wrap',
  },
  agentStatus: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.6rem',
  },
  agentActions: {
    display: 'flex',
    gap: '0.5rem',
    flexWrap: 'wrap',
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: '50%',
    display: 'inline-block',
    flexShrink: 0,
  },
  btnAction: {
    background: 'rgba(255,255,255,0.07)',
    border: '1px solid rgba(255,255,255,0.12)',
    borderRadius: 10,
    color: '#f2f5fa',
    padding: '0.4rem 0.9rem',
    cursor: 'pointer',
    fontSize: '0.83rem',
    fontFamily: "'Inter', sans-serif",
  },
  btnPrimary: {
    background: 'rgba(59,123,255,0.22)',
    borderColor: 'rgba(59,123,255,0.5)',
    color: '#6aa6ff',
  },
  sourceRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '0.5rem',
  },
  sourcePill: {
    padding: '0.3rem 0.75rem',
    borderRadius: 99,
    fontSize: '0.8rem',
    fontWeight: 500,
  },
  notice: {
    padding: '0.75rem 1.1rem',
    borderRadius: 10,
    border: '1px solid',
    background: 'rgba(255,255,255,0.03)',
    fontSize: '0.88rem',
  },
  filterRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '0.75rem 1.5rem',
    alignItems: 'center',
  },
  filterGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.35rem',
    flexWrap: 'wrap',
  },
  filterLabel: {
    color: '#93a0b4',
    fontSize: '0.8rem',
    marginRight: '0.25rem',
  },
  filterTab: {
    background: 'transparent',
    border: '1px solid rgba(255,255,255,0.1)',
    borderRadius: 8,
    color: '#93a0b4',
    padding: '0.3rem 0.7rem',
    cursor: 'pointer',
    fontSize: '0.8rem',
    fontFamily: "'Inter', sans-serif",
    transition: 'all 0.15s',
  },
  filterTabActive: {
    background: 'rgba(59,123,255,0.18)',
    borderColor: 'rgba(59,123,255,0.5)',
    color: '#6aa6ff',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: '0.85rem',
  },
  th: {
    color: '#93a0b4',
    fontWeight: 600,
    fontSize: '0.75rem',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    padding: '0.6rem 0.75rem',
    textAlign: 'left',
    borderBottom: '1px solid rgba(255,255,255,0.08)',
    whiteSpace: 'nowrap',
  },
  tr: {
    borderBottom: '1px solid rgba(255,255,255,0.05)',
  },
  td: {
    padding: '0.75rem',
    verticalAlign: 'middle',
    color: '#f2f5fa',
  },
  jobTitle: {
    fontWeight: 600,
    fontSize: '0.88rem',
    color: '#f2f5fa',
  },
  jobCompany: {
    color: '#93a0b4',
    fontSize: '0.78rem',
    marginTop: '0.15rem',
  },
  badge: {
    display: 'inline-block',
    padding: '0.2rem 0.55rem',
    borderRadius: 6,
    fontSize: '0.75rem',
    fontWeight: 600,
    whiteSpace: 'nowrap',
  },
  emptyState: {
    textAlign: 'center',
    padding: '3rem 1rem',
    color: '#93a0b4',
  },
  actionBtn: {
    background: 'rgba(59,123,255,0.18)',
    border: '1px solid rgba(59,123,255,0.4)',
    borderRadius: 7,
    color: '#6aa6ff',
    padding: '0.3rem 0.65rem',
    fontSize: '0.78rem',
    fontWeight: 600,
    textDecoration: 'none',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  actionBtnGhost: {
    background: 'transparent',
    border: '1px solid rgba(255,255,255,0.1)',
    borderRadius: 7,
    color: '#93a0b4',
    padding: '0.3rem 0.65rem',
    fontSize: '0.78rem',
    fontWeight: 600,
    textDecoration: 'none',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  sectionTitle: {
    fontFamily: "'Space Grotesk', sans-serif",
    fontSize: '1rem',
    fontWeight: 700,
    color: '#f2f5fa',
    margin: '0 0 1rem',
  },
  integrationsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
    gap: '0.75rem',
  },
  integrationItem: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '0.6rem',
    background: 'rgba(255,255,255,0.03)',
    border: '1px solid rgba(255,255,255,0.07)',
    borderRadius: 10,
    padding: '0.75rem',
  },
}
