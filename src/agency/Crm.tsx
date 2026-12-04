import { useState } from 'react'
import { api, day, label, STAGES, stageTone, useApi, when, COUNTRIES } from './api'
import { Card, Drawer, Empty, ErrorBox, Field, Loading, PageHead, Pill } from './ui'
import { useToast } from './toast'

const COLUMNS = [
  'discovered', 'researching', 'qualified', 'ready_for_outreach', 'contacted',
  'follow_up_required', 'responded', 'meeting_booked', 'proposal_sent', 'negotiation', 'won', 'lost',
]

export default function Crm() {
  const { data, error, loading, reload } = useApi<any>('/prospects?perPage=100')
  const [open, setOpen] = useState<string | null>(null)
  const toast = useToast()

  const move = async (id: string, status: string) => {
    try {
      await api(`/prospects/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) })
      toast.push('Stage updated to ' + label(status))
      reload()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') }
  }

  const byStage = (stage: string) => (data?.rows || []).filter((p: any) => p.status === stage)

  return (
    <>
      <PageHead title="CRM" sub="Every prospect, grouped by the stage they are actually in" />
      <ErrorBox error={error} />
      {loading && !data ? <Card><Loading rows={6} /></Card> : !data?.rows?.length ? (
        <Card><Empty title="No prospects in the CRM yet">Add prospects first — they appear here automatically.</Empty></Card>
      ) : (
        <div className="ag-kanban">
          {COLUMNS.map(stage => {
            const rows = byStage(stage)
            return (
              <div className="ag-col" key={stage}>
                <div className="ag-col-head"><span>{label(stage)}</span><b>{rows.length}</b></div>
                {rows.map((p: any) => (
                  <div className="ag-deal" key={p.id}>
                    <div className="t" onClick={() => setOpen(p.id)}>{p.company_name}</div>
                    <div className="c">{COUNTRIES[p.country] || p.country}{p.city ? ` · ${p.city}` : ''}</div>
                    {p.next_follow_up_at && <div className="c">Follow-up {day(p.next_follow_up_at)}</div>}
                    <select className="ag-select" style={{ padding: '4px 7px', fontSize: 11, marginTop: 4 }}
                      value={p.status} onChange={e => move(p.id, e.target.value)}>
                      {STAGES.map(s => <option key={s} value={s}>{label(s)}</option>)}
                    </select>
                  </div>
                ))}
                {!rows.length && <div className="sub" style={{ fontSize: 11 }}>Empty</div>}
              </div>
            )
          })}
        </div>
      )}
      {open && <QuickDrawer id={open} onClose={() => { setOpen(null); reload() }} />}
    </>
  )
}

function QuickDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error } = useApi<any>(`/prospects/${id}`)
  const p = data?.prospect
  return (
    <Drawer title={p?.company_name || 'Prospect'} sub={p ? `${COUNTRIES[p.country] || p.country} · ${label(p.status)}` : ''} onClose={onClose}>
      <ErrorBox error={error} />
      {!p ? <Loading rows={4} /> : (
        <>
          <div className="ag-grid k2">
            <Field label="Email"><div style={{ fontSize: 12.5 }}>{p.email || '—'}</div></Field>
            <Field label="Phone"><div style={{ fontSize: 12.5 }}>{p.phone || '—'}</div></Field>
            <Field label="Contact"><div style={{ fontSize: 12.5 }}>{p.contact_name || '—'}</div></Field>
            <Field label="Stage"><Pill tone={stageTone(p.status)}>{label(p.status)}</Pill></Field>
          </div>
          <div className="sub">Activity</div>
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
        </>
      )}
    </Drawer>
  )
}
