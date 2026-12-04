import { useState } from 'react'
import { api, day, label, money, stageTone, useApi, when, type Currency } from './api'
import { Card, Drawer, Empty, ErrorBox, Field, Loading, PageHead, Pill } from './ui'
import { useToast } from './toast'

export default function Clients({ currency }: { currency: Currency }) {
  const { data, error, loading, reload } = useApi<any>('/clients')
  const [openId, setOpenId] = useState<string | null>(null)

  return (
    <>
      <PageHead title="Clients" sub="Created from won deals. Nothing appears here until a deal is actually won." />
      <ErrorBox error={error} />
      {loading && !data ? <Card><Loading rows={4} /></Card> : !data?.rows?.length ? (
        <Card><Empty title="No clients yet">Win a deal in the sales pipeline, then convert it. That creates the client record with its history.</Empty></Card>
      ) : (
        <Card>
          <div className="ag-table-wrap">
            <table className="ag-table">
              <thead><tr><th>Client</th><th>Market</th><th>Industry</th><th>Project value</th><th>MRR</th><th>Status</th><th>Onboarded</th></tr></thead>
              <tbody>
                {data.rows.map((c: any) => (
                  <tr key={c.id} onClick={() => setOpenId(c.id)}>
                    <td className="name">{c.company_name}</td>
                    <td>{c.country || '—'}</td>
                    <td className="muted">{c.industry || '—'}</td>
                    <td>{money(c.project_value, (c.currency || 'ZAR') as Currency)}</td>
                    <td>{money(c.mrr, (c.currency || 'ZAR') as Currency)}</td>
                    <td><Pill tone={stageTone(c.status)}>{label(c.status)}</Pill></td>
                    <td className="muted">{day(c.onboarded_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <div className="sub">MRR shown in {currency}.</div>
      {openId && <ClientDrawer id={openId} onClose={() => { setOpenId(null); reload() }} />}
    </>
  )
}

function ClientDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error, reload } = useApi<any>(`/clients/${id}`)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const c = data?.client

  const save = async () => {
    setBusy(true)
    try {
      await api('/clients/note', { method: 'POST', body: JSON.stringify({ client_id: id, kind: 'note', body: note }) })
      toast.push('Note saved.')
      setNote('')
      reload()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') } finally { setBusy(false) }
  }

  return (
    <Drawer title={c?.company_name || 'Client'} sub={c ? `${c.country || ''} · ${label(c.status)}` : ''} onClose={onClose}>
      <ErrorBox error={error} />
      {!c ? <Loading rows={5} /> : (
        <>
          <div className="ag-grid k2">
            <Field label="Contact"><div style={{ fontSize: 12.5 }}>{c.contact_name || '—'}</div></Field>
            <Field label="Email"><div style={{ fontSize: 12.5 }}>{c.email || '—'}</div></Field>
          </div>

          <div className="sub">Projects</div>
          {data.projects?.length ? data.projects.map((p: any) => (
            <div key={p.id} className="ag-card" style={{ padding: 10 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>{p.name}</div>
              <div className="sub">{label(p.stage)} · due {day(p.expected_completion)}</div>
            </div>
          )) : <div className="sub">No projects yet.</div>}

          <div className="sub">Invoices</div>
          {data.invoices?.length ? data.invoices.map((i: any) => (
            <div key={i.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span>{i.reference}</span>
              <span>{money(i.amount, (i.currency || 'ZAR') as Currency)} <Pill tone={stageTone(i.status)}>{label(i.status)}</Pill></span>
            </div>
          )) : <div className="sub">No invoices yet.</div>}

          <div className="sub">Notes and history</div>
          <div className="ag-timeline">
            {data.timeline?.length ? data.timeline.map((a: any) => (
              <div className="ag-tl-item" key={a.id}>
                <div className="ag-tl-dot" />
                <div className="ag-tl-body">
                  <div>{a.subject || a.kind}</div>
                  {a.body && <div style={{ fontSize: 12, color: 'var(--ag-grey)' }}>{a.body}</div>}
                  <div className="when">{when(a.occurred_at)}</div>
                </div>
              </div>
            )) : <div className="sub">Nothing recorded yet.</div>}
          </div>

          <Field label="Add a note">
            <textarea className="ag-textarea" value={note} onChange={e => setNote(e.target.value)} />
          </Field>
          <button className="ag-btn" disabled={busy || note.trim().length < 2} onClick={save}>Save note</button>
        </>
      )}
    </Drawer>
  )
}
