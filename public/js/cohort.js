/**
 * Rimostage Cohorts & Recurring Spaces Client Controller
 * Manages cohort details, host metrics, member rosters, next-cycle waitlists & live stages.
 */

import { getSupabase, getCurrentUser, getApiBaseUrl, apiFetch } from './supabase.js';
import { initiateCheckout, formatKoboToNGN } from './checkout.js';
import { initInactivityAutoLogout } from './inactivity.js';

let currentUser = null;
let cohortId = null;
let cohortData = null;
let isHost = false;
let isMember = false;
let isWaitlisted = false;

// Helper: Escape HTML
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function initCohortPage() {
  const urlParams = new URLSearchParams(window.location.search);
  cohortId = urlParams.get('id');

  if (!cohortId) {
    showAlert('No cohort ID provided. Redirecting to dashboard...');
    setTimeout(() => { window.location.href = '/student-dashboard.html#cohorts'; }, 1500);
    return;
  }

  currentUser = await getCurrentUser();
  updateNavUser();

  await loadCohortDetails();
  setupHostTabs();
  setupAnnouncementForm();
  setupScheduleStageForm();
}

/**
 * Update top floating nav user info
 */
function updateNavUser() {
  const navUserEl = document.getElementById('nav-user');
  if (!navUserEl) return;

  if (currentUser) {
    initInactivityAutoLogout();
    const name = currentUser.profile?.full_name || currentUser.user.email.split('@')[0];
    const role = currentUser.profile?.role || 'student';
    navUserEl.innerHTML = `
      <div class="user-badge" style="display: flex; align-items: center; gap: 0.5rem;">
        <span style="font-weight: 600; font-size: 0.85rem;">${escapeHtml(name)}</span>
        <span class="badge-role badge-${role}">${role}</span>
      </div>
    `;
  } else {
    navUserEl.innerHTML = `
      <a href="login.html" class="btn btn-secondary btn-sm">Sign In</a>
      <a href="login.html?tab=signup" class="btn btn-primary btn-sm">Get Started</a>
    `;
  }
}

async function setupCohortDiscussions() {
  const listEl = document.getElementById('cohort-discussions-list');
  const formEl = document.getElementById('form-cohort-discussion');
  if (!listEl) return;

  async function loadPosts() {
    try {
      const { res, data } = await apiFetch(`/api/discussions/cohort/${encodeURIComponent(cohortId)}`);
      const posts = (res.ok && data.posts) ? data.posts : [];
      listEl.innerHTML = posts.length === 0
        ? '<div style="font-size:0.84rem; color:var(--text-muted);">No cohort discussions yet.</div>'
        : posts.map(p => `
          <div style="background:var(--bg-input); border:1px solid var(--border-color); border-radius:10px; padding:0.75rem 0.9rem;">
            <div style="display:flex; justify-content:space-between; font-size:0.76rem; color:var(--text-muted); margin-bottom:0.2rem;">
              <strong style="color:var(--navy-dark);">${escapeHtml(p.author_name)}</strong>
              <span>${new Date(p.created_at).toLocaleString()}</span>
            </div>
            <div style="font-size:0.88rem; color:var(--text-primary);">${escapeHtml(p.content)}</div>
          </div>
        `).join('');
    } catch (_) {}
  }

  formEl?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentUser?.user?.id) {
      alert('Please sign in to post in the cohort discussion.');
      return;
    }
    const input = document.getElementById('cohort-discussion-input');
    const content = input?.value.trim();
    if (!content) return;
    await apiFetch('/api/discussions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetType: 'cohort',
        targetId: cohortId,
        userId: currentUser.user.id,
        authorName: currentUser.profile?.full_name || currentUser.user.email.split('@')[0],
        content
      })
    });
    input.value = '';
    loadPosts();
  });

  loadPosts();
}

/**
 * Load full cohort details, members, sessions, and announcements */
async function loadCohortDetails() {
  try {
    const userIdParam = currentUser ? `?userId=${encodeURIComponent(currentUser.user.id)}` : '';
    const { data } = await apiFetch(`/api/cohorts/${encodeURIComponent(cohortId)}${userIdParam}`);

    cohortData = data.cohort;
    isHost = !!data.isHost;
    isMember = !!data.isMember;
    isWaitlisted = !!data.isWaitlisted;

    renderHeroMeta();
    renderActionCard();
    setupCohortDiscussions();
    renderSessions(data.sessions || []);
    renderAnnouncements(data.announcements || []);
    renderPeers(data.members || []);

    if (isHost) {
      document.getElementById('host-management-panel').style.display = 'block';
      renderHostDashboard(data);
    }
  } catch (err) {
    console.error('Error loading cohort:', err);
    showAlert('Could not load cohort details. ' + err.message);
  }
}

/**
 * Render Hero Header metadata
 */
