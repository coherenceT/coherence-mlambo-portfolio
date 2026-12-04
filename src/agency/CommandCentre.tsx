import { useState } from 'react'
import { api, money, useApi, when, label, type Currency } from './api'
import { AssistantPanel, Bars, Card, Empty, ErrorBox, Funnel, Kpi, Loading, PageHead } from './ui'
import { useToast } from './toast'

export default function CommandCentre({ currency }: { currency: Currency }) {
  const { data, error, loading, reload } = useApi<any>(`/command-centre?currency=${currency}`)
  const [seeding, setSeeding] = useState(false)
  const toast = useToast()

  const seed = async () => {
    setSeeding(true)
    try {
      await api('/prospects', {
        method: 'POST',
        body: JSON.stringify({
          company_name: 'Example Dental Studio',
          country: 'US', city: 'Austin', region: 'Texas',
          industry: 'Dental Practice',
          website: 'https://example.com',
          description: 'This is a demonstration record created so you can see how the system behaves. Delete it once you add real prospects.',
          est_deal_value: 35000, currency: 'ZAR', source: 'manual',
        }),
      })
      toast.push('Example prospect added. Delete it once real prospects are in.')
      reload()
    } catch (e) {
      toast.push(e instanceof Error ? e.message : String(e), 'bad')
    } finally { setSeeding(false) }
  }

  if (loading && !data) return <><PageHead title="Command centre" /><Card><Loading rows={6} /></Card></>
  if (error) return <><PageHead title="Command centre" /><ErrorBox error={error} /></>

  const k = data.kpis
  const isEmpty = k.prospects === 0

  return (
    <>
      <PageHead title="Command centre" sub={`Live figures from your database · ${currency}`}>
        <button className="ag-btn" onClick={reload}>Refresh</button>
      </PageHead>

      {isEmpty && (
        <Card>
          <Empty title="No prospects yet">
            The system is connected and working, but nothing has been recorded yet, so every figure below is genuinely zero.
            Add your first prospect under <b>Prospects</b>, or import a CSV. You can also drop in one clearly-marked example record to see how the screens behave.
            <div style={{ marginTop: 10 }}>
              <button className="ag-btn primary" disabled={seeding} onClick={seed}>
                {seeding ? 'Adding…' : 'Add an example prospect'}
              </button>
            </div>
          </Empty>
        </Card>
      )}

      <div className="ag-grid k6">
        <Kpi label="Prospects" value={k.prospects} foot={`${k.newThisWeek} added this week`} />
        <Kpi label="In pipeline" value={k.qualified} foot={`${k.meetingsBooked} at meeting stage`} />
        <Kpi label="Outreach sent" value={k.outreachSent} foot={`${k.replies} replied`} />
        <Kpi label="Open pipeline" value={money(k.pipelineValue, currency)} foot={`weighted ${money(k.weightedPipeline, currency)}`} />
        <Kpi label="Revenue this month" value={money(k.revenueThisMonth, currency)} foot={`MRR ${money(k.mrr, currency)}`} tone={k.revenueThisMonth > 0 ? 'ok' : undefined} />
        <Kpi label="Outstanding" value={money(k.outstanding, currency)} foot={`${k.activeProjects} active project(s)`} tone={k.outstanding > 0 ? 'warn' : undefined} />
      </div>

      {data.notifications?.length > 0 && (
        <Card title="Needs your attention">
          <div style={{ display: 'grid', gap: 6 }}>
            {data.notifications.map((n: any, i: number) => (
              <div key={i} className={n.level === 'warn' ? 'ag-note' : 'ag-card'} style={{ padding: '8px 11px', fontSize: 12.5 }}>
                {n.text}
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="ag-grid k2">
        <Card title="Revenue received" sub="Paid invoices, last 12 months">
          <Bars data={data.trend} labelKey="month" valueKey="revenue" format={v => money(v, currency)} />
          {data.trend.every((t: any) => !t.revenue) && (
            <div className="sub" style={{ marginTop: 8 }}>No invoices have been marked paid yet.</div>
          )}
        </Card>
        <Card title="Lead acquisition" sub="Prospects discovered per week">
          <Bars data={data.leads} labelKey="week" valueKey="count" />
          {!data.leads.length && <div className="sub" style={{ marginTop: 8 }}>No prospects recorded yet.</div>}
        </Card>
      </div>

      <div className="ag-grid k2">
        <Card title="Pipeline funnel" sub="Prospects by stage">
          <Funnel data={data.funnel} />
        </Card>
        <Card title="Markets and industries" sub="Where your prospects are">
          {data.byCountry.length ? (
            <div style={{ display: 'grid', gap: 8 }}>
              {data.byCountry.map((row: any) => (
                <div key={row.country} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span>{row.country || 'Unspecified'}</span>
                  <span style={{ color: 'var(--ag-muted)' }}>{row.prospects} prospects · {row.won} won</span>
                </div>
              ))}
              <div style={{ height: 1, background: 'var(--ag-border)', margin: '4px 0' }} />
              {data.byIndustry.slice(0, 5).map((row: any) => (
                <div key={row.industry} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span>{row.industry || 'Unspecified'}</span>
                  <span style={{ color: 'var(--ag-muted)' }}>{row.prospects} · {row.won} won</span>
                </div>
              ))}
            </div>
          ) : <Empty title="No markets recorded yet">Add prospects with a country and industry to see this.</Empty>}
        </Card>
      </div>

      <div className="ag-grid k2">
        <Card title="Follow-ups" sub="Scheduled next actions">
          {data.followUps.length ? (
            <div style={{ display: 'grid', gap: 7 }}>
              {data.followUps.map((f: any) => (
                <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12.5 }}>
                  <span>{f.company_name}</span>
                  <span style={{ color: 'var(--ag-muted)' }}>{when(f.next_follow_up_at)} · {label(f.status)}</span>
                </div>
              ))}
            </div>
          ) : <Empty title="Nothing scheduled">Set a follow-up date on a prospect and it appears here.</Empty>}
        </Card>
        <Card title="Recent activity" sub="Every recorded event">
          {data.recent.length ? (
            <div className="ag-timeline">
              {data.recent.map((a: any) => (
                <div className="ag-tl-item" key={a.id}>
                  <div className="ag-tl-dot" />
                  <div className="ag-tl-body">
                    <div>{a.subject || a.kind}</div>
                    <div className="when">{when(a.occurred_at)} · {a.entity_type}{a.actor ? ` · ${a.actor}` : ''}</div>
                  </div>
                </div>
              ))}
            </div>
          ) : <Empty title="No activity yet">Adding a prospect, a deal or a note creates the first entry.</Empty>}
        </Card>
      </div>

      <AssistantPanel currency={currency} />
    </>
  )
}
