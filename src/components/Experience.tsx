import Reveal from './Reveal'

const roles = [
  {
    title: 'Freelance Mid-Level Full-Stack & Mobile Developer',
    org: 'Mlambo I.T. Solutions',
    period: '2023 — Present',
    points:
      'Design, build and deploy websites and web applications for South African businesses — retail, automotive, education, property, trades and community organisations. I work directly with each client from brief to launch, then stay on for support.',
    tags: ['React & TypeScript', 'Cloudflare Pages & Workers', 'D1', 'Client delivery'],
  },
  {
    title: 'Full-Stack Project Work',
    org: 'Admissions & application platforms',
    period: '2026',
    points:
      'Built an admissions platform with a seven-step application form, document uploads, reference tracking, a staff admin area and an automated confirmation email — including validation, rate limiting and an audit trail on the server.',
    tags: ['TypeScript', 'Cloudflare Functions', 'PostgreSQL & RLS', 'Security'],
  },
  {
    title: 'Payments & Subscriptions',
    org: 'Payfast integration',
    period: '2026',
    points:
      'Implemented a Payfast subscription flow with a seven-day free trial and three monthly tiers on Cloudflare Workers and D1 — signed payloads server-side, ITN webhook verification, trial activation and cancellation handling.',
    tags: ['Cloudflare Workers', 'D1 / SQLite', 'Webhooks', 'Signed payloads'],
  },
  {
    title: 'Store Assistant & Driver',
    org: 'Jonoe Dee Plumbing and Home Improvement',
    period: '2022',
    points:
      'Supported customers with product enquiries, deliveries and stock handling in a hands-on retail and trade environment — where I learned to explain things clearly and keep promises about timing.',
    tags: ['Customer service', 'Operations'],
  },
]

export default function Experience() {
  return (
    <section className="section" id="experience">
      <div className="shell">
        <Reveal className="section-head">
          <p className="eyebrow">Experience</p>
          <h2 className="section-title">Professional work</h2>
          <p className="section-sub">
            Three years of client delivery through Mlambo I.T. Solutions, alongside study.
          </p>
        </Reveal>

        <div className="timeline">
          {roles.map((r, i) => (
            <Reveal key={r.title} delay={i * 70} className="timeline-item">
              <div className="timeline-top">
                <h3>
                  {r.title} <em>· {r.org}</em>
                </h3>
                <span className="timeline-period">{r.period}</span>
              </div>
              <p>{r.points}</p>
              <div className="timeline-tags">
                {r.tags.map((t) => (
                  <span className="chip" key={t}>
                    {t}
                  </span>
                ))}
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}
