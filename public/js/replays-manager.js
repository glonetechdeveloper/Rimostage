/**
 * Host Replays Manager
 * Handles listing, renaming, publishing, pricing, and deleting recorded sessions
 */
import { getSupabase } from './supabase.js';

let currentHostId = null;

export async function initReplaysManager(hostId) {
  currentHostId = hostId;
  await loadReplays();
}

export async function loadReplays() {
  const container = document.getElementById('replays-list');
  if (!container) return;

  container.innerHTML = `
    <div class="skeleton-card"><div class="skeleton skeleton-title"></div><div class="skeleton skeleton-line"></div></div>
    <div class="skeleton-card"><div class="skeleton skeleton-title"></div><div class="skeleton skeleton-line"></div></div>
  `;

  try {
    const sb = await getSupabase();
    const { data: recordings, error } = await sb
      .from('recordings')
      .select('*, sessions!inner(id, title, course_id, courses!inner(id, title, host_id))')
      .eq('sessions.courses.host_id', currentHostId)
      .order('created_at', { ascending: false });

    if (error) {
      container.innerHTML = `<div class="alert alert-error" style="grid-column: 1 / -1;">Failed to load replays: ${escapeHtml(error.message)}</div>`;
      return;
    }

    if (!recordings || recordings.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polygon points="10 8 16 12 10 16 10 8"></polygon></svg>
          </div>
          <div class="empty-state-title">No session replays recorded yet</div>
          <div class="empty-state-desc">When you host a live stage class with recording enabled, the processed Mux replay will appear here with instant viewer watermarks.</div>
        </div>
      `;
      return;
    }

    container.innerHTML = recordings.map(rec => {
      const courseTitle = rec.sessions?.courses?.title || 'Course';
      const durationFormatted = formatDuration(rec.duration_seconds);
      const dateFormatted = new Date(rec.created_at).toLocaleDateString();
      const statusClass = rec.status === 'ready' ? 'badge-student' : (rec.status === 'failed' ? 'badge-danger' : 'badge-host');

      return `
        <div class="card" id="recording-card-${rec.id}">
          <div class="card-header">
            <div>
              <h4 class="card-title" id="rec-title-${rec.id}">${escapeHtml(rec.title || rec.sessions?.title || 'Live Replay')}</h4>
              <div style="font-size: 0.8rem; color: var(--accent-secondary); margin-top: 0.2rem;">
                ${escapeHtml(courseTitle)}
              </div>
            </div>
            <span class="badge-role ${statusClass}">
              ${rec.status ? rec.status.toUpperCase() : 'PROCESSING'}
            </span>
          </div>

          <div class="card-body">
            <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 0.4rem;">
              <strong>Duration:</strong> ${durationFormatted} • <strong>Date:</strong> ${dateFormatted}
            </div>
            ${rec.error_message ? `<div style="font-size: 0.75rem; color: var(--accent-danger); margin-bottom: 0.4rem;">Error: ${escapeHtml(rec.error_message)}</div>` : ''}

            <!-- Price & Publish controls -->
            <div style="display: flex; gap: 0.75rem; align-items: center; margin-top: 0.75rem; padding-top: 0.75rem; border-top: 1px solid var(--border-color);">
              <div style="flex: 1;">
                <label style="font-size: 0.75rem; color: var(--text-muted); display: block;">Price (NGN)</label>
                <input type="number" class="form-control rec-price-input" data-id="${rec.id}" value="${rec.price || 0}" min="0" step="100" style="font-size: 0.8rem; padding: 0.3rem 0.5rem;">
              </div>
              <div>
                <label class="form-switch" style="font-size: 0.8rem; margin-top: 1rem;">
                  <input type="checkbox" class="rec-publish-toggle" data-id="${rec.id}" ${rec.is_published ? 'checked' : ''}>
                  <span>Publish</span>
                </label>
              </div>
            </div>
          </div>

          <div class="card-footer" style="gap: 0.5rem;">
            <button class="btn btn-secondary btn-sm btn-rename-rec" data-id="${rec.id}" title="Rename replay">Rename</button>
            <button class="btn btn-secondary btn-sm btn-delete-rec" data-id="${rec.id}" title="Delete replay" style="color: var(--accent-danger);">Delete</button>
            ${rec.status === 'ready'
              ? `<a href="/replay.html?recordingId=${rec.id}" class="btn btn-primary btn-sm" style="flex: 1; text-align: center;">Watch Replay</a>`
              : `<button class="btn btn-secondary btn-sm" disabled style="flex: 1;">Processing...</button>`
            }
          </div>
        </div>
      `;
    }).join('');

    bindReplayEvents();
  } catch (err) {
    console.error('Error loading replays:', err);
    container.innerHTML = `<div class="alert alert-error">${err.message}</div>`;
  }
}

function bindReplayEvents() {
  const sbPromise = getSupabase();

  // Price change
  document.querySelectorAll('.rec-price-input').forEach(input => {
    input.addEventListener('change', async () => {
      const id = input.getAttribute('data-id');
      const price = parseFloat(input.value) || 0;
      const sb = await sbPromise;
      await sb.from('recordings').update({
        price,
        price_kobo: Math.round(price * 100)
      }).eq('id', id);
    });
  });

  // Publish toggle
  document.querySelectorAll('.rec-publish-toggle').forEach(toggle => {
    toggle.addEventListener('change', async () => {
      const id = toggle.getAttribute('data-id');
      const is_published = toggle.checked;
      const sb = await sbPromise;
      await sb.from('recordings').update({ is_published }).eq('id', id);
    });
  });

  // Rename replay
  document.querySelectorAll('.btn-rename-rec').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const titleEl = document.getElementById(`rec-title-${id}`);
      const newTitle = prompt('Enter new title for this replay:', titleEl?.textContent);
      if (newTitle && newTitle.trim()) {
        const sb = await sbPromise;
        const { error } = await sb.from('recordings').update({ title: newTitle.trim() }).eq('id', id);
        if (!error) {
          titleEl.textContent = newTitle.trim();
        } else {
          alert('Failed to rename replay: ' + error.message);
        }
      }
    });
  });

  // Delete replay
  document.querySelectorAll('.btn-delete-rec').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      if (confirm('Are you sure you want to delete this replay? This action cannot be undone.')) {
        const sb = await sbPromise;
        const { error } = await sb.from('recordings').delete().eq('id', id);
        if (!error) {
          document.getElementById(`recording-card-${id}`)?.remove();
        } else {
          alert('Failed to delete replay: ' + error.message);
        }
      }
    });
  });
}

function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return '0m';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>'"]/g, tag => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[tag] || tag));
}
