# Rimostage — Manual QA Checklist & Verification Matrix

This checklist covers all user flows across both Host and Student roles, authentication, live room broadcasting, compositing stage, Mux on-demand video, Paystack checkout, security controls, and PWA capabilities.

---

## 1. Authentication & Role Routing
- [ ] **Sign Up as Student**: Create account with valid name, email, password; verify profile in `profiles` table has `role = 'student'`.
- [ ] **Sign Up as Host**: Toggle "Host / Teacher" role, register; verify profile in `profiles` table has `role = 'host'`.
- [ ] **Invite-Only Mode**:
  - [ ] Set `invite_only_mode` enabled in `system_settings`.
  - [ ] Attempt registration without an invite code -> verify blocked with clear error.
  - [ ] Register with `RIMO-EARLY-BETA` -> verify account creation succeeds.
- [ ] **Role Protection**:
  - [ ] Student attempts to access `/host-dashboard.html` -> redirected to `/student-dashboard.html`.
  - [ ] Unauthenticated user attempts to access `/room.html` -> redirected to `/login.html`.

---

## 2. Host Dashboard (Instructor Studio)
- [ ] **Course Management**:
  - [ ] Click "+ New Course", input Title, Description, and Price in NGN.
  - [ ] Submit and verify course card renders with formatted price in NGN or "Free".
- [ ] **Live Session Scheduling**:
  - [ ] Click "+ Session" on course card, set Title, Date/Time, Price, and toggle Recording.
  - [ ] Verify session appears under "Upcoming Live Sessions".
- [ ] **Pre-recorded Lessons (Mux Direct Upload)**:
  - [ ] Click "+ Upload Lesson Video", select video file.
  - [ ] Verify progress bar updates from 0% to 100%.
  - [ ] Verify asset appears with "Processing" or "Ready" badge.
- [ ] **Recorded Replays**:
  - [ ] Verify recorded session replays populate with duration and price badge.
  - [ ] Change replay price and toggle publish state.
- [ ] **Analytics & Revenue Overview**:
  - [ ] Verify metric cards: Total Revenue (NGN), Total Paid Orders, Live Attendees, and Replay Views.
  - [ ] Verify Canvas Line Chart renders smoothly with dark blue line and gradient fill.
  - [ ] Verify "Attendees per Session" and "Replay & Lesson Plays" lists display counts.
  - [ ] Verify Buyers table displays recent transactions, references, and amounts.
- [ ] **Refund Handling**:
  - [ ] Click "Refund" on any transaction.
  - [ ] Enter reason and confirm -> verify status updates to REFUNDED and student grant is revoked.

---

## 3. Student Dashboard & Library
- [ ] **Overview Tab**:
  - [ ] Upcoming live classes for enrolled courses render with scheduled times.
  - [ ] Recorded replays and course videos render with watch buttons.
  - [ ] Enrolled courses grid displays all courses the student is currently enrolled in.
  - [ ] Explore catalog displays public courses with prices and Buy/Enroll buttons.
- [ ] **My Library Tab**:
  - [ ] Displays all active access grants (Courses, Sessions, Replays, Lessons).
  - [ ] Click through to play video or enter scheduled session.
- [ ] **Payment History & Receipts**:
  - [ ] Verify table of completed payments with references, amounts, and dates.
  - [ ] Click "View Receipt" -> modal opens with official formatted receipt and print button.
- [ ] **Settings Tab**:
  - [ ] Toggle "Live Session Reminders" and "Platform Announcements".
  - [ ] Click "Save Preferences" -> verify preferences persist across reloads.

---

## 4. Live Classroom & Stage Compositor
- [ ] **Host Broadcast & Compositing**:
  - [ ] Host enters room -> camera and microphone permissions requested.
  - [ ] Verify stage canvas starts rendering compositor frame.
  - [ ] Switch Stage Presets: Speaker, Screen + PiP, Side by Side, Screen Only.
  - [ ] Toggle Lower Third overlay; input Host Name and Topic -> verify rendered directly on stream canvas.
  - [ ] Toggle Top Announcement Banner -> verify rendered on canvas.
- [ ] **Student View & Low-Data Mode**:
  - [ ] Student enters room -> connects via WebRTC and sees live stage feed.
  - [ ] Click "Audio-Only Mode" -> video track pauses, saving mobile data.
  - [ ] Simulate network drop -> verify floating "Reconnecting to classroom..." banner displays.
  - [ ] Verify network quality indicator reflects connection health (Optimal / Fair / Poor).
