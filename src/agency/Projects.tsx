import { useState } from 'react'
import { api, day, label, PROJECT_STAGES, useApi, type Currency } from './api'
import { Card, Drawer, Empty, ErrorBox, Field, Loading, PageHead, Pill } from './ui'
import { useToast } from './toast'

export default function Projects({ currency }: { currency: Currency }) {
  const { data, error, loading, reload } = useApi<any>('/projects')
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  return (
    <>
      <PageHead title="Project delivery" sub="Every client project with its real delivery stage">
        <button className="ag-btn primary" onClick={() => setCreating(true)}>New project</button>
      </PageHead>
      <ErrorBox error={error} />
      {loading && !data ? <Card><Loading rows={4} /></Card> : !data?.rows?.length ? (
        <Card><Empty title="No projects yet">Convert a won deal into a client, then create the project that delivers it.</Empty></Card>
      ) : (
        <div className="ag-kanban">
          {PROJECT_STAGES.map(stage => {
            const list = (data.rows || []).filter((p: any) => p.stage === stage)
            return (
              <div className="ag-col" key={stage}>
                <div className="ag-col-head"><span>{label(stage)}</span><b>{list.length}</b></div>
                {list.map((p: any) => (
                  <div className="ag-deal" key={p.id} onClick={() => setOpenId(p.id)}>
                    <div className="t">{p.name}</div>
                    <div className="c">{p.company_name || 'No client'}</div>
                    <div className="c">Due {day(p.expected_completion)}</div>
                    {p.outstanding && <div className="c" style={{ color: 'var(--ag-warn)' }}>{p.outstanding}</div>}
                  </div>
                ))}
                {!list.length && <div className="sub" style={{ fontSize: 11 }}>Empty</div>}
              </div>
            )
          })}
        </div>
      )}
      <div className="sub">Project values shown in {currency}.</div>
      {creating && <NewProject onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload() }} />}
      {openId && <ProjectDrawer id={openId} onClose={() => { setOpenId(null); reload() }} />}
    </>
  )
}

function NewProject({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { data: clients } = useApi<any>('/clients')
  const [form, setForm] = useState({ client_id: '', name: '', scope: '', stage: 'planning', start_date: '', expected_completion: '', value: '', currency: 'ZAR' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toast = useToast()

  const submit = async () => {
    setBusy(true); setError(null)
    try {
      await api('/projects', { method: 'POST', body: JSON.stringify({ ...form, value: Number(form.value) || 0 }) })
      toast.push('Project created.')
      onSaved()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  return (
    <Drawer title="New project" onClose={onClose}>
      <ErrorBox error={error} />
      {!clients?.rows?.length && <div className="ag-note">You have no clients yet. A project must belong to a client, so convert a won deal first.</div>}
      <Field label="Client">
        <select className="ag-select" value={form.client_id} onChange={e => setForm(f => ({ ...f, client_id: e.target.value }))}>
          <option value="">Select a client…</option>
          {(clients?.rows || []).map((c: any) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
        </select>
      </Field>
      <Field label="Project name"><input className="ag-input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></Field>
      <Field label="Scope"><textarea className="ag-textarea" value={form.scope} onChange={e => setForm(f => ({ ...f, scope: e.target.value }))} /></Field>
      <div className="ag-form two">
        <Field label="Start"><input className="ag-input" type="date" value={form.start_date} onChange={e => setForm(f => ({ ...f, start_date: e.target.value }))} /></Field>
        <Field label="Expected completion"><input className="ag-input" type="date" value={form.expected_completion} onChange={e => setForm(f => ({ ...f, expected_completion: e.target.value }))} /></Field>
        <Field label="Value"><input className="ag-input" type="number" value={form.value} onChange={e => setForm(f => ({ ...f, value: e.target.value }))} /></Field>
        <Field label="Currency">
          <select className="ag-select" value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))}>
            {['ZAR', 'USD', 'GBP'].map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
      </div>
      <div className="ag-toolbar">
        <button className="ag-btn primary" disabled={busy || !form.client_id || !form.name.trim()} onClick={submit}>{busy ? 'Creating…' : 'Create project'}</button>
        <button className="ag-btn ghost" onClick={onClose}>Cancel</button>
      </div>
    </Drawer>
  )
}

function ProjectDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error, reload } = useApi<any>(`/projects/${id}`)
  const [task, setTask] = useState({ title: '', milestone: '', due_date: '' })
  const [busy, setBusy] = useState('')
  const toast = useToast()
  const p = data?.project

  const patch = async (body: any, ok: string) => {
    setBusy('patch')
    try {
      await api(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify(body) })
      toast.push(ok); reload()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') } finally { setBusy('') }
  }

  const addTask = async () => {
    setBusy('task')
    try {
      await api('/tasks', { method: 'POST', body: JSON.stringify({ ...task, project_id: id }) })
      toast.push('Task added.')
      setTask({ title: '', milestone: '', due_date: '' })
      reload()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') } finally { setBusy('') }
  }

  const setTaskStatus = async (taskId: string, status: string) => {
    try {
      await api('/tasks/status', { method: 'POST', body: JSON.stringify({ id: taskId, status }) })
      reload()
    } catch (e) { toast.push(e instanceof Error ? e.message : String(e), 'bad') }
  }

  return (
    <Drawer title={p?.name || 'Project'} sub={p ? `${data.client?.company_name || 'No client'} · ${label(p.stage)}` : ''} onClose={onClose}>
      <ErrorBox error={error} />
      {!p ? <Loading rows={5} /> : (
        <>
          <Field label="Stage">
            <select className="ag-select" value={p.stage} onChange={e => patch({ stage: e.target.value }, 'Stage updated')}>
              {PROJECT_STAGES.map(s => <option key={s} value={s}>{label(s)}</option>)}
            </select>
          </Field>
          <div className="ag-grid k2">
            <Field label="Start"><div style={{ fontSize: 12.5 }}>{day(p.start_date)}</div></Field>
            <Field label="Due"><div style={{ fontSize: 12.5 }}>{day(p.expected_completion)}</div></Field>
          </div>
          <Field label="Outstanding item">
            <input className="ag-input" defaultValue={p.outstanding || ''} onBlur={e => patch({ outstanding: e.target.value }, 'Updated')} placeholder="What is still open?" />
          </Field>

          <div className="sub">Tasks</div>
          {data.tasks?.length ? data.tasks.map((t: any) => (
            <div key={t.id} className="ag-card" style={{ padding: 10, display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 12.5 }}>{t.title}</div>
                <div className="sub">{t.milestone || '—'} · due {day(t.due_date)}</div>
              </div>
              <select className="ag-select" style={{ width: 110, padding: '4px 7px', fontSize: 11 }}
                value={t.status} onChange={e => setTaskStatus(t.id, e.target.value)}>
                {['todo', 'doing', 'done', 'blocked'].map(s => <option key={s} value={s}>{label(s)}</option>)}
              </select>
            </div>
          )) : <div className="sub">No tasks yet.</div>}

          <div className="ag-form two">
            <Field label="New task"><input className="ag-input" value={task.title} onChange={e => setTask(t => ({ ...t, title: e.target.value }))} /></Field>
            <Field label="Due"><input className="ag-input" type="date" value={task.due_date} onChange={e => setTask(t => ({ ...t, due_date: e.target.value }))} /></Field>
          </div>
          <button className="ag-btn" disabled={busy === 'task' || !task.title.trim()} onClick={addTask}>Add task</button>
          {p.stage === 'completed' && <Pill tone="ok">Project complete</Pill>}
        </>
      )}
    </Drawer>
  )
}
