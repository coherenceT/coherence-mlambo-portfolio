import { useState } from 'react'
import { api, COUNTRIES, INDUSTRIES, useApi } from './api'
import { Card, Drawer, ErrorBox, Field, Loading, PageHead, Pill } from './ui'
import { useToast } from './toast'

export default function Discovery({ onImported }: { onImported?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <PageHead title="Find businesses" sub="Real businesses from Google Places, matched to your target industries and markets">
        <button className="ag-btn primary" onClick={() => setOpen(true)}>Search Google Places</button>
      </PageHead>
      <Card title="How discovery works" sub="Nothing is invented — every business comes from Google's own data">
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: 'var(--ag-grey)', lineHeight: 1.8 }}>
          <li>One Google Text Search per city and industry, using the words a business owner would use.</li>
          <li>Only returned fields are stored: name, address, phone, website, rating, review count and status.</li>
          <li>Google returns no email addresses, so prospects are saved without one. You add a contact after checking the site.</li>
          <li>Businesses already on file (same domain, or same name and city) are skipped, so re-running never duplicates.</li>
        </ul>
      </Card>
      {open && <DiscoveryDrawer onClose={() => setOpen(false)} onDone={onImported} />}
    </>
  )
}

function DiscoveryDrawer({ onClose, onDone }: { onClose: () => void; onDone?: () => void }) {
  const { data: options } = useApi<any>('/discovery/options')
  const [form, setForm] = useState({ country: 'ZA', industry: INDUSTRIES[0], cities: '', limit: '20', deep: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<any | null>(null)
  const toast = useToast()

  const run = async () => {
    setBusy(true); setError(null); setResult(null)
    try {
      const res = await api<any>('/discovery', {
        method: 'POST',
        body: JSON.stringify({ ...form, limit: Number(form.limit) || 20, cities: form.cities.split(',').map(c => c.trim()).filter(Boolean) }),
      })
      setResult(res)
      if (res.found) { toast.push(`${res.found} new prospect(s) added.`); onDone?.() }
      else toast.push('No new businesses were added — see the reason below.', 'bad')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }

  return (
    <Drawer title="Search Google Places" sub="Choose a market, an industry and the cities to search" onClose={onClose}>
      <ErrorBox error={error} />
      {options && !options.configured && (
        <div className="ag-note">
          GOOGLE_PLACES_API_KEY is not set on the Worker, so the search cannot run yet. Add it once with
          <code> wrangler secret put GOOGLE_PLACES_API_KEY</code>, then reload this page.
        </div>
      )}
      <div className="ag-form two">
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
      </div>
      <Field label="Cities (comma separated)">
        <input className="ag-input" placeholder="Austin, Dallas" value={form.cities}
          onChange={e => setForm(f => ({ ...f, cities: e.target.value }))} />
      </Field>
      <div className="ag-form two">
        <Field label="Maximum new prospects">
          <select className="ag-select" value={form.limit} onChange={e => setForm(f => ({ ...f, limit: e.target.value }))}>
            {['10', '20', '40', '60'].map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
        <Field label="Depth">
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--ag-grey)', paddingTop: 8 }}>
            <input type="checkbox" checked={form.deep} onChange={e => setForm(f => ({ ...f, deep: e.target.checked }))} />
            Up to 3 pages per query (more results, more API calls)
          </label>
        </Field>
      </div>
      <div className="ag-toolbar">
        <button className="ag-btn primary" disabled={busy || !form.cities.trim() || options?.configured === false} onClick={run}>
          {busy ? 'Searching Google…' : 'Run discovery'}
        </button>
        <button className="ag-btn ghost" onClick={onClose}>Close</button>
      </div>

      {busy && <Loading rows={4} />}

      {result && (
        <div style={{ display: 'grid', gap: 10 }}>
          <div className="ag-grid k2">
            <Card><div className="ag-kpi"><div className="label">Added</div><div className="value ok">{result.found}</div></div></Card>
            <Card><div className="ag-kpi"><div className="label">Skipped</div><div className="value">{result.skipped}</div><div className="foot">already on file or duplicate</div></div></Card>
          </div>
          <div className="ag-note">{result.note}</div>
          {result.errors?.length > 0 && (
            <div className="ag-error">
              {result.errors.map((e: string, i: number) => <div key={i}>{e}</div>)}
            </div>
          )}
          {result.prospects?.length > 0 && (
            <div className="ag-table-wrap">
              <table className="ag-table">
                <thead><tr><th>Business</th><th>City</th><th>Phone</th><th>Rating</th><th>Email</th></tr></thead>
                <tbody>
                  {result.prospects.map((p: any, i: number) => (
                    <tr key={i}>
                      <td className="name">{p.company_name}</td>
                      <td>{p.city || '—'}</td>
                      <td className="muted">{p.phone || '—'}</td>
                      <td>{p.rating ? `${p.rating} (${p.reviews})` : '—'}</td>
                      <td><Pill tone="warn">not supplied by Google</Pill></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {result.skippedDetail?.length > 0 && (
            <div>
              <div className="sub">Skipped</div>
              {result.skippedDetail.map((s: any, i: number) => (
                <div key={i} style={{ fontSize: 12, color: 'var(--ag-muted)' }}>{s.company_name} — {s.reason}</div>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="sub">Values are shown in the currency selected at the top of the page.</div>
    </Drawer>
  )
}
