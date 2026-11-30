import { useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import { projects, findProject } from '../data/projects'
import Reveal from '../components/Reveal'
import { ArrowLeft, ArrowUpRight, ExternalLink, GitHub, Check } from '../components/Icons'

export default function ProjectPage() {
  const { slug } = useParams()
  const project = slug ? findProject(slug) : undefined

  useEffect(() => {
    document.title = project
      ? `${project.name} — Coherence Tasimba Mlambo`
      : 'Project not found — Coherence Tasimba Mlambo'
  }, [project])

  if (!project) {
    return (
      <main className="detail">
        <div className="shell">
          <Link className="back-link" to="/">
            <ArrowLeft width={16} height={16} /> Back to portfolio
          </Link>
          <h1>Project not found</h1>
          <p className="detail-summary">That project is not in the catalogue.</p>
        </div>
      </main>
    )
  }

  const index = projects.findIndex((p) => p.slug === project.slug)
  const next = projects[(index + 1) % projects.length]
  const repoUrl = `https://github.com/coherenceT/${project.repo}`

  return (
    <main className="detail">
      <div className="shell">
        <Link className="back-link" to="/#projects">
          <ArrowLeft width={16} height={16} /> All projects
        </Link>

        <div className="detail-head">
          <div>
            <p className="eyebrow">{project.category}</p>
            <h1>{project.name}</h1>
            <p className="detail-summary">{project.summary}</p>
            <div className="detail-actions">
              {project.live && (
                <a
                  className="btn btn--primary"
                  href={project.live}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Open live site <ArrowUpRight width={16} height={16} />
                </a>
              )}
              <a className="btn btn--ghost" href={repoUrl} target="_blank" rel="noreferrer noopener">
                <GitHub width={16} height={16} /> Source
              </a>
            </div>
          </div>

          <aside className="glass detail-card">
            <h4>Project facts</h4>
            <div className="meta-list">
              <div>
                <span>Client</span>
                <strong>{project.client}</strong>
              </div>
              <div>
                <span>Category</span>
                <strong>{project.category}</strong>
              </div>
              <div>
                <span>Year</span>
                <strong>{project.year}</strong>
              </div>
              <div>
                <span>Stack</span>
                <strong>{project.stack.join(' · ')}</strong>
              </div>
              <div>
                <span>Repository</span>
                <strong>{project.repo}</strong>
              </div>
            </div>
          </aside>
        </div>

        <Reveal className="detail-shot">
          <a href={project.live ?? repoUrl} target="_blank" rel="noreferrer noopener">
            <img src={`/previews/${project.slug}.jpg`} alt={`${project.name} website preview`} />
          </a>
        </Reveal>

        <div className="detail-body">
          <div>
            <p className="eyebrow">The build</p>
            <h2 className="section-title" style={{ fontSize: '1.6rem' }}>
              What it does
            </h2>
            <p style={{ marginTop: 16 }}>{project.detail}</p>

            <ul className="highlights">
              {project.highlights.map((h) => (
                <li key={h}>
                  <Check width={16} height={16} /> {h}
                </li>
              ))}
            </ul>
          </div>

          <aside className="glass detail-card">
            <h4>Built with</h4>
            <div className="company-services">
              {project.stack.map((s) => (
                <span className="chip" key={s}>
                  {s}
                </span>
              ))}
            </div>
            <div style={{ marginTop: 22 }}>
              <a className="link-arrow" href={repoUrl} target="_blank" rel="noreferrer noopener">
                <ExternalLink width={14} height={14} /> View repository
              </a>
            </div>
          </aside>
        </div>

        <div className="next-project">
          <span className="project-client">Next project</span>
          <Link className="btn btn--ghost" to={`/work/${next.slug}`}>
            {next.name} <ArrowUpRight width={16} height={16} />
          </Link>
        </div>
      </div>
    </main>
  )
}
