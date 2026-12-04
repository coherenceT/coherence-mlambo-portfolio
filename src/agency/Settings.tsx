import { useEffect, useState } from 'react'
import { api, money, useApi, when, type Currency } from './api'
import { Card, ErrorBox, Field, Loading, PageHead } from './ui'
import { useToast } from './toast'

const EDITABLE: { key: string; label: string; hint?: string; type?: 'text' | 'number' }[] = [
  { key: 'company_name', label: 'Company name' },
  { key: 'company_website', label: 'Website' },
  { key: 'company_email', label: 'Business email' },
  { key: 'company_phone', label: 'Business phone' },
  { key: 'base_currency', label: 'Base currency', hint: 'ZAR, USD or GBP' },
  { key: 'fx_ZAR_USD', label: 'FX rate: 1 ZAR in USD', type: 'number' },
  { key: 'fx_ZAR_GBP', label: 'FX rate: 1 ZAR in GBP', type: 'number' },
  { key: 'price_lead_capture_min', label: 'Lead Capture — from', type: 'number' },
  { key: 'price_lead_capture_max', label: 'Lead Capture — to', type: 'number' },
  { key: 'price_ai_booking_min', label: 'AI Revenue & Booking — from', type: 'number' },
  { key: 'price_ai_booking_max', label: 'AI Revenue & Booking — to', type: 'number' },
  { key: 'price_ops_automation_min', label: 'Operations Automation — from', type: 'number' },
  { key: 'price_ops_automation_max', label: 'Operations Automation — to', type: 'number' },
  { key: 'outreach_daily_limit', label: 'Outreach daily limit', type: 'number' },
]