function renderHeroMeta() {
  document.getElementById('cohort-title').textContent = cohortData.title;
  document.getElementById('cohort-desc').textContent = cohortData.description || 'Interactive cohort program on Rimostage.';
  document.getElementById('cohort-long-desc').textContent = cohortData.description || 'No detailed syllabus provided.';

  // Customized Share Link
  const shareInput = document.getElementById('share-link-input');
  if (shareInput) {
    shareInput.value = window.location.href;
  }

  // 16:9 Media Cover Banner
  const bannerImg = document.getElementById('program-banner-img');
  const bannerFallback = document.getElementById('program-banner-fallback');
  const bannerTitle = document.getElementById('banner-fallback-title');
  if (bannerTitle) bannerTitle.textContent = cohortData.title;

  const b = cohortData.banner_url;
  if (b && (b.startsWith('http://') || b.startsWith('https://') || b.startsWith('/'))) {
    if (bannerImg) {
      bannerImg.src = b;
      bannerImg.style.display = 'block';
    }
    if (bannerFallback) bannerFallback.style.display = 'none';
  } else {
    if (bannerImg) bannerImg.style.display = 'none';
    if (bannerFallback) {
      bannerFallback.style.display = 'flex';
      const THEMES = {
        'theme-navy-mesh': 'linear-gradient(135deg, #071530 0%, #0f2b5c 55%, #163a75 100%)',
        'theme-emerald': 'linear-gradient(135deg, #022c22 0%, #065f46 55%, #047857 100%)',
        'theme-sunset': 'linear-gradient(135deg, #2e081d 0%, #831843 55%, #9d174d 100%)',
        'theme-cyber': 'linear-gradient(135deg, #0f0f2d 0%, #312e81 55%, #3730a3 100%)'
      };
      bannerFallback.style.background = THEMES[b] || THEMES['theme-navy-mesh'];
    }
  }

  // Gallery thumbnails (Selfany style)
  const galleryWrap = document.getElementById('program-gallery-thumbs');
  if (galleryWrap) {
    const rawGallery = Array.isArray(cohortData.gallery_images) ? cohortData.gallery_images : [];
    const allImgs = [b, ...rawGallery].filter(u => u && (u.startsWith('http://') || u.startsWith('https://') || u.startsWith('/')));
    const uniqueImgs = [...new Set(allImgs)];
    if (uniqueImgs.length > 0) {
      galleryWrap.style.display = 'flex';
      galleryWrap.innerHTML = uniqueImgs.map((imgUrl, idx) => `
        <img src="${escapeHtml(imgUrl)}" alt="Preview ${idx + 1}" class="selfany-gallery-thumb ${idx === 0 ? 'active' : ''}" onclick="document.getElementById('program-banner-img').src='${escapeHtml(imgUrl)}'; document.getElementById('program-banner-img').style.display='block'; document.getElementById('program-banner-fallback').style.display='none'; document.querySelectorAll('#program-gallery-thumbs .selfany-gallery-thumb').forEach(el=>el.classList.remove('active')); this.classList.add('active');">
      `).join('');
    } else {
      galleryWrap.style.display = 'none';
    }
  }

  // Format & Venue display
  const formatBadge = document.getElementById('badge-format');
  const venueEl = document.getElementById('cohort-venue-display');
  if (cohortData.event_format === 'in_person' || cohortData.event_format === 'hybrid') {
    if (formatBadge) {
      formatBadge.style.display = 'inline-block';
      formatBadge.textContent = cohortData.event_format === 'in_person' ? 'IN-PERSON EVENT' : 'HYBRID';
    }
    if (venueEl && cohortData.venue_address) {
      venueEl.style.display = 'block';
      venueEl.textContent = `Venue: ${cohortData.venue_address}`;
    }
  }

  // Badges
  const catMap = {
    cohort: 'Cohort-Based Course',
    inner_circle: 'Inner Circle / Mastermind',
    bootcamp: 'Bootcamp / Sprint',
    private_space: 'Private Space'
  };
  const catEl = document.getElementById('badge-category');
  if (catEl) catEl.textContent = catMap[cohortData.category] || 'Cohort';

  const cadenceMap = {
    monthly: 'Monthly Recurring',
    weekly: 'Weekly Recurring',
    quarterly: 'Quarterly',
    one_time: 'Fixed Duration',
    free: 'Free Community'
  };
  const cadEl = document.getElementById('badge-cadence');
  if (cadEl) cadEl.textContent = cadenceMap[cohortData.cadence] || 'Cohort Program';

  if (cohortData.is_private) {
    const privEl = document.getElementById('badge-privacy');
    if (privEl) {
      privEl.style.display = 'inline-block';
      privEl.textContent = 'Private / Passkey';
    }
  }

  // Host / Creator Profile (Selfany 2-Column Style)
  const hostName = cohortData.host_name || cohortData.profiles?.full_name || 'Instructor';
  const creatorNameEl = document.getElementById('creator-name');
  if (creatorNameEl) creatorNameEl.textContent = hostName;
  const sigNameEl = document.getElementById('signature-creator-name');
  if (sigNameEl) sigNameEl.textContent = hostName;

  const hostBio = cohortData.host_bio || cohortData.profiles?.bio || 'Helping learners grow with live interactive cohort stages and masterclasses.';
  const bioEl = document.getElementById('creator-bio');
  if (bioEl) bioEl.textContent = hostBio;

  const avatarUrl = cohortData.host_avatar_url || cohortData.profiles?.avatar_url;
  const avImg = document.getElementById('creator-avatar-img');
  const avFb = document.getElementById('creator-avatar-fallback');
  const sigImg = document.getElementById('signature-avatar-img');
  const sigFb = document.getElementById('signature-avatar-fallback');

  if (avatarUrl && (avatarUrl.startsWith('http') || avatarUrl.startsWith('/'))) {
    if (avImg) { avImg.src = avatarUrl; avImg.style.display = 'block'; }
    if (avFb) avFb.style.display = 'none';
    if (sigImg) { sigImg.src = avatarUrl; sigImg.style.display = 'block'; }
    if (sigFb) sigFb.style.display = 'none';
  } else {
    const initials = hostName.substring(0, 2).toUpperCase();
    if (avImg) avImg.style.display = 'none';
    if (avFb) { avFb.textContent = initials; avFb.style.display = 'flex'; }
    if (sigImg) sigImg.style.display = 'none';
    if (sigFb) { sigFb.textContent = initials; sigFb.style.display = 'flex'; }
  }

  // Capacity & Urgency Slots remaining
  const max = cohortData.max_members || 50;
  const enrolled = cohortData.enrolled_count || 0;
  const remaining = Math.max(0, max - enrolled);
  const urgencyEl = document.getElementById('slots-urgency-badge');
  if (urgencyEl) {
    urgencyEl.textContent = remaining > 0 ? `(Only ${remaining} slots left)` : '(Program Full)';
  }

  // Pricing
  const priceKobo = parseInt(cohortData.price_kobo, 10) || 0;
  const priceEl = document.getElementById('cohort-price');
  if (priceEl) {
    if (priceKobo <= 0) {
      priceEl.textContent = '1 = FREE';
    } else {
      const formatted = formatKoboToNGN(priceKobo);
      const suffix = cohortData.cadence === 'monthly' ? ' / mo' : cohortData.cadence === 'weekly' ? ' / wk' : '';
      priceEl.textContent = `1 = ${formatted}${suffix}`;
    }
  }

  if (isHost) {
    const hostActions = document.getElementById('host-creator-actions');
    if (hostActions) hostActions.style.display = 'block';
  }
}

