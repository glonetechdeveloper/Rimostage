/**
 * Public Branded Host Storefront Controller (E6)
 */
function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function initStorefront() {
  const pathSlug = window.location.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
  const slug = new URLSearchParams(window.location.search).get('slug') || pathSlug;
  const loading = document.getElementById('storefront-loading');
  const errorEl = document.getElementById('storefront-error');
  const content = document.getElementById('storefront-content');

  try {
    if (!slug) throw new Error('Missing storefront slug');
    const res = await fetch(`/api/storefront/${encodeURIComponent(slug)}`);
    const data = await res.json();
    if (!res.ok || !data.profile) throw new Error('Storefront not found');

    const p = data.profile;
    loading.style.display = 'none';
    content.style.display = 'block';

    document.getElementById('sf-name').textContent = p.display_name || slug;
    document.getElementById('sf-tagline').textContent = p.tagline || '';
    document.getElementById('sf-bio').textContent = p.bio || '';
    if (p.logo_url) document.getElementById('sf-logo').src = p.logo_url;
    if (p.banner_url) {
      document.getElementById('sf-banner').style.backgroundImage = `url('${p.banner_url}')`;
    } else if (p.accent_color) {
      document.getElementById('sf-banner').style.background = p.accent_color;
    }

    const eventsGrid = document.getElementById('sf-events-grid');
    const events = data.events || [];
    eventsGrid.innerHTML = events.length === 0
      ? '<div class="card" style="grid-column:1/-1; color:var(--text-muted);">No upcoming events scheduled yet.</div>'
      : events.map(ev => `
        <div class="card" style="display:flex; flex-direction:column; justify-content:space-between; gap:0.75rem;">
          <div>
            <span class="badge-role badge-student">${escapeHtml(ev.event_type)}</span>
            <h3 style="font-size:1.05rem; font-weight:800; color:var(--navy-dark); margin:0.45rem 0 0.25rem 0;">${escapeHtml(ev.title)}</h3>
            <div style="font-size:0.8rem; color:var(--text-secondary);">${new Date(ev.starts_at).toLocaleString()}</div>
          </div>
          <a href="/e/${escapeHtml(ev.slug || '')}" class="btn btn-primary btn-sm" style="align-self:flex-end;">View Event</a>
        </div>
      `).join('');

    const coursesGrid = document.getElementById('sf-courses-grid');
    const courses = data.courses || [];
    coursesGrid.innerHTML = courses.length === 0
      ? '<div class="card" style="grid-column:1/-1; color:var(--text-muted);">No courses published yet.</div>'
      : courses.map(c => `
        <div class="card" style="display:flex; flex-direction:column; justify-content:space-between; gap:0.75rem;">
          <div>
            <h3 style="font-size:1.05rem; font-weight:800; color:var(--navy-dark); margin:0 0 0.25rem 0;">${escapeHtml(c.title)}</h3>
            <div style="font-size:0.82rem; color:var(--text-secondary);">${escapeHtml((c.description || '').slice(0, 100))}</div>
          </div>
          <a href="/course.html?id=${encodeURIComponent(c.id)}" class="btn btn-secondary btn-sm" style="align-self:flex-end;">Open Course</a>
        </div>
      `).join('');

    document.getElementById('form-sf-subscribe')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const msgEl = document.getElementById('sf-sub-msg');
      const subRes = await fetch('/api/subscribers/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId: p.host_id,
          name: document.getElementById('sf-sub-name').value.trim(),
          email: document.getElementById('sf-sub-email').value.trim(),
          consent: document.getElementById('sf-sub-consent').checked
        })
      });
      const subData = await subRes.json();
      msgEl.style.display = 'block';
      msgEl.style.color = subRes.ok ? '#059669' : '#dc2626';
      msgEl.textContent = subData.message || subData.error;
    });

    document.getElementById('btn-sf-report')?.addEventListener('click', async () => {
      const reason = prompt('Reason for reporting this page:');
      if (!reason) return;
      await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetType: 'storefront', targetId: p.host_id, reason })
      });
      alert('Report submitted. Thank you for helping keep Rimostage safe.');
    });
  } catch {
    loading.style.display = 'none';
    errorEl.style.display = 'block';
  }
}

initStorefront();
