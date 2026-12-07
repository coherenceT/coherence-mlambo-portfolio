import { profile } from '../data/profile'
import Reveal from './Reveal'
import { ArrowUpRight, MapPin, Building, Play } from './Icons'

export default function About() {
  const c = profile.company

  return (
    <section className="section" id="about">
      <div className="shell">
        <div className="about-grid">
          <Reveal className="portrait-frame">
            <img
              src="/images/portrait.jpg"
              alt="Coherence Tasimba Mlambo, mid-level full-stack engineer and mobile developer"
              loading="lazy"
            />
            <div className="portrait-tag">
              <span>
                <strong>Coherence Mlambo</strong>
                <br />
                Pietermaritzburg, KZN
              </span>
              <MapPin width={16} height={16} />
            </div>
          </Reveal>

          <Reveal delay={90} className="about-copy">
            <p className="eyebrow">About</p>
            <h2 className="section-title">
              A developer, not a template.
            </h2>
            <p>
              I am <strong>Coherence Tasimba Mlambo</strong>, a mid-level full-stack engineer and
              mobile developer from Pietermaritzburg, South Africa. I am currently in my second year of the{' '}
              <strong>IIE Bachelor of Computer and Information Sciences in Application Development</strong>{' '}
              at Emeris, after completing a Higher Certificate in Mobile Application and Web
              Development at Varsity College.
            </p>
            <p>
              Since 2023 I have built websites for real businesses — jewellers, logistics
              providers, fashion brands, schools, accommodation providers, engineering firms, and
              community organisations. That work runs through <strong>{c.name}</strong>, the
              registered technology company I operate, and every site I hand over is one the client
              can actually run and update.
            </p>
            <p>
              My focus is the whole product: a considered interface, a data model that will not
              embarrass itself in a year, and deployment I understand end to end — React and
              TypeScript on the front, Cloudflare Workers and D1 at the edge.
            </p>

            <div className="about-facts">
              <div className="fact">
                <span>Currently</span>
                <strong>IIE BCAD — second year</strong>
              </div>
              <div className="fact">
                <span>Based in</span>
                <strong>Pietermaritzburg, South Africa</strong>
              </div>
              <div className="fact">
                <span>Company</span>
                <strong>{c.name}</strong>
              </div>
              <div className="fact">
                <span>Since</span>
                <strong>Building for clients since 2023</strong>
              </div>
            </div>

            <div className="languages">
              <span className="languages-label">Languages</span>
              {profile.languages.map((l) => (
                <div className="lang" key={l.name}>
                  <div className="lang-top">
                    <strong>
                      <span className="lang-flag" aria-hidden="true">
                        {l.flag}
                      </span>
                      {l.name}
                    </strong>
                    <span>{l.level}</span>
                  </div>
                  <div className="lang-bar">
                    <i style={{ width: `${l.value}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </Reveal>
        </div>

        <Reveal className="strengths-wrap">
          <p className="eyebrow">What I bring</p>
          <div className="strengths">
            {profile.strengths.map((s, i) => (
              <div className="strength" key={s.title}>
                <span className="strength-num">0{i + 1}</span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </div>
            ))}
          </div>
        </Reveal>

        <Reveal className="glass company">
          <div>
            <h3>{c.name}</h3>
            <p className="company-tag">{c.tagline}</p>
            <p>{c.description}</p>
            <div className="company-services">
              {c.services.map((s) => (
                <span className="chip" key={s}>
                  {s}
                </span>
              ))}
            </div>
          </div>
          <div className="company-links">
            <a className="btn btn--ghost" href={c.url} target="_blank" rel="noreferrer noopener">
              <Building width={16} height={16} /> Visit {c.name}
              <ArrowUpRight width={15} height={15} />
            </a>
            <a
              className="btn btn--ghost"
              href={profile.pavago.url}
              target="_blank"
              rel="noreferrer noopener"
            >
              <Play width={15} height={15} /> {profile.pavago.label}
              <ArrowUpRight width={15} height={15} />
            </a>
          </div>
        </Reveal>
      </div>
    </section>
  )
}
