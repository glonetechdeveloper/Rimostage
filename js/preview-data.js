/**
 * Rimostage UI Preview Mode (Non-destructive Frontend Mock Layer)
 * Set PREVIEW_MODE = false to reconnect live Supabase + Express backend immediately.
 * Backend files and refactored API routes remain completely untouched.
 */
export const PREVIEW_MODE = true;

export const SAMPLE_MARKETPLACE_ITEMS = [
  {
    id: 'course-ui-design',
    type: 'course',
    badgeLabel: 'COURSE',
    badgeClass: 'mp-badge-blue',
    title: 'Product Design Systems & Figma Mastery',
    subtitle: 'Build scalable component libraries, design tokens, and production-ready interfaces.',
    description: 'Build scalable component libraries, typography scales, and handoff-ready interfaces.',
    longDescription: [
      'Great product teams ship faster because they rely on shared foundations rather than redesigning buttons and modals every sprint.',
      'In this practical course, you will architect a multi-brand design system in Figma using variables, auto-layout, accessible color contrast, and developer-ready documentation.',
      'Every module includes downloadable Figma templates, real-world component audits, and recorded live teardowns you can revisit anytime.'
    ],
    instructor: 'Adaeze Okafor',
    initials: 'AO',
    avatarColor: '#1d4ed8',
    instructorBio: 'Lead Product Designer & Design Systems Architect helping African startups scale UI consistency.',
    location: 'Lagos, Nigeria',
    joinedYear: '2025',
    price_kobo: 2500000,
    original_price_kobo: 3500000,
    discountLabel: 'SAVE 29%',
    rating: 4.9,
    reviewCount: 42,
    attendees: 148,
    accent: 'linear-gradient(135deg, #0f2b5c 0%, #2563eb 100%)',
    image: 'images/mp-design-systems.jpg',
    coverTag: 'FIGMA • 12 LESSONS',
    coverTitle: 'Design Systems',
    meta: '12 Lessons • Replay Included',
    curriculum: [
      { kind: 'VIDEO', title: '1. Foundations: Typography, Spacing & Color Tokens', meta: '24 mins • HD Video' },
      { kind: 'PDF', title: '2. Design Token Naming Cheat Sheet (PDF)', meta: 'Downloadable Guide • 14 pages' },
      { kind: 'VIDEO', title: '3. Building Responsive Auto-Layout Components', meta: '38 mins • HD Video' },
      { kind: 'VIDEO', title: '4. Light & Dark Mode Variable Architecture', meta: '31 mins • HD Video' },
      { kind: 'LIVE', title: '5. Live Portfolio & System Critique Replay', meta: '52 mins • Stage Replay' }
    ],
    reviews: [
      { author: 'Tomiwa A.', rating: 5, text: 'Clear, structured, and immediately useful for my team at work.' },
      { author: 'Zainab M.', rating: 5, text: 'The Figma variables walkthrough saved me weeks of trial and error.' }
    ]
  },
  {
    id: 'evt-lagos-founders',
    type: 'meet',
    badgeLabel: 'EVENT',
    badgeClass: 'mp-badge-amber',
    title: 'Lagos Tech Founders Meetup & Live Pitch',
    subtitle: 'In-person networking and live product demos with startup builders and engineers.',
    description: 'In-person networking and live product demos with startup builders and engineers.',
    longDescription: [
      'Join founders, product builders, and engineers in Victoria Island for an evening of candid demos, technical lightning talks, and curated networking.',
      'Your ticket includes an HMAC-signed QR check-in pass for instant entry at the door plus access to the live stream replay.'
    ],
    instructor: 'Tunde Williams',
    initials: 'TW',
    avatarColor: '#b45309',
    instructorBio: 'Founder & community host organizing quarterly builder meetups across West Africa.',
    location: 'Victoria Island, Lagos',
    joinedYear: '2025',
    scheduleText: 'Saturday, Jan 10, 2027 • 16:00 – 19:30 WAT',
    venue: 'Civic Innovation Hub, Victoria Island, Lagos (Hybrid + Live Stream)',
    price_kobo: 500000,
    original_price_kobo: 0,
    discountLabel: '',
    rating: 4.8,
    reviewCount: 19,
    attendees: 92,
    accent: 'linear-gradient(135deg, #78350f 0%, #d97706 100%)',
    image: 'images/mp-founders-meetup.jpg',
    coverTag: 'SAT, JAN 10 • VI',
    coverTitle: 'Founders Pitch',
    meta: 'Sat, Jan 10 • Victoria Island',
    curriculum: [
      { kind: 'TICKET', title: 'Regular Entry Pass + QR Check-in', meta: 'Doors open 3:30 PM • Instant QR Ticket' },
      { kind: 'LIVE', title: 'Live Pitch Stage & Q&A Stream', meta: 'Interactive WebRTC backup for remote guests' },
      { kind: 'PDF', title: 'Founder Directory & Pitch Deck Checklist', meta: 'Unlocked after registration' }
    ],
    reviews: [
      { author: 'Damilola S.', rating: 5, text: 'Best founder room in Lagos — met my co-founder at the last edition.' }
    ]
  },
  {
    id: 'cohort-fullstack',
    type: 'cohort',
    badgeLabel: 'COHORT',
    badgeClass: 'mp-badge-teal',
    title: '6-Week Full-Stack Web Engineering Cohort',
    subtitle: 'Weekly live coding stages, graded assignments, and a verified Rimostage certificate.',
    description: 'Weekly live coding stages, graded assignments, and a verified Rimostage certificate.',
    longDescription: [
      'Move from tutorials to shipping production full-stack applications with weekly live coding sessions, code reviews, and peer accountability.',
      'We cover PostgreSQL schema design, REST APIs, authentication, Paystack webhooks, and deploying resilient web apps.'
    ],
    instructor: 'Chidi Okeke',
    initials: 'CO',
    avatarColor: '#0f766e',
    instructorBio: 'Principal Software Engineer mentoring developers across Nigeria and the diaspora.',
    location: 'Abuja, Nigeria',
    joinedYear: '2026',
    scheduleText: 'Starts Jan 18, 2027 • Saturdays 18:00 WAT (6 Weeks)',
    venue: 'Online Live Stage (3G Audio-Only Ready)',
    price_kobo: 6500000,
    original_price_kobo: 8000000,
    discountLabel: 'SAVE 19%',
    rating: 5.0,
    reviewCount: 28,
    attendees: 64,
    accent: 'linear-gradient(135deg, #134e4a 0%, #0d9488 100%)',
    image: 'images/mp-fullstack-cohort.jpg',
    coverTag: '6 WEEKS • LIVE',
    coverTitle: 'Full-Stack Dev',
    meta: '6 Weeks • Certificate',
    curriculum: [
      { kind: 'LIVE', title: 'Week 1–2: API Architecture & Database Modelling', meta: '2 Live Stages + Lab Exercises' },
      { kind: 'LIVE', title: 'Week 3–4: Auth, Role Guards & Paystack Webhooks', meta: '2 Live Stages + Code Review' },
      { kind: 'LIVE', title: 'Week 5–6: Real-Time Stages & Production Launch', meta: 'Capstone Demo + Certificate' }
    ],
    reviews: [
      { author: 'Ibrahim K.', rating: 5, text: 'The live debugging stages made backend architecture click for me.' }
    ]
  },
  {
    id: 'meet-audio-clinic',
    type: 'meet',
    badgeLabel: 'FREE LIVE ROOM',
    badgeClass: 'mp-badge-green',
    title: 'Open Career Q&A for Junior Developers',
    subtitle: 'Free live room with guest access, interactive polls, and resume teardown feedback.',
    description: 'Free live room with guest access, interactive polls, and resume teardown feedback.',
    longDescription: [
      'Bring your portfolio, CV, and engineering career questions to an open, friendly live stage designed to work smoothly even on 3G connections.',
      'Free to attend with instant room link access.'
    ],
    instructor: 'Fatima Bello',
    initials: 'FB',
    avatarColor: '#047857',
    instructorBio: 'Engineering Manager & Tech Career Mentor.',
    location: 'Online',
    joinedYear: '2026',
    scheduleText: 'Thursday, Jan 8, 2027 • 19:00 – 20:30 WAT',
    venue: 'Rimostage Live Room (Audio-Only & Video Ready)',
    price_kobo: 0,
    original_price_kobo: 1000000,
    discountLabel: 'SAVE 100%',
    rating: 4.9,
    reviewCount: 64,
    attendees: 215,
    accent: 'linear-gradient(135deg, #064e3b 0%, #059669 100%)',
    image: 'images/mp-career-qa.jpg',
    coverTag: 'FREE • 3G READY',
    coverTitle: 'Career Clinic',
    meta: 'Thu, Jan 8 • Live Online',
    curriculum: [
      { kind: 'LIVE', title: 'Live Resume & GitHub Teardowns', meta: '90 mins • Open Q&A Stage' },
      { kind: 'PDF', title: 'Junior Engineer Interview Prep Sheet', meta: 'Free PDF Handout' }
    ],
    reviews: [
      { author: 'Grace O.', rating: 5, text: 'Actionable feedback without fluff. Audio mode worked smoothly on mobile.' }
    ]
  }
];