export default function Settings() {
  const { data, error, loading, reload } = useApi<any>('/settings')
  const gmail = useApi<any>('/gmail/status')
  const [form, setForm] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  useEffect(() => {
    if (data?.settings) setForm({ ...data.settings })
  }, [data])

  const save = async (patch: Record<string, string>) => {
    setBusy(true)
    try {
      await api('/settings', { method: 'POST', body: JSON.stringify(patch) })
      toast.push('Settings saved.')
      reload()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') } finally { setBusy(false) }
  }

  if (loading && !data) return <><PageHead title="Settings" /><Card><Loading rows={6} /></Card></>
  if (error) return <><PageHead title="Settings" /><ErrorBox error={error} /></>

  const sendingEnabled = form.outreach_sending_enabled === 'true'
  const currency = (form.base_currency || 'ZAR') as Currency

  return (
    <>
      <PageHead title="Settings" sub="Company details, pricing guides, currency and outreach permissions" />
      <ErrorBox error={error} />

      <Card title="Company">
        <div className="ag-form two">
          {EDITABLE.slice(0, 4).map(f => (
            <Field key={f.key} label={f.label}>
              <input className="ag-input" value={form[f.key] || ''} onChange={e => setForm(s => ({ ...s, [f.key]: e.target.value }))} />
            </Field>
          ))}
        </div>
        <div className="ag-toolbar" style={{ marginTop: 10 }}>
          <button className="ag-btn primary" disabled={busy} onClick={() => save(Object.fromEntries(EDITABLE.slice(0, 4).map(f => [f.key, form[f.key] || ''])))}>Save company</button>
        </div>
      </Card>

      <Card title="Currency and exchange rates" sub="Every figure on the dashboard is converted with these rates. Update them whenever they move.">
        <div className="ag-form k3" style={{ gridTemplateColumns: 'repeat(3, minmax(0,1fr))' }}>
          {EDITABLE.filter(f => ['base_currency', 'fx_ZAR_USD', 'fx_ZAR_GBP'].includes(f.key)).map(f => (
            <Field key={f.key} label={f.label}>
              <input className="ag-input" type={f.type || 'text'} value={form[f.key] || ''}
                onChange={e => setForm(s => ({ ...s, [f.key]: e.target.value }))} />
            </Field>
          ))}
        </div>
        <div className="ag-toolbar" style={{ marginTop: 10 }}>
          <button className="ag-btn primary" disabled={busy}
            onClick={() => save({ base_currency: form.base_currency, fx_ZAR_USD: form.fx_ZAR_USD, fx_ZAR_GBP: form.fx_ZAR_GBP })}>
            Save currency
          </button>
          <span className="sub">Preview: R15,000 = {money(15000 * Number(form.fx_ZAR_USD || 0), 'USD')} / {money(15000 * Number(form.fx_ZAR_GBP || 0), 'GBP')}</span>
        </div>
      </Card>

      <Card title="Pricing guides" sub="Used when a proposal is generated. All amounts are in your base currency.">
        <div className="ag-form" style={{ gridTemplateColumns: 'repeat(2, minmax(0,1fr))' }}>
          {EDITABLE.filter(f => f.key.startsWith('price_')).map(f => (
            <Field key={f.key} label={f.label}>
              <input className="ag-input" type="number" value={form[f.key] || ''}
                onChange={e => setForm(s => ({ ...s, [f.key]: e.target.value }))} />
            </Field>
          ))}
        </div>
        <div className="ag-toolbar" style={{ marginTop: 10 }}>
          <button className="ag-btn primary" disabled={busy}
            onClick={() => save(Object.fromEntries(EDITABLE.filter(f => f.key.startsWith('price_')).map(f => [f.key, form[f.key] || '0'])))}>
            Save pricing
          </button>
        </div>
        <div className="ag-note" style={{ marginTop: 10 }}>
          These are guides, not commitments. A proposal quotes them until you override the amount for that client.
        </div>
      </Card>

      <Card title="Outreach permissions" sub="Nothing leaves the system without this switch and an approved draft.">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={sendingEnabled} disabled={busy}
              onChange={e => save({ outreach_sending_enabled: e.target.checked ? 'true' : 'false' })} />
            Allow approved outreach to be sent automatically
          </label>
          <Field label="Daily limit">
            <input className="ag-input" style={{ width: 110 }} type="number" value={form.outreach_daily_limit || '30'}
              onChange={e => setForm(s => ({ ...s, outreach_daily_limit: e.target.value }))}
              onBlur={() => save({ outreach_daily_limit: form.outreach_daily_limit || '30' })} />
          </Field>
        </div>
        <div className="ag-note" style={{ marginTop: 10 }}>
          {form.compliance_note || 'Compliance: every message must include an unsubscribe line, honour opt-outs immediately, and only contact businesses with a legitimate interest. Sending stays off until you are satisfied you meet GDPR (EU/UK), UK PECR, POPIA (South Africa) and CAN-SPAM (US) requirements.'}
        </div>
      </Card>

      <Card title="Gmail connection" sub="Outreach is sent from this mailbox, and replies are read back from it">
        {gmail.loading ? <Loading rows={2} /> : gmail.data?.gmail?.connected ? (
          <div style={{ fontSize: 13 }}>
            Connected as <strong>{gmail.data.gmail.email}</strong>
            {gmail.data.gmail.connectedAt ? ` · last authorised ${when(gmail.data.gmail.connectedAt)}` : ''}
          </div>
        ) : (
          <div style={{ fontSize: 13 }}>No mailbox is connected, so nothing can be sent and no replies can be read.</div>
        )}
        <div className="ag-note" style={{ marginTop: 10 }}>
          Reply detection needs permission to read the inbox. Reconnect once after an update so that a reply stops that
          business's sequence automatically and shows on the Outreach page as answered.
        </div>
        <div className="ag-toolbar" style={{ marginTop: 10 }}>
          <a className="ag-btn primary" href="/api/recruitment/oauth/google/start">Reconnect Gmail</a>
        </div>
      </Card>

      <Card title="Automatic sequences" sub="Draft, check and send without touching each one — within your limits">
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={form.autosend_enabled === 'true'} disabled={busy}
              onChange={e => save({ autosend_enabled: e.target.checked ? 'true' : 'false' })} />
            Send the sequence automatically
          </label>
          <Field label="Steps per business">
            <input className="ag-input" style={{ width: 110 }} type="number" min={1} max={4} value={form.autosend_max_step || '2'}
              onChange={e => setForm(s => ({ ...s, autosend_max_step: e.target.value }))}
              onBlur={() => save({ autosend_max_step: form.autosend_max_step || '2' })} />
          </Field>
          <Field label="Wait before a follow-up (days)">
            <input className="ag-input" style={{ width: 130 }} type="number" min={1} max={60} value={form.autosend_wait_days || '4'}
              onChange={e => setForm(s => ({ ...s, autosend_wait_days: e.target.value }))}
              onBlur={() => save({ autosend_wait_days: form.autosend_wait_days || '4' })} />
          </Field>
        </div>
        <div className="ag-note" style={{ marginTop: 10 }}>
          With this on and the switch above also on, every hour the system drafts the next message for each eligible business,
          checks it against the compliance gate, and sends it from your connected mailbox. It never sends to a business with no
          email address, that has replied, that has opted out, that is already mid-send, or once the daily limit is reached.
          A failed attempt is retried on the next run and the reason is recorded.
        </div>
      </Card>

      <Card title="Markets and services">
        <div className="ag-grid k2">
          <div>
            <div className="sub">Primary markets</div>
            <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {['United States', 'United Kingdom', 'South Africa'].map(m => <span key={m} className="ag-pill info">{m}</span>)}
            </div>
          </div>
          <div>
            <div className="sub">Services offered</div>
            <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {(data?.industries || []).length ? null : null}
              {['Lead Capture & Follow-up', 'AI Revenue & Booking', 'AI Customer Service Agent', 'Business Operations Automation'].map(s => (
                <span key={s} className="ag-pill">{s}</span>
              ))}
            </div>
          </div>
        </div>
        <div className="sub" style={{ marginTop: 12 }}>Target industries</div>
        <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(data?.industries || []).map((i: string) => <span key={i} className="ag-pill">{i}</span>)}
        </div>
        <div className="sub" style={{ marginTop: 12 }}>Figures displayed in {currency}.</div>
      </Card>
    </>
  )
}
