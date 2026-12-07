import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { profile, nav } from '../data/profile'
import { Download, Menu, Close, LinkedIn } from './Icons'
import Logo from './Logo'

export default function Nav() {
  const [stuck, setStuck] = useState(false)
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()

  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 12)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    setOpen(false)
  }, [pathname])

  const isHome = pathname === '/'
  const href = (h: string) => (isHome ? h.replace('/#', '#') : h)

  return (
    <>
      <header className={`nav ${stuck ? 'is-stuck' : ''}`}>
        <div className="shell nav-inner">
          <Link to="/" className="brand" aria-label="Home">
            <Logo size={38} />
            <span className="brand-text">
              Coherence Mlambo
              <small>Mid-Level Full-Stack &amp; Mobile Developer</small>
            </span>
          </Link>

          <nav className="nav-links" aria-label="Primary">
            {nav.map((item) => (
              <a key={item.href} href={href(item.href)}>
                {item.label}
              </a>
            ))}
          </nav>

          <div className="nav-actions">
            <a
              className="btn btn--ghost btn--sm btn--icon-only"
              href={profile.linkedin}
              target="_blank"
              rel="noreferrer noopener"
              aria-label="LinkedIn Profile"
              title="Connect on LinkedIn"
            >
              <LinkedIn width={15} height={15} />
            </a>
            <a className="btn btn--ghost btn--sm" href={profile.cv} download>
              <Download width={15} height={15} /> CV
            </a>
            <a className="btn btn--primary btn--sm" href={href('/#contact')}>
              Hire me
            </a>
            <button
              className="nav-toggle"
              onClick={() => setOpen((v) => !v)}
              aria-label={open ? 'Close menu' : 'Open menu'}
              aria-expanded={open}
            >
              {open ? <Close /> : <Menu />}
            </button>
          </div>
        </div>
      </header>

      <div className={`mobile-menu ${open ? 'is-open' : ''}`}>
        {nav.map((item) => (
          <a key={item.href} href={href(item.href)} onClick={() => setOpen(false)}>
            {item.label}
          </a>
        ))}
        <a
          className="btn btn--ghost"
          href={profile.linkedin}
          target="_blank"
          rel="noreferrer noopener"
        >
          <LinkedIn width={16} height={16} /> LinkedIn Profile
        </a>
        <a className="btn btn--ghost" href={profile.cv} download>
          <Download width={16} height={16} /> Download CV
        </a>
      </div>
    </>
  )
}
