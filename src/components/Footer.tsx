import { Link } from 'react-router-dom'
import { profile } from '../data/profile'

export default function Footer() {
  return (
    <footer className="footer">
      <div className="shell footer-inner">
        <p>
          © {new Date().getFullYear()} {profile.name}. Built with React, TypeScript and Cloudflare.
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
