import { useState } from 'react'
import { api, day, label, money, SERVICES, stageTone, useApi, when, type Currency } from './api'
import { Card, Drawer, Empty, ErrorBox, Field, Loading, PageHead, Pill } from './ui'
import { useToast } from './toast'

export default function Proposals({ currency }: { currency: Currency }) {
  const { data, error, loading, reload } = useApi<any>('/proposals')
  const [creating, setCreating] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)

  return (
    <>
      <PageHead title="Proposals" sub="Built from your pricing settings and the prospect's recorded situation">
        <button className="ag-btn primary" onClick={() => setCreating(true)}>New proposal</button>
      </PageHead>

      <div className="ag-note">
        Prices come from your own settings (Settings → Pricing). Third-party subscription costs are excluded and stated in the terms.
        Nothing is promised to a client that is not written in the proposal.
      </div>

      <ErrorBox error={error} />
      {loading && !data ? <Card><Loading rows={4} /></Card> : !data?.rows?.length ? (
        <Card><Empty title="No proposals yet">Create one from a prospect — the business problem is filled from your research records.</Empty></Card>
      ) : (
        <Card>
          <div className="ag-table-wrap">
            <table className="ag-table">
              <thead><tr><th>Reference</th><th>Client</th><th>Title</th><th>Value</th><th>Status</th><th>Valid until</th></tr></thead>
              <tbody>
                {data.rows.map((p: any) => {
                  const pricing = p.pricing ? JSON.parse(p.pricing) : {}
                  return (
                    <tr key={p.id} onClick={() => setOpenId(p.id)}>
                      <td className="name">{p.reference}</td>
                      <td>{p.client_name}</td>
                      <td className="muted">{p.title}</td>
                      <td>{pricing.oneTime ? money(pricing.oneTime, (pricing.currency || 'ZAR') as Currency) : '—'}</td>
                      <td><Pill tone={stageTone(p.status)}>{label(p.status)}</Pill></td>
                      <td className="muted">{day(p.valid_until)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {creating && <NewProposal currency={currency} onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); reload(); setOpenId(id) }} />}
      {openId && <ProposalView id={openId} onClose={() => { setOpenId(null); reload() }} />}
    </>
  )
}

function NewProposal({ currency, onClose, onSaved }: { currency: Currency; onClose: () => void; onSaved: (id: string) => void }) {
  const { data: prospects } = useApi<any>('/prospects?perPage=100')
  const [form, setForm] = useState({ prospect_id: '', service: SERVICES[1], currency: currency as string, business_problem: '', proposed_solution: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toast = useToast()

  const submit = async () => {
    setBusy(true); setError(null)
    try {
      const res = await api<any>('/proposals', { method: 'POST', body: JSON.stringify(form) })
      toast.push('Proposal ' + res.reference + ' created.')
      onSaved(res.id)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  return (
    <Drawer title="New proposal" sub="Leave the problem blank to use what research actually recorded." onClose={onClose}>
      <ErrorBox error={error} />
      <Field label="Prospect">
        <select className="ag-select" value={form.prospect_id} onChange={e => setForm(f => ({ ...f, prospect_id: e.target.value }))}>
          <option value="">Type the client name manually</option>
          {(prospects?.rows || []).map((p: any) => <option key={p.id} value={p.id}>{p.company_name}</option>)}
        </select>
      </Field>
      <div className="ag-form two">
        <Field label="Service">
          <select className="ag-select" value={form.service} onChange={e => setForm(f => ({ ...f, service: e.target.value }))}>
            {SERVICES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Currency">
          <select className="ag-select" value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))}>
            {['ZAR', 'USD', 'GBP'].map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
      </div>
      <Field label="Business problem"><textarea className="ag-textarea" value={form.business_problem} onChange={e => setForm(f => ({ ...f, business_problem: e.target.value }))} /></Field>
      <Field label="Proposed solution"><textarea className="ag-textarea" value={form.proposed_solution} onChange={e => setForm(f => ({ ...f, proposed_solution: e.target.value }))} /></Field>
      <div className="ag-toolbar">
        <button className="ag-btn primary" disabled={busy || !form.prospect_id} onClick={submit}>{busy ? 'Creating…' : 'Create proposal'}</button>
        <button className="ag-btn ghost" onClick={onClose}>Cancel</button>
      </div>
      {!form.prospect_id && <div className="ag-note">Pick a prospect so the proposal can quote their real situation. Manual client names can be added later.</div>}
      <div className="sub">Prices shown in {currency}.</div>
    </Drawer>
  )
}

function ProposalView({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error } = useApi<any>(`/proposals/${id}`)
  const [busy, setBusy] = useState('')
  const toast = useToast()
  const p = data?.proposal
  const pricing = p?.pricing ? JSON.parse(p.pricing) : {}
  const deliverables = p?.deliverables ? JSON.parse(p.deliverables) : []
  const timeline = p?.timeline ? JSON.parse(p.timeline) : []
  const milestones = p?.milestones ? JSON.parse(p.milestones) : []
  const cur = (pricing.currency || 'ZAR') as Currency

  const setStatus = async (status: string) => {
    setBusy(status)
    try {
      await api('/proposals/status', { method: 'POST', body: JSON.stringify({ id, status }) })
      toast.push('Proposal marked ' + status)
      onClose()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') } finally { setBusy('') }
  }

  return (
    <Drawer title={p?.reference || 'Proposal'} sub={p ? `${p.client_name} · ${label(p.status)}` : ''} onClose={onClose}>
      <ErrorBox error={error} />
      {!p ? <Loading rows={6} /> : (
        <>
          <div className="ag-toolbar">
            <button className="ag-btn sm" disabled={busy !== ''} onClick={() => setStatus('sent')}>Mark sent</button>
            <button className="ag-btn sm primary" disabled={busy !== ''} onClick={() => setStatus('accepted')}>Mark accepted</button>
            <button className="ag-btn sm danger" disabled={busy !== ''} onClick={() => setStatus('declined')}>Mark declined</button>
            <button className="ag-btn sm ghost" onClick={() => window.print()}>Print / PDF</button>
          </div>

          <div className="ag-proposal">
            <div className="brand-bar" />
            <h1>{p.title}</h1>
            <div style={{ fontSize: 12, color: '#5A6480' }}>
              {data.company} · {data.website}<br />
              Prepared for {p.client_name} · Reference {p.reference} · Valid until {day(p.valid_until)}
            </div>

            <h3>The problem</h3>
            <p>{p.business_problem}</p>

            <h3>Proposed solution</h3>
            <p>{p.proposed_solution}</p>

            <h3>Scope</h3>
            <p>{p.scope}</p>

            <h3>Deliverables</h3>
            <ul>{deliverables.map((d: string, i: number) => <li key={i}>{d}</li>)}</ul>

            <h3>Timeline</h3>
            <table>
              <thead><tr><th>Phase</th><th>Week(s)</th></tr></thead>
              <tbody>{timeline.map((t: any, i: number) => <tr key={i}><td>{t.phase}</td><td>{t.weeks}</td></tr>)}</tbody>
            </table>

            <h3>Investment</h3>
            <table>
              <tbody>
                <tr><td>One-time implementation</td><td>{money(pricing.oneTime, cur)}</td></tr>
                <tr><td>Monthly support & monitoring</td><td>{money(pricing.recurring, cur)} / month</td></tr>
                <tr><td className="total">Total to start</td><td className="total">{money(pricing.oneTime, cur)}</td></tr>
              </tbody>
            </table>

            <h3>Payment milestones</h3>
            <table>
              <thead><tr><th>Milestone</th><th>%</th><th>Amount</th></tr></thead>
              <tbody>{milestones.map((m: any, i: number) => <tr key={i}><td>{m.name}</td><td>{m.percent}%</td><td>{money(m.amount, cur)}</td></tr>)}</tbody>
            </table>

            <h3>Terms</h3>
            <p style={{ fontSize: 11.5, color: '#3A4159' }}>{p.terms}</p>
          </div>
          <div className="sub">Created {when(p.created_at)}</div>
        </>
      )}
    </Drawer>
  )
}