export function getSampleItemById(id, defaultType = 'course') {
  if (id) {
    const found = SAMPLE_MARKETPLACE_ITEMS.find(it => it.id === id);
    if (found) return found;
  }
  return SAMPLE_MARKETPLACE_ITEMS.find(it => it.type === defaultType) || SAMPLE_MARKETPLACE_ITEMS[0];
}

export const SAMPLE_PAYMENTS = [
  { date: 'Dec 18, 2026', ref: 'rimo_coh_88219a', type: 'Cohort', desc: '6-Week Full-Stack Cohort', amount: '₦65,000', status: 'SUCCEEDED' },
  { date: 'Dec 17, 2026', ref: 'rimo_crs_54012d', type: 'Course', desc: 'Product Design Systems', amount: '₦25,000', status: 'SUCCEEDED' },
  { date: 'Dec 16, 2026', ref: 'rimo_tkt_41902c', type: 'Event Ticket', desc: 'Lagos Founders Meetup (VIP)', amount: '₦5,000', status: 'FAILED' },
  { date: 'Dec 15, 2026', ref: 'rimo_crs_33198f', type: 'Course', desc: 'Selling Live Workshops', amount: '₦15,000', status: 'SUCCEEDED' },
  { date: 'Dec 14, 2026', ref: 'rimo_tkt_20411b', type: 'Event Ticket', desc: 'Lagos Founders Meetup (Regular)', amount: '₦5,000', status: 'PENDING' }
];
