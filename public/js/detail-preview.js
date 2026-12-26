import { getSampleItemById } from './preview-data.js?v=20261219g';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtNgn(kobo) {
  const n = Math.round((parseInt(kobo, 10) || 0) / 100);
  return n <= 0 ? '₦0' : `₦${n.toLocaleString('en-NG')}`;
}

function badgeColors(kind) {
  if (kind === 'PDF') return 'background:rgba(239,68,68,0.14);color:#ef4444;';
  if (kind === 'VIDEO') return 'background:rgba(37,99,235,0.14);color:#2563eb;';
  if (kind === 'LIVE') return 'background:rgba(5,150,105,0.14);color:#059669;';
  return 'background:rgba(217,119,6,0.14);color:#d97706;';
}

export function renderEditorialPreview(rootEl, defaultType = 'course') {
  if (!rootEl) return;
  const params = new URLSearchParams(window.location.search);
  const item = getSampleItemById(params.get('id'), defaultType);
  const priceKobo = parseInt(item.price_kobo ?? 0, 10) || 0;
  const origKobo = parseInt(item.original_price_kobo ?? 0, 10) || 0;
  const ctaText = item.type === 'meet' ? (priceKobo > 0 ? 'Get Ticket' : 'Join Live Stage') : 'View payment plan';
  const buyText = priceKobo > 0 ? 'Buy access' : 'Enroll for Free';

  document.title = `${item.title} — Rimostage`;

  rootEl.innerHTML = `
    <div class="rimo-detail-shell">
      <nav class="rimo-breadcrumb" aria-label="Breadcrumb">
        <a href="marketplace.html">Marketplace</a>
        <span>/</span>
        <span>${esc(item.instructor)}</span>
      </nav>

      <section class="rimo-detail-hero">
        <div class="rimo-detail-cover">
          <img src="${esc(item.image)}" alt="${esc(item.title)}">
        </div>

        <div>
          <span class="rimo-pill-tag">${esc(item.badgeLabel || item.type.toUpperCase())}</span>
          <h1 class="rimo-detail-title">${esc(item.title)}</h1>

          <div class="rimo-detail-creator">
            <span class="rimo-detail-avatar" style="background:${item.avatarColor || '#0f2b5c'};">${esc(item.initials || 'R')}</span>
            <span>${esc(item.instructor)}</span>
          </div>

          <div class="rimo-detail-meta-list">
            <div class="rimo-detail-meta-row">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 18V6"/></svg>
              <strong style="color:var(--rs-text);">${fmtNgn(priceKobo)}</strong>
            </div>
            ${item.scheduleText ? `
              <div class="rimo-detail-meta-row">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                <span>${esc(item.scheduleText)}</span>
              </div>
            ` : ''}
            ${item.venue ? `
              <div class="rimo-detail-meta-row">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                <span>${esc(item.venue)}</span>
              </div>
            ` : ''}
            <div class="rimo-detail-meta-row">
              <span style="color:#f59e0b;font-size:1rem;line-height:1;">&#9733;&#9733;&#9733;&#9733;&#9733;</span>
              <strong style="color:var(--rs-text);">${(item.rating || 4.9).toFixed(1)}</strong>
              <span>(${item.reviewCount || 24})</span>
            </div>
          </div>

          <div class="rimo-detail-actions">
            <a href="#payment-plans-section" class="rimo-cta-pill" id="detail-hero-cta">${ctaText}</a>
            <button type="button" class="rimo-share-circle-btn" id="detail-share-btn" title="Copy Share Link" aria-label="Copy Share Link">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
            </button>
            ${item.type === 'meet' ? `<a href="room.html" class="btn btn-secondary btn-sm" style="border-radius:999px;padding:0.75rem 1.25rem;">Preview Live Room</a>` : ''}
          </div>
          <div id="detail-share-toast" style="display:none;margin-top:0.65rem;font-size:0.82rem;font-weight:700;color:#059669;">Link copied to clipboard!</div>
        </div>
      </section>

      <section class="rimo-detail-section">
        <span class="rimo-pill-tag" style="margin-bottom:0.9rem;">Description</span>
        <h2 style="font-size:1.1rem;font-weight:800;color:var(--rs-text);margin:0 0 0.75rem 0;">${esc(item.subtitle || item.title)}</h2>
        <div style="max-width:740px;color:var(--rs-text-muted);font-size:0.95rem;line-height:1.7;">
          ${(item.longDescription || [item.description]).map(p => `<p style="margin:0 0 0.85rem 0;">${esc(p)}</p>`).join('')}
        </div>
      </section>

      <section class="rimo-detail-section" id="payment-plans-section">
        <div style="display:flex;align-items:center;gap:0.65rem;margin-bottom:1.15rem;">
          <span class="rimo-pill-tag">Payment plans</span>
          <span style="padding:0.28rem 0.75rem;border:1px solid var(--rs-border);border-radius:999px;font-size:0.78rem;font-weight:700;color:var(--rs-text);">NGN</span>
        </div>
        <div class="rimo-plan-card">
          <div style="font-weight:800;font-size:0.98rem;color:var(--rs-text);margin-bottom:0.5rem;">${esc(item.title)}</div>
          <div style="display:flex;align-items:baseline;gap:0.45rem;margin-bottom:0.25rem;">
            <span style="font-size:1.85rem;font-weight:900;color:var(--rs-text);letter-spacing:-0.02em;">${fmtNgn(priceKobo)}</span>
            <span style="font-size:0.82rem;color:var(--rs-text-muted);font-weight:600;">one-time</span>
          </div>
          ${origKobo > priceKobo ? `
            <div style="display:flex;align-items:center;gap:0.5rem;margin-bottom:1rem;">
              <span style="font-size:0.84rem;color:#ef4444;text-decoration:line-through;font-weight:600;">${fmtNgn(origKobo)}</span>
              ${item.discountLabel ? `<span class="rimo-save-pill">${esc(item.discountLabel)}</span>` : ''}
            </div>
          ` : '<div style="margin-bottom:1rem;"></div>'}
          <button type="button" class="rimo-cta-pill" id="detail-buy-btn" style="width:100%;">${buyText}</button>
          <div id="detail-buy-feedback" style="display:none;margin-top:0.75rem;padding:0.65rem 0.8rem;border-radius:10px;background:rgba(5,150,105,0.12);color:#059669;font-size:0.82rem;font-weight:700;text-align:center;">
            Preview Mode: Checkout simulated! Access unlocked in your library.
          </div>
        </div>
      </section>

      <section class="rimo-detail-section">
        <span class="rimo-pill-tag" style="margin-bottom:1rem;">${item.type === 'course' ? 'Course curriculum' : 'Included access'}</span>
        <div>
          ${(item.curriculum || []).map(row => `
            <div class="rimo-item-row">
              <span class="rimo-item-badge" style="${badgeColors(row.kind)}">${esc(row.kind)}</span>
              <div style="flex:1;min-width:0;">
                <div style="font-weight:700;font-size:0.93rem;color:var(--rs-text);">${esc(row.title)}</div>
                <div style="font-size:0.78rem;color:var(--rs-text-muted);margin-top:0.15rem;">${esc(row.meta)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      </section>

      <section class="rimo-detail-section">
        <h3 style="font-size:1.08rem;font-weight:800;color:var(--rs-text);margin:0 0 1rem 0;">About the instructor</h3>
        <div class="rimo-creator-box">
          <div style="display:flex;align-items:center;gap:1rem;padding-bottom:1rem;margin-bottom:1rem;border-bottom:1px solid var(--rs-border);">
            <span class="rimo-detail-avatar" style="width:52px;height:52px;font-size:1.05rem;background:${item.avatarColor || '#0f2b5c'};">${esc(item.initials || 'R')}</span>
            <div>
              <div style="font-weight:800;font-size:1rem;color:var(--rs-text);">${esc(item.instructor)}</div>
              <div style="font-size:0.82rem;color:var(--rs-text-muted);margin-top:0.15rem;">${esc(item.instructorBio || 'Verified Rimostage Host')}</div>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:0.35rem;font-size:0.82rem;color:var(--rs-text-muted);">
            <div>Location: <strong style="color:var(--rs-text);">${esc(item.location || 'Nigeria')}</strong></div>
            <div>Joined since ${esc(item.joinedYear || '2025')}</div>
          </div>
        </div>
      </section>

      <footer class="rimo-powered-footer">
        <span>Powered by</span>
        <img src="r.png" alt="R" style="height:18px;width:auto;">
        <strong style="color:var(--rs-text);">Rimostage</strong>
      </footer>
    </div>
  `;

  document.getElementById('detail-share-btn')?.addEventListener('click', () => {
    try { navigator.clipboard.writeText(window.location.href); } catch {}
    const toast = document.getElementById('detail-share-toast');
    if (toast) {
      toast.style.display = 'block';
      setTimeout(() => { toast.style.display = 'none'; }, 2500);
    }
  });

  document.getElementById('detail-buy-btn')?.addEventListener('click', () => {
    const fb = document.getElementById('detail-buy-feedback');
    if (fb) fb.style.display = 'block';
  });
}
