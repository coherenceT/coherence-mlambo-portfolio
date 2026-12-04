import { useState } from 'react'
import { api, label, stageTone, useApi, when, type Currency } from './api'
import { Card, Empty, ErrorBox, Loading, PageHead, Pill } from './ui'
import { useToast } from './toast'

export default function Outreach({ currency }: { currency: Currency }) {
  const [status, setStatus] = useState('')
  const { data, error, loading, reload } = useApi<any>(`/outreach${status ? `?status=${status}` : ''}`, [status])
  const [busy, setBusy] = useState('')
  const toast = useToast()

  const act = async (path: string, body: any, okText: string) => {
    setBusy(path + JSON.stringify(body))
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body) })
      toast.push(okText)
      reload()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') } finally { setBusy('') }
  }

  const { data: sending } = useApi<any>('/outreach/sending-status')
  const stats = (data?.stats || []).reduce((acc: Record<string, number>, r: any) => ({ ...acc, [r.status]: r.n }), {})

  const send = async (id: string) => {
    if (!window.confirm('Send this email now from your connected mailbox? This cannot be undone.')) return
    setBusy('send' + id)
    try {
      const res = await api<any>('/outreach/send', { method: 'POST', body: JSON.stringify({ id }) })
      toast.push(`Sent to ${res.to}.`)
      reload()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') } finally { setBusy('') }
  }

  const tailor = async (id: string) => {
    setBusy('tailor' + id)
    try {
      const res = await api<any>('/outreach/tailor', { method: 'POST', body: JSON.stringify({ id }) })
      toast.push(res.tailored ? 'Rewritten by AI from your recorded facts. Read it before approving.' : res.reason, res.tailored ? undefined : 'bad')
      reload()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') } finally { setBusy('') }
  }

  return (
    <>
      <PageHead title="Outreach" sub="Draft, review and approve every message. Nothing is sent without your approval.">
        <select className="ag-select" style={{ width: 160 }} value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All messages</option>
          <option value="draft">Drafts</option>
          <option value="approved">Approved</option>
          <option value="sent">Sent</option>
          <option value="replied">Replied</option>
        </select>
      </PageHead>

      <div className="ag-grid k4">
        <Card><div className="ag-kpi"><div className="label">Drafts</div><div className="value">{stats.draft || 0}</div></div></Card>
        <Card><div className="ag-kpi"><div className="label">Approved</div><div className="value">{stats.approved || 0}</div></div></Card>
        <Card><div className="ag-kpi"><div className="label">Sent</div><div className="value">{stats.sent || 0}</div></div></Card>
        <Card><div className="ag-kpi"><div className="label">Replied</div><div className="value ok">{stats.replied || 0}</div></div></Card>
      </div>

      <div className="ag-note">
        {sending
          ? <>Sending is <b>{sending.enabled ? 'on' : 'off'}</b>{sending.enabled ? ` — ${sending.sentToday} of ${sending.limit} sent today` : ' (switch it on in Settings)'}.
            {sending.mailbox ? ` Mailbox: ${sending.mailbox}.` : ' No mailbox is connected yet.'}</>
          : 'Checking the sending state…'}
        {' '}Drafts come from your own records, never invented facts, and every message carries an unsubscribe line.
        You approve each one; the system only sends what you approved.
      </div>

      <ErrorBox error={error} />
      {loading && !data ? <Card><Loading rows={5} /></Card> : !data?.rows?.length ? (
        <Card><Empty title="No messages yet">Open a prospect, go to Outreach and draft the first email.</Empty></Card>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {data.rows.map((o: any) => (
            <Card key={o.id}>
              <div className="ag-toolbar" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{o.company_name || 'Unknown prospect'} <span className="sub">· {o.email || 'no email on file'}</span></div>
                  <div className="sub">{o.channel} · step {o.step} · created {when(o.created_at)}{o.sent_at ? ` · sent ${when(o.sent_at)}` : ''}</div>
                </div>
                <Pill tone={stageTone(o.status)}>{label(o.status)}</Pill>
              </div>
              <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 4 }}>{o.subject}</div>
              <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 12.5, color: 'var(--ag-grey)', margin: 0 }}>{o.body}</pre>
              <div className="ag-toolbar" style={{ marginTop: 10 }}>
                {o.status === 'draft' && (
                  <>
                    <button className="ag-btn sm primary" disabled={busy !== ''}
                      onClick={() => act('/outreach/approve', { id: o.id }, 'Approved. It is ready for you to send.')}>Approve</button>
                    <button className="ag-btn sm" disabled={busy !== ''}
                      onClick={() => tailor(o.id)}>{busy === 'tailor' + o.id ? 'Rewriting…' : 'Tailor with AI'}</button>
                    <button className="ag-btn sm" disabled={busy !== ''}
                      onClick={() => act('/outreach/status', { id: o.id, action: 'sent' }, 'Marked as sent.')}>I sent this myself</button>
                  </>
                )}
                {o.status === 'approved' && (
                  <button className="ag-btn sm primary" disabled={busy !== '' || !sending?.enabled}
                    title={sending?.enabled ? '' : 'Turn sending on in Settings first'}
                    onClick={() => send(o.id)}>{busy === 'send' + o.id ? 'Sending…' : 'Send now'}</button>
                )}
                {o.status === 'failed' && (
                  <span className="sub">Last attempt failed: {o.error || 'unknown reason'}</span>
                )}
                {o.status === 'unknown' && (
                  <span className="sub">The last send may not have gone through. Check your mailbox before retrying.</span>
                )}
                {o.status !== 'replied' && o.status !== 'draft' && o.status !== 'approved' && (
                  <button className="ag-btn sm" disabled={busy !== ''}
                    onClick={() => act('/outreach/status', { id: o.id, action: 'replied', classification: 'interested' }, 'Reply recorded.')}>They replied</button>
                )}
                {o.status === 'replied' && <span className="sub">Classified: {label(o.classification)}</span>}
              </div>
            </Card>
          ))}
        </div>
      )}
      <div className="sub">All values shown in {currency}.</div>
    </>
  )
}
