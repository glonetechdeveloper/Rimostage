# Rimostage — Pilot Beta Test Script (End-to-End Class Walkthrough)

This script guides an instructor through running one complete 30-minute pilot class end-to-end: scheduling, broadcasting with stage overlays, cloud recording, publishing a priced replay, purchasing as a student, and watching with dynamic forensic watermarks.

---

## Prerequisites
1. Start the Rimostage server:
   ```bash
   node server.js
   ```
2. Open two separate browser profiles or windows:
   - **Window 1 (Host)**: Google Chrome (Instructor)
   - **Window 2 (Student)**: Chrome Incognito or Firefox (Student)

---

## Phase 1: Instructor Setup & Course Creation (Window 1)

1. Navigate to `http://localhost:3030/login.html`.
2. Sign in as instructor:
   - **Email**: `instructor@rimostage.com`
   - **Password**: `Password123!`
3. In the Instructor Studio (`/host-dashboard.html`):
   - Click **+ New Course**.
   - **Title**: `Modern WebRTC & Low-Bandwidth Streaming`
   - **Description**: `Hands-on pilot masterclass exploring stage compositing and adaptive video.`
   - **Price (NGN)**: `5,000`
   - Click **Save Course**.
4. Schedule a Live Class:
   - Click **+ Session** on the newly created course card.
   - **Session Title**: `Live Workshop: Compositor Pipeline in Action`
   - **Start Time**: Set to 5 minutes from now.
   - **Price**: `2,500`
   - **Enable Recording**: Checked.
   - Click **Schedule Class**.

---

## Phase 2: Live Broadcasting & Stage Compositing (Window 1)

1. Under "Upcoming Live Sessions", click **Enter Live Stage** on the workshop session card.
2. Grant camera and microphone permissions when prompted by the browser.
3. Verify Stage Compositing:
   - The primary viewport renders your composite video canvas.
   - Switch stage layout presets:
     - Click **Speaker** -> camera fills entire canvas.
     - Click **Screen + PiP** -> share your browser tab or screen; verify your camera scales to picture-in-picture in the bottom-right corner.
4. Test Live Overlays:
   - In the right sidebar, click the **Overlays** tab.
   - Toggle **Lower Third Graphic** -> enter your name and topic. Verify the lower third animates onto the stage.
   - Toggle **Top Announcement Banner** -> type `Welcome to the live session! Q&A at the end.` -> verify banner renders across the top of the stream.
5. Post a Handout in Notes:
   - Click the **Notes & Resources** tab.
   - Add a resource: Title `Workshop Slides PDF`, URL `https://example.com/slides.pdf`.
6. Leave the live room running for 2 minutes to produce recording frames.

---

## Phase 3: Student Live Attendance (Window 2)

1. In Window 2 (Incognito), navigate to `http://localhost:3030/login.html`.
2. Sign in as student:
   - **Email**: `ada.obi@rimostage.com`
   - **Password**: `Password123!`
3. In the Student Dashboard (`/student-dashboard.html`):
   - Locate the live workshop session with the red **LIVE** indicator.
   - Click **Enter Classroom**.
4. Verify Student Experience:
   - Confirm the live stage composite plays smoothly with your lower third and announcement banners.
   - Test **Low-Bandwidth Mode**:
     - Click **Audio-Only Mode** in the header.
     - Verify video pauses and the "Low-Data Stream Active" card appears, reducing bandwidth to audio-only.
     - Toggle back to video mode.
   - Test Real-Time Chat:
     - Send a message: `Hello instructor! The audio is crystal clear.`
     - Verify message appears in sub-second latency across both windows.
5. Exit both rooms:
   - Click **Leave Room** in Window 2.
   - Click **Leave Room** in Window 1.

---

## Phase 4: Publishing the Priced Replay (Window 1)

1. Back in the Host Dashboard (`/host-dashboard.html`), scroll to **Recorded Class Replays**.
2. Locate the recording for `Live Workshop: Compositor Pipeline in Action`.
3. Set Replay Pricing:
   - Price: `1,500` NGN.
   - Click **Publish Replay**.
   - Verify the badge displays **PUBLISHED (₦1,500)**.

---

## Phase 5: Student Replay Purchase & Playback (Window 2)

1. Switch to Student Window 2 (`/student-dashboard.html`).
2. Refresh the page:
   - Under "Recorded Replays & Lessons", the newly published replay is listed with a **Buy Replay (₦1,500)** button.
3. Purchase Replay:
   - Click **Buy Replay (₦1,500)**.
   - On the Paystack test checkout dialog:
     - Select **Card**.
     - Enter Paystack test card number: `4084 0840 0840 0840`, exp: `12/30`, CVV: `408`.
     - Click **Pay NGN 1,500**.
     - Select **Success** on the test authentication screen.
4. Access Verification:
   - Paystack redirects to `/checkout-callback.html`.
   - Verification succeeds and redirects to `/replay.html?recordingId=...`.
5. Playback & Forensic Watermark Inspection:
   - Click Play on the Mux video player.
   - Confirm the dynamic watermark displaying `ada.obi@rimostage.com` floats across the player viewport.
   - Verify synced live chat and attached handouts appear in the sidebar tabs.

---

## Phase 6: Host Analytics & Revenue Check (Window 1)

1. Return to Host Dashboard (`/host-dashboard.html`).
2. Verify the **Analytics & Revenue Overview**:
   - Total Revenue reflects the new `₦1,500` transaction.
   - Paid Orders counter increments.
   - Class Attendees counter records the live attendance.
   - Replay & Lesson Views counter increments.
   - Revenue Over Time chart updates with the new sale data point.
   - The transaction row appears in the Recent Sales table with reference and status `SUCCESS`.

**Pilot class verification complete!**
