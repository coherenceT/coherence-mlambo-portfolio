import Reveal from './Reveal'
import { Code, Mobile, Server, Palette } from './Icons'

const stackIcons = [
  { name: 'HTML5', src: '/icons/html5.svg' },
  { name: 'CSS', src: '/icons/css.svg' },
  { name: 'JavaScript', src: '/icons/javascript.svg' },
  { name: 'TypeScript', src: '/icons/typescript.svg' },
  { name: 'React', src: '/icons/react.svg' },
  { name: 'Python', src: '/icons/python.svg' },
  { name: 'C# / .NET', src: '/icons/dotnet.svg' },
  { name: 'Cloudflare', src: '/icons/cloudflare.svg' },
  { name: 'SQL / D1', src: '/icons/sqlite.svg' },
]

const groups = [
  {
    icon: Code,
    title: 'Frontend',
    blurb: 'Interfaces that stay fast on a phone on 3G.',
    items: ['React & TypeScript', 'HTML5 / CSS3 / JavaScript', 'Responsive & mobile-first UI', 'Accessibility & performance'],
  },
  {
    icon: Mobile,
    title: 'Mobile & App',
    blurb: 'Mobile-first builds and application development.',
    items: ['Mobile application development', 'UI/UX design', 'Interactive JavaScript apps', 'PWA-ready builds'],
  },
  {
    icon: Server,
    title: 'Backend & Cloud',
    blurb: 'Deployed, monitored and mine end to end.',
    items: ['Cloudflare Workers & Pages', 'Cloudflare D1 (SQLite)', 'APIs & webhooks (Payfast)', 'Git, GitHub & CI'],
  },
  {
    icon: Palette,
    title: 'Design & Delivery',
    blurb: 'Working directly with clients from brief to launch.',
    items: ['UI/UX design', 'Design systems & branding', 'SEO & Core Web Vitals', 'Client handover & support'],
  },
]

export default function Skills() {
  return (
    <section className="section" id="skills">
      <div className="shell">
        <Reveal className="section-head">
          <p className="eyebrow">Skills</p>
          <h2 className="section-title">Technical capabilities</h2>
          <p className="section-sub">
            The tools I reach for when a client needs a site that loads fast, looks considered and
            does not fall over when it gets busy.
          </p>
        </Reveal>

        <Reveal className="stack-strip" delay={40}>
          {stackIcons.map((s) => (
            <div className="stack-item" key={s.name}>
              <img src={s.src} alt="" aria-hidden="true" width={26} height={26} loading="lazy" />
              <span>{s.name}</span>
            </div>
          ))}
        </Reveal>

        <div className="skills-grid">
          {groups.map((g, i) => (
            <Reveal key={g.title} delay={i * 70} className="skill-card">
              <div className="skill-icon">
                <g.icon width={20} height={20} />
              </div>
              <h3>{g.title}</h3>
              <p>{g.blurb}</p>
              <ul className="skill-list">
                {g.items.map((it) => (
                  <li key={it}>{it}</li>
                ))}
              </ul>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}
