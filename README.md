# Coherence Tasimba Mlambo — Portfolio & Cloudflare Edge Worker

> **Live Deployment:** [https://coherence-mlambo.st10448252.workers.dev](https://coherence-mlambo.st10448252.workers.dev)  
> **GitHub:** [https://github.com/coherenceT](https://github.com/coherenceT)  
> **LinkedIn:** [https://www.linkedin.com/in/tasimba-mlambo-1852502a2/](https://www.linkedin.com/in/tasimba-mlambo-1852502a2/)  

---

## 👤 Profile Overview

- **Full Name:** Coherence Tasimba Mlambo
- **Role:** Mid-Level Full-Stack Engineer & Mobile Developer
- **Company:** Founder of **Mlambo I.T. Solutions** (Technology & Digital Solutions)
- **Company Site:** [https://mlamboitsolutions.netlify.app](https://mlamboitsolutions.netlify.app)
- **Location:** Pietermaritzburg, KwaZulu-Natal, South Africa (Open to international & remote roles)
- **Education:**
  - **IIE Bachelor of Computer and Information Sciences in Application Development (BCAD)** — Emeris (2nd Year, 2025–2027)
  - **Higher Certificate in Mobile Application and Web Development** — Varsity College (Graduated 2024)
- **Email:** mlamboitbrothers@gmail.com
- **Phone / WhatsApp:** +27 61 483 7443 (`wa.me/27614837443`)
- **Languages:** English (Fluent), isiZulu (Basic proficiency)

---

## 🛠️ Technical Stack & Architecture

- **Front-End:** React 19, TypeScript, Vite, React Router 7, Modern CSS Design System (Custom variables, glassmorphic UI, high-contrast dark theme, zero UI libraries)
- **Serverless Edge:** Cloudflare Workers (`worker/index.js`), Cloudflare Pages
- **Database:** Cloudflare D1 (Serverless SQLite at the edge) for contact enquiries (`portfolio-messages`)
- **Mobile & Apps:** Mobile-first responsive web applications, Progressive Web Apps (PWA)
- **Build & Tooling:** Vite 6, TypeScript 5.7, Node.js, Wrangler CLI, ImageMagick asset pipeline

---

## 🚀 Cloudflare Worker Integration

The project includes an edge backend in `worker/index.js` paired with `wrangler.toml`:

- **Static Asset Serving:** Single-page application routing via `env.ASSETS`
- **Edge API (`POST /api/contact`):**
  - Origin verification & validation
  - Auto-creates SQLite table in Cloudflare D1 (`messages` table: `id`, `name`, `email`, `type`, `message`, `created_at`)
  - Sanitization and input safety

### Running & Deploying
```bash
# Install dependencies
npm install

# Run local development server
npm run dev

# Build production bundle
npm run build

# Deploy live to Cloudflare Workers
npx wrangler deploy
```

---

## 📂 Live Client Projects (18 Production Deployments)

Every project below is a real production site built by Coherence and deployed on Cloudflare Pages:

1. **Jay & Co Jewelers** — [https://jay-and-co-a0j.pages.dev](https://jay-and-co-a0j.pages.dev) (E-commerce / Jewellery retail)
2. **IT Career Foundation School (Rockview)** — [https://rockview-it-school.pages.dev](https://rockview-it-school.pages.dev) (Education admissions platform)
3. **AV Rentals** — [https://av-rentals.pages.dev](https://av-rentals.pages.dev) (Audio-visual equipment hire)
4. **PMB Rentals** — [https://pmb-rentals.pages.dev](https://pmb-rentals.pages.dev) (Property & student accommodation)
5. **Gate Accommodations** — [https://gate-accommodations.pages.dev](https://gate-accommodations.pages.dev) (Student & residential housing)
6. **Muller Aircon Services** — [https://muller-aircon.pages.dev](https://muller-aircon.pages.dev) (HVAC & commercial refrigeration)
7. **Smoke Boys** — [https://smoke-boys.pages.dev](https://smoke-boys.pages.dev) (Food & smoked meat catering)
8. **443 Transport** — [https://443-transport.pages.dev](https://443-transport.pages.dev) (Logistics & freight fleet)
9. **CDM Home Improvements** — [https://cdm-home.pages.dev](https://cdm-home.pages.dev) (Building & renovation services)
10. **Tree Felling Services** — [https://tree-felling.pages.dev](https://tree-felling.pages.dev) (Trade & emergency site clearing)
11. **Accsure Wealth** — [https://accsure-wealth.pages.dev](https://accsure-wealth.pages.dev) (Financial advisory & wealth management)
12. **InSimbi Structures** — [https://insimbistructures.pages.dev](https://insimbistructures.pages.dev) (Steel construction & engineering)
13. **Yes 4 Youth** — [https://yes-4-youth.pages.dev](https://yes-4-youth.pages.dev) (Youth empowerment & workforce training)
14. **263 Hit Radio** — [https://263hitradio.pages.dev](https://263hitradio.pages.dev) (Digital broadcasting & online radio)
15. **AGRi-Cart** — [https://agri-cart.pages.dev](https://agri-cart.pages.dev) (Agricultural produce marketplace)
16. **One Love Finale** — [https://one-love-finale.pages.dev](https://one-love-finale.pages.dev) (Music festival & event portal)
17. **Ama-Nice Clothing** — [https://amanice-clothing1212.pages.dev](https://amanice-clothing1212.pages.dev) (Streetwear & fashion apparel)
18. **Spa Mobile** — [https://spamobile.pages.dev](https://spamobile.pages.dev) (On-demand mobile wellness booking)