/**
 * Render top action CTA card based on user state
 */
function renderActionCard() {
  const container = document.getElementById('action-buttons-container');
  const heading = document.getElementById('user-status-heading');
  const desc = document.getElementById('user-status-desc');
  container.innerHTML = '';

  const priceKobo = parseInt(cohortData.price_kobo, 10) || 0;
  const max = cohortData.max_members || 50;
  const enrolled = cohortData.enrolled_count || 0;
  const isFull = enrolled >= max;

  if (isHost) {
    heading.textContent = 'You are the Host & Facilitator';
    desc.textContent = 'You have full administration privileges to launch live stages, manage memberships, and broadcast updates.';
    container.innerHTML = `
      <button class="btn btn-primary" id="btn-quick-launch-stage">
        Launch Live Stage
      </button>
      <button class="btn btn-secondary" onclick="window.openScheduleCohortModal()">
        + Schedule Stage
      </button>
    `;
    document.getElementById('btn-quick-launch-stage')?.addEventListener('click', launchCohortLiveStage);
    return;
  }

  if (isMember) {
    heading.textContent = 'You are an Active Enrolled Member';
    desc.textContent = 'You have unrestricted access to all cohort live stages, discussion feeds, and community resources.';
    container.innerHTML = `
      <span class="badge-role badge-student" style="padding: 0.5rem 0.85rem; font-size: 0.85rem;">ACTIVE MEMBER</span>
      <button class="btn btn-primary" id="btn-join-live-stage">
        Enter Live Stage
      </button>
    `;
    document.getElementById('btn-join-live-stage')?.addEventListener('click', joinCohortLiveStage);
    return;
  }

  if (isWaitlisted) {
    heading.textContent = 'You are on the Next-Cycle Waitlist';
    desc.textContent = 'You are in queue for the next monthly batch or when an enrollment spot becomes available. The host will admit you soon.';
    container.innerHTML = `
      <span class="badge-role badge-warning" style="padding: 0.5rem 0.85rem; font-size: 0.85rem;">WAITLISTED</span>
    `;
    return;
  }

  // Not enrolled
  if (isFull) {
    heading.textContent = 'Current Cohort is Full';
    desc.textContent = `All ${max} seats for this batch have been filled. Join the waitlist to secure priority admission for the next period!`;
    if (cohortData.waitlist_enabled) {
      container.innerHTML = `
        <button class="btn btn-primary" id="btn-join-waitlist">
          Join Next-Cycle Waitlist
        </button>
      `;
      document.getElementById('btn-join-waitlist')?.addEventListener('click', () => handleEnrollment({ waitlistOnly: true }));
    } else {
      container.innerHTML = `<span class="badge-role badge-danger">ENROLLMENT CLOSED</span>`;
    }
    return;
  }

  // Seats available
  if (priceKobo <= 0) {
    heading.textContent = 'Free Community Space';
    desc.textContent = 'Join this cohort space for free to attend scheduled live stages and connect with peers.';
    container.innerHTML = `
      <button class="btn btn-primary" id="btn-join-free">
        Join Free Space
      </button>
    `;
    document.getElementById('btn-join-free')?.addEventListener('click', () => handleEnrollment({ waitlistOnly: false }));
  } else {
    const formattedPrice = formatKoboToNGN(priceKobo);
    const cadenceText = cohortData.cadence === 'monthly' ? 'Monthly' : cohortData.cadence === 'weekly' ? 'Weekly' : '';
    heading.textContent = `Enroll in ${cohortData.title}`;
    desc.textContent = `Admission is ${formattedPrice} (${cadenceText}). Includes all interactive sessions, overlays, replays, and handouts.`;
    
    let html = `
      <div style="display: flex; align-items: center; gap: 0.5rem; width: 100%; flex-wrap: wrap;">
        <div style="display: inline-flex; align-items: center; border: 1px solid var(--border-color); border-radius: 8px; overflow: hidden; background: #fff;">
          <button type="button" id="cohort-qty-minus" style="border: none; background: #f8fafc; padding: 0.45rem 0.75rem; font-weight: 800; cursor: pointer;">-</button>
          <span id="cohort-ticket-qty" style="padding: 0 0.75rem; font-weight: 800; font-size: 0.92rem;">1</span>
          <button type="button" id="cohort-qty-plus" style="border: none; background: #f8fafc; padding: 0.45rem 0.75rem; font-weight: 800; cursor: pointer;">+</button>
        </div>
        <button class="btn btn-primary" id="btn-pay-enroll" style="flex: 1;">
          Enroll / Buy Ticket (${formattedPrice})
        </button>
      </div>
    `;
    if (cohortData.waitlist_enabled) {
      html += `
        <button class="btn btn-secondary btn-sm" id="btn-join-waitlist">
          Join Next-Month Waitlist
        </button>
      `;
    }
    container.innerHTML = html;
    let ticketQty = 1;
    const qtyEl = document.getElementById('cohort-ticket-qty');
    const payBtn = document.getElementById('btn-pay-enroll');
    const updateQtyUi = () => {
      if (qtyEl) qtyEl.textContent = String(ticketQty);
      if (payBtn) payBtn.textContent = `Enroll / Buy Ticket (${formatKoboToNGN(priceKobo * ticketQty)})`;
    };
    document.getElementById('cohort-qty-minus')?.addEventListener('click', () => {
      if (ticketQty > 1) { ticketQty--; updateQtyUi(); }
    });
    document.getElementById('cohort-qty-plus')?.addEventListener('click', () => {
      if (ticketQty < 10) { ticketQty++; updateQtyUi(); }
    });
    payBtn?.addEventListener('click', () => {
      if (ticketQty > 1 || cohortData.event_format === 'in_person' || cohortData.event_format === 'hybrid') {
        handleCohortTicketPurchase(ticketQty, priceKobo);
      } else {
        handlePaidCheckout();
      }
    });
    document.getElementById('btn-join-waitlist')?.addEventListener('click', () => handleEnrollment({ waitlistOnly: true }));
  }
}

