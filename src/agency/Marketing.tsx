import { useState } from 'react'
import { api, label, stageTone, useApi, when, COUNTRIES, INDUSTRIES } from './api'
import { Card, Empty, ErrorBox, Field, Loading, PageHead, Pill } from './ui'
import { useToast } from './toast'

export default function Marketing() {
  const { data, error, loading, reload } = useApi<any>('/campaigns')
  const [busy, setBusy] = useState('')
  const toast = useToast()
  const [form, setForm] = useState({ name: '', channel: 'linkedin', country: 'ZA', industry: INDUSTRIES[0], objective: '', budget: '', currency: 'ZAR' })
  const [gen, setGen] = useState({ channel: 'linkedin', country: 'ZA', industry: INDUSTRIES[0] })
  const [assets, setAssets] = useState<any[] | null>(null)

  const create = async () => {
    setBusy('create')
    try {
      await api('/campaigns', { method: 'POST', body: JSON.stringify({ ...form, budget: Number(form.budget) || 0 }) })
      toast.push('Campaign created.')
      setForm(f => ({ ...f, name: '', objective: '', budget: '' }))
      reload()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') } finally { setBusy('') }
  }

  const generate = async () => {
    setBusy('gen')
    try {
      const res = await api<any>('/campaigns/generate', { method: 'POST', body: JSON.stringify(gen) })
      setAssets(res.assets)
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') } finally { setBusy('') }
  }

  return (
    <>
      <PageHead title="Marketing" sub="Campaign planning and copy. No campaign is ever launched automatically." />
      <ErrorBox error={error} />

      <div className="ag-grid k2">
        <Card title="New campaign" sub="Plan it here; you publish it in the platform itself.">
          <div className="ag-form two">
            <Field label="Name"><input className="ag-input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></Field>
            <Field label="Channel">
              <select className="ag-select" value={form.channel} onChange={e => setForm(f => ({ ...f, channel: e.target.value }))}>
                {['linkedin', 'google', 'facebook', 'instagram', 'email'].map(c => <option key={c} value={c}>{label(c)}</option>)}
              </select>
            </Field>
            <Field label="Market">
              <select className="ag-select" value={form.country} onChange={e => setForm(f => ({ ...f, country: e.target.value }))}>
                {Object.entries(COUNTRIES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </select>
            </Field>
            <Field label="Industry">
              <select className="ag-select" value={form.industry} onChange={e => setForm(f => ({ ...f, industry: e.target.value }))}>
                {INDUSTRIES.map(i => <option key={i} value={i}>{i}</option>)}
              </select>
            </Field>
            <Field label="Budget"><input className="ag-input" type="number" value={form.budget} onChange={e => setForm(f => ({ ...f, budget: e.target.value }))} /></Field>
            <Field label="Objective"><input className="ag-input" value={form.objective} onChange={e => setForm(f => ({ ...f, objective: e.target.value }))} /></Field>
          </div>
          <div className="ag-toolbar" style={{ marginTop: 10 }}>
            <button className="ag-btn primary" disabled={busy !== '' || !form.name.trim()} onClick={create}>Create campaign</button>
          </div>
        </Card>

        <Card title="Copy generator" sub="Headlines and body copy for a market — no claims about results you have not had.">
          <div className="ag-form two">
            <Field label="Channel">
              <select className="ag-select" value={gen.channel} onChange={e => setGen(g => ({ ...g, channel: e.target.value }))}>
                {['linkedin', 'google', 'facebook', 'instagram'].map(c => <option key={c} value={c}>{label(c)}</option>)}
              </select>
            </Field>
            <Field label="Market">
              <select className="ag-select" value={gen.country} onChange={e => setGen(g => ({ ...g, country: e.target.value }))}>
                {Object.entries(COUNTRIES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </select>
            </Field>
            <Field label="Industry">
              <select className="ag-select" value={gen.industry} onChange={e => setGen(g => ({ ...g, industry: e.target.value }))}>
                {INDUSTRIES.map(i => <option key={i} value={i}>{i}</option>)}
              </select>
            </Field>
          </div>
          <div className="ag-toolbar" style={{ marginTop: 10 }}>
            <button className="ag-btn" disabled={busy === 'gen'} onClick={generate}>{busy === 'gen' ? 'Writing…' : 'Generate copy'}</button>
          </div>
          {assets && (
            <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
              {assets.map((a, i) => (
                <div key={i} className="ag-card" style={{ padding: 10 }}>
                  <div className="sub">{a.label}</div>
                  <div style={{ fontSize: 12.5 }}>{a.text}</div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {loading && !data ? <Card><Loading rows={4} /></Card> : !data?.rows?.length ? (
        <Card><Empty title="No campaigns yet">Create one above. Spend, leads and conversions are recorded manually after you run it.</Empty></Card>
      ) : (
        <Card title="Campaigns">
          <div className="ag-table-wrap">
            <table className="ag-table">
              <thead><tr><th>Campaign</th><th>Channel</th><th>Market</th><th>Budget</th><th>Spend</th><th>Leads</th><th>Conversions</th><th>Status</th><th>Created</th></tr></thead>
              <tbody>
                {data.rows.map((c: any) => (
                  <tr key={c.id}>
                    <td className="name">{c.name}</td>
                    <td>{label(c.channel)}</td>
                    <td>{c.country || '—'}</td>
                    <td>{c.budget ? `${c.currency} ${Number(c.budget).toLocaleString('en-ZA')}` : '—'}</td>
                    <td>{Number(c.spend || 0).toLocaleString('en-ZA')}</td>
                    <td>{c.leads_generated || 0}</td>
                    <td>{c.conversions || 0}</td>
                    <td><Pill tone={stageTone(c.status)}>{label(c.status)}</Pill></td>
                    <td className="muted">{when(c.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  )
}
