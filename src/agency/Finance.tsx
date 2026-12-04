import { useState } from 'react'
import { api, label, money, stageTone, useApi, when, type Currency } from './api'
import { Card, Empty, ErrorBox, Field, Loading, PageHead, Pill } from './ui'
import { useToast } from './toast'

export default function Finance({ currency }: { currency: Currency }) {
  const { data, error, loading, reload } = useApi<any>(`/finance?currency=${currency}`, [currency])
  const [tab, setTab] = useState<'invoices' | 'expenses'>('invoices')
  const [busy, setBusy] = useState('')
  const toast = useToast()
  const [invoice, setInvoice] = useState({ client_id: '', amount: '', currency: currency as string, kind: 'one_time', due_at: '', notes: '' })
  const [expense, setExpense] = useState({ category: 'software', vendor: '', description: '', amount: '', currency: currency as string, recurring: false })

  const act = async (path: string, body: any, ok: string) => {
    setBusy(path)
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body) })
      toast.push(ok); reload()
      return true
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad'); return false } finally { setBusy('') }
  }

  const clients = useApi<any>('/clients')

  return (
    <>
      <PageHead title="Finance" sub={`Recorded money only — no projections. Showing ${currency}.`}>
        <button className="ag-btn" onClick={reload}>Refresh</button>
      </PageHead>

      <div className="ag-grid k6">
        <Card><div className="ag-kpi"><div className="label">Received</div><div className="value ok">{money(data?.totals?.received ?? 0, currency)}</div><div className="foot">invoices marked paid</div></div></Card>
        <Card><div className="ag-kpi"><div className="label">Outstanding</div><div className="value warn">{money(data?.totals?.outstanding ?? 0, currency)}</div><div className="foot">sent or overdue</div></div></Card>
        <Card><div className="ag-kpi"><div className="label">MRR</div><div className="value">{money(data?.totals?.mrr ?? 0, currency)}</div><div className="foot">active clients</div></div></Card>
        <Card><div className="ag-kpi"><div className="label">Spend</div><div className="value">{money(data?.totals?.spend ?? 0, currency)}</div><div className="foot">{money(data?.totals?.recurringSpend ?? 0, currency)} recurring</div></div></Card>
        <Card><div className="ag-kpi"><div className="label">Net</div><div className="value">{money(data?.totals?.net ?? 0, currency)}</div><div className="foot">received − spend</div></div></Card>
        <Card><div className="ag-kpi"><div className="label">Invoices</div><div className="value">{data?.invoices?.length ?? 0}</div><div className="foot">{data?.expenses?.length ?? 0} expenses</div></div></Card>
      </div>

      <ErrorBox error={error} />

      <div className="ag-tabs">
        <button className={tab === 'invoices' ? 'on' : ''} onClick={() => setTab('invoices')}>Invoices</button>
        <button className={tab === 'expenses' ? 'on' : ''} onClick={() => setTab('expenses')}>Expenses</button>
      </div>

      {loading && !data ? <Card><Loading rows={5} /></Card> : tab === 'invoices' ? (
        <>
          <Card title="Record an invoice" sub="Amounts are recorded as they are issued; revenue counts only once marked paid.">
            <div className="ag-form two">
              <Field label="Client">
                <select className="ag-select" value={invoice.client_id} onChange={e => setInvoice(f => ({ ...f, client_id: e.target.value }))}>
                  <option value="">Select a client…</option>
                  {(clients.data?.rows || []).map((c: any) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
                </select>
              </Field>
              <Field label="Amount"><input className="ag-input" type="number" value={invoice.amount} onChange={e => setInvoice(f => ({ ...f, amount: e.target.value }))} /></Field>
              <Field label="Currency">
                <select className="ag-select" value={invoice.currency} onChange={e => setInvoice(f => ({ ...f, currency: e.target.value }))}>
                  {['ZAR', 'USD', 'GBP'].map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Due date"><input className="ag-input" type="date" value={invoice.due_at} onChange={e => setInvoice(f => ({ ...f, due_at: e.target.value }))} /></Field>
            </div>
            <div className="ag-toolbar" style={{ marginTop: 8 }}>
              <button className="ag-btn primary" disabled={busy !== '' || !invoice.amount}
                onClick={async () => { if (await act('/finance/invoice', { ...invoice, amount: Number(invoice.amount) }, 'Invoice recorded.')) setInvoice(f => ({ ...f, amount: '', notes: '' })) }}>
                Record invoice
              </button>
            </div>
          </Card>

          {data?.invoices?.length ? (
            <Card title="All invoices">
              <div className="ag-table-wrap">
                <table className="ag-table">
                  <thead><tr><th>Reference</th><th>Client</th><th>Amount</th><th>Status</th><th>Issued</th><th>Due</th><th></th></tr></thead>
                  <tbody>
                    {data.invoices.map((i: any) => (
                      <tr key={i.id}>
                        <td className="name">{i.reference}</td>
                        <td>{i.company_name || '—'}</td>
                        <td>{money(i.amount, (i.currency || 'ZAR') as Currency)}</td>
                        <td><Pill tone={stageTone(i.status)}>{label(i.status)}</Pill></td>
                        <td className="muted">{when(i.issued_at)}</td>
                        <td className="muted">{when(i.due_at)}</td>
                        <td>
                          <div style={{ display: 'flex', gap: 5 }}>
                            {i.status === 'draft' && <button className="ag-btn sm" disabled={busy !== ''} onClick={() => act('/finance/invoice/status', { id: i.id, status: 'sent' }, 'Marked sent.')}>Send</button>}
                            {i.status !== 'paid' && <button className="ag-btn sm primary" disabled={busy !== ''} onClick={() => act('/finance/invoice/status', { id: i.id, status: 'paid' }, 'Marked paid.')}>Paid</button>}
                            {i.status !== 'overdue' && i.status !== 'paid' && <button className="ag-btn sm danger" disabled={busy !== ''} onClick={() => act('/finance/invoice/status', { id: i.id, status: 'overdue' }, 'Marked overdue.')}>Overdue</button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : <Card><Empty title="No invoices recorded">Record one above. Outstanding and received figures update from here.</Empty></Card>}
        </>
      ) : (
        <>
          <Card title="Record an expense" sub="Software subscriptions, ad spend, contractors — everything that leaves the business.">
            <div className="ag-form two">
              <Field label="Category">
                <select className="ag-select" value={expense.category} onChange={e => setExpense(f => ({ ...f, category: e.target.value }))}>
                  {['software', 'advertising', 'contractor', 'hosting', 'travel', 'equipment', 'other'].map(c => <option key={c} value={c}>{label(c)}</option>)}
                </select>
              </Field>
              <Field label="Vendor"><input className="ag-input" value={expense.vendor} onChange={e => setExpense(f => ({ ...f, vendor: e.target.value }))} /></Field>
              <Field label="Amount"><input className="ag-input" type="number" value={expense.amount} onChange={e => setExpense(f => ({ ...f, amount: e.target.value }))} /></Field>
              <Field label="Currency">
                <select className="ag-select" value={expense.currency} onChange={e => setExpense(f => ({ ...f, currency: e.target.value }))}>
                  {['ZAR', 'USD', 'GBP'].map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
            </div>
            <div className="ag-toolbar" style={{ marginTop: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ag-grey)' }}>
                <input type="checkbox" checked={expense.recurring} onChange={e => setExpense(f => ({ ...f, recurring: e.target.checked }))} /> Recurring
              </label>
              <button className="ag-btn primary" disabled={busy !== '' || !expense.amount}
                onClick={async () => { if (await act('/finance/expense', { ...expense, amount: Number(expense.amount) }, 'Expense recorded.')) setExpense(f => ({ ...f, amount: '', vendor: '', description: '' })) }}>
                Record expense
              </button>
            </div>
          </Card>

          {data?.expenses?.length ? (
            <Card title="All expenses">
              <div className="ag-table-wrap">
                <table className="ag-table">
                  <thead><tr><th>Category</th><th>Vendor</th><th>Amount</th><th>Recurring</th><th>Date</th></tr></thead>
                  <tbody>
                    {data.expenses.map((e: any) => (
                      <tr key={e.id}>
                        <td className="name">{label(e.category)}</td>
                        <td>{e.vendor || '—'}</td>
                        <td>{money(e.amount, (e.currency || 'ZAR') as Currency)}</td>
                        <td>{e.recurring ? <Pill tone="info">Monthly</Pill> : '—'}</td>
                        <td className="muted">{when(e.incurred_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : <Card><Empty title="No expenses recorded">Add software subscriptions and ad spend to see your true net.</Empty></Card>}
        </>
      )}
      <div className="sub">{data?.note}</div>
    </>
  )
}