async function handleCohortTicketPurchase(quantity, unitPriceKobo) {
  if (!currentUser) {
    sessionStorage.setItem('rimostage_redirect_after_login', window.location.pathname + window.location.search);
    window.location.href = '/login.html';
    return;
  }
  const btn = document.getElementById('btn-pay-enroll');
  if (btn) { btn.disabled = true; btn.textContent = 'Processing Ticket...'; }
  try {
    const { res, data } = await apiFetch('/api/tickets/purchase', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: currentUser.user.id,
        buyerName: currentUser.profile?.full_name || currentUser.user.email,
        buyerEmail: currentUser.user.email,
        itemType: 'cohort',
        itemId: cohortId,
        itemTitle: cohortData.title,
        hostId: cohortData.host_id,
        eventFormat: cohortData.event_format || 'online',
        venueAddress: cohortData.venue_address || '',
        quantity,
        unitPriceKobo
      })
    });
    if (!res.ok || !data.success) throw new Error(data.error || 'Ticket purchase failed');
    alert(`Ticket Confirmed! Code: ${data.ticket.ticket_code} (Ref: ${data.reference}). View it anytime in My Learning & Tickets.`);
    window.location.reload();
  } catch (err) {
    alert(err.message || 'Could not complete ticket purchase');
    if (btn) { btn.disabled = false; btn.textContent = 'Try Again'; }
  }
}

