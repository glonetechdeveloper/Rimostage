/**
 * Rimostage Demo Data Seeding Script (Phase 5-6)
 * Usage: node scripts/seed.js
 * Provisions a demo host, sample students, courses, sessions, sample replays, payments & access grants.
 */
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config();

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey || supabaseUrl.includes('placeholder')) {
  console.log('Notice: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not configured. Seed script running in dry-run demo mode.');
  process.exit(0);
}

const supabase = createClient(supabaseUrl, supabaseKey);

async function seed() {
  console.log('--- Starting Rimostage Demo Data Seed ---');

  // 1. Create or verify Host User
  const hostEmail = 'instructor@rimostage.com';
  const { data: hostAuth, error: hostAuthErr } = await supabase.auth.admin.createUser({
    email: hostEmail,
    password: 'Password123!',
    email_confirm: true,
    user_metadata: { full_name: 'Dr. Chidi Okonkwo', role: 'host' }
  }).catch(() => ({ data: null, error: null }));

  let hostId = hostAuth?.user?.id;
  if (!hostId) {
    const { data: existingHost } = await supabase.from('profiles').select('id').eq('email', hostEmail).maybeSingle();
    hostId = existingHost?.id;
  }

  if (hostId) {
    await supabase.from('profiles').upsert({
      id: hostId,
      email: hostEmail,
      full_name: 'Dr. Chidi Okonkwo',
      role: 'host'
    });
    console.log(`[Host] Seeded: ${hostEmail} (${hostId})`);
  }

  // 2. Create or verify Students
  const studentEmails = [
    { email: 'ada.obi@rimostage.com', name: 'Ada Obi' },
    { email: 'tunde.bakare@rimostage.com', name: 'Tunde Bakare' },
    { email: 'zainab.ali@rimostage.com', name: 'Zainab Ali' }
  ];

  const studentIds = [];
  for (const s of studentEmails) {
    const { data: sAuth } = await supabase.auth.admin.createUser({
      email: s.email,
      password: 'Password123!',
      email_confirm: true,
      user_metadata: { full_name: s.name, role: 'student' }
    }).catch(() => ({ data: null }));

    let sId = sAuth?.user?.id;
    if (!sId) {
      const { data: existing } = await supabase.from('profiles').select('id').eq('email', s.email).maybeSingle();
      sId = existing?.id;
    }

    if (sId) {
      await supabase.from('profiles').upsert({
        id: sId,
        email: s.email,
        full_name: s.name,
        role: 'student',
        reminder_emails_enabled: true
      });
      studentIds.push({ id: sId, email: s.email, name: s.name });
      console.log(`[Student] Seeded: ${s.email} (${sId})`);
    }
  }

  if (!hostId) {
    console.log('Could not find or create host ID. Ensure service role key has admin permissions.');
    return;
  }

  // 3. Seed Courses
  const { data: course, error: cErr } = await supabase.from('courses').upsert({
    host_id: hostId,
    title: 'Cloud Architecture & WebRTC Media Masterclass',
    description: 'Learn modern WebRTC live stage compositing, adaptive HLS video pipelines, and scalable microservices.',
    price: 15000.00,
    price_kobo: 1500000
  }, { onConflict: 'title' }).select().maybeSingle();

  if (cErr) console.warn('Course creation warning:', cErr.message);
  const courseId = course?.id;

  if (courseId) {
    console.log(`[Course] Seeded course: "${course.title}" (${courseId})`);

    // 4. Seed Live Sessions
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const { data: session1 } = await supabase.from('sessions').upsert({
      course_id: courseId,
      title: 'Session 1: Live Compositor & Stage Graphics Architecture',
      scheduled_at: tomorrow,
      price: 5000.00,
      price_kobo: 500000,
      livekit_room_name: `rimo-demo-${courseId.slice(0, 8)}-1`,
      record_enabled: true,
      status: 'scheduled'
    }).select().maybeSingle();

    const { data: session2 } = await supabase.from('sessions').upsert({
      course_id: courseId,
      title: 'Session 2: Adaptive Mux Video Encoding & Signed Tokens',
      scheduled_at: nextWeek,
      price: 5000.00,
      price_kobo: 500000,
      livekit_room_name: `rimo-demo-${courseId.slice(0, 8)}-2`,
      record_enabled: true,
      status: 'scheduled'
    }).select().maybeSingle();

    console.log('[Sessions] Seeded 2 scheduled live classes');

    // 5. Seed Recorded Replay
    if (session1?.id) {
      await supabase.from('recordings').upsert({
        session_id: session1.id,
        title: 'Masterclass Part 1: Interactive Stage Replay',
        status: 'ready',
        is_published: true,
        price: 3500.00,
        price_kobo: 350000,
        duration_seconds: 3720,
        view_count: 24,
        mux_playback_id: 'mock-playback-token-demo'
      });
      console.log('[Replays] Seeded 1 published class replay');
    }

    // 6. Seed Course Video Lesson
    await supabase.from('course_videos').upsert({
      course_id: courseId,
      title: 'Foundations: Real-Time Audio/Video Pipelines',
      description: 'An overview of SFU topologies and low-bandwidth WebRTC constraints.',
      lesson_number: 1,
      position: 1,
      status: 'ready',
      is_published: true,
      price: 0.00,
      price_kobo: 0,
      duration_seconds: 1420,
      view_count: 58,
      mux_playback_id: 'mock-lesson-video-demo'
    });
    console.log('[Videos] Seeded 1 course lesson video');

    // 7. Seed Enrollments, Payments & Access Grants for Students
    for (const student of studentIds) {
      // Enroll in course
      await supabase.from('enrollments').upsert({
        student_id: student.id,
        course_id: courseId
      }, { onConflict: 'student_id, course_id' });

      // Grant course access
      await supabase.from('access_grants').upsert({
        user_id: student.id,
        item_type: 'course',
        item_id: courseId,
        source: 'purchase',
        is_revoked: false
      }, { onConflict: 'user_id, item_type, item_id' });

      // Record mock successful payment
      await supabase.from('payments').upsert({
        user_id: student.id,
        course_id: courseId,
        item_type: 'course',
        item_id: courseId,
        amount: 15000.00,
        amount_kobo: 1500000,
        status: 'success',
        reference: `RIMO-SEED-${student.id.slice(0, 6)}-${Date.now().toString(36)}`,
        channel: 'card',
        customer_email: student.email,
        paid_at: new Date().toISOString(),
        metadata: { itemTitle: 'Cloud Architecture & WebRTC Media Masterclass' }
      });
    }
    console.log(`[Grants] Provisioned course enrollments & grants for ${studentIds.length} students`);
  }

  // 8. Seed Cohort / Inner Circle
  if (hostId) {
    const sampleCohortId = 'seed-cohort-founders-circle';
    await supabase.from('cohorts').upsert({
      id: sampleCohortId,
      host_id: hostId,
      host_name: 'Dr. Chidi Okonkwo',
      title: 'High-Scale Engineering Inner Circle',
      description: 'Exclusive 8-week recurring mastermind on distributed media streaming, WebRTC architecture, and scalable Node systems.',
      category: 'inner_circle',
      cadence: 'monthly',
      duration_weeks: 8,
      price: 25000,
      price_kobo: 2500000,
      max_members: 25,
      waitlist_enabled: true,
      livekit_room_name: `cohort-${sampleCohortId}`,
      is_active: true
    }, { onConflict: 'id' });

    // Seed cohort members & waitlist
    if (studentIds.length > 0) {
      await supabase.from('cohort_members').upsert([
        {
          cohort_id: sampleCohortId,
          user_id: studentIds[0].id,
          user_email: studentIds[0].email,
          user_name: studentIds[0].name,
          role: 'member',
          status: 'active',
          amount_paid_kobo: 2500000
        },
        ...(studentIds.length > 1 ? [{
          cohort_id: sampleCohortId,
          user_id: studentIds[1].id,
          user_email: studentIds[1].email,
          user_name: studentIds[1].name,
          role: 'waitlist',
          status: 'waitlist',
          amount_paid_kobo: 0
        }] : [])
      ], { onConflict: 'cohort_id, user_id' });

      // Seed announcement
      await supabase.from('cohort_announcements').upsert({
        cohort_id: sampleCohortId,
        author_id: hostId,
        title: 'Welcome to Week 1 & Live Stage Schedule',
        content: 'Welcome everyone! Our first live composite stage session begins this Saturday at 10:00 AM WAT. Please review the architecture prep notes.'
      });
      console.log(`[Cohorts] Seeded sample recurring program: High-Scale Engineering Inner Circle`);
    }
  }

  console.log('--- Demo Data Seeding Completed Successfully ---');
}

seed().catch(err => {
  console.error('Seed error:', err);
  process.exit(1);
});
