import { Link } from 'react-router-dom'
import { profile } from '../data/profile'
import Logo from './Logo'

export default function Footer() {
  return (
    <footer className="footer">
      <div className="shell footer-inner">
        <div className="footer-brand">
          <Logo size={32} />
          <span>
            <strong>{profile.shortName}</strong>
            <small>Pietermaritzburg · Edge Deployments</small>
          </span>
        </div>
        <p className="footer-copy">
          © {new Date().getFullYear()} {profile.name}. Built with React, TypeScript &amp; Cloudflare.
        </p>
        <div className="footer-links">
          <Link to="/#projects">Projects</Link>
          <a href={profile.github} target="_blank" rel="noreferrer noopener">
            GitHub
          </a>
          <a href={profile.linkedin} target="_blank" rel="noreferrer noopener">
            LinkedIn
          </a>
          <a href={profile.company.url} target="_blank" rel="noreferrer noopener">
            {profile.company.name}
          </a>
          <a href={profile.cv} download>
            CV
          </a>
        </div>
      </div>
    </footer>
  )
}
