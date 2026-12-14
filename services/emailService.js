import { PORT } from '../config/env.js';
import { supabase } from '../config/supabase.js';
import { escapeHtmlAttr } from '../utils/validators.js';

/**
 * Email Delivery & Idempotent Reminder System (Phase 5-6)
 */
export async function sendEmail({ to, subject, html, text, templateName, referenceId }) {
  if (!to) return { skipped: true, reason: 'No recipient' };

  // 1. Check idempotency in email_logs
  if (supabase && templateName && referenceId) {
    try {
      const { data: existing } = await supabase
        .from('email_logs')
        .select('id')
        .eq('recipient_email', to)
        .eq('template_name', templateName)
        .eq('reference_id', referenceId)
        .maybeSingle();

      if (existing) {
        console.log(`[Email] Skipped duplicate: ${templateName} to ${to} (ref: ${referenceId})`);
        return { skipped: true, reason: 'Already sent' };
      }
    } catch (e) {
      console.warn('Idempotency check warning:', e.message);
    }
  }

  const resendApiKey = process.env.RESEND_API_KEY || '';
  const brevoApiKey = process.env.BREVO_API_KEY || '';
  const fromEmail = process.env.EMAIL_FROM || 'Rimostage <notifications@rimostage.com>';
  let sent = false;
  let errorMsg = null;

  try {
    if (resendApiKey && !resendApiKey.includes('placeholder')) {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [to],
          subject,
          html,
          text: text || html.replace(/<[^>]*>?/gm, '')
        })
      });
      if (resp.ok) sent = true;
      else errorMsg = await resp.text();
    } else if (brevoApiKey && !brevoApiKey.includes('placeholder')) {
      const cleanFrom = fromEmail.includes('<') ? fromEmail.replace(/.*<(.+)>/, '$1') : fromEmail;
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoApiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sender: { email: cleanFrom, name: 'Rimostage' },
          to: [{ email: to }],
          subject,
          htmlContent: html
        })
      });
      if (resp.ok) sent = true;
      else errorMsg = await resp.text();
    } else {
      // Dev mode: simulated delivery
      console.log(`[Email Service (Dev Mode)] Delivered to ${to} | Subject: "${subject}" | Template: ${templateName || 'general'}`);
      sent = true;
    }
  } catch (err) {
    errorMsg = err.message;
    console.error(`[Email Service Error]`, err);
  }

  // Record delivery in email_logs
  if (supabase && templateName && referenceId) {
    try {
      await supabase.from('email_logs').insert({
        recipient_email: to,
        template_name: templateName,
        reference_id: referenceId,
        status: sent ? 'sent' : 'failed',
        error_message: errorMsg
      });
    } catch (e) {
      console.warn('Failed to insert email_logs:', e.message);
    }
  }

  return { sent, error: errorMsg };
}

export async function sendEmailWithRetry(opts, maxRetries = 2) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await sendEmail(opts);
      if (res && !res.error) return res;
    } catch (e) {
      if (attempt === maxRetries) throw e;
    }
    await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
  }
}

export function generateWelcomeEmailHtml(name) {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 2rem; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <h2 style="color: #0f2b5c; margin-top: 0;">Welcome to Rimostage</h2>
      <p style="color: #334155; font-size: 15px; line-height: 1.6;">Hello ${name || 'there'},</p>
      <p style="color: #334155; font-size: 15px; line-height: 1.6;">Your Rimostage account is ready. Experience live stage classes with real-time screen and camera compositing, crystal-clear replays, and video lessons tailored for fast, reliable delivery.</p>
      <div style="margin: 2rem 0;">
        <a href="http://localhost:${PORT}/login.html" style="background: #0f2b5c; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 20px; font-weight: 600; display: inline-block;">Go to Your Dashboard</a>
      </div>
      <p style="color: #64748b; font-size: 13px; border-top: 1px solid #e2e8f0; padding-top: 1rem;">Rimostage — Interactive Live Stage & Course Learning Platform</p>
    </div>
  `;
}

export function generateReceiptEmailHtml(p) {
  const itemTitle = p.metadata?.itemTitle || p.item_type || 'Digital Content';
  const amountNGN = (p.amount_kobo ? (p.amount_kobo / 100) : (p.amount || 0)).toLocaleString();
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 2rem; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <h2 style="color: #0f2b5c; margin-top: 0;">Payment Receipt</h2>
      <p style="color: #334155; font-size: 15px; line-height: 1.6;">Thank you for your purchase on Rimostage. Your access has been confirmed.</p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 1.25rem; margin: 1.5rem 0;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Item:</td>
            <td style="padding: 6px 0; text-align: right; font-weight: 600; color: #0f2b5c;">${itemTitle}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Reference:</td>
            <td style="padding: 6px 0; text-align: right; font-family: monospace; color: #334155;">${p.reference}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Date:</td>
            <td style="padding: 6px 0; text-align: right; color: #334155;">${new Date().toLocaleDateString()}</td>
          </tr>
          <tr style="border-top: 1px solid #cbd5e1;">
            <td style="padding: 10px 0 0 0; font-weight: 700; color: #0f2b5c;">Amount Paid:</td>
            <td style="padding: 10px 0 0 0; text-align: right; font-size: 16px; font-weight: 800; color: #0f2b5c;">₦${amountNGN}</td>
          </tr>
        </table>
      </div>
      <p style="color: #334155; font-size: 14px;">You can view and access your purchased items in your Student Library at any time.</p>
      <p style="color: #64748b; font-size: 13px; border-top: 1px solid #e2e8f0; padding-top: 1rem;">Rimostage Transactions</p>
    </div>
  `;
}