/**
 * Handle Free Enrollment or Waitlist Joining
 */
async function handleEnrollment({ waitlistOnly = false }) {
  if (!currentUser) {
    sessionStorage.setItem('rimostage_redirect_after_login', window.location.pathname + window.location.search);
    window.location.href = '/login.html';
    return;
  }

  if (cohortData.is_private && !cohortData.passkey_verified) {
    window.openPasskeyModal();
    return;
  }

  const btn = document.activeElement;
  if (btn && btn.tagName === 'BUTTON') {
    btn.disabled = true;
    btn.textContent = 'Joining...';
  }

  try {
    const { res, data } = await apiFetch(`/api/cohorts/${encodeURIComponent(cohortId)}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: currentUser.user.id,
        userEmail: currentUser.user.email,
        userName: currentUser.profile?.full_name || currentUser.user.email.split('@')[0],
        waitlistOnly
      })
    });

    if (!res.ok) throw new Error(data.error || 'Failed to join cohort');

    alert(data.message || (waitlistOnly ? 'Successfully added to waitlist!' : 'Successfully enrolled in cohort!'));
    window.location.reload();
  } catch (err) {
    alert(err.message || 'Error joining cohort');
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Try Again';
    }
  }
}

/**
 * Handle Paid Checkout via Paystack
 */
async function handlePaidCheckout() {
  if (!currentUser) {
    sessionStorage.setItem('rimostage_redirect_after_login', window.location.pathname + window.location.search);
    window.location.href = '/login.html';
    return;
  }

  // Use initiateCheckout with itemType: 'cohort'
  await initiateCheckout({
    itemType: 'cohort',
    itemId: cohortId,
    itemTitle: cohortData.title,
    onSuccess: () => {
      alert('Enrollment successful! Welcome to the cohort.');
      window.location.reload();
    }
  });
}

/**
 * Launch Live Cohort Stage (Host)
 */
function launchCohortLiveStage() {
  const roomName = cohortData.livekit_room_name || `cohort-${cohortId}`;
  window.location.href = `/room.html?room=${encodeURIComponent(roomName)}&title=${encodeURIComponent(cohortData.title)}&role=host`;
}

/**
 * Join Live Cohort Stage (Member)
 */
function joinCohortLiveStage() {
  const roomName = cohortData.livekit_room_name || `cohort-${cohortId}`;
  window.location.href = `/room.html?room=${encodeURIComponent(roomName)}&title=${encodeURIComponent(cohortData.title)}`;
}

/**
 * Render Host Administration Suite
 */
function renderHostDashboard(data) {
  const members = data.members || [];
  const waitlist = data.waitlist || [];
  const sessions = data.sessions || [];

  const activeMembers = members.filter(m => m.status === 'active');
  const paidMembers = activeMembers.filter(m => (parseInt(m.paid_amount_kobo, 10) || 0) > 0);
  const totalRevKobo = paidMembers.reduce((sum, m) => sum + (parseInt(m.paid_amount_kobo, 10) || 0), 0);

  // Update Stat Cards
  document.getElementById('stat-active-members').textContent = activeMembers.length;
  document.getElementById('stat-active-capacity').textContent = `Limit: ${cohortData.max_members || 50}`;
  document.getElementById('stat-paid-members').textContent = paidMembers.length;
  document.getElementById('stat-total-revenue').textContent = `${formatKoboToNGN(totalRevKobo)} Total Revenue`;
  document.getElementById('stat-waitlist-count').textContent = waitlist.length;
  document.getElementById('stat-sessions-count').textContent = sessions.length;

  document.getElementById('count-members-tab').textContent = activeMembers.length;
  document.getElementById('count-waitlist-tab').textContent = waitlist.length;

  // Render Members Table
  const tbodyMembers = document.getElementById('table-members-body');
  if (activeMembers.length === 0) {
    tbodyMembers.innerHTML = `
      <tr><td colspan="5" style="padding: 1.5rem; text-align: center; color: var(--text-muted);">No members enrolled yet.</td></tr>
    `;
  } else {
    tbodyMembers.innerHTML = activeMembers.map(m => {
      const isPaid = (parseInt(m.paid_amount_kobo, 10) || 0) > 0;
      const amountStr = isPaid ? formatKoboToNGN(m.paid_amount_kobo) : 'Free';
      const dateStr = new Date(m.created_at || m.joined_at || Date.now()).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      return `
        <tr style="border-bottom: 1px solid var(--border-color);">
          <td style="padding: 0.65rem 0.75rem; font-weight: 600; color: var(--navy-dark);">${escapeHtml(m.user_name || 'Member')}</td>
          <td style="padding: 0.65rem 0.75rem; color: var(--text-secondary);">${escapeHtml(m.user_email || '—')}</td>
          <td style="padding: 0.65rem 0.75rem;">
            <span class="badge-role ${isPaid ? 'badge-host' : 'badge-student'}">${isPaid ? 'PAID' : 'FREE ENROLLMENT'}</span>
          </td>
          <td style="padding: 0.65rem 0.75rem; font-weight: 600; color: var(--navy-dark);">${amountStr}</td>
          <td style="padding: 0.65rem 0.75rem; color: var(--text-muted);">${dateStr}</td>
        </tr>
      `;
    }).join('');
  }

  // Render Waitlist Table
  const tbodyWaitlist = document.getElementById('table-waitlist-body');
  if (waitlist.length === 0) {
    tbodyWaitlist.innerHTML = `
      <tr><td colspan="5" style="padding: 1.5rem; text-align: center; color: var(--text-muted);">Waitlist is currently empty.</td></tr>
    `;
  } else {
    tbodyWaitlist.innerHTML = waitlist.map(w => {
      const dateStr = new Date(w.created_at || Date.now()).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      return `
        <tr style="border-bottom: 1px solid var(--border-color);">
          <td style="padding: 0.65rem 0.75rem; font-weight: 600; color: var(--navy-dark);">${escapeHtml(w.user_name || 'Applicant')}</td>
          <td style="padding: 0.65rem 0.75rem; color: var(--text-secondary);">${escapeHtml(w.user_email || '—')}</td>
          <td style="padding: 0.65rem 0.75rem;">
            <span class="badge-role badge-warning">NEXT-CYCLE WAITLIST</span>
          </td>
          <td style="padding: 0.65rem 0.75rem; color: var(--text-muted);">${dateStr}</td>
          <td style="padding: 0.65rem 0.75rem; text-align: right;">
            <button class="btn btn-primary btn-sm btn-admit-member" data-id="${w.id || w.user_id}">
              Admit to Cohort
            </button>
          </td>
        </tr>
      `;
    }).join('');

    // Wire up admit buttons
    document.querySelectorAll('.btn-admit-member').forEach(btn => {
      btn.addEventListener('click', async () => {
        const memberId = btn.getAttribute('data-id');
        await admitWaitlistMember(memberId, btn);
      });
    });
  }

  // Host button shortcuts
  document.getElementById('btn-host-launch-stage')?.addEventListener('click', launchCohortLiveStage);
}

/**
 * Admit a waitlist applicant into the active cohort
 */
async function admitWaitlistMember(memberId, btn) {
  if (!confirm('Admit this applicant into the active cohort now?')) return;
  btn.disabled = true;
  btn.textContent = 'Admitting...';

  try {
    const { res, data } = await apiFetch(`/api/cohorts/${encodeURIComponent(cohortId)}/members/${encodeURIComponent(memberId)}/admit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });

    if (!res.ok) throw new Error(data.error || 'Failed to admit member');

    alert('Member has been admitted to the cohort!');
    window.location.reload();
  } catch (err) {
    alert(err.message || 'Error admitting member');
    btn.disabled = false;
    btn.textContent = 'Admit to Cohort';
  }
}

