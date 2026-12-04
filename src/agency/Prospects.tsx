import { useMemo, useState } from 'react'
import { api, COUNTRIES, day, INDUSTRIES, label, money, STAGES, stageTone, useApi, when, type Currency } from './api'
import { Card, Drawer, Empty, ErrorBox, Field, Loading, PageHead, Pill, Score } from './ui'
import { useToast } from './toast'

type Prospect = any

const blank = {
  company_name: '', country: 'ZA', region: '', city: '', industry: '', website: '',
  contact_name: '', contact_role: '', email: '', phone: '', linkedin_url: '',
  business_size: '', description: '', est_deal_value: '', currency: 'ZAR', priority: 'normal',
}

export default function Prospects() {
  const [importing, setImporting] = useState(false)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [country, setCountry] = useState('')
  const [industry, setIndustry] = useState('')
  const [minScore, setMinScore] = useState('')
  const [page, setPage] = useState(1)

  const query = useMemo(() => {
    const p = new URLSearchParams({ page: String(page), perPage: '25' })
    if (q.trim()) p.set('q', q.trim())
    if (status) p.set('status', status)
    if (country) p.set('country', country)
    if (industry) p.set('industry', industry)
    if (minScore) p.set('minScore', minScore)
    return '/prospects?' + p.toString()
  }, [q, status, country, industry, minScore, page])

  const { data, error, loading, reload } = useApi<any>(query, [query])
  const [open, setOpen] = useState<Prospect | null>(null)
  const [creating, setCreating] = useState(false)

  return (
    <>
      <PageHead title="Prospects" sub="Every business you are considering working with">
        <button className="ag-btn" onClick={() => download('/api/agency/prospects/export')}>Export CSV</button>
        <button className="ag-btn" onClick={() => download('/api/agency/prospects/template')}>CSV template</button>
        <button className="ag-btn" onClick={() => setImporting(true)}>Import CSV</button>
        <button className="ag-btn primary" onClick={() => setCreating(true)}>Add prospect</button>
      </PageHead>

      <Card>
        <div className="ag-toolbar" style={{ marginBottom: 12 }}>
          <input className="ag-input grow" placeholder="Search company, contact, email, website…" value={q}
            onChange={e => { setQ(e.target.value); setPage(1) }} />
          <select className="ag-select" style={{ width: 150 }} value={status} onChange={e => { setStatus(e.target.value); setPage(1) }}>
            <option value="">All stages</option>
            {STAGES.map(s => <option key={s} value={s}>{label(s)}</option>)}
          </select>
          <select className="ag-select" style={{ width: 150 }} value={country} onChange={e => { setCountry(e.target.value); setPage(1) }}>
            <option value="">All markets</option>
            {Object.entries(COUNTRIES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
          <select className="ag-select" style={{ width: 180 }} value={industry} onChange={e => { setIndustry(e.target.value); setPage(1) }}>
            <option value="">All industries</option>
            {INDUSTRIES.map(i => <option key={i} value={i}>{i}</option>)}
          </select>
          <select className="ag-select" style={{ width: 130 }} value={minScore} onChange={e => { setMinScore(e.target.value); setPage(1) }}>
            <option value="">Any score</option>
            <option value="40">Score 40+</option>
            <option value="60">Score 60+</option>
            <option value="80">Score 80+</option>
          </select>
        </div>

        <ErrorBox error={error} />
        {loading && !data ? <Loading rows={6} /> : data?.rows?.length ? (
          <>
            <div className="ag-table-wrap">
              <table className="ag-table">
                <thead>
                  <tr>
                    <th>Company</th><th>Market</th><th>Industry</th><th>Stage</th>
                    <th>Score</th><th>Est. value</th><th>Contact</th><th>Added</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((p: Prospect) => (
                    <tr key={p.id} onClick={() => setOpen(p)}>
                      <td>
                        <div className="name">{p.company_name}</div>
                        <div className="muted" style={{ fontSize: 11 }}>{p.domain || p.city || '—'}</div>
                      </td>
                      <td>{COUNTRIES[p.country] || p.country}</td>
                      <td className="muted">{p.industry || '—'}</td>
                      <td><Pill tone={stageTone(p.status)}>{label(p.status)}</Pill></td>
                      <td><Score value={p.lead_score} /></td>
                      <td>{p.est_deal_value ? money(p.est_deal_value, (p.currency || 'ZAR') as Currency) : '—'}</td>
                      <td className="muted">{p.contact_name || p.email || '—'}</td>
                      <td className="muted">{day(p.discovery_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ag-toolbar" style={{ marginTop: 12, justifyContent: 'space-between' }}>
              <span className="sub">{data.total} prospect(s) · page {data.page} of {Math.max(1, Math.ceil(data.total / data.perPage))}</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="ag-btn sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
                <button className="ag-btn sm" disabled={page * data.perPage >= data.total} onClick={() => setPage(p => p + 1)}>Next</button>
              </div>
            </div>
          </>
        ) : (
          <Empty title="No prospects match">
            Add your first prospect, or import a list with the CSV template. Filters above narrow an existing list.
          </Empty>
        )}
      </Card>

      {importing && <ImportDrawer onClose={() => setImporting(false)} />}
      {creating && <CreateProspect onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload() }} />}
      {open && <ProspectDrawer id={open.id} onClose={() => { setOpen(null); reload() }} />}
    </>
  )
}

function download(url: string) {
  window.location.href = url
}

function CreateProspect({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Record<string, string>>({ ...blank })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toast = useToast()
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value }))

  const submit = async () => {
    setBusy(true); setError(null)
    try {
      await api('/prospects', { method: 'POST', body: JSON.stringify({ ...form, est_deal_value: Number(form.est_deal_value) || 0 }) })
      toast.push('Prospect added.')
      onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }

  return (
    <Drawer title="Add prospect" sub="Only record what you can verify. Nothing here is guessed." onClose={onClose}>
      <ErrorBox error={error} />
      <div className="ag-form two">
        <Field label="Company name"><input className="ag-input" value={form.company_name} onChange={set('company_name')} /></Field>
        <Field label="Website"><input className="ag-input" placeholder="https://" value={form.website} onChange={set('website')} /></Field>
        <Field label="Market">
          <select className="ag-select" value={form.country} onChange={set('country')}>
            {Object.entries(COUNTRIES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
          </select>
        </Field>
        <Field label="Industry">
          <select className="ag-select" value={form.industry} onChange={set('industry')}>
            <option value="">Select…</option>
            {INDUSTRIES.map(i => <option key={i} value={i}>{i}</option>)}
          </select>
        </Field>
        <Field label="Region / state"><input className="ag-input" value={form.region} onChange={set('region')} /></Field>
        <Field label="City"><input className="ag-input" value={form.city} onChange={set('city')} /></Field>
        <Field label="Contact name"><input className="ag-input" value={form.contact_name} onChange={set('contact_name')} /></Field>
        <Field label="Role"><input className="ag-input" value={form.contact_role} onChange={set('contact_role')} /></Field>
        <Field label="Email"><input className="ag-input" type="email" value={form.email} onChange={set('email')} /></Field>
        <Field label="Phone"><input className="ag-input" value={form.phone} onChange={set('phone')} /></Field>
        <Field label="LinkedIn"><input className="ag-input" value={form.linkedin_url} onChange={set('linkedin_url')} /></Field>
        <Field label="Estimated deal value">
          <input className="ag-input" type="number" value={form.est_deal_value} onChange={set('est_deal_value')} />
        </Field>
      </div>
      <Field label="What the business does / what you noticed">
        <textarea className="ag-textarea" value={form.description} onChange={set('description')}
          placeholder="Facts only — e.g. 'Site has a contact form but no booking tool.'" />
      </Field>
      <div className="ag-toolbar">
        <button className="ag-btn primary" disabled={busy || form.company_name.trim().length < 2} onClick={submit}>
          {busy ? 'Saving…' : 'Save prospect'}
        </button>
        <button className="ag-btn ghost" onClick={onClose}>Cancel</button>
      </div>
    </Drawer>
  )
}

function ProspectDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error, loading, reload } = useApi<any>(`/prospects/${id}`)
  const [tab, setTab] = useState<'overview' | 'research' | 'outreach' | 'activity'>('overview')
  const [busy, setBusy] = useState('')
  const toast = useToast()
  const [note, setNote] = useState('')

  const p = data?.prospect
  const research = data?.research
  const observations = research?.observations ? JSON.parse(research.observations) : []
  const opportunities = research?.opportunities ? JSON.parse(research.opportunities) : []

  const run = async (path: string, body: any, okText: string) => {
    setBusy(path)
    try {
      const res = await api<any>(path, { method: 'POST', body: JSON.stringify(body) })
      toast.push(okText)
      await reload()
      return res
    } catch (e) {
      toast.push(e instanceof Error ? e.message : String(e), 'bad')
      return null
    } finally { setBusy('') }
  }

  return (
    <Drawer title={p?.company_name || 'Prospect'} sub={p ? `${COUNTRIES[p.country] || p.country} · ${label(p.status)}` : 'Loading…'} onClose={onClose}>
      <ErrorBox error={error} />
      {loading && !data ? <Loading rows={5} /> : !p ? null : (
        <>
          <div className="ag-tabs">
            {(['overview', 'research', 'outreach', 'activity'] as const).map(t => (
              <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{label(t)}</button>
            ))}
          </div>

          {tab === 'overview' && (
            <>
              <div className="ag-grid k2">
                <Field label="Stage">
                  <select className="ag-select" value={p.status}
                    onChange={e => run(`/prospects/${p.id}`, { status: e.target.value }, 'Stage updated')}>
                    {STAGES.map(s => <option key={s} value={s}>{label(s)}</option>)}
                  </select>
                </Field>
                <Field label="Follow-up date">
                  <input className="ag-input" type="date" value={(p.next_follow_up_at || '').slice(0, 10)}
                    onChange={e => run(`/prospects/${p.id}`, { next_follow_up_at: e.target.value || null }, 'Follow-up updated')} />
                </Field>
              </div>
              <div style={{ display: 'grid', gap: 6, fontSize: 12.5 }}>
                <Row k="Website" v={p.website ? <a href={p.website} target="_blank" rel="noreferrer" style={{ color: 'var(--ag-accent-2)' }}>{p.website}</a> : '—'} />
                <Row k="Industry" v={p.industry || '—'} />
                <Row k="Contact" v={[p.contact_name, p.contact_role].filter(Boolean).join(' · ') || '—'} />
                <Row k="Email" v={p.email || '—'} />
                <Row k="Phone" v={p.phone || '—'} />
                <Row k="Estimated value" v={p.est_deal_value ? money(p.est_deal_value, (p.currency || 'ZAR') as Currency) : '—'} />
                <Row k="Lead score" v={<Score value={p.lead_score} />} />
                <Row k="Score basis" v={<span style={{ color: 'var(--ag-muted)' }}>{p.score_reason || '—'}</span>} />
                <Row k="Added" v={day(p.discovery_date)} />
                {p.opted_out ? <Row k="Opted out" v={<Pill tone="bad">Do not contact</Pill>} /> : null}
              </div>
              <Field label="Add a note">
                <textarea className="ag-textarea" value={note} onChange={e => setNote(e.target.value)} placeholder="What you learned, what you promised, next step…" />
              </Field>
              <button className="ag-btn" disabled={!note.trim() || busy !== ''} onClick={async () => {
                const ok = await run(`/prospects/${p.id}/note`, { body: note }, 'Note saved.')
                if (ok) setNote('')
              }}>Save note</button>
            </>
          )}

          {tab === 'research' && (
            <>
              <div className="ag-toolbar">
                <button className="ag-btn primary" disabled={busy === 'research'} onClick={() => run(`/prospects/${p.id}/research`, {}, 'Business intelligence report generated.')}>
                  {busy === 'research' ? 'Inspecting site…' : research ? 'Re-run research' : 'Run business intelligence'}
                </button>
              </div>
              <div className="ag-note">
                Research fetches the prospect's own website and reports only what is actually on it. Anything that cannot be confirmed is labelled as an assumption.
              </div>
              {!research ? <Empty title="No research yet">Run business intelligence to see verified observations.</Empty> : (
                <>
                  <div className="sub">Recommended service: <b style={{ color: '#fff' }}>{research.recommended_service || 'none established'}</b> · estimated {money(research.est_value, (research.currency || 'ZAR') as Currency)}</div>
                  <div style={{ display: 'grid', gap: 6 }}>
                    {observations.map((o: any, i: number) => (
                      <div key={i} style={{ fontSize: 12.5, display: 'flex', gap: 8 }}>
                        <Pill tone={o.verified ? 'ok' : 'warn'}>{o.verified ? 'verified' : 'assumption'}</Pill>
                        <span>{o.text}<div className="sub">{o.evidence}</div></span>
                      </div>
                    ))}
                  </div>
                  <div className="sub" style={{ marginTop: 6 }}>Opportunities</div>
                  <div style={{ display: 'grid', gap: 6 }}>
                    {opportunities.map((o: any, i: number) => (
                      <div key={i} className="ag-card" style={{ padding: 10 }}>
                        <div style={{ fontSize: 12.5 }}>{o.text}</div>
                        <div className="sub">{o.service || 'no service'} · {o.confidence} · {o.reason}</div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}

          {tab === 'outreach' && (
            <>
              <div className="ag-toolbar">
                <button className="ag-btn" disabled={busy === 'draft'} onClick={() => run('/outreach', { prospect_id: p.id, channel: 'email', step: 1 }, 'Draft created.')}>
                  Draft first email
                </button>
                <button className="ag-btn" disabled={busy === 'draft2'} onClick={() => run('/outreach', { prospect_id: p.id, channel: 'email', step: 2 }, 'Follow-up drafted.')}>
                  Draft follow-up
                </button>
              </div>
              {!data.outreach?.length ? <Empty title="No messages yet">Draft a message, review it, then approve it. Nothing is sent without approval.</Empty> : (
                <div style={{ display: 'grid', gap: 10 }}>
                  {data.outreach.filter((o: any) => o.channel !== 'note').map((o: any) => (
                    <div key={o.id} className="ag-card" style={{ padding: 12 }}>
                      <div className="ag-toolbar" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                        <Pill tone={stageTone(o.status)}>{label(o.status)}</Pill>
                        <span className="sub">{o.channel} · step {o.step} · {when(o.created_at)}</span>
                      </div>
                      <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 4 }}>{o.subject}</div>
                      <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 12, color: 'var(--ag-grey)', margin: 0 }}>{o.body}</pre>
                      {o.status === 'draft' && (
                        <div className="ag-toolbar" style={{ marginTop: 8 }}>
                          <button className="ag-btn sm primary" disabled={busy === 'approve'} onClick={() => run('/outreach/approve', { id: o.id }, 'Approved.')}>
                            Approve
                          </button>
                          <button className="ag-btn sm" disabled={busy === 'sent'} onClick={() => run('/outreach/status', { id: o.id, action: 'sent' }, 'Marked as sent.')}>
                            I sent this myself
                          </button>
                          <button className="ag-btn sm" disabled={busy === 'replied'} onClick={() => run('/outreach/status', { id: o.id, action: 'replied', classification: 'interested' }, 'Reply recorded.')}>
                            They replied
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'activity' && (
            <div className="ag-timeline">
              {data.timeline?.length ? data.timeline.map((a: any) => (
                <div className="ag-tl-item" key={a.id}>
                  <div className="ag-tl-dot" />
                  <div className="ag-tl-body">
                    <div>{a.subject || a.kind}</div>
                    {a.body && <div style={{ color: 'var(--ag-grey)', fontSize: 12 }}>{a.body}</div>}
                    <div className="when">{when(a.occurred_at)}</div>
                  </div>
                </div>
              )) : <Empty title="No activity recorded">Stage changes, drafts and notes appear here.</Empty>}
            </div>
          )}
        </>
      )}
    </Drawer>
  )
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: 10 }}>
      <span style={{ color: 'var(--ag-muted)', fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{k}</span>
      <span style={{ minWidth: 0, wordBreak: 'break-word' }}>{v}</span>
    </div>
  )
}

function ImportDrawer({ onClose }: { onClose: () => void }) {
  const [csv, setCsv] = useState('')
  const [autosend, setAutosend] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<any | null>(null)
  const toast = useToast()

  const run = async () => {
    setBusy(true); setError(null); setResult(null)
    try {
      const res = await api<any>('/prospects/import', { method: 'POST', body: JSON.stringify({ csv, autosend }) })
      setResult(res)
      toast.push(`${res.imported} business(es) imported.`)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  return (
    <Drawer title="Import businesses" sub="Paste CSV from your own research or scrape" onClose={onClose}>
      <ErrorBox error={error} />
      <div className="ag-note">
        The first line must be the header. Columns are matched by name, so any order works. Only these are used:
        <code> company_name, country, city, region, industry, website, email, contact_name, contact_role, phone, linkedin_url, est_deal_value </code>
        — anything else in your file is ignored, never guessed at.
      </div>
      <Field label="CSV">
        <textarea className="ag-input" rows={10} value={csv} onChange={e => setCsv(e.target.value)}
          placeholder={'company_name,country,city,industry,website,email,contact_name\nSmile Co,ZA,Cape Town,Dental Practice,https://smile.co.za,hello@smile.co.za,Thabo Nkosi'} />
      </Field>
      <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, color: 'var(--ag-grey)', margin: '10px 0' }}>
        <input type="checkbox" checked={autosend} onChange={e => setAutosend(e.target.checked)} style={{ marginTop: 2 }} />
        <span>
          Start the outreach sequence for these businesses now. This only sends if automatic sending is switched on in Settings,
          every business has an email address and has not opted out, and the daily limit has room. Anything that cannot be sent
          is listed in the report with the reason.
        </span>
      </label>
      <div className="ag-toolbar">
        <button className="ag-btn primary" disabled={busy || !csv.trim()} onClick={run}>{busy ? 'Importing…' : 'Import'}</button>
        <button className="ag-btn ghost" onClick={onClose}>Close</button>
      </div>

      {result && (
        <div style={{ display: 'grid', gap: 10 }}>
          <div className="ag-grid k2">
            <Card><div className="ag-kpi"><div className="label">Imported</div><div className="value ok">{result.imported}</div></div></Card>
            <Card><div className="ag-kpi"><div className="label">Rejected rows</div><div className="value">{result.failed?.length || 0}</div></div></Card>
          </div>
          {result.failed?.length > 0 && (
            <div className="ag-error">
              {result.failed.map((f: any, i: number) => <div key={i}>{f.row || 'row'} — {f.error}</div>)}
            </div>
          )}
          {result.sequence && (
            <Card title="Outreach sequence" sub="What happened to each business, in order">
              <div className="ag-grid k3" style={{ marginBottom: 10 }}>
                <div className="ag-kpi"><div className="label">Sent</div><div className="value ok">{result.sequence.sent}</div></div>
                <div className="ag-kpi"><div className="label">Held</div><div className="value">{result.sequence.skipped}</div></div>
                <div className="ag-kpi"><div className="label">Failed</div><div className="value bad">{result.sequence.failed}</div></div>
              </div>
              {result.sequence.reasons?.map((r: string, i: number) => <div className="ag-note" key={i}>{r}</div>)}
              {result.sequence.details?.map((d: any, i: number) => (
                <div key={i} style={{ fontSize: 12, color: 'var(--ag-muted)', padding: '3px 0' }}>
                  <b style={{ color: 'var(--ag-text)' }}>{d.company}</b> · step {d.step} · {d.action}
                  {d.reason ? ` — ${d.reason}` : ''}{d.to ? ` → ${d.to}` : ''}
                </div>
              ))}
            </Card>
          )}
        </div>
      )}
    </Drawer>
  )
}
