import { useState } from 'react'
import { api, DEAL_STAGES, label, money, SERVICES, useApi, when, type Currency } from './api'
import { Card, Drawer, Empty, ErrorBox, Field, Loading, PageHead, Pill } from './ui'
import { useToast } from './toast'

export default function Deals({ currency }: { currency: Currency }) {
  const { data, error, loading, reload } = useApi<any>(`/deals?currency=${currency}`, [currency])
  const [creating, setCreating] = useState(false)
  const [open, setOpen] = useState<any | null>(null)
  const toast = useToast()

  const move = async (id: string, stage: string) => {
    try {
      await api('/deals/update', { method: 'POST', body: JSON.stringify({ id, stage }) })
      toast.push('Moved to ' + label(stage))
      reload()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') }
  }

  const rows = data?.rows || []

  return (
    <>
      <PageHead title="Sales pipeline" sub="Deals by stage. Values converted into the currency you are viewing.">
        <button className="ag-btn primary" onClick={() => setCreating(true)}>New deal</button>
      </PageHead>

      <div className="ag-grid k4">
        <Card><div className="ag-kpi"><div className="label">Open deals</div><div className="value">{data?.summary?.open ?? 0}</div></div></Card>
        <Card><div className="ag-kpi"><div className="label">Open value</div><div className="value">{money(data?.summary?.value ?? 0, currency)}</div></div></Card>
        <Card><div className="ag-kpi"><div className="label">Won</div><div className="value ok">{data?.summary?.won ?? 0}</div></div></Card>
        <Card><div className="ag-kpi"><div className="label">Won value</div><div className="value ok">{money(data?.summary?.wonValue ?? 0, currency)}</div></div></Card>
      </div>

      <ErrorBox error={error} />
      {loading && !data ? <Card><Loading rows={5} /></Card> : (
        <div className="ag-kanban">
          {DEAL_STAGES.map(stage => {
            const list = rows.filter((d: any) => d.stage === stage)
            return (
              <div className="ag-col" key={stage}>
                <div className="ag-col-head"><span>{label(stage)}</span><b>{list.length}</b></div>
                {list.map((d: any) => (
                  <div className="ag-deal" key={d.id}>
                    <div className="t" onClick={() => setOpen(d)}>{d.title}</div>
                    <div className="v">{money(d.value, (d.currency || 'ZAR') as Currency)}</div>
                    <div className="c">{d.company_name || '—'}</div>
                    {d.expected_close_date && <div className="c">Close {String(d.expected_close_date).slice(0, 10)}</div>}
                    <select className="ag-select" style={{ padding: '4px 7px', fontSize: 11, marginTop: 4 }}
                      value={d.stage} onChange={e => move(d.id, e.target.value)}>
                      {DEAL_STAGES.map(s => <option key={s} value={s}>{label(s)}</option>)}
                    </select>
                  </div>
                ))}
                {!list.length && <div className="sub" style={{ fontSize: 11 }}>Empty</div>}
              </div>
            )
          })}
        </div>
      )}

      {!rows.length && !loading && (
        <Card><Empty title="No deals yet">Create a deal once a prospect has agreed to a conversation. A won deal can then be converted into a client.</Empty></Card>
      )}

      {creating && <NewDeal currency={currency} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload() }} />}
      {open && <DealDrawer deal={open} currency={currency} onClose={() => { setOpen(null); reload() }} />}
    </>
  )
}

function NewDeal({ currency, onClose, onSaved }: { currency: Currency; onClose: () => void; onSaved: () => void }) {
  const { data: prospects } = useApi<any>('/prospects?perPage=100')
  const [form, setForm] = useState({ title: '', prospect_id: '', service: SERVICES[0], stage: 'qualified', value: '', currency: currency as string, expected_close_date: '', notes: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toast = useToast()

  const submit = async () => {
    setBusy(true); setError(null)
    try {
      await api('/deals', { method: 'POST', body: JSON.stringify({ ...form, value: Number(form.value) || 0 }) })
      toast.push('Deal created.')
      onSaved()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  return (
    <Drawer title="New deal" onClose={onClose}>
      <ErrorBox error={error} />
      <Field label="Deal title"><input className="ag-input" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} /></Field>
      <Field label="Prospect (optional)">
        <select className="ag-select" value={form.prospect_id} onChange={e => setForm(f => ({ ...f, prospect_id: e.target.value }))}>
          <option value="">Not linked</option>
          {(prospects?.rows || []).map((p: any) => <option key={p.id} value={p.id}>{p.company_name}</option>)}
        </select>
      </Field>
      <div className="ag-form two">
        <Field label="Service">
          <select className="ag-select" value={form.service} onChange={e => setForm(f => ({ ...f, service: e.target.value }))}>
            {SERVICES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Value">
          <input className="ag-input" type="number" value={form.value} onChange={e => setForm(f => ({ ...f, value: e.target.value }))} />
        </Field>
        <Field label="Currency">
          <select className="ag-select" value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))}>
            {['ZAR', 'USD', 'GBP'].map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Expected close">
          <input className="ag-input" type="date" value={form.expected_close_date} onChange={e => setForm(f => ({ ...f, expected_close_date: e.target.value }))} />
        </Field>
      </div>
      <Field label="Notes"><textarea className="ag-textarea" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></Field>
      <div className="ag-toolbar">
        <button className="ag-btn primary" disabled={busy || !form.title.trim()} onClick={submit}>{busy ? 'Saving…' : 'Create deal'}</button>
        <button className="ag-btn ghost" onClick={onClose}>Cancel</button>
      </div>
    </Drawer>
  )
}

function DealDrawer({ deal, currency, onClose }: { deal: any; currency: Currency; onClose: () => void }) {
  const [busy, setBusy] = useState('')
  const toast = useToast()
  const act = async (path: string, body: any, ok: string) => {
    setBusy(path)
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body) })
      toast.push(ok); onClose()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') } finally { setBusy('') }
  }

  return (
    <Drawer title={deal.title} sub={`${label(deal.stage)} · ${money(deal.value, (deal.currency || 'ZAR') as Currency)}`} onClose={onClose}>
      <div style={{ display: 'grid', gap: 6, fontSize: 12.5 }}>
        <div>Client: {deal.company_name || '—'}</div>
        <div>Service: {deal.service || '—'}</div>
        <div>Updated: {when(deal.updated_at)}</div>
        {deal.won_at && <div>Won: {when(deal.won_at)}</div>}
        {deal.lost_reason && <div>Lost reason: {deal.lost_reason}</div>}
      </div>
      <div className="ag-toolbar">
        {deal.stage !== 'won' && (
          <button className="ag-btn primary" disabled={busy !== ''}
            onClick={() => act('/deals/update', { id: deal.id, stage: 'won' }, 'Deal marked won.')}>Mark won</button>
        )}
        {deal.stage === 'won' && !deal.client_id && (
          <button className="ag-btn primary" disabled={busy !== ''}
            onClick={() => act('/deals/convert', { deal_id: deal.id }, 'Client created from this deal.')}>Convert to client</button>
        )}
        {deal.stage !== 'lost' && (
          <button className="ag-btn danger" disabled={busy !== ''}
            onClick={() => act('/deals/update', { id: deal.id, stage: 'lost', lost_reason: 'Recorded from the pipeline board' }, 'Deal marked lost.')}>Mark lost</button>
        )}
        {deal.client_id && <Pill tone="ok">Client created</Pill>}
      </div>
      <div className="ag-note">Converting a won deal creates a client record. No revenue is counted until an invoice is marked paid.</div>
      <div className="sub">Displayed in {currency}.</div>
    </Drawer>
  )
}