/**
 * Setup Host Administration Tabs
 */
function setupHostTabs() {
  const tabs = [
    { btn: 'tab-members-btn', view: 'host-tab-members' },
    { btn: 'tab-waitlist-btn', view: 'host-tab-waitlist' },
    { btn: 'tab-sessions-btn', view: 'host-tab-sessions' },
    { btn: 'tab-announcements-btn', view: 'host-tab-announcements' }
  ];

  tabs.forEach(t => {
    const btnEl = document.getElementById(t.btn);
    if (!btnEl) return;
    btnEl.addEventListener('click', () => {
      tabs.forEach(x => {
        document.getElementById(x.btn)?.classList.remove('active');
        const viewEl = document.getElementById(x.view);
        if (viewEl) viewEl.style.display = 'none';
      });
      btnEl.classList.add('active');
      const targetView = document.getElementById(t.view);
      if (targetView) targetView.style.display = 'block';
    });
  });

  // Pre-fill Edit Cohort Modal
  if (cohortData) {
    const titleInput = document.getElementById('edit-cohort-title');
    const descInput = document.getElementById('edit-cohort-desc');
    const customBannerInput = document.getElementById('edit-cohort-custom-banner');
    const avatarInput = document.getElementById('edit-creator-avatar');
    const bioInput = document.getElementById('edit-creator-bio');
    const capInput = document.getElementById('edit-cohort-cap');
    const passkeyInput = document.getElementById('edit-cohort-passkey');

    if (titleInput) titleInput.value = cohortData.title || '';
    if (descInput) descInput.value = cohortData.description || '';
    if (customBannerInput) customBannerInput.value = cohortData.banner_url || '';
    if (avatarInput) avatarInput.value = cohortData.host_avatar_url || cohortData.profiles?.avatar_url || '';
    if (bioInput) bioInput.value = cohortData.host_bio || cohortData.profiles?.bio || '';
    if (capInput) capInput.value = cohortData.max_members || 50;
    if (passkeyInput) passkeyInput.value = cohortData.passkey || '';
  }

  // Handle Edit Cohort Form Submit
  const editForm = document.getElementById('form-edit-cohort');
  if (editForm) {
    editForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = document.getElementById('btn-save-cohort-details');
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving...';
      }

      const title = document.getElementById('edit-cohort-title')?.value.trim();
      const desc = document.getElementById('edit-cohort-desc')?.value.trim();
      const customBanner = document.getElementById('edit-cohort-custom-banner')?.value.trim();
      const presetBanner = document.getElementById('edit-cohort-banner-preset')?.value || 'theme-navy-mesh';
      const avatarUrl = document.getElementById('edit-creator-avatar')?.value.trim();
      const bio = document.getElementById('edit-creator-bio')?.value.trim();
      const cap = document.getElementById('edit-cohort-cap')?.value;
      const passkey = document.getElementById('edit-cohort-passkey')?.value.trim();

      const banner = customBanner || presetBanner;
      const isPrivate = Boolean(passkey);

      try {
        const { data } = await apiFetch('/api/cohorts/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: cohortId,
            title,
            description: desc,
            banner_url: banner,
            max_members: cap,
            is_private: isPrivate,
            passkey
          })
        });

        // Update creator profile if provided
        if (currentUser && (avatarUrl || bio)) {
          const sb = getSupabase();
          if (sb) {
            const updates = {};
            if (avatarUrl) updates.avatar_url = avatarUrl;
            if (bio) updates.bio = bio;
            await sb.from('profiles').update(updates).eq('id', currentUser.user.id);
          }
        }

        // Update local state
        cohortData.title = title;
        cohortData.description = desc;
        cohortData.banner_url = banner;
        if (avatarUrl) cohortData.host_avatar_url = avatarUrl;
        if (bio) cohortData.host_bio = bio;
        cohortData.max_members = parseInt(cap, 10);
        cohortData.is_private = isPrivate;
        cohortData.passkey = passkey;

        renderHeroMeta();
        window.closeEditCohortModal?.();
      } catch (err) {
        alert('Could not update cohort: ' + err.message);
      } finally {
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Save & Update Live Page';
        }
      }
    });
  }
}

