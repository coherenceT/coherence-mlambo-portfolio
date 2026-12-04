import { createContext, useContext, useState, type ReactNode } from 'react'

export type Toast = { id: number; text: string; tone: 'ok' | 'bad' }

type ToastApi = { push: (text: string, tone?: 'ok' | 'bad') => void }

const ToastContext = createContext<ToastApi>({ push: () => {} })

export const useToast = () => useContext(ToastContext)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = (text: string, tone: 'ok' | 'bad' = 'ok') => {
    const id = Date.now() + Math.random()
    setToasts(list => [...list, { id, text, tone }])
    setTimeout(() => setToasts(list => list.filter(t => t.id !== id)), 5200)
  }
  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div style={{
        position: 'fixed', bottom: 18, right: 18, zIndex: 90,
        display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 340,
      }}>
        {toasts.map(t => (
          <div key={t.id} style={{
            background: t.tone === 'bad' ? 'rgba(248,113,113,0.14)' : 'rgba(52,211,153,0.13)',
            border: `1px solid ${t.tone === 'bad' ? 'rgba(248,113,113,0.45)' : 'rgba(52,211,153,0.4)'}`,
            color: t.tone === 'bad' ? '#FECACA' : '#A7F3D0',
            borderRadius: 10, padding: '10px 13px', fontSize: 12.5, lineHeight: 1.5,
            boxShadow: '0 18px 40px -18px rgba(0,0,0,0.85)',
          }}>{t.text}</div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
