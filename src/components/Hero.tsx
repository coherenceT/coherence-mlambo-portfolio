import { profile } from '../data/profile'
import { projects } from '../data/projects'
import { ArrowUpRight, Download, MapPin, Globe } from './Icons'

const liveCount = projects.filter((p) => p.live).length

export default function Hero() {
  return (
    <section className="hero" id="home">
      <div className="hero-grid" aria-hidden />
      <div className="hero-orb" aria-hidden />
      <div className="shell hero-inner">
        <div>
          <span className="badge">
            <i className="pulse" /> {profile.availability}
          </span>

          <h1>
            Coherence Tasimba
            <span>Mlambo</span>
          </h1>

          <p className="hero-role">{profile.role}</p>

          <p className="hero-desc">{profile.tagline}</p>

          <div className="hero-actions">
            <a className="btn btn--primary" href="#projects">
              View live projects <ArrowUpRight width={16} height={16} />
            </a>
            <a className="btn btn--ghost" href={profile.cv} download>
              <Download width={16} height={16} /> Download CV
            </a>
            <a className="btn btn--ghost" href="#contact">
              Get in touch
            </a>
          </div>

          <div className="hero-meta">
            <span>
              <MapPin width={15} height={15} /> {profile.location}
            </span>
            <span>
              <Globe width={15} height={15} /> Remote &amp; international
            </span>
          </div>
        </div>

        <aside className="glass hero-card">
          <p className="hero-card-title">At a glance</p>
          <div className="hero-stats">
            <div className="stat">
              <span className="stat-value">{liveCount}</span>
              <span className="stat-label">client websites deployed</span>
            </div>
            <div className="stat">
              <span className="stat-value">2023</span>
              <span className="stat-label">building for clients since</span>
            </div>
            <div className="stat">
              <span className="stat-value">5</span>
              <span className="stat-label">Mlambo I.T. service lines</span>
            </div>
            <div className="stat">
              <span className="stat-value">ZA</span>
              <span className="stat-label">South Africa · open to relocation</span>
            </div>
          </div>
        </aside>
      </div>
    </section>
  )
}
