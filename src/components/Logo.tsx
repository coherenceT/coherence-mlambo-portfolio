import type { SVGProps } from 'react'

interface LogoProps extends SVGProps<SVGSVGElement> {
  size?: number
  withGlow?: boolean
  className?: string
}

export default function Logo({ size = 38, withGlow = true, className = '', ...props }: LogoProps) {
  return (
    <div className={`logo-tech-wrap ${className}`} style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 512 512"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="logo-tech-svg"
        {...props}
      >
        <defs>
          <linearGradient id="cm-bg" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0c101a" />
            <stop offset="100%" stopColor="#040609" />
          </linearGradient>
          <linearGradient id="cm-border" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#4a86ff" stopOpacity="0.9" />
            <stop offset="50%" stopColor="#3b7bff" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#2050d8" stopOpacity="0.9" />
          </linearGradient>
          <linearGradient id="c-trace" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#6aa6ff" />
            <stop offset="100%" stopColor="#3b7bff" />
          </linearGradient>
          <linearGradient id="m-trace" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#4a86ff" />
            <stop offset="100%" stopColor="#6aa6ff" />
          </linearGradient>
          {withGlow && (
            <filter id="cm-glow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="8" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          )}
        </defs>

        {/* Outer Chassis */}
        <rect
          x="20"
          y="20"
          width="472"
          height="472"
          rx="108"
          fill="url(#cm-bg)"
          stroke="url(#cm-border)"
          strokeWidth="8"
          className="logo-chassis"
        />

        {/* Tech Corner Brackets */}
        <path d="M52 104V64a12 12 0 0 1 12-12h40" stroke="#4a86ff" strokeWidth="5" strokeLinecap="round" />
        <path d="M460 104V64a12 12 0 0 0-12-12h-40" stroke="#4a86ff" strokeWidth="5" strokeLinecap="round" />
        <path d="M52 408v40a12 12 0 0 0 12 12h40" stroke="#3b7bff" strokeWidth="5" strokeLinecap="round" />
        <path d="M460 408v40a12 12 0 0 1-12 12h-40" stroke="#3b7bff" strokeWidth="5" strokeLinecap="round" />

        {/* Monogram Path: C */}
        <path
          d="M224 168h-68c-28 0-50 22-50 50v76c0 28 22 50 50 50h68"
          fill="none"
          stroke="url(#c-trace)"
          strokeWidth="32"
          strokeLinecap="round"
          strokeLinejoin="round"
          filter={withGlow ? "url(#cm-glow)" : undefined}
          className="logo-c"
        />

        {/* Monogram Path: M */}
        <path
          d="M288 344V168l60 84 60-84v176"
          fill="none"
          stroke="url(#m-trace)"
          strokeWidth="32"
          strokeLinecap="round"
          strokeLinejoin="round"
          filter={withGlow ? "url(#cm-glow)" : undefined}
          className="logo-m"
        />

        {/* Circuit Interlock Conduit */}
        <path
          d="M224 256h64"
          stroke="#6aa6ff"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray="4 6"
          className="logo-bus"
        />
        <circle
          cx="256"
          cy="256"
          r="6"
          fill="#6aa6ff"
          filter={withGlow ? "url(#cm-glow)" : undefined}
          className="logo-core"
        />
      </svg>
      <span className="logo-glint" aria-hidden="true" />
    </div>
  )
}
