export type Category =
  | 'E-commerce'
  | 'Business'
  | 'Service'
  | 'Education'
  | 'Community'
  | 'Events'
  | 'Finance'
  | 'Media'
  | 'Property'

export type Project = {
  slug: string
  repo: string
  name: string
  client: string
  category: Category
  year: number
  stack: string[]
  summary: string
  detail: string
  highlights: string[]
  live?: string
}

/**
 * Every entry is a real repository from github.com/coherenceT, deployed live
 * on Cloudflare Pages. Screenshots live in /public/previews/<slug>.jpg.
 */
export const projects: Project[] = [
  {
    slug: 'mlambo-business-os',
    repo: 'mlambo-business-os',
    name: 'Mlambo Business OS',
    client: 'Mlambo I.T. Solutions — in-house product',
    category: 'Business',
    year: 2026,
    stack: ['Python', 'FastAPI', 'Cloudflare Workers', 'D1', 'JavaScript'],
    summary:
      'A multi-tenant invoicing and CRM platform: JWT auth, role-based access, customer records and invoices whose totals are calculated server-side.',
    detail:
      'FastAPI runs as a Python Worker on Cloudflare with D1 (SQLite) behind a repository layer of prepared statements, so every query is tenant-scoped. The dashboard reads live aggregates rather than cached numbers, and invoice numbers are issued atomically per tenant. Building it surfaced two real production failures: a serialisation 500 caused by a dropped column default, and a login that exceeded the Worker CPU budget because password hashing ran 210,000 pure-Python PBKDF2 rounds. Both were fixed and are covered by tests that drive the real app against an in-memory D1 lookalike.',
    highlights: [
      'Python + FastAPI on Cloudflare Workers, D1 persistence',
      'Tenant isolation enforced in every query, verified by tests',
      'Live financial dashboard, invoice workflows and team roles',
    ],
    live: 'https://mlambo-business-os.st10448252.workers.dev',
  },
  {
    slug: 'mlambo-enterprise',
    repo: 'mlambo-enterprise',
    name: 'Mlambo Enterprise',
    client: 'Mlambo I.T. Solutions — in-house product',
    category: 'Business',
    year: 2026,
    stack: ['C#', 'ASP.NET Core', 'EF Core', 'SQL Server', 'React', 'TypeScript'],
    summary:
      'An ERP workspace for a technology reseller: people and leave, inventory with stock movements, customers, invoicing with payments, reporting and an audited admin area.',
    detail:
      'The API is ASP.NET Core minimal APIs on EF Core with JWT authentication, Owner/Administrator/Employee policies enforced server-side and real SQL Server migrations; a provider switch runs the same model on SQLite so development and the xUnit suite work without a database server. Stock levels, invoice totals and payments are mutated only through audited endpoints — a stock adjustment writes a movement row and recalculates inventory value, and invoice totals are recalculated from lines and payments rather than trusted from the client. Money is integer cents end to end. The React client covers every module with loading, empty, success and error states, and validation failures come back as problem details rendered against the field that failed.',
    highlights: [
      'ASP.NET Core + EF Core on SQL Server, JWT roles and audit trail',
      'Stock movements and invoice arithmetic calculated server-side',
      'React dashboard with reports, filtering and full CRUD',
    ],
  },
  {
    slug: 'mlambo-talent',
    repo: 'mlambo-talent',
    name: 'Mlambo Talent',
    client: 'Mlambo I.T. Solutions — in-house product',
    category: 'Business',
    year: 2026,
    stack: ['TypeScript', 'Cloudflare Workers', 'D1', 'React'],
    summary:
      'A recruitment product: a public careers board where candidates apply, and a hiring workspace where recruiters run the pipeline, leave notes and read the reports.',
    detail:
      'A TypeScript Worker serves both the API and the React build, with D1 behind it and SQL migrations that also run the tests. Pipeline rules live on the server: an application can only move forward through applied, screening, interview and offer, or out into rejected, and the API refuses a jump that skips a stage. Passwords are PBKDF2-SHA256 through Web Crypto, sessions are random tokens in D1, and every sign-in, stage change and note lands in an audit log that only an Admin can read. The suite drives the Worker’s real fetch handler against an in-memory SQLite stand-in of D1, which is how an unauthenticated staff route was caught before it shipped.',
    highlights: [
      'Public careers board and staff pipeline in one Worker',
      'Server-enforced stage transitions, audit trail, role checks',
      'D1 migrations and 16 integration tests over the real handler',
    ],
    live: 'https://mlambo-talent.st10448252.workers.dev',
  },
  {
    slug: 'mlambo-desk',
    repo: 'mlambo-desk',
    name: 'Mlambo Desk',
    client: 'Mlambo I.T. Solutions — in-house product',
    category: 'Business',
    year: 2026,
    stack: ['TypeScript', 'Cloudflare Workers', 'D1', 'React'],
    summary:
      'A client support desk: a public help centre where customers read guides, open tickets and track them by reference, and an agent workspace that works the queue against SLA clocks.',
    detail:
      'Each ticket copies its first-response and resolution due dates from the SLA policy for its priority the moment it is created, so changing a policy never rewrites history; whether a clock was met is compared on read, which means an overdue ticket cannot hide behind a stale flag. Only a customer-visible reply counts as the first response — an internal note is not an answer, and that distinction is what makes the compliance report honest. Status moves follow the work (new, open, waiting on customer, resolved, closed) with reopening allowed and a jump straight from new to resolved refused, while a customer reply pulls a ticket back into the queue. Customers track a ticket with its reference and the email on it, and internal notes are filtered out in SQL rather than in the browser. The suite drives the Worker’s real fetch handler against an in-memory D1 built from the same migrations, covering SLA stamping, breach detection, transition refusals, role limits on assignment and publishing, and the closed-ticket reply guard.',
    highlights: [
      'Public help centre, ticket intake and reference tracking',
      'SLA clocks copied at creation, breach state computed on read',
      'D1 migrations and 25 integration tests over the real handler',
    ],
    live: 'https://mlambo-desk.st10448252.workers.dev',
  },
  {
    slug: 'jay-and-co',
    repo: 'JayandCo',
    name: 'Jay & Co Jewelers',
    client: 'Jewellery retail',
    category: 'E-commerce',
    year: 2026,
    stack: ['HTML', 'CSS', 'JavaScript', 'Python'],
    summary:
      'A luxury jeweller storefront with collections, a bespoke-commission enquiry flow and a self-hosted design system.',
    detail:
      'Nine fully built sections from hero to journal, in a champagne-gold design language on warm white. Every image asset is generated from a single source logo by a Python tool, and the site ships with SEO crawl files, security headers and a PWA manifest — no build step, no runtime dependencies.',
    highlights: [
      'Collections and bespoke enquiry journeys',
      'Generated, optimised asset pipeline (Python)',
      'Security headers, sitemap and PWA manifest',
    ],
    live: 'https://jay-and-co-a0j.pages.dev',
  },
  {
    slug: 'rockview-it-school',
    repo: 'rockviewi.t',
    name: 'IT Career Foundation School',
    client: 'Education',
    category: 'Education',
    year: 2026,
    stack: ['TypeScript', 'PostgreSQL', 'Python'],
    summary:
      'An admissions platform with a seven-step application, document upload, reference tracking and a staff admin area.',
    detail:
      'The front end is TypeScript on Cloudflare, backed by a Postgres schema with row-level security, a private storage bucket and retention rules. Applications run through server-side validation, rate limiting, audit logging and an automated confirmation email behind a provider adapter.',
    highlights: [
      'Seven-step validated application pipeline',
      'Staff admin with role-restricted access',
      'Rate limiting, audit trail and email adapter',
    ],
    live: 'https://rockview-it-school.pages.dev',
  },
  {
    slug: 'av-rentals',
    repo: 'AV-Rentals',
    name: 'AV Rentals',
    client: 'Audio-visual equipment hire',
    category: 'Service',
    year: 2026,
    stack: ['HTML', 'CSS', 'JavaScript'],
    summary:
      'An equipment hire site for a rental business, with an enquiry-first structure and full mobile navigation.',
    detail:
      'Built around a content and style guide so the client can reprice and rewrite copy without touching layout. Lightweight, dependency-free and tuned for fast loading on mobile data.',
    highlights: ['Enquiry-led conversion path', 'Mobile-first responsive layout', 'Deployed to GitHub Pages'],
    live: 'https://av-rentals.pages.dev',
  },
  {
    slug: 'pmb-rentals',
    repo: 'real-estate',
    name: 'PMB Rentals',
    client: 'Property & student accommodation',
    category: 'Property',
    year: 2025,
    stack: ['HTML', 'CSS'],
    summary:
      'A rental listings site for Pietermaritzburg student and shared accommodation, priced per room and per area.',
    detail:
      'Listings are organised by street and suburb with rent, occupancy and gender restrictions stated up front — removing the back-and-forth that usually eats an agent’s week.',
    highlights: ['Area and street listings', 'Rent and occupancy detail', 'Mobile-first browsing'],
    live: 'https://pmb-rentals.pages.dev',
  },
  {
    slug: 'gate-accommodations',
    repo: 'Gateaccomodations',
    name: 'Gate Accommodations',
    client: 'Guest accommodation',
    category: 'Property',
    year: 2025,
    stack: ['HTML', 'CSS'],
    summary: 'A guest accommodation site with room types, amenities and a booking enquiry path.',
    detail:
      'Room galleries and amenity lists do the selling, while a short enquiry form keeps the booking conversation on one page.',
    highlights: ['Room types and galleries', 'Amenity lists', 'Booking enquiry'],
    live: 'https://gate-accommodations.pages.dev',
  },
  {
    slug: '443-transport',
    repo: '443-transport',
    name: '443 Transport',
    client: 'Transport & logistics',
    category: 'Service',
    year: 2025,
    stack: ['HTML', 'CSS', 'JavaScript'],
    summary:
      'A transport and logistics company site built to turn fleet capability into enquiries.',
    detail:
      'Clear service breakdowns, a fleet and capability section and a fast quote path, wrapped in a dark industrial identity that holds up on a phone in the field.',
    highlights: ['Service and fleet breakdown', 'Quote enquiry path', 'Dark industrial identity'],
    live: 'https://443-transport.pages.dev',
  },
  {
    slug: 'cdm-home-improvements',
    repo: 'CDM-Home-improvements',
    name: 'CDM Home Improvements',
    client: 'Home improvement & renovations',
    category: 'Service',
    year: 2025,
    stack: ['HTML', 'CSS'],
    summary: 'A renovations contractor site centred on before-and-after proof and quote requests.',
    detail:
      'Transformation photography leads, followed by a clear process and a quote request — the three things a homeowner wants before they call.',
    highlights: ['Before-and-after proof', 'Clear project process', 'Quote request'],
    live: 'https://cdm-home-improvements.pages.dev',
  },
  {
    slug: 'muller-aircon-services',
    repo: 'Muller-aircon-services',
    name: 'Muller Aircon Services',
    client: 'HVAC installation & repair',
    category: 'Service',
    year: 2026,
    stack: ['HTML', 'CSS'],
    summary:
      'A trades site for air-conditioning installation and repair, structured around trust and quick contact.',
    detail:
      'Service pages, proof of work and a persistent call-to-action give a small operator the credibility of a much larger competitor.',
    highlights: ['Service-led copywriting', 'Persistent call-to-action', 'Local SEO structure'],
    live: 'https://muller-aircon-services.pages.dev',
  },
  {
    slug: 'tree-felling',
    repo: 'treefelling',
    name: 'Tree Felling Services',
    client: 'Tree felling & removal',
    category: 'Service',
    year: 2025,
    stack: ['HTML', 'CSS'],
    summary: 'A trade services site for tree felling, trimming and site clearing.',
    detail:
      'A high-urgency service sold on safety and speed: capability, coverage area and a phone-first call to action.',
    highlights: ['Capability and coverage', 'Phone-first action', 'Service detail'],
    live: 'https://tree-felling.pages.dev',
  },
  {
    slug: 'accsure-wealth',
    repo: 'Accsure-wealth',
    name: 'Accsure Wealth',
    client: 'Financial services',
    category: 'Finance',
    year: 2025,
    stack: ['HTML', 'CSS'],
    summary: 'A financial services site built to establish trust before any conversation happens.',
    detail:
      'Clear service categories, an advisory-credibility section and a consultation request path, in a palette that reads as calm and trustworthy.',
    highlights: ['Service categories', 'Credibility section', 'Consultation request path'],
    live: 'https://accsure-wealth.pages.dev',
  },
  {
    slug: 'smoke-boys',
    repo: 'smoke-boys',
    name: 'Smoke Boys',
    client: 'Food & grill',
    category: 'Service',
    year: 2025,
    stack: ['HTML', 'CSS'],
    summary: 'A barbecue and grill brand site with menu highlights and ordering contact.',
    detail:
      'Appetite-led photography, a scannable menu section and a direct order action — built for phones and social traffic.',
    highlights: ['Menu highlights', 'Direct order action', 'Photo-led layout'],
    live: 'https://smoke-boys.pages.dev',
  },
  {
    slug: 'isimbi-structures',
    repo: 'Isimbi-structures',
    name: 'InSimbi Structures',
    client: 'Construction & civil engineering',
    category: 'Service',
    year: 2026,
    stack: ['HTML', 'CSS', 'JavaScript'],
    summary:
      'A premium construction and civil engineering brand site with portfolio showcases and quote requests.',
    detail:
      'Designed with bold industrial typography and rich imagery to highlight residential, commercial and industrial construction projects, paired with streamlined client conversion.',
    highlights: [
      'Residential & commercial project portfolio',
      'Interactive quote request journey',
      'Custom typography and responsive layout',
    ],
    live: 'https://isimbi-structures.pages.dev',
  },
  {
    slug: 'yes-4-youth',
    repo: 'yes4youthpublic',
    name: 'Yes 4 Youth',
    client: 'Youth empowerment NGO',
    category: 'Community',
    year: 2025,
    stack: ['HTML', 'CSS', 'JavaScript'],
    summary:
      'A youth empowerment platform with program showcases, community news, event calendar and an automated chatbot.',
    detail:
      'Features dynamic program galleries, an interactive slideshow, multi-tier navigation and a client-side assistant to guide young people toward development opportunities.',
    highlights: [
      'Program directories and application guides',
      'Built-in interactive assistant widget',
      'Event schedule and community updates',
    ],
    live: 'https://yes-4-youth.pages.dev',
  },
  {
    slug: '263hitradio',
    repo: '263HITRADIO',
    name: '263 Hit Radio',
    client: 'Online radio & entertainment',
    category: 'Media',
    year: 2025,
    stack: ['HTML', 'CSS', 'JavaScript'],
    summary:
      'An online radio broadcast platform with live audio streaming, DJ schedules, top hits charting and song submissions.',
    detail:
      'A full-featured digital radio experience featuring continuous stream playback, day-by-day broadcast schedules, fan photo galleries and community listener engagement.',
    highlights: [
      'Live radio streaming with audio controls',
      'Day-by-day DJ show roster',
      'Top 10 music voting and song submissions',
    ],
    live: 'https://263hitradio.pages.dev',
  },
  {
    slug: 'agri-cart',
    repo: 'AGRi-Cart',
    name: 'AgriCart',
    client: 'Agricultural produce & farming',
    category: 'E-commerce',
    year: 2025,
    stack: ['HTML', 'CSS', 'JavaScript'],
    summary:
      'An agricultural produce marketplace connecting farm suppliers and retail customers with cart and ordering flows.',
    detail:
      'Provides tailored portals for guest shoppers, registered customers and business accounts, complete with fruit and vegetable catalogs, order management and organic botanical UI styling.',
    highlights: [
      'Customer, guest and business role portals',
      'Cart checkout and product catalog',
      'Interactive nature-inspired design system',
    ],
    live: 'https://agri-cart.pages.dev',
  },
  {
    slug: 'one-love-finale',
    repo: 'onelovefinale',
    name: 'One Love Radio',
    client: 'Online radio broadcast & media',
    category: 'Media',
    year: 2025,
    stack: ['HTML', 'CSS', 'JavaScript'],
    summary:
      'A global community radio station platform with live streaming, DJ profiles, request line and event galleries.',
    detail:
      'A vibrant community media portal featuring 24/7 online broadcasting, presenter rosters, interactive shout-outs, fan galleries and responsive mobile audio playback.',
    highlights: [
      'Live online radio streaming player',
      'DJ schedules and presenter profiles',
      'Event registration and interactive listener community',
    ],
    live: 'https://one-love-finale.pages.dev',
  },
  {
    slug: 'ama-nice-clothing',
    repo: 'Amanice-clothing1212',
    name: 'Ama-Nice Clothing',
    client: 'Fashion & streetwear retail',
    category: 'E-commerce',
    year: 2026,
    stack: ['HTML', 'CSS', 'JavaScript'],
    summary:
      'A curated thrift and streetwear retail storefront with catalog filtering, product showcases and cart management.',
    detail:
      'Features dedicated collections for sneakers, kids apparel and seasonal clothing packs with responsive product card layouts, administrative catalog guides and local storage checkout flows.',
    highlights: [
      'Catalog navigation and category filtering',
      'Sneakers and kids pack dedicated pages',
      'PWA manifest and responsive mobile styling',
    ],
    live: 'https://amanice-clothing1212.pages.dev',
  },
  {
    slug: 'spa-mobile',
    repo: 'SPAMOBILE',
    name: 'Spa Mobile',
    client: 'Mobile wellness & beauty',
    category: 'Service',
    year: 2025,
    stack: ['HTML', 'CSS', 'JavaScript'],
    summary:
      'An on-demand mobile spa and wellness booking service with treatments, packages and instant scheduling.',
    detail:
      'Dark luxury visual theme with treatment menus, pricing tiers, therapist booking inquiries and mobile-first responsive layout.',
    highlights: [
      'Treatment packages & pricing tiers',
      'Direct appointment scheduling inquiry',
      'Dark luxury aesthetic on mobile',
    ],
    live: 'https://spamobile.pages.dev',
  },
]

export const categories: Category[] = Array.from(
  new Set(projects.map((p) => p.category)),
).sort() as Category[]

export const allStack: string[] = Array.from(
  new Set(projects.flatMap((p) => p.stack)),
).sort()

export const findProject = (slug: string) => projects.find((p) => p.slug === slug)
