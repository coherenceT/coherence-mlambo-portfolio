import { useEffect, useState, type ReactNode } from 'react'
import { api, useApi, type Currency } from './api'
import { useToast } from './toast'

export function PageHead({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="ag-top">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div className="ag-top-actions">{children}</div>
    </div>
  )
}

export function Card({ title, sub, actions, children, className = '' }: {
  title?: string; sub?: string; actions?: ReactNode; children: ReactNode; className?: string
}) {
  return (
    <section className={'ag-card ' + className}>
      {(title || actions) && (
        <div className="ag-card-head">
          <div>
            {title && <h2>{title}</h2>}
            {sub && <div className="sub">{sub}</div>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  )
}

export function Kpi({ label, value, foot, tone }: { label: string; value: ReactNode; foot?: ReactNode; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <div className="ag-card ag-kpi">
      <div className="label">{label}</div>
      <div className={'value ' + (tone || '')}>{value}</div>
      {foot && <div className="foot">{foot}</div>}
    </div>
  )
}

export function Pill({ children, tone }: { children: ReactNode; tone?: string }) {
  return <span className={'ag-pill ' + (tone || '')}>{children}</span>
}

export function Score({ value }: { value: number }) {
  return (
    <div className="ag-score">
      <div className="ag-score-track"><div className="ag-score-fill" style={{ width: `${Math.max(2, Math.min(100, value))}%` }} /></div>
      <b>{value}</b>
    </div>
  )
}

export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {Array.from({ length: rows }).map((_, i) => <div key={i} className="ag-skel" style={{ width: `${100 - i * 7}%` }} />)}
    </div>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="ag-empty">
      <b>{title}</b>
      {children && <div style={{ maxWidth: 460, fontSize: 12.5, lineHeight: 1.6 }}>{children}</div>}
    </div>
  )
}

export function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null
  return <div className="ag-error">{error}</div>
}

export function Drawer({ title, sub, onClose, children }: {
  title: string; sub?: string; onClose: () => void; children: ReactNode
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <>
      <div className="ag-drawer-backdrop" onClick={onClose} />
      <aside className="ag-drawer" role="dialog" aria-label={title}>
        <div className="ag-drawer-head">
          <div>
            <h2>{title}</h2>
            {sub && <div className="sub">{sub}</div>}
          </div>
          <button className="ag-btn sm ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </aside>
    </>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="ag-field">
      <label>{label}</label>
      {children}
    </div>
  )
}

export function CurrencySwitch({ value, onChange }: { value: Currency; onChange: (c: Currency) => void }) {
  return (
    <div className="ag-currency" role="group" aria-label="Display currency">
      {(['ZAR', 'USD', 'GBP'] as Currency[]).map(c => (
        <button key={c} className={value === c ? 'on' : ''} onClick={() => onChange(c)}>{c}</button>
      ))}
    </div>
  )
}

export function Bars({ data, labelKey, valueKey, format }: {
  data: any[]; labelKey: string; valueKey: string; format?: (v: number) => string
}) {
  if (!data.length) return <Empty title="No data yet">Nothing has been recorded for this period.</Empty>
  const max = Math.max(...data.map(d => Number(d[valueKey]) || 0), 1)
  return (
    <div className="ag-bars-wrap">
      <div className="ag-bars">
        {data.map((d, i) => {
          const v = Number(d[valueKey]) || 0
          return (
            <div key={i} className="bar" style={{ height: `${Math.max(2, (v / max) * 100)}%` }}
              title={`${d[labelKey]}: ${format ? format(v) : v}`}>
              <span>{String(d[labelKey]).slice(-2)}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function Funnel({ data }: { data: { stage: string; count: number }[] }) {
  const max = Math.max(...data.map(d => d.count), 1)
  return (
    <div className="ag-funnel">
      {data.map(row => (
        <div className="ag-funnel-row" key={row.stage}>
          <span style={{ color: 'var(--ag-grey)' }}>{row.stage.replace(/_/g, ' ')}</span>
          <div className="ag-funnel-track"><div className="ag-funnel-fill" style={{ width: `${(row.count / max) * 100}%` }} /></div>
          <span className="n">{row.count}</span>
        </div>
      ))}
    </div>
  )
}

/** Assistant panel — answers only from recorded business data. */
export function AssistantPanel({ currency }: { currency: Currency }) {
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<{ answer: string; facts: Record<string, number>; missing: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { data: history } = useApi<{ rows: any[] }>('/assistant')
  const toast = useToast()

  const ask = async (q: string) => {
    if (q.trim().length < 3) return
    setBusy(true); setError(null)
    try {
      const res = await api<{ answer: string; facts: Record<string, number>; missing: string[] }>('/assistant', {
        method: 'POST', body: JSON.stringify({ question: q }),
      })
      setAnswer(res)
      setQuestion('')
      toast.push('Assistant answered from your live records.')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }

  const suggestions = [
    'Where is my pipeline stuck?',
    'Which prospects need a follow-up?',
    'How much cash is outstanding?',
  ]

  return (
    <Card title="Mlambo Business Intelligence Assistant" sub="Answers are built only from records in your database. Nothing is estimated.">
      <div className="ag-form" style={{ marginBottom: 12 }}>
        <div className="ag-toolbar">
          <input className="ag-input grow" placeholder="Ask about pipeline, follow-ups, cash or delivery…"
            value={question} onChange={e => setQuestion(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') ask(question) }} />
          <button className="ag-btn primary" disabled={busy || question.trim().length < 3} onClick={() => ask(question)}>
            {busy ? 'Thinking…' : 'Ask'}
          </button>
        </div>
        <div className="ag-toolbar">
          {suggestions.map(s => (
            <button key={s} className="ag-btn sm ghost" disabled={busy} onClick={() => ask(s)}>{s}</button>
          ))}
        </div>
      </div>
      <ErrorBox error={error} />
      {answer && (
        <div style={{ display: 'grid', gap: 10 }}>
          <div className="ag-card" style={{ background: 'rgba(62,158,223,0.08)', borderColor: 'rgba(62,158,223,0.32)' }}>
            <div style={{ fontSize: 13, lineHeight: 1.65 }}>{answer.answer}</div>
          </div>
          {answer.missing?.length > 0 && (
            <div className="ag-note">Not enough data to answer everything: {answer.missing.join('; ')}.</div>
          )}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {Object.entries(answer.facts || {}).map(([k, v]) => (
              <Pill key={k}>{k.replace(/([A-Z])/g, ' $1')}: {typeof v === 'number' ? v.toLocaleString('en-ZA') : String(v)}</Pill>
            ))}
          </div>
        </div>
      )}
      {!answer && !busy && (
        <div className="ag-note">
          This assistant never invents figures. If a number has not been recorded — pipeline value, cash received — it will tell you it is missing.
          Money is shown in {currency}.
        </div>
      )}
      {history?.rows?.length ? (
        <div style={{ marginTop: 14 }}>
          <div className="sub" style={{ marginBottom: 6 }}>Recent questions</div>
          <div style={{ display: 'grid', gap: 6 }}>
            {history.rows.slice(0, 4).map(row => (
              <div key={row.id} style={{ fontSize: 11.5, color: 'var(--ag-muted)' }}>
                {row.question} —{' '}
                {new Date(row.created_at).toLocaleString('en-ZA', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </Card>
  )
}