- [ ] **Live Chat & Abuse Controls**:
  - [ ] Send chat messages in real time -> verify sub-second delivery via LiveKit data channel.
  - [ ] Host context controls: Click "Delete" on message -> verify message content replaced with "Message removed by host".
  - [ ] Host clicks "Remove User" -> participant is kicked from live stage.
  - [ ] Link blocking: when host disables links, student attempts to post URL -> verify blocked.
- [ ] **Notes & Resources**:
  - [ ] Host pushes note to stage canvas -> note content renders on live composite.
  - [ ] Host uploads resource link -> student sees attached download immediately.

---

## 5. Mux Video Replay & Forensic Watermarking
- [ ] **Signed JWT Playback**:
  - [ ] Open replay URL `/replay.html?recordingId=<id>` or `?videoId=<id>`.
  - [ ] Server verifies access grant before issuing signed playback token.
  - [ ] Attempting direct access without a grant displays purchase / access required screen.
- [ ] **Viewer Email Watermark**:
  - [ ] Verify semi-transparent watermark containing the student's email overlays video player.
  - [ ] Watermark cannot be easily stripped by basic screen capture.
- [ ] **View Counter**:
  - [ ] Verify each playback increments view counter in database and host analytics.

---

## 6. Paystack Checkout & Access Control
- [ ] **Paid Course Checkout**:
  - [ ] Student clicks "Buy for ₦15,000" -> redirected to Paystack checkout URL.
  - [ ] Use Paystack test card -> complete payment -> redirected to `/checkout-callback.html`.
  - [ ] Callback verifies transaction reference -> grants access and enrolls student.
- [ ] **Free Item Enrollment**:
  - [ ] Click "Enroll Free" -> immediately grants access without Paystack redirect.
- [ ] **Webhook Idempotency**:
  - [ ] Deliver duplicate `charge.success` webhook -> server responds 200 OK without creating duplicate grants or payments.
- [ ] **Access Revocation**:
  - [ ] Refund payment -> verify student is blocked from entering room or playing replay.

---

## 7. Mobile & PWA Verification
- [ ] **Viewport Audit at 360px**:
  - [ ] Check `index.html`, `login.html`, `host-dashboard.html`, `student-dashboard.html`, `room.html`.
  - [ ] No horizontal scrolling or button overflow.
  - [ ] Floating navbar hamburger menu opens responsive slide-over drawer.
- [ ] **PWA Shell Installation**:
  - [ ] Verify `manifest.json` loads with standalone display mode.
  - [ ] Verify `sw.js` caches static app shell and handles offline fallback.

---

## 9. Cohorts, Inner Circles & UI Polish Verification

### 9.1 Cohort & Inner Circle Programs
- [ ] Open `#cohorts` tab in Host Dashboard or Student Dashboard.
- [ ] Filter by category (Cohort, Inner Circle, Bootcamp, Private Space) and cadence (Monthly, Weekly, Fixed Duration, Free).
- [ ] Create a new program using modal: specify title, category, cadence, duration in weeks, price in NGN, capacity cap, and waitlist toggle.
- [ ] Confirm automatic redirection to the dedicated `cohort.html?id=...` page.
- [ ] Verify separate dedicated page displays:
  - Hero banner with category & cadence badges.
  - Active member roster with paid status and enrolled counts.
  - Waitlist applicant table with "Admit to Cohort" button.
  - Live stage scheduler and announcement feed.
- [ ] Test enrollment:
  - Free program: instant enrollment.
  - Paid program: Paystack checkout redirect with NGN pricing.
  - Waitlist mode: queue applicants for next cycle and confirm host can admit them.

### 9.2 Sidebar Collapse & Logo Swap
- [ ] Desktop view (>960px): click the dedicated arrow button inside the sidebar header.
- [ ] Confirm sidebar smoothly shrinks to 76px and arrow rotates 180 degrees.
- [ ] Confirm full brand logo is replaced with the clean circular "R" badge mark (`.brand-logo-short`).
- [ ] Confirm logout button collapses into a centered icon-only button without label overflow.
- [ ] Refresh page: confirm collapsed/expanded state persists via `localStorage`.

### 9.3 Mobile & Smaller Viewport Responsiveness
- [ ] Audit at 360px and 480px width:
  - Confirm desktop buttons ("Join with Passkey", "+ Host a Class") are removed from topbar to prevent horizontal scroll.
  - Confirm topbar search bar and hamburger fit comfortably without clipping.
  - Hamburger opens clean slide-over drawer; backdrop tap closes drawer.
  - Cards, stats, and cohort rosters scale into single columns with zero horizontal overflow.

