import { useEffect, useState } from 'react'
import { CurrencySwitch } from './ui'
import { ToastProvider } from './toast'
import { type Currency } from './api'
import './agency.css'
import CommandCentre from './CommandCentre'
import Prospects from './Prospects'
import Discovery from './Discovery'
import Crm from './Crm'
import Outreach from './Outreach'
import Deals from './Deals'
import Proposals from './Proposals'
import Clients from './Clients'
import Projects from './Projects'
import Monitoring from './Monitoring'
import Finance from './Finance'
import Marketing from './Marketing'
import Settings from './Settings'

const NAV: { group: string; items: [string, string][] }[] = [
  { group: 'Overview', items: [['command-centre', 'Command centre']] },
  {
    group: 'Growth',
    items: [
      ['discovery', 'Find businesses'],
      ['prospects', 'Prospects'],
      ['crm', 'CRM'],
      ['outreach', 'Outreach'],
    ],
  },
  {
    group: 'Revenue',
    items: [
      ['deals', 'Sales pipeline'],
      ['proposals', 'Proposals'],
      ['clients', 'Clients'],
    ],
  },
  {
    group: 'Delivery',
    items: [
      ['projects', 'Projects'],
      ['monitoring', 'System health'],
    ],
  },
  {
    group: 'Business',
    items: [
      ['finance', 'Finance'],
      ['marketing', 'Marketing'],
      ['settings', 'Settings'],
    ],
  },
]

const TITLES: Record<string, string> = {
  'command-centre': 'Command centre',
  discovery: 'Find businesses',
  prospects: 'Prospects',
  crm: 'CRM',
  outreach: 'Outreach',
  deals: 'Sales pipeline',
  proposals: 'Proposals',
  clients: 'Clients',
  projects: 'Project delivery',
  monitoring: 'System health',
  finance: 'Finance',
  marketing: 'Marketing',
  settings: 'Settings',
}

function readRoute(): string {
  const hash = window.location.hash.replace(/^#\/?/, '')
  return NAV.flatMap(g => g.items).some(([key]) => key === hash) ? hash : 'command-centre'
}

export default function AgencyApp() {
  const [route, setRoute] = useState(readRoute)
  const [currency, setCurrency] = useState<Currency>(() => (localStorage.getItem('agency-currency') as Currency) || 'ZAR')
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    const onHash = () => setRoute(readRoute())
    window.addEventListener('hashchange', onHash)
    if (!window.location.hash) window.location.hash = '#/command-centre'
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => { localStorage.setItem('agency-currency', currency) }, [currency])

  const go = (key: string) => {
    window.location.hash = '#/' + key
    setRoute(key)
    setMenuOpen(false)
  }

  const page = (() => {
    switch (route) {
      case 'discovery': return <Discovery />
      case 'prospects': return <Prospects />
      case 'crm': return <Crm />
      case 'outreach': return <Outreach currency={currency} />
      case 'deals': return <Deals currency={currency} />
      case 'proposals': return <Proposals currency={currency} />
      case 'clients': return <Clients currency={currency} />
      case 'projects': return <Projects currency={currency} />
      case 'monitoring': return <Monitoring />
      case 'finance': return <Finance currency={currency} />
      case 'marketing': return <Marketing />
      case 'settings': return <Settings />
      default: return <CommandCentre currency={currency} />
    }
  })()

  return (
    <ToastProvider>
      <div className="ag">
        <aside className={'ag-side' + (menuOpen ? ' open' : '')}>
          <div className="ag-brand">
            <div className="ag-brand-mark">MIT</div>
            <div>
              <div className="ag-brand-name">Mlambo I.T.<br />Solutions</div>
              <div className="ag-brand-sub">Agency OS</div>
            </div>
          </div>
          <nav className="ag-nav">
            {NAV.map(group => (
              <div key={group.group}>
                <div className="ag-nav-group">{group.group}</div>
                {group.items.map(([key, title]) => (
                  <a key={key} href={'#/' + key} className={route === key ? 'on' : ''}
                    onClick={e => { e.preventDefault(); go(key) }}>
                    <span className="dot" />{title}
                  </a>
                ))}
              </div>
            ))}
          </nav>
          <div className="ag-side-foot">
            Business automation for US, UK &amp; South Africa.<br />
            <a href="/" style={{ color: 'var(--ag-accent-2)' }}>Public website</a>
          </div>
        </aside>

        <main className="ag-main">
          <div className="ag-toolbar" style={{ justifyContent: 'space-between' }}>
            <button className="ag-btn sm ag-menu-btn" onClick={() => setMenuOpen(o => !o)}>☰ Menu</button>
            <span className="sub" style={{ fontSize: 11.5 }}>{TITLES[route]}</span>
            <CurrencySwitch value={currency} onChange={setCurrency} />
          </div>
          {page}
        </main>
      </div>
    </ToastProvider>
  )
}
