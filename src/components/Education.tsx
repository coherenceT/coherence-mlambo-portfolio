import Reveal from './Reveal'
import { Cap } from './Icons'

const education = [
  {
    institution: 'Emeris',
    qualification: 'IIE Bachelor of Computer and Information Sciences in Application Development (BCAD)',
    period: '2025 — Present · currently second year',
    detail:
      'Programming logic, mobile app scripting, website creation, technical communication and UI/UX design.',
  },
  {
    institution: 'Varsity College, Pietermaritzburg',
    qualification: 'Higher Certificate in Mobile Application and Web Development',
    period: 'Feb 2024 — Nov 2024',
    detail:
      'Mobile app development, website development, programming logic and UI/UX design — the foundation the client work is built on.',
  },
  {
    institution: 'Linpark High School, Pietermaritzburg',
    qualification: 'National Senior Certificate',
    period: '2019 — 2023',
    detail: 'Completed secondary education in Pietermaritzburg, KwaZulu-Natal.',
  },
]

export default function Education() {
  return (
    <section className="section" id="education">
      <div className="shell">
        <Reveal className="section-head">
          <p className="eyebrow">Education</p>
          <h2 className="section-title">Qualifications</h2>
          <p className="section-sub">
            Formal grounding in application development, alongside the client work.
          </p>
        </Reveal>

        <div className="edu-grid">
          {education.map((e, i) => (
            <Reveal key={e.qualification} delay={i * 80} className="edu-card">
              <span className="edu-institution">
                {e.institution}
              </span>
              <h3>
                <Cap width={16} height={16} style={{ display: 'inline', verticalAlign: '-3px', marginRight: 8 }} />
                {e.qualification}
              </h3>
              <p style={{ color: 'var(--muted-2)', fontSize: '0.78rem', letterSpacing: '.06em', textTransform: 'uppercase' }}>
                {e.period}
              </p>
              <p>{e.detail}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}
