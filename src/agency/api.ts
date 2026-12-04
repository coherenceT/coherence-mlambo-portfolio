import { useCallback, useEffect, useState } from 'react'

export type Currency = 'ZAR' | 'USD' | 'GBP'

export class ApiError extends Error {}

export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const url = '/api/agency' + path
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    ...options,
  })
  if (res.status === 401) {
    // Send the browser back through Cloudflare Access instead of leaving the
    // dashboard stuck on a "session expired" message. One attempt per minute,
    // so a broken login cannot loop.
    const key = 'agency-access-login-at'
    const last = Number(sessionStorage.getItem(key) || 0)
    if (Date.now() - last > 60000) {
      sessionStorage.setItem(key, String(Date.now()))
      window.location.href = '/api/agency/login'
      throw new ApiError('Signing you in again…')
    }
    throw new ApiError('Your Cloudflare Access session has expired. Use the Sign in again button.')
  }
  const text = await res.text()
  let body: any = {}
  try { body = text ? JSON.parse(text) : {} } catch { body = { error: text.slice(0, 200) } }
  if (!res.ok || body.ok === false) throw new ApiError(body.error || `Request failed (HTTP ${res.status}).`)
  return body as T
}

export function useApi<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(Boolean(path))

  const reload = useCallback(async () => {
    if (!path) return
    setLoading(true)
    try {
      const result = await api<T>(path)
      setData(result)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [path])

  useEffect(() => { reload() }, [reload, ...deps])

  return { data, error, loading, reload, setData }
}

export function money(amount: number | string | null | undefined, currency: Currency) {
  const value = Number(amount) || 0
  const symbols: Record<Currency, string> = { ZAR: 'R', USD: '$', GBP: '£' }
  return symbols[currency] + value.toLocaleString('en-ZA', { maximumFractionDigits: 0 })
}

export function when(value: string | null | undefined) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('en-ZA', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export function day(value: string | null | undefined) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' })
}

export const label = (value: string | null | undefined) =>
  String(value || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())

export const stageTone = (status: string | null | undefined) => {
  const s = String(status || '')
  if (['won', 'confirmed', 'paid', 'completed', 'healthy', 'accepted'].includes(s)) return 'ok'
  if (['lost', 'failed', 'overdue', 'failing', 'declined'].includes(s)) return 'bad'
  if (['follow_up_required', 'negotiation', 'degraded', 'blocked', 'action_required'].includes(s)) return 'warn'
  if (['contacted', 'responded', 'meeting_booked', 'proposal_sent', 'ready_for_outreach', 'sent', 'in_progress'].includes(s)) return 'info'
  return ''
}

export const STAGES = [
  'discovered', 'researching', 'qualified', 'ready_for_outreach', 'contacted',
  'follow_up_required', 'responded', 'meeting_booked', 'proposal_sent', 'negotiation', 'won', 'lost',
] as const

export const DEAL_STAGES = ['qualified', 'meeting', 'proposal', 'negotiation', 'won', 'lost'] as const

export const PROJECT_STAGES = ['planning', 'development', 'integration', 'testing', 'client_review', 'deployment', 'completed'] as const

export const INDUSTRIES = [
  'HVAC & Home Services', 'Roofing & Plumbing', 'Dental Practice',
  'Cosmetic & Aesthetic Clinic', 'Medical Practice', 'Real Estate Agency',
  'Law Firm', 'Accounting Firm', 'Automotive', 'Professional Services',
]

export const COUNTRIES: Record<string, string> = { US: 'United States', UK: 'United Kingdom', ZA: 'South Africa' }

export const SERVICES = [
  'Lead Capture & Follow-up',
  'AI Revenue & Booking Automation',
  'AI Customer Service Agent',
  'Business Operations Automation',
]