/**
 * Setup Cohort Announcement Posting Form
 */
function setupAnnouncementForm() {
  const form = document.getElementById('form-cohort-announcement');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-post-announcement');
    btn.disabled = true;
    btn.textContent = 'Posting...';

    const title = document.getElementById('announcement-title').value.trim();
    const content = document.getElementById('announcement-content').value.trim();

    try {
      const { res, data } = await apiFetch(`/api/cohorts/${encodeURIComponent(cohortId)}/announcements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          content,
          authorId: currentUser.user.id
        })
      });

      if (!res.ok) throw new Error(data.error || 'Failed to post announcement');

      alert('Announcement published to cohort!');
      form.reset();
      window.location.reload();
    } catch (err) {
      alert(err.message || 'Error posting announcement');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Post to Cohort Feed';
    }
  });
}

/**
 * Setup Cohort Live Stage Scheduling Form
 */
function setupScheduleStageForm() {
  const form = document.getElementById('form-schedule-cohort-stage');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-submit-cohort-stage');
    btn.disabled = true;
    btn.textContent = 'Saving...';

    const title = document.getElementById('cohort-stage-title').value.trim();
    const scheduledAt = document.getElementById('cohort-stage-time').value;
    const durationMinutes = parseInt(document.getElementById('cohort-stage-duration').value, 10) || 60;

    try {
      const { res, data } = await apiFetch(`/api/cohorts/${encodeURIComponent(cohortId)}/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          scheduledAt,
          durationMinutes
        })
      });

      if (!res.ok) throw new Error(data.error || 'Failed to schedule session');

      alert('Live stage scheduled!');
      window.closeScheduleCohortModal();
      window.location.reload();
    } catch (err) {
      alert(err.message || 'Error scheduling session');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save & Announce';
    }
  });
}

/**
 * Render Scheduled Cohort Live Sessions
 */
