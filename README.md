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