export function generateReminderEmailHtml(sessionTitle, timeRemaining, scheduledTime, courseTitle) {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 2rem; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <h2 style="color: #0f2b5c; margin-top: 0;">Class Reminder: ${timeRemaining} to Go</h2>
      <p style="color: #334155; font-size: 15px; line-height: 1.6;">Your upcoming live session is starting soon.</p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 1.25rem; margin: 1.5rem 0;">
        <h3 style="color: #0f2b5c; margin: 0 0 0.5rem 0;">${sessionTitle}</h3>
        <p style="color: #64748b; font-size: 14px; margin: 0 0 0.5rem 0;">Course: ${courseTitle || 'Live Course'}</p>
        <p style="color: #334155; font-size: 14px; font-weight: 600; margin: 0;">Scheduled for: ${scheduledTime}</p>
      </div>
      <div style="margin: 1.5rem 0;">
        <a href="http://localhost:${PORT}/student-dashboard.html" style="background: #0f2b5c; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 20px; font-weight: 600; display: inline-block;">Open Student Dashboard</a>
      </div>
      <p style="color: #64748b; font-size: 12px; border-top: 1px solid #e2e8f0; padding-top: 1rem;">To turn off session reminders, visit Settings in your Student Dashboard.</p>
    </div>
  `;
}

export function generateReplayReadyEmailHtml(sessionTitle, courseTitle) {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 2rem; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <h2 style="color: #0f2b5c; margin-top: 0;">Replay Ready: ${sessionTitle}</h2>
      <p style="color: #334155; font-size: 15px; line-height: 1.6;">The recording for your class in <strong>${courseTitle || 'your course'}</strong> has been processed and is now available for on-demand playback.</p>
      <div style="margin: 1.5rem 0;">
        <a href="http://localhost:${PORT}/student-dashboard.html" style="background: #0f2b5c; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 20px; font-weight: 600; display: inline-block;">Watch Replay Now</a>
      </div>
      <p style="color: #64748b; font-size: 13px; border-top: 1px solid #e2e8f0; padding-top: 1rem;">Rimostage On-Demand Playback</p>
    </div>
  `;
}

export function buildTicketEmailHtml({ ticket, event, ticketUrl, joinUrl }) {
  const startStr = event?.starts_at ? new Date(event.starts_at).toUTCString() : 'Scheduled';
  const venueBlock = (event?.venue_name || event?.venue_address)
    ? `<p style="margin:6px 0;"><strong>Venue:</strong> ${escapeHtmlAttr([event.venue_name, event.venue_address].filter(Boolean).join(' - '))}</p>`
    : '';
  const joinBlock = joinUrl
    ? `<p style="margin:14px 0;"><a href="${escapeHtmlAttr(joinUrl)}" style="display:inline-block;background:#0f2b5c;color:#ffffff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold;">Join Online Event</a></p>`
    : '';

  return `
    <div style="font-family:Nunito,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:14px;background:#ffffff;color:#050d21;">
      <h2 style="margin:0 0 8px 0;color:#0f2b5c;">Your Rimostage Ticket</h2>
      <p style="margin:0 0 14px 0;color:#475569;">Hi ${escapeHtmlAttr(ticket.buyer_name || 'Guest')}, your ticket for <strong>${escapeHtmlAttr(ticket.item_title)}</strong> is confirmed.</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px;margin-bottom:14px;">
        <p style="margin:4px 0;"><strong>Ticket Code:</strong> ${escapeHtmlAttr(ticket.ticket_code)}</p>
        <p style="margin:4px 0;"><strong>Tier:</strong> ${escapeHtmlAttr(ticket.tier_name || 'General')}</p>
        <p style="margin:4px 0;"><strong>Date:</strong> ${escapeHtmlAttr(startStr)}</p>
        ${venueBlock}
      </div>
      <p style="margin:12px 0;"><a href="${escapeHtmlAttr(ticketUrl)}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold;">View Ticket &amp; QR Code</a></p>
      ${joinBlock}
      <p style="font-size:12px;color:#64748b;margin-top:18px;">Present your QR code at check-in or use your private online join link.</p>
    </div>
  `;
}