function renderSessions(sessions) {
  const pubContainer = document.getElementById('public-sessions-container');
  const hostContainer = document.getElementById('host-sessions-list');

  if (sessions.length === 0) {
    const emptyHtml = `
      <div style="color: var(--text-muted); text-align: center; padding: 1.5rem; background: var(--bg-surface); border-radius: var(--radius-sm);">
        No live stages scheduled yet. The facilitator will post upcoming session dates soon.
      </div>
    `;
    if (pubContainer) pubContainer.innerHTML = emptyHtml;
    if (hostContainer) hostContainer.innerHTML = emptyHtml;
    return;
  }

  const itemsHtml = sessions.map(s => {
    const dateObj = new Date(s.scheduled_at || s.scheduledAt || Date.now());
    const formattedDate = dateObj.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    const formattedTime = dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    const roomName = s.livekit_room_name || cohortData.livekit_room_name || `cohort-${cohortId}`;

    return `
      <div class="card" style="margin-bottom: 0.75rem; display: flex; justify-content: space-between; align-items: center; padding: 1rem; flex-wrap: wrap; gap: 0.75rem; border: 1px solid var(--border-color);">
        <div>
          <div style="font-weight: 700; font-size: 0.95rem; color: var(--navy-dark);">${escapeHtml(s.title)}</div>
          <div style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 0.2rem;">
            ${formattedDate} at ${formattedTime} &bull; ${s.duration_minutes || 60} mins
          </div>
        </div>
        <div>
          ${(isHost || isMember) ? `
            <a href="room.html?room=${encodeURIComponent(roomName)}&title=${encodeURIComponent(s.title)}${isHost ? '&role=host' : ''}" class="btn btn-primary btn-sm">
              Enter Stage
            </a>
          ` : `
            <span class="badge-role" style="background: var(--bg-hover); color: var(--text-muted); font-size: 0.75rem;">MEMBERS ONLY</span>
          `}
        </div>
      </div>
    `;
  }).join('');

  if (pubContainer) pubContainer.innerHTML = itemsHtml;
  if (hostContainer) hostContainer.innerHTML = itemsHtml;
}

/**
 * Render Announcements Feed
 */
function renderAnnouncements(announcements) {
  const pubContainer = document.getElementById('public-announcements-container');
  const hostContainer = document.getElementById('host-announcements-list');

  if (announcements.length === 0) {
    const emptyHtml = `
      <div style="color: var(--text-muted); text-align: center; padding: 1.5rem; background: var(--bg-surface); border-radius: var(--radius-sm);">
        No announcements posted yet.
      </div>
    `;
    if (pubContainer) pubContainer.innerHTML = emptyHtml;
    if (hostContainer) hostContainer.innerHTML = emptyHtml;
    return;
  }

  const itemsHtml = announcements.map(a => {
    const dateStr = new Date(a.created_at || Date.now()).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    return `
      <div class="card" style="margin-bottom: 0.75rem; padding: 1rem; border: 1px solid var(--border-color); background: var(--bg-surface);">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.35rem;">
          <h4 style="font-size: 0.95rem; font-weight: 700; color: var(--navy-dark); margin: 0;">${escapeHtml(a.title)}</h4>
          <span style="font-size: 0.75rem; color: var(--text-muted);">${dateStr}</span>
        </div>
        <div style="font-size: 0.88rem; color: var(--text-secondary); line-height: 1.5; white-space: pre-wrap;">
          ${escapeHtml(a.content)}
        </div>
      </div>
    `;
  }).join('');

  if (pubContainer) pubContainer.innerHTML = itemsHtml;
  if (hostContainer) hostContainer.innerHTML = itemsHtml;
}

/**
 * Render Peer Members in Sidebar Roster
 */
function renderPeers(members) {
  const container = document.getElementById('peers-list');
  const countBadge = document.getElementById('sidebar-member-count');
  if (!container) return;

  const active = members.filter(m => m.status === 'active');
  if (countBadge) countBadge.textContent = `${active.length} Members`;

  if (active.length === 0) {
    container.innerHTML = `
      <div style="font-size: 0.82rem; color: var(--text-muted); text-align: center; padding: 1rem;">
        Be the first to enroll!
      </div>
    `;
    return;
  }

  container.innerHTML = active.map(m => {
    const name = m.user_name || 'Enrolled Peer';
    const initials = name.substring(0, 2).toUpperCase();
    return `
      <div style="display: flex; align-items: center; gap: 0.6rem; padding: 0.35rem 0;">
        <div class="user-avatar" style="width: 28px; height: 28px; font-size: 0.72rem; background: var(--blue-subtle); color: var(--blue-primary); font-weight: 700;">
          ${escapeHtml(initials)}
        </div>
        <div style="font-size: 0.85rem; font-weight: 600; color: var(--navy-dark); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
          ${escapeHtml(name)}
        </div>
      </div>
    `;
  }).join('');
}

function showAlert(msg) {
  const el = document.getElementById('cohort-alert');
  if (el) {
    el.textContent = msg;
    el.style.display = 'block';
  }
}
