# Rimostage

Rimostage is a platform for hosting courses, live classes, and interactive stages with live canvas compositing, role-based dashboards (Host vs Student), real-time chat, automated recording with LiveKit Egress & Mux, pre-recorded video lessons, and secure signed replays.

## Stack
- **Frontend**: Plain HTML, CSS and vanilla JavaScript (ES modules, no build step or heavy framework).
- **Client SDKs**: LiveKit client JS, Supabase JS, and Mux Player Web Component (`@mux/mux-player`) loaded via CDN.
- **Backend**: Node.js + Express server (`server.js`) for LiveKit tokens, Egress lifecycle, Mux direct uploads, signed JWT playback tokens, and webhooks.
- **Database & Auth**: Supabase PostgreSQL with Row Level Security (RLS) policies and Auth triggers.
- **Live Video**: LiveKit Cloud SFU with dynacast, simulcast, and low-data audio-first fallback.
- **Recorded Video & Replays**: LiveKit Room Composite Egress + Mux Video with short-lived signed playback JWTs.

---

## Getting Started

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Update your credentials in `.env`:
- `PORT`: Server port (default: `3030`)
- `LIVEKIT_API_KEY`: From LiveKit Cloud project settings
- `LIVEKIT_API_SECRET`: From LiveKit Cloud project settings
- `LIVEKIT_URL`: Your LiveKit Cloud WebSocket URL (`wss://your-project.livekit.cloud`)
- `MUX_TOKEN_ID`: From Mux dashboard settings
- `MUX_TOKEN_SECRET`: From Mux dashboard settings
- `MUX_SIGNING_KEY_ID`: From Mux signing keys
- `MUX_SIGNING_KEY_PRIVATE`: Private key for signed playback tokens
- `MUX_WEBHOOK_SECRET`: Mux webhook signing secret
- `SUPABASE_URL`: Your Supabase Project URL (`https://xyz.supabase.co`)
- `SUPABASE_ANON_KEY`: Your Supabase Anon Key
- `SUPABASE_SERVICE_ROLE_KEY`: Your Supabase Service Role Key (for webhook ingestion)

### 3. Run Supabase Database Migrations
Execute the migrations in order in your Supabase SQL editor:
1. `supabase/migrations/20261121000000_initial_schema.sql` (Profiles, Courses, Sessions, Enrollments, Notes, Resources, Messages)
2. `supabase/migrations/20261121000001_phase3_recordings.sql` (Egress ID, Replay pricing/publishing, and Course Videos table with RLS)

### 4. Start the Application
```bash
npm start
```
Visit **`http://localhost:3030`** in your browser.

---

## Features

### Phases 1 & 2: Core Platform & Live Stage
- **Role-Based Auth & Dual Dashboards**: Host Studio vs. Student Learning Space with Supabase RLS.
- **The Stage Compositor (`stage.js`)**: Real-time canvas compositing (camera + screen share + lower-thirds + banners + pushed notes/resources) into a single 1280x720 video feed published to LiveKit.
- **Real-Time Dual-Layer Chat**: High-speed LiveKit DataChannel delivery with persistent Supabase message archiving.
- **Low-Bandwidth Optimizations**: Dynacast, simulcast, and student "Audio-Only Mode" toggle to conserve mobile data.

### Phase 3: Recording and Replays
1. **Auto-Record Toggle & Consent**:
   - `record_enabled` switch in Host Studio and inside the live room before broadcast starts.
   - Persistent pulsing `REC` badge for all attendees while recording is active.
   - Automatic consent notification for students joining a recorded class.
2. **Recording Pipeline (`server.js`)**:
   - Calls LiveKit Egress (`/api/recording/start` & `/api/recording/stop`) on session start/stop.
   - LiveKit webhook (`/api/webhooks/livekit`) ingests finished recordings directly into Mux.
   - Mux webhook (`/api/webhooks/mux`) marks recordings as `ready` with signed playback IDs and durations.
3. **Replay Management (Host Dashboard)**:
   - "Recorded Class Replays" section listing all recordings with status, duration, and date.
   - Rename replays, toggle publish/unpublish, set price in NGN, and delete.
4. **Pre-recorded Course Videos (Host Dashboard)**:
   - Upload lesson videos via Mux direct upload with a real-time progress bar.
   - Group videos into ordered lessons with Up / Down reordering buttons.
   - Price field and publish toggle per lesson.
