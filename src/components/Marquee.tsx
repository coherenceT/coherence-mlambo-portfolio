const items = [
  'React',
  'TypeScript',
  'Cloudflare Workers',
  'Cloudflare D1',
  'JavaScript',
  'HTML & CSS',
  'Mobile App Development',
  'UI/UX Design',
  'Git & GitHub',
  'SEO & Performance',
  'Payfast Integration',
  'Python',
]

export default function Marquee() {
  const track = [...items, ...items]
  return (
    <div className="marquee" aria-hidden>
      <div className="marquee-track">
        {track.map((t, i) => (
          <span key={`${t}-${i}`}>{t}</span>
        ))}
      </div>
    </div>
  )
}
