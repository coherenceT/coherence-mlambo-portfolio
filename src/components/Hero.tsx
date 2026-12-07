import { profile } from '../data/profile'
import { projects } from '../data/projects'
import { ArrowUpRight, Download, MapPin, Globe, LinkedIn } from './Icons'
import Logo from './Logo'

const liveCount = projects.filter((p) => p.live).length

export default function Hero() {
  return (
    <section className="hero" id="home">
      <div className="hero-grid" aria-hidden="true" />
      <div className="hero-orb" aria-hidden="true" />
      <div className="shell hero-inner">
        <div className="hero-content">
          <div className="badge">
            <i className="pulse" /> {profile.availability}
          </div>

          <h1>
            Coherence Tasimba
            <span>Mlambo</span>
          </h1>

          <div className="hero-tags">
            <span className="hero-tag-item">Mid-Level Full-Stack Engineer</span>
            <span className="hero-tag-dot">/</span>
            <span className="hero-tag-item">Mid-Level Mobile Developer</span>
            <span className="hero-tag-dot">/</span>
            <span className="hero-tag-item">Mlambo I.T. Solutions</span>
          </div>

          <p className="hero-desc">{profile.tagline}</p>

          <div className="hero-actions">
            <a className="btn btn--primary" href="#projects">
              View {liveCount} live projects <ArrowUpRight width={16} height={16} />
            </a>
            <a className="btn btn--ghost" href={profile.cv} download>
              <Download width={16} height={16} /> Download CV
            </a>
            <a
              className="btn btn--ghost btn--linkedin"
              href={profile.linkedin}
              target="_blank"
              rel="noreferrer noopener"
              title="Connect on LinkedIn"
            >
              <LinkedIn width={16} height={16} /> LinkedIn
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

        {/* Developer Telemetry HUD with Coherence's new portrait */}
        <aside className="hero-telemetry-hud">
          <div className="hud-corner-tl" aria-hidden="true" />
          <div className="hud-corner-tr" aria-hidden="true" />
          <div className="hud-corner-bl" aria-hidden="true" />
          <div className="hud-corner-br" aria-hidden="true" />

          {/* HUD Header Bar */}
          <div className="hud-header">
            <div className="hud-node">
              <span className="hud-status-dot" />
              <span className="hud-code">SYS://PROD-NODE</span>
            </div>
            <div className="hud-telemetry">
              <span>CF-JHB // 29.6°S 30.3°E</span>
            </div>
          </div>

          {/* Portrait Viewport */}
          <div className="hud-portrait-container">
            <img
              src="/images/portrait.jpg"
              alt="Coherence Tasimba Mlambo, mid-level full-stack engineer and mobile developer"
              className="hud-portrait-img"
              width={600}
              height={800}
              loading="eager"
            />
            <div className="hud-scanline" aria-hidden="true" />
            <div className="hud-target-reticle" aria-hidden="true">
              <span className="reticle-tl" />
              <span className="reticle-br" />
            </div>
            <div className="hud-portrait-overlay">
              <div className="hud-profile-pill">
                <Logo size={28} withGlow={false} />
                <div>
                  <strong>Coherence Mlambo</strong>
                  <small>Founder · Mlambo I.T. Solutions</small>
                </div>
              </div>
            </div>
          </div>

          {/* HUD Telemetry Stats Bar */}
          <div className="hud-stats-grid">
            <div className="hud-stat-cell">
              <span className="hud-stat-val">{liveCount}</span>
              <span className="hud-stat-lbl">Live Client Sites</span>
            </div>
            <div className="hud-stat-cell">
              <span className="hud-stat-val">100%</span>
              <span className="hud-stat-lbl">Cloudflare Edge</span>
            </div>
            <div className="hud-stat-cell">
              <span className="hud-stat-val">2023+</span>
              <span className="hud-stat-lbl">Client Operations</span>
            </div>
          </div>
        </aside>
      </div>
    </section>
  )
}
