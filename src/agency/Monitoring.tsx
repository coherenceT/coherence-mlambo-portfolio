import { useState } from 'react'
import { api, label, stageTone, useApi, when } from './api'
import { Card, Empty, ErrorBox, Field, Loading, PageHead, Pill } from './ui'
import { useToast } from './toast'

export default function Monitoring() {
  const { data, error, loading, reload } = useApi<any>('/monitoring')
  const { data: status } = useApi<any>('/integrations/status')
  const [busy, setBusy] = useState('')
  const toast = useToast()
  const [form, setForm] = useState({ name: '', provider: '', kind: 'api', health_url: '', notes: '' })

  const act = async (path: string, body: any, ok: string) => {
    setBusy(path)
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body) })
      toast.push(ok); reload()
      return true
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad'); return false } finally { setBusy('') }
  }

  return (
    <>
      <PageHead title="System health" sub="What is actually connected, and what has actually been tested">
        <button className="ag-btn" onClick={reload}>Re-check</button>
      </PageHead>
      <ErrorBox error={error} />

      <Card title="Platform credentials" sub="Read from the Worker environment. A key is never displayed — only whether it is present.">
        {!status ? <Loading rows={4} /> : (
          <div className="ag-table-wrap">
            <table className="ag-table">
              <thead><tr><th>Integration</th><th>What it is for</th><th>Credentials</th><th>Status</th></tr></thead>
              <tbody>
                {status.integrations.map((i: any) => (
                  <tr key={i.key}>
                    <td className="name">{i.name}</td>
                    <td className="muted">{i.purpose}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{i.credentials.length ? i.credentials.join(', ') : 'none required'}</td>
                    <td>{i.configured ? <Pill tone="ok">Configured</Pill> : <Pill tone="warn">Not configured</Pill>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="ag-note" style={{ marginTop: 10 }}>
          Anything marked "Not configured" needs a secret added with <code>wrangler secret put NAME</code>. Until then that integration
          stays unavailable and the system says so rather than pretending it works.
        </div>
      </Card>

      <Card title="Client automations" sub="Every automation you have built for a client, and its last real check">
        {loading && !data ? <Loading rows={4} /> : !data?.integrations?.length ? (
          <Empty title="No automations registered">Register an automation with its health URL, then run a check. Nothing is ever shown as healthy without a recorded successful check.</Empty>
        ) : (
          <div className="ag-table-wrap">
            <table className="ag-table">
              <thead><tr><th>Name</th><th>Client</th><th>Kind</th><th>Status</th><th>Last check</th><th>Last error</th><th></th></tr></thead>
              <tbody>
                {data.integrations.map((i: any) => (
                  <tr key={i.id}>
                    <td className="name">{i.name}</td>
                    <td>{i.company_name || '—'}</td>
                    <td className="muted">{label(i.kind)}</td>
                    <td><Pill tone={stageTone(i.status)}>{label(i.status)}</Pill></td>
                    <td className="muted">{i.last_checked_at ? when(i.last_checked_at) : 'never'}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{i.last_error || '—'}</td>
                    <td>
                      <button className="ag-btn sm" disabled={busy !== ''}
                        onClick={() => act('/monitoring/check', { id: i.id }, 'Health check recorded.')}>Check now</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Register an automation">
        <div className="ag-form two">
          <Field label="Name"><input className="ag-input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></Field>
          <Field label="Provider"><input className="ag-input" value={form.provider} onChange={e => setForm(f => ({ ...f, provider: e.target.value }))} placeholder="n8n, Make, Zapier, custom" /></Field>
          <Field label="Kind">
            <select className="ag-select" value={form.kind} onChange={e => setForm(f => ({ ...f, kind: e.target.value }))}>
              {['api', 'webhook', 'workflow', 'website', 'cron', 'ai_agent'].map(k => <option key={k} value={k}>{label(k)}</option>)}
            </select>
          </Field>
          <Field label="Health URL"><input className="ag-input" value={form.health_url} onChange={e => setForm(f => ({ ...f, health_url: e.target.value }))} placeholder="https://…/health" /></Field>
        </div>
        <div className="ag-toolbar" style={{ marginTop: 10 }}>
          <button className="ag-btn primary" disabled={busy !== '' || !form.name.trim()}
            onClick={async () => { if (await act('/monitoring', form, 'Automation registered.')) setForm({ name: '', provider: '', kind: 'api', health_url: '', notes: '' }) }}>
            Register
          </button>
        </div>
      </Card>

      <Card title="Recent runs" sub={data?.note}>
        {data?.runs?.length ? (
          <div className="ag-table-wrap">
            <table className="ag-table">
              <thead><tr><th>Automation</th><th>Result</th><th>Duration</th><th>When</th><th>Error</th></tr></thead>
              <tbody>
                {data.runs.map((r: any) => (
                  <tr key={r.id}>
                    <td className="name">{r.name || '—'}</td>
                    <td><Pill tone={stageTone(r.status)}>{label(r.status)}</Pill></td>
                    <td>{r.duration_ms} ms</td>
                    <td className="muted">{when(r.ran_at)}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{r.error || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty title="No checks recorded yet">Run a check on an automation and the result is stored here.</Empty>}
      </Card>
    </>
  )
}
