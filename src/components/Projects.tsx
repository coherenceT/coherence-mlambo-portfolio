import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { projects, categories, allStack } from '../data/projects'
import Reveal from './Reveal'
import { ArrowUpRight, ExternalLink } from './Icons'

export default function Projects() {
  const [category, setCategory] = useState<string>('All')
  const [tech, setTech] = useState<string>('All')

  const filtered = useMemo(
    () =>
      projects.filter(
        (p) =>
          (category === 'All' || p.category === category) &&
          (tech === 'All' || p.stack.includes(tech)),
      ),
    [category, tech],
  )

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { All: projects.length }
    for (const p of projects) {
      counts[p.category] = (counts[p.category] || 0) + 1
    }
    return counts
  }, [])

  return (
    <section className="section" id="projects">
      <div className="shell">
        <Reveal className="section-head">
          <p className="eyebrow">Projects</p>
          <h2 className="section-title">
            {projects.length} live client websites
          </h2>
          <p className="section-sub">
            Every project below is a real build from my GitHub, deployed to Cloudflare. Click any
            screenshot to open the live site in a new tab.
          </p>
        </Reveal>

        <Reveal className="filters">
          <div className="filter-row">
            <span className="filter-label">Category</span>
            {['All', ...categories].map((c) => (
              <button
                key={c}
                className={`filter-chip ${category === c ? 'is-active' : ''}`}
                onClick={() => setCategory(c)}
              >
                <span>{c}</span>
                <span className="chip-count">{categoryCounts[c] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="filter-row">
            <span className="filter-label">Technology</span>
            {['All', ...allStack].map((t) => (
              <button
                key={t}
                className={`filter-chip ${tech === t ? 'is-active' : ''}`}
                onClick={() => setTech(t)}
              >
                {t}
              </button>
            ))}
          </div>
        </Reveal>

        <div className="project-grid">
          {filtered.map((p, i) => (
            <Reveal as="article" key={p.slug} delay={Math.min(i, 6) * 50} className="project-card">
              <a
                className="project-shot"
                href={p.live ?? `https://github.com/coherenceT/${p.repo}`}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={`Open ${p.name} live site`}
              >
                <img
                  src={`/previews/${p.slug}.jpg`}
                  alt={`${p.name} website preview`}
                  loading="lazy"
                  width={1200}
                  height={750}
                  onError={(e) => {
                    const el = e.currentTarget
                    el.style.display = 'none'
                    el.parentElement?.classList.add('shot-missing')
                  }}
                />
                <span className="shot-badge">{p.category}</span>
                <span className="shot-live">
                  <i /> Live
                </span>
                <span className="shot-overlay">
                  <span>
                    Open live site <ArrowUpRight width={15} height={15} />
                  </span>
                </span>
              </a>

              <div className="project-body">
                <span className="project-client">{p.client}</span>
                <h3>{p.name}</h3>
                <p className="project-summary">{p.summary}</p>
                <div className="project-stack">
                  {p.stack.map((s) => (
                    <span className="stack-tag" key={s}>
                      {s}
                    </span>
                  ))}
                </div>
              </div>

              <div className="project-foot">
                <Link className="link-arrow" to={`/work/${p.slug}`}>
                  Case detail <ArrowUpRight width={14} height={14} />
                </Link>
                <a
                  className="link-arrow"
                  href={`https://github.com/coherenceT/${p.repo}`}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  <ExternalLink width={14} height={14} /> GitHub
                </a>
              </div>
            </Reveal>
          ))}
        </div>

        {filtered.length === 0 && (
          <p className="project-note">No projects match that combination yet.</p>
        )}

        <p className="project-note">
          Showing {filtered.length} of {projects.length} projects. Everything is open on{' '}
          <a
            className="link-arrow"
            href="https://github.com/coherenceT"
            target="_blank"
            rel="noreferrer noopener"
          >
            github.com/coherenceT
          </a>
          .
        </p>
      </div>
    </section>
  )
}
