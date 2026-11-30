import { useState, type FormEvent } from 'react'
import { profile } from '../data/profile'
import Reveal from './Reveal'
import { Mail, Phone, WhatsApp, LinkedIn, GitHub, ArrowUpRight } from './Icons'

type State = 'idle' | 'sending' | 'ok' | 'err'

export default function Contact() {
  const [state, setState] = useState<State>('idle')
  const [message, setMessage] = useState('')

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = Object.fromEntries(new FormData(form).entries())
    setState('sending')
    setMessage('')

    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !body.ok) throw new Error(body.error || 'Could not send your message.')
      setState('ok')
      setMessage('Thank you — your message has been received. I reply within one business day.')
      form.reset()
    } catch (err) {
      setState('err')
      setMessage(
        `Sending from the site failed. Email me directly at ${profile.email} — the link below opens your mail app.`,
      )
      void err
    }
  }

  const mailto = `mailto:${profile.email}?subject=Project%20enquiry&body=Hi%20Coherence%2C%0A%0A`

  return (
    <section className="section" id="contact">
      <div className="shell">
        <div className="contact-grid">
          <Reveal>
            <p className="eyebrow">Contact</p>
            <h2 className="section-title">Let’s build something.</h2>
            <p className="section-sub">
              Open to freelance projects, contract work and full-time roles — locally in South Africa
              or remotely anywhere. The fastest route is WhatsApp or email.
            </p>

            <div className="contact-list">
              <a className="contact-row" href={`mailto:${profile.email}`}>
                <span className="ci">
                  <Mail width={17} height={17} />
                </span>
                <span>
                  <span className="ck">Email</span>
                  <strong>{profile.email}</strong>
                </span>
              </a>
              <a
                className="contact-row"
                href={`https://wa.me/${profile.whatsapp}?text=Hi%20Coherence%2C%20I%20saw%20your%20portfolio`}
                target="_blank"
                rel="noreferrer noopener"
              >
                <span className="ci">
                  <WhatsApp width={17} height={17} />
                </span>
                <span>
                  <span className="ck">WhatsApp</span>
                  <strong>{profile.phone}</strong>
                </span>
              </a>
              <a className="contact-row" href={`tel:+${profile.whatsapp}`}>
                <span className="ci">
                  <Phone width={17} height={17} />
                </span>
                <span>
                  <span className="ck">Call</span>
                  <strong>{profile.phone}</strong>
                </span>
              </a>
              <a
                className="contact-row"
                href={profile.linkedin}
                target="_blank"
                rel="noreferrer noopener"
              >
                <span className="ci">
                  <LinkedIn width={17} height={17} />
                </span>
                <span>
                  <span className="ck">LinkedIn</span>
                  <strong>Tasimba Mlambo</strong>
                </span>
              </a>
              <a
                className="contact-row"
                href={profile.github}
                target="_blank"
                rel="noreferrer noopener"
              >
                <span className="ci">
                  <GitHub width={17} height={17} />
                </span>
                <span>
                  <span className="ck">GitHub</span>
                  <strong>github.com/coherenceT</strong>
                </span>
              </a>
            </div>
          </Reveal>

          <Reveal delay={90}>
            <form className="glass form-card" onSubmit={onSubmit}>
              <div className="form-row">
                <div className="field">
                  <label htmlFor="name">Name</label>
                  <input id="name" name="name" required placeholder="Your name" autoComplete="name" />
                </div>
                <div className="field">
                  <label htmlFor="email">Email</label>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    required
                    placeholder="you@company.com"
                    autoComplete="email"
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="type">What do you need?</label>
                <select id="type" name="type" defaultValue="Website">
                  <option>Website</option>
                  <option>Mobile application</option>
                  <option>Business digital system</option>
                  <option>UI/UX design</option>
                  <option>Technical support</option>
                  <option>Full-time role</option>
                  <option>Something else</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="message">Message</label>
                <textarea
                  id="message"
                  name="message"
                  required
                  placeholder="Tell me about the project, the timeline and the budget range."
                />
              </div>

              <div className="form-foot">
                <p className="form-note">
                  Your message goes straight to me. No newsletters, no resale of your details.
                </p>
                <button className="btn btn--primary" type="submit" disabled={state === 'sending'}>
                  {state === 'sending' ? 'Sending…' : 'Send message'}
                  <ArrowUpRight width={16} height={16} />
                </button>
              </div>

              {message && (
                <div className={`form-status ${state === 'ok' ? 'ok' : 'err'}`}>
                  {message}{' '}
                  {state === 'err' && (
                    <a className="link-arrow" href={mailto}>
                      Open mail app
                    </a>
                  )}
                </div>
              )}
            </form>
          </Reveal>
        </div>
      </div>
    </section>
  )
}
