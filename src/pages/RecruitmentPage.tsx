import { useCallback, useEffect, useState } from 'react'

type Job = { id: string; source: string; url: string; title: string; company: string; location: string; market: string; employment_type: string; salary_text: string; match_score: number; status: string; eligibility_status: string; discovered_at: string }

type Overview = {
  ok: boolean
  configured: boolean
  agent: { status: 'paused' | 'running' | 'stopped'; dailyLimit: number; sentToday: number }
  counts: { discovered: number; shortlisted: number; applied: number; needsReview: number }
  markets: string[]
  integrations: { gmail: boolean; gmailEmail?: string | null; database: boolean; access: boolean; jobSources?: boolean; workersAI?: boolean }
}

const initial: Overview = {
  ok: true, configured: false,
  agent: { status: 'paused', dailyLimit: 50, sentToday: 0 },
  counts: { discovered: 0, shortlisted: 0, applied: 0, needsReview: 0 },
  markets: ['South Africa', 'Remote international', 'United Kingdom & Europe', 'United States'],
  integrations: { gmail: false, database: false, access: false },
}

export default function RecruitmentPage() {
  const [data, setData] = useState<Overview>(initial)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [jobs, setJobs] = useState<Job[]>([])
  const [draftBusyJob, setDraftBusyJob] = useState('')

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/recruitment/overview', { credentials: 'same-origin' })
      if (response.status === 401 || response.status === 403) {
        setNotice('Access is restricted. Sign in through your organisation’s Cloudflare Access login.')
        return
      }
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not load the recruitment dashboard.')
      setData(result)
      const jobsResponse = await fetch('/api/recruitment/jobs?limit=30', { credentials: 'same-origin' })
      if (jobsResponse.ok) { const jobsResult = await jobsResponse.json(); setJobs(jobsResult.jobs || []) }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not connect to the dashboard.')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const discover = async () => {
    setBusy(true); setNotice('')
    try {
      const response = await fetch('/api/recruitment/discover', { method: 'POST', credentials: 'same-origin' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.message || result.error || 'Job discovery failed.')
      setNotice('Discovery checked ' + result.checked + ' listings and added ' + result.inserted + ' new jobs.' + (result.errors?.length ? ' Some sources need configuration.' : ''))
      await refresh()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Job discovery failed.')
    } finally { setBusy(false) }
  }

  const createDraft = async (job: Job) => {
    const recipientEmail = window.prompt('Enter the employer or recruiter application email address for this vacancy:')
    if (!recipientEmail) return
    setDraftBusyJob(job.id); setNotice('')
    try {
      const response = await fetch('/api/recruitment/applications/draft', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jobId: job.id, recipientEmail }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not create the Gmail draft.')
      setNotice('Gmail draft created for ' + result.recipient + '. It is saved in Drafts and has NOT been sent. Attach your CV PDF before sending.')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not create the Gmail draft.')
    } finally { setDraftBusyJob('') }
  }

  const matchJobs = async () => {
    setBusy(true); setNotice('')
    try {
      const response = await fetch('/api/recruitment/match', { method: 'POST', credentials: 'same-origin' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'AI matching failed.')
      setNotice('AI assessed ' + result.matched + ' of ' + result.considered + ' jobs.')
      await refresh()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'AI matching failed.')
    } finally { setBusy(false) }
  }

  const control = async (action: 'start' | 'pause' | 'stop') => {
    setBusy(true); setNotice('')
    try {
      const response = await fetch('/api/recruitment/control', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'The control request failed.')
      setNotice(result.message || 'Agent setting updated.')
      await refresh()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The control request failed.')
    } finally { setBusy(false) }
  }

  return (
    <main className="recruitment">
      <div className="recruitment-shell">
        <header className="recruitment-top">
          <a className="recruitment-back" href="/">← Back to portfolio</a>
          <span className="recruitment-private"><i /> PRIVATE WORKSPACE</span>
        </header>
        <section className="recruitment-heading">
          <p className="eyebrow">MLAMBO I.T. / AUTOMATION</p>
          <h1>Recruitment <span>Agent</span></h1>
          <p>One workspace for finding relevant roles, preparing applications and tracking every submission.</p>
        </section>

        {notice && <div className="recruitment-notice" role="status">{notice}</div>}

        <section className="recruitment-control glass">
          <div>
            <span className="recruitment-label">AGENT STATUS</span>
            <h2><i className={`status-dot status-${data.agent.status}`} />{loading ? 'Connecting…' : data.agent.status.toUpperCase()}</h2>
            <p>Automatic sending is locked. Connect Gmail to create reviewable drafts; no email is sent by the draft workflow.</p>
          </div>
          <div className="recruitment-actions">
            <button className="btn btn--primary" disabled={busy || loading || !data.configured} onClick={() => void control('start')}>Start agent</button>
            <button className="btn btn--ghost" disabled={busy || loading} onClick={() => void control('pause')}>Pause</button>
            <button className="btn btn--ghost" disabled={busy || loading} onClick={() => void control('stop')}>Stop</button>
          </div>
        </section>

        <section className="recruitment-stats">
          {[
            ['Jobs discovered', data.counts.discovered],
            ['Shortlisted', data.counts.shortlisted],
            ['Applications sent', data.counts.applied],
            ['Needs review', data.counts.needsReview],
          ].map(([label, value]) => <article className="glass recruitment-stat" key={label}><span>{label}</span><strong>{loading ? '—' : value}</strong></article>)}
        </section>

        <section className="glass recruitment-panel recruitment-jobs-panel">
          <div className="recruitment-panel-head">
            <div><span className="recruitment-label">DISCOVERY FEED</span><h2>Matched opportunities</h2></div>
            <div className="recruitment-actions"><button className="btn btn--ghost" disabled={busy || loading} onClick={() => void discover()}>Discover jobs</button><button className="btn btn--primary" disabled={busy || loading || jobs.length === 0} onClick={() => void matchJobs()}>AI match jobs</button></div>
          </div>
          {jobs.length === 0 ? <p className="recruitment-empty">No opportunities yet. Configure the job-source API keys and run discovery.</p> : (
            <div className="recruitment-job-list">{jobs.map(job => <article className="recruitment-job" key={job.id}>
              <div className="recruitment-job-main">
                <a href={job.url} target="_blank" rel="noreferrer">{job.title}</a>
                <span>{job.company} · {job.location || job.market}</span>
                <small>{job.market} · <a href={job.source === 'remotive' ? 'https://remotive.com/remote-jobs' : job.source.endsWith('-za') ? 'https://www.adzuna.co.za' : job.source.endsWith('-gb') ? 'https://www.adzuna.co.uk' : job.source.endsWith('-us') ? 'https://www.adzuna.com' : job.source.endsWith('-de') ? 'https://www.adzuna.de' : job.source.endsWith('-fr') ? 'https://www.adzuna.fr' : 'https://www.adzuna.nl'} target="_blank" rel="noreferrer">{job.source === 'remotive' ? 'Remotive source' : 'Adzuna source'}</a></small>
              </div>
              <div className="recruitment-job-score"><strong>{job.match_score}%</strong><small>match</small>{job.match_score >= 65 && job.eligibility_status === 'likely_eligible' && data.integrations.gmail && <button className="btn btn--ghost btn--sm" disabled={Boolean(draftBusyJob)} onClick={() => void createDraft(job)}>{draftBusyJob === job.id ? 'Creating…' : 'Create Gmail draft'}</button>}</div>
            </article>)}</div>
          )}
          <p className="recruitment-footnote">Listings link to their original source. Drafts are created only for AI-matched roles marked likely eligible. Draft creation never sends email; attach your CV and review every detail yourself.</p>
        </section>

        <div className="recruitment-columns">
          <section className="glass recruitment-panel">
            <div className="recruitment-panel-head"><div><span className="recruitment-label">TARGET MARKETS</span><h2>Search coverage</h2></div><span className="recruitment-count">04 MARKETS</span></div>
            <ul className="recruitment-markets">{data.markets.map(market => <li key={market}><span>{market}</span><small>Planned</small></li>)}</ul>
          </section>
          <section className="glass recruitment-panel">
            <div className="recruitment-panel-head"><div><span className="recruitment-label">CONNECTIONS</span><h2>Integrations</h2></div><a className="btn btn--primary" href="/api/recruitment/oauth/google/start">{data.integrations.gmail ? 'Reconnect Gmail' : 'Connect Gmail'}</a></div>
            <p className="recruitment-footnote">Connect the Gmail mailbox you want to use. It can be different from your Cloudflare Access sign-in.</p>
            <ul className="recruitment-integrations">
              <li><span>Cloudflare Access</span><b className={data.integrations.access ? 'is-ready' : ''}>{data.integrations.access ? 'Connected' : 'Setup required'}</b></li>
              <li><span>Recruitment database</span><b className={data.integrations.database ? 'is-ready' : ''}>{data.integrations.database ? 'Connected' : 'Setup required'}</b></li>
              <li><span>Gmail OAuth</span><b className={data.integrations.gmail ? 'is-ready' : ''}>{data.integrations.gmail ? 'Connected · ' + data.integrations.gmailEmail : 'Setup required'}</b></li>
            </ul>
          </section>
        </div>

        <section className="glass recruitment-panel recruitment-guardrails">
          <span className="recruitment-label">AUTOMATION LIMITS</span>
          <div className="recruitment-limit"><div><h2>Daily application cap</h2><p>Maximum successful submissions per South African calendar day.</p></div><strong>50 / day</strong></div>
          <div className="recruitment-limit"><div><h2>Application integrity</h2><p>Duplicates blocked; CV facts never invented; eligibility and sensitive declarations checked.</p></div><strong>Enabled</strong></div>
          <p className="recruitment-footnote">This dashboard is a control surface, not proof that applications are being sent. The agent will stay paused until all required integrations and tests pass.</p>
        </section>
      </div>
    </main>
  )
}
