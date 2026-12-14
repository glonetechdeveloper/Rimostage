import { supabase } from '../config/supabase.js';
import { escapeHtmlAttr } from '../utils/validators.js';
import { sendEmail, generateReminderEmailHtml } from './emailService.js';

export async function dispatchSessionReminders(session, templateName, timeLabel) {
  try {
    const { data: enrollments } = await supabase
      .from('enrollments')
      .select('student_id, profiles:student_id(email, full_name, reminder_emails_enabled)')
      .eq('course_id', session.course_id);

    const recipients = (enrollments || [])
      .map(e => e.profiles)
      .filter(p => p && p.email && p.reminder_emails_enabled !== false);

    for (const recipient of recipients) {
      await sendEmail({
        to: recipient.email,
        subject: `Class in ${timeLabel}: ${session.title}`,
        templateName,
        referenceId: `${session.id}_${templateName}`,
        html: generateReminderEmailHtml(
          session.title,
          timeLabel,
          new Date(session.scheduled_at).toLocaleString(),
          session.courses?.title
        )
      });
    }
  } catch (err) {
    console.error(`Error dispatching reminder ${templateName} for session ${session.id}:`, err);
  }
}

/**
 * Automated Idempotent Course Session Reminder Dispatcher
 */
export async function checkUpcomingClassReminders() {
  if (!supabase) return;
  try {
    const now = new Date();
    const start24h = new Date(now.getTime() + 23.5 * 60 * 60 * 1000).toISOString();
    const end24h = new Date(now.getTime() + 24.5 * 60 * 60 * 1000).toISOString();

    const start1h = new Date(now.getTime() + 45 * 60 * 1000).toISOString();
    const end1h = new Date(now.getTime() + 75 * 60 * 1000).toISOString();

    const { data: sessions24h } = await supabase
      .from('sessions')
      .select('id, title, scheduled_at, course_id, courses(id, title)')
      .gte('scheduled_at', start24h)
      .lte('scheduled_at', end24h);

    const { data: sessions1h } = await supabase
      .from('sessions')
      .select('id, title, scheduled_at, course_id, courses(id, title)')
      .gte('scheduled_at', start1h)
      .lte('scheduled_at', end1h);

    for (const session of (sessions24h || [])) {
      await dispatchSessionReminders(session, 'reminder_24h', '24 hours');
    }
    for (const session of (sessions1h || [])) {
      await dispatchSessionReminders(session, 'reminder_1h', '1 hour');
    }
  } catch (err) {
    console.error('Error in reminder scheduler:', err);
  }
}

/**
 * Idempotent 24h & 1h Event Reminders
 */
export async function runScheduledEventReminders() {
  if (!supabase) return { processed: 0 };
  let sent = 0;
  try {
    const now = Date.now();
    const in25h = new Date(now + 25 * 3600000).toISOString();
    const { data: events } = await supabase.from('events').select('*').gte('starts_at', new Date(now).toISOString()).lte('starts_at', in25h);
    for (const ev of (events || [])) {
      const diffHours = (new Date(ev.starts_at).getTime() - now) / 3600000;
      const reminderType = diffHours <= 1.5 ? '1h' : (diffHours <= 24.5 ? '24h' : null);
      if (!reminderType) continue;
      const { data: tickets } = await supabase.from('tickets').select('buyer_email, buyer_name').eq('event_id', ev.id).eq('status', 'valid');
      for (const t of (tickets || [])) {
        if (!t.buyer_email) continue;
        const { data: already } = await supabase
          .from('email_reminders')
          .select('id')
          .eq('event_id', ev.id)
          .eq('recipient_email', t.buyer_email)
          .eq('reminder_type', reminderType)
          .maybeSingle();
        if (already) continue;
        await sendEmail({
          to: t.buyer_email,
          subject: `Reminder (${reminderType}): ${ev.title}`,
          templateName: `reminder_${reminderType}`,
          referenceId: `${ev.id}_${t.buyer_email}`,
          html: `<p>Hi ${escapeHtmlAttr(t.buyer_name || 'Attendee')},</p><p><strong>${escapeHtmlAttr(ev.title)}</strong> starts in about ${reminderType}.</p>`
        }).catch(() => {});
        await supabase.from('email_reminders').insert({ event_id: ev.id, recipient_email: t.buyer_email, reminder_type: reminderType }).catch(() => {});
        sent++;
      }
    }
  } catch (_) {}
  return { sent };
}

export function startReminderSchedulers() {
  setTimeout(checkUpcomingClassReminders, 15000);
  setInterval(checkUpcomingClassReminders, 15 * 60 * 1000);
  setInterval(() => { runScheduledEventReminders().catch(() => {}); }, 15 * 60 * 1000);
}