5. **Interactive Replay Player (`replay.html`)**:
   - Powered by `@mux/mux-player` CDN web component with signed JWT playback tokens.
   - Side panel displays the session's archived chat history and lecture notes/handouts.
   - Accessible from Student Dashboard for all enrolled courses.


### Phase 4: Payments & Access Control (Paystack)
- **Granular Pricing**: Hosts can set prices in NGN on complete courses, individual live sessions, replays, and pre-recorded lessons.
- **Server-Verified Checkout**: Amounts computed server-side from PostgreSQL integer kobo (`amount_kobo`, `price_kobo`) preventing client-side price tampering.
- **HMAC SHA512 Webhook**: Cryptographically verified Paystack webhook with idempotent charge handling.
- **Source of Truth Access Grants (`access_grants`)**: SQL security definer `public.has_access()` verifies grants before issuing LiveKit room tokens and Mux signed playback tokens.
- **Student Library & Payment History**: Tabulated receipts with reference, date, payment channel, and printable modal receipt.
- **Host Revenue Management**: Recent sales table, breakdown by content item, and host-initiated refunds that instantly revoke access grants.
- **Forensic Video Watermarking**: Student email dynamically overlaid on player viewports to protect against unauthorized redistribution.

### Phase 5-6: Polish, Safety & Launch Readiness
- **Host Dashboard Polish**:
  - Analytics cards: Total Revenue, Paid Orders, Class Attendees, and Replay Views.
  - Revenue Over Time chart rendered using vanilla HTML5 Canvas with smooth curves and gradient fills.
  - Loading skeleton states and standardized SVG empty states.
- **Email Notifications & Scheduler**:
  - Integrated via Resend / Brevo with a graceful dev dry-run fallback.
  - Transactional receipts on Paystack purchase, welcome emails on registration, and replay-ready alerts.
  - Idempotent 15-minute cron scheduler checking `email_logs` to dispatch class reminders (24h and 1h before start).
  - User notification preferences toggle in Student Dashboard Settings.
- **Mobile & Low-Bandwidth Optimizations**:
  - Tested down to 360px viewport widths with responsive tables, floating navbar, and drawer menus.
  - Live room manual "Low Data Mode" toggle + automatic fallback on poor mobile connections.
  - Floating reconnecting banner.
  - Progressive Web App (PWA) with `manifest.json` and `sw.js` for app-shell caching.
- **Security Hardening**:
  - `express-rate-limit` with stricter rules on tokens and checkout.
  - `helmet` security headers.
  - Live chat abuse controls (host mute, participant removal, message deletion, URL link blocking).
  - Client-side XSS escaping on all user content.
- **Legal & Trust Pages**:
  - Professional editable templates: Terms of Service (`terms.html`), Privacy Policy (`privacy.html`), and Refund Policy (`refund.html`).
  - First-visit cookie consent banner (`cookie-consent.js`).
  - Active session recording consent logging (`session_attendance` table).
- **Quality & Monitoring**:
  - System health probe at `/health` reporting database latency and uptime.
  - Structured request logging with status codes and latency.
  - Client-side error telemetry (`sentry-logger.js`).
  - Comprehensive manual QA checklist (`QA_CHECKLIST.md`).
  - Demo data seeder (`scripts/seed.js`).
- **Beta Launch Support**:
  - In-app feedback widget (`feedback.js`) saving directly to `beta_feedback`.
  - Invite-only signup gating mode with code verification (`beta_invites`).
  - Pilot test script (`BETA_TEST_SCRIPT.md`) for running a real 30-minute class end-to-end.

---

## Troubleshooting & Common Questions

### 1. Port 3000 Conflict
If port 3000 is occupied by VS Code Live Preview, the server runs on port **3030** by default. Set `PORT=3030` in `.env`.

### 2. LiveKit or Mux Missing Credentials
If third-party API keys are set to placeholder or demo values, the server gracefully falls back to dev mode:
- LiveKit token endpoint issues mock JWTs.
- Mux direct upload issues mock upload URLs.
- Paystack checkout test mode uses Paystack sandbox cards.

### 3. Database Migration Sequence
Always run SQL migrations in sequential order:
```
1. 20261121000000_initial_schema.sql
2. 20261121000001_phase3_recordings.sql
3. 20261121000002_phase4_payments_access.sql
4. 20261121000003_phase5_launch.sql
```
