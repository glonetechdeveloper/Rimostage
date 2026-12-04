/**
 * Rimostage Course Details, Creator Studio Customizer & Synchronized Wallet Checkout
 */
import { getSupabase, getApiBaseUrl } from './supabase.js';
import { protectPage } from './auth.js';
import { initiateCheckout, formatKoboToNGN } from './checkout.js';
import { initInactivityAutoLogout } from './inactivity.js';
import { recordRecentActivity } from './activity.js';

let currentUser = null;
let courseId = null;
let currentCourse = null;
let isHost = false;
let hasCourseAccess = false;
let userWalletBalanceKobo = 0;

export async function initCoursePage() {
  currentUser = await protectPage();
  if (!currentUser) return;
  initInactivityAutoLogout();

  const urlParams = new URLSearchParams(window.location.search);
  courseId = urlParams.get('id');

  if (!courseId) {
    alert('No course ID provided.');
    window.location.href = 'host-dashboard.html';
    return;
  }

  // Bind global checkout & modal helpers
  window.checkoutCourse = (id) => initiateCheckout({ itemType: 'course', itemId: id, onSuccess: () => window.location.reload() });
  window.checkoutSession = (id) => initiateCheckout({ itemType: 'session', itemId: id, onSuccess: () => window.location.reload() });
  window.checkoutRecording = (id) => initiateCheckout({ itemType: 'recording', itemId: id, onSuccess: () => window.location.reload() });
  window.checkoutVideo = (id) => initiateCheckout({ itemType: 'course_video', itemId: id, onSuccess: () => window.location.reload() });

  window.openWalletModal = () => {
    const m = document.getElementById('modal-wallet');
    if (m) m.classList.add('active');
  };
  window.closeWalletModal = () => {
    const m = document.getElementById('modal-wallet');
    if (m) m.classList.remove('active');
  };

  window.openEditCourseModal = () => {
    populateEditModal();
    const m = document.getElementById('modal-edit-course');
    if (m) m.classList.add('active');
  };
  window.closeEditCourseModal = () => {
    const m = document.getElementById('modal-edit-course');
    if (m) m.classList.remove('active');
  };

  window.openCourseCohortModal = () => {
    const m = document.getElementById('modal-course-cohort');
    if (m) m.classList.add('active');
  };
  window.closeCourseCohortModal = () => {
    const m = document.getElementById('modal-course-cohort');
    if (m) m.classList.remove('active');
  };

  window.enrollWithWallet = enrollWithWallet;
  window.openWalletDepositForCourse = openWalletDepositForCourse;
  window.joinCohortBatch = joinCohortBatch;

  setupCourseTabs();
  await loadUserWallet();
  await loadCourseDetails();
  await loadCourseSessions();
  await loadCourseVideosAndReplays();
  await loadCourseResources();
  await loadCourseCohorts();
  await loadCourseStudents();
  await loadStructuredCurriculumAndDiscussions();
  setupReviewsModule();
  await loadCourseReviews();

  setupModalHandlers();
  setupWalletDepositHandler();
}

async function loadStructuredCurriculumAndDiscussions() {
  const container = document.getElementById('e4-curriculum-container');
  const progressBar = document.getElementById('e4-progress-bar');
  const progressLabel = document.getElementById('e4-progress-label');
  const certBtn = document.getElementById('btn-view-course-cert');
  const addSecBtn = document.getElementById('btn-e4-add-section');
  const addLesBtn = document.getElementById('btn-e4-add-lesson');
  const discList = document.getElementById('course-discussions-list');
  const discForm = document.getElementById('form-course-discussion');
  if (!container) return;

  if (isHost) {
    if (addSecBtn) addSecBtn.style.display = 'inline-flex';
    if (addLesBtn) addLesBtn.style.display = 'inline-flex';
  }

  async function refreshCurriculum() {
    try {
      const apiBase = getApiBaseUrl();
      const res = await fetch(`${apiBase}/api/courses/${encodeURIComponent(courseId)}/curriculum?userId=${encodeURIComponent(currentUser?.user?.id || '')}`);
      const data = await res.json();
      const sections = data.sections || [];
      const lessons = data.lessons || [];
      const pct = data.progressPercent || 0;

      if (progressBar) progressBar.style.width = `${pct}%`;
      if (progressLabel) progressLabel.textContent = `${pct}% completed (${data.completedCount || 0}/${data.totalLessons || 0} lessons)`;
      if (certBtn && data.certificate?.certificate_code) {
        certBtn.style.display = 'inline-flex';
        certBtn.href = `/certificate.html?code=${encodeURIComponent(data.certificate.certificate_code)}`;
      }

      if (lessons.length === 0 && sections.length === 0) {
        container.innerHTML = '<div style="font-size:0.85rem; color:var(--text-muted);">No structured sections or lessons added yet.</div>';
        return;
      }

      const renderLessonRow = (l) => `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:0.75rem; padding:0.7rem 0.9rem; border:1px solid var(--border-color); border-radius:10px; margin-bottom:0.5rem; background:${l.locked ? 'var(--bg-input)' : '#fff'};">
          <div>
            <div style="font-weight:800; font-size:0.9rem; color:var(--navy-dark);">
              ${escapeHtml(l.title)}
              <span style="font-size:0.72rem; font-weight:700; color:var(--blue-primary); margin-left:0.4rem;">[${escapeHtml(l.lesson_type)}]</span>
            </div>
            ${l.locked
              ? `<div style="font-size:0.78rem; color:#d97706; font-weight:700;">Locked: ${escapeHtml(l.lockReason || 'Drip schedule')}</div>`
              : (l.content_text ? `<div style="font-size:0.8rem; color:var(--text-secondary); margin-top:0.2rem;">${escapeHtml(l.content_text.slice(0, 140))}</div>` : '')}
            ${!l.locked && l.file_url ? `<a href="${escapeHtml(l.file_url)}" target="_blank" rel="noopener noreferrer" style="font-size:0.78rem; font-weight:700; color:var(--blue-primary);">Open Attachment &rarr;</a>` : ''}
          </div>
          ${!l.locked && (hasCourseAccess || isHost) ? `
            <button type="button" class="btn ${l.completed ? 'btn-secondary' : 'btn-primary'} btn-sm btn-complete-lesson" data-id="${escapeHtml(l.id)}">
              ${l.completed ? 'Completed' : 'Mark Complete'}
            </button>
          ` : ''}
        </div>
      `;

      let html = '';
      if (sections.length > 0) {
        sections.forEach(sec => {
          const secLessons = lessons.filter(l => l.section_id === sec.id);
          html += `
            <div style="margin-bottom:1.15rem;">
              <div style="font-weight:800; font-size:0.95rem; color:var(--navy-dark); margin-bottom:0.5rem;">${escapeHtml(sec.title)}</div>
              ${secLessons.length > 0 ? secLessons.map(renderLessonRow).join('') : '<div style="font-size:0.8rem; color:var(--text-muted);">No lessons in this section yet.</div>'}
            </div>
          `;
        });
        const unsectioned = lessons.filter(l => !l.section_id);
        if (unsectioned.length > 0) html += unsectioned.map(renderLessonRow).join('');
      } else {
        html = lessons.map(renderLessonRow).join('');
      }

      container.innerHTML = html;
      container.querySelectorAll('.btn-complete-lesson').forEach(btn => {
        btn.addEventListener('click', async () => {
          const apiBase = getApiBaseUrl();
          await fetch(`${apiBase}/api/lessons/${encodeURIComponent(btn.dataset.id)}/complete`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: currentUser?.user?.id, courseId })
          });
          await refreshCurriculum();
        });
      });
    } catch (_) {
      container.innerHTML = '<div style="font-size:0.85rem; color:var(--text-muted);">Curriculum unavailable offline.</div>';
    }
  }

  addSecBtn?.addEventListener('click', async () => {
    const title = prompt('Enter section title (e.g. Module 1: Foundations):');
    if (!title) return;
    const apiBase = getApiBaseUrl();
    await fetch(`${apiBase}/api/courses/${encodeURIComponent(courseId)}/sections`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title })
    });
    refreshCurriculum();
  });

  addLesBtn?.addEventListener('click', async () => {
    const title = prompt('Lesson title:');
    if (!title) return;
    const lessonType = prompt('Type (video, text, file, live_session):', 'text') || 'text';
    const contentText = prompt('Lesson summary or notes (optional):', '') || '';
    const apiBase = getApiBaseUrl();
    await fetch(`${apiBase}/api/courses/${encodeURIComponent(courseId)}/lessons`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, lessonType, contentText })
    });
    refreshCurriculum();
  });

  async function refreshDiscussions() {
    if (!discList) return;
    try {
      const apiBase = getApiBaseUrl();
      const res = await fetch(`${apiBase}/api/discussions/course/${encodeURIComponent(courseId)}`);
      const data = await res.json();
      const posts = data.posts || [];
      discList.innerHTML = posts.length === 0
        ? '<div style="font-size:0.84rem; color:var(--text-muted);">No discussions yet. Start the conversation!</div>'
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

  discForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('course-discussion-input');
    const content = input?.value.trim();
    if (!content || !currentUser?.user?.id) return;
    const apiBase = getApiBaseUrl();
    await fetch(`${apiBase}/api/discussions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetType: 'course',
        targetId: courseId,
        userId: currentUser.user.id,
        authorName: currentUser.profile?.full_name || currentUser.user.email.split('@')[0],
        content
      })
    });
    input.value = '';
    refreshDiscussions();
  });

  await refreshCurriculum();
  await refreshDiscussions();
}

/**
 * 1. Fetch User Wallet Balance */
async function loadUserWallet() {
  try {
    const apiBase = getApiBaseUrl();
    const res = await fetch(`${apiBase}/api/wallet/balance?userId=${encodeURIComponent(currentUser.user.id)}`);
    if (res.ok) {
      const data = await res.json();
      userWalletBalanceKobo = data.balanceKobo || 0;
      const formatted = data.balanceNGN || `₦${(userWalletBalanceKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;
      
      const pillAmount = document.getElementById('course-wallet-amount');
      const modalBalText = document.getElementById('modal-wallet-balance-text');
      if (pillAmount) pillAmount.textContent = `Wallet: ${formatted}`;
      if (modalBalText) modalBalText.textContent = formatted;
    }
  } catch (err) {
    console.warn('Could not load wallet balance on course page:', err);
  }
}

/**
 * 2. Load Course Details, Custom Banner & Creator Info
 */
async function loadCourseDetails() {
  const sb = await getSupabase();
  let course = null;

  try {
    const { data, error } = await sb
      .from('courses')
      .select('*, profiles(id, full_name, role, avatar_url, bio, headline)')
      .eq('id', courseId)
      .maybeSingle();

    if (!error && data) {
      course = data;
    }
  } catch (dbErr) {
    console.warn('Direct DB course fetch notice:', dbErr.message);
  }

  // Fallback to server API if needed
  if (!course) {
    try {
      const apiBase = getApiBaseUrl();
      const searchRes = await fetch(`${apiBase}/api/meets/search?q=${encodeURIComponent(courseId)}&filter=courses`);
      if (searchRes.ok) {
        const searchData = await searchRes.json();
        course = (searchData.courses || []).find(c => c.id === courseId);
      }
    } catch (_) {}
  }

  if (!course) {
    document.getElementById('course-header').innerHTML = `
      <div class="alert alert-error" style="background: rgba(239, 68, 68, 0.12); color: #dc2626; padding: 1.25rem; border-radius: 12px; margin-bottom: 2rem;">
        <strong>Course not found or still initializing.</strong><br>
        <a href="host-dashboard.html" style="color: var(--blue-primary); font-weight: 600; margin-top: 0.5rem; display: inline-block;">&larr; Return to Dashboard</a>
      </div>
    `;
    return;
  }

  currentCourse = course;
  isHost = (course.host_id === currentUser.user.id) || (currentUser.profile?.role === 'host');

  recordRecentActivity({
    userId: currentUser?.user?.id,
    type: 'Course',
    title: course.title || 'Course',
    subtitle: course.profiles?.full_name ? `By ${course.profiles.full_name}` : 'Course Page',
    url: window.location.pathname + window.location.search,
    itemId: course.id
  });

  // Verify Enrollment
  if (isHost) {
    hasCourseAccess = true;
  } else {
    try {
      const { data: enroll } = await sb
        .from('enrollments')
        .select('id')
        .eq('course_id', courseId)
        .eq('student_id', currentUser.user.id)
        .maybeSingle();
      hasCourseAccess = Boolean(enroll);
    } catch (_) {
      hasCourseAccess = false;
    }
  }

  const priceKobo = course.price_kobo > 0 ? course.price_kobo : (course.price > 0 ? Math.round(course.price * 100) : 0);
  const priceDisplay = formatKoboToNGN(priceKobo);

  // Apply Banner Customization (Ambient Gradient Mesh or Custom URL)
  applyCourseBanner(course.banner_url);

  // Action CTA rendering
  let actionCtaHtml = '';
  if (isHost) {
    actionCtaHtml = `
      <div style="display: flex; align-items: center; gap: 0.5rem;">
        <span class="badge-role badge-host" style="font-size: 0.85rem; padding: 0.45rem 0.9rem;">
          Host / Creator View
        </span>
        <button class="btn btn-primary btn-sm" onclick="window.openEditCourseModal()" style="font-size: 0.85rem; padding: 0.45rem 0.9rem;">
           Edit Course
        </button>
      </div>
    `;
  } else if (hasCourseAccess) {
    actionCtaHtml = `
      <div style="display: flex; align-items: center; gap: 0.5rem;">
        <span class="badge-role badge-student" style="font-size: 0.85rem; padding: 0.45rem 0.9rem;">
          ✓ Enrolled &amp; Active
        </span>
      </div>
    `;
  } else if (priceKobo <= 0) {
    actionCtaHtml = `
      <button class="btn btn-primary" onclick="window.enrollWithWallet('${course.id}', 0, '${escapeHtml(course.title)}', '${course.host_id}')" style="font-size: 0.95rem; padding: 0.55rem 1.35rem; font-weight: 700;">
        Enroll Free
      </button>
    `;
  } else {
    // Paid Course
    if (userWalletBalanceKobo >= priceKobo) {
      actionCtaHtml = `
        <button class="btn btn-primary" onclick="window.enrollWithWallet('${course.id}', ${priceKobo}, '${escapeHtml(course.title)}', '${course.host_id}')" style="font-size: 0.95rem; padding: 0.55rem 1.35rem; font-weight: 700;">
           Enroll with Wallet — ${priceDisplay}
        </button>
      `;
    } else {
      actionCtaHtml = `
        <button class="btn btn-primary" onclick="window.openWalletDepositForCourse(${priceKobo})" style="font-size: 0.95rem; padding: 0.55rem 1.35rem; font-weight: 700;">
           Fund Wallet &amp; Enroll — ${priceDisplay}
        </button>
      `;
    }
  }

  // Instructor Info
  const instructorName = course.profiles?.full_name || 'Rimostage Creator';
  const instructorHeadline = course.profiles?.headline || 'Live Classroom Host';
  const instructorBio = course.profiles?.bio || 'Creator on Rimostage providing live video sessions and handouts.';
  const instructorAvatar = course.profiles?.avatar_url;
  const shareCourseUrl = window.location.href;

  const avatarDisplay = instructorAvatar
    ? `<img src="${escapeHtml(instructorAvatar)}" alt="${escapeHtml(instructorName)}" class="selfany-creator-avatar">`
    : `<div class="selfany-avatar-fallback">${escapeHtml(instructorName.charAt(0).toUpperCase())}</div>`;

  const miniAvatarDisplay = instructorAvatar
    ? `<img src="${escapeHtml(instructorAvatar)}" alt="${escapeHtml(instructorName)}" class="selfany-mini-avatar">`
    : `<div class="selfany-mini-avatar" style="background: var(--blue-primary); color: #fff; font-weight: 800; display: flex; align-items: center; justify-content: center; font-size: 0.85rem;">${escapeHtml(instructorName.charAt(0).toUpperCase())}</div>`;

  const galleryList = Array.isArray(course.gallery_images) ? course.gallery_images : [];
  const allCourseImages = [course.banner_url, ...galleryList].filter(u => u && (u.startsWith('http') || u.startsWith('/')));
  const uniqueCourseImages = [...new Set(allCourseImages)];
  const galleryThumbsHtml = uniqueCourseImages.length > 0 ? `
    <div class="selfany-gallery-thumbs" id="course-gallery-thumbs">
      ${uniqueCourseImages.map((imgUrl, idx) => `
        <img src="${escapeHtml(imgUrl)}" alt="Preview ${idx + 1}" class="selfany-gallery-thumb ${idx === 0 ? 'active' : ''}" onclick="const b = document.querySelector('.selfany-banner-image'); if(b){ b.src='${escapeHtml(imgUrl)}'; } document.querySelectorAll('#course-gallery-thumbs .selfany-gallery-thumb').forEach(el=>el.classList.remove('active')); this.classList.add('active');">
      `).join('')}
    </div>
  ` : '';

  const bannerImgDisplay = (course.banner_url && (course.banner_url.startsWith('http') || course.banner_url.startsWith('/')))
    ? `<img src="${escapeHtml(course.banner_url)}" alt="${escapeHtml(course.title)}" class="selfany-banner-image">`
    : `<div style="width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; background: linear-gradient(135deg, #071530 0%, #0f2b5c 55%, #163a75 100%); color: #ffffff; text-align: center; padding: 2rem;">
        <h2 style="font-size: 1.75rem; font-weight: 800; margin: 0 0 0.5rem 0;">${escapeHtml(course.title)}</h2>
        <div style="font-size: 0.88rem; color: #93c5fd;">Interactive Video Masterclass &amp; Live Stages</div>
      </div>`;

  document.getElementById('course-header').innerHTML = `
    <div class="selfany-layout-wrapper" style="margin: 0 0 2rem 0; padding: 0;">
      <!-- Left Column: Creator Profile & Credibility -->
      <aside class="selfany-creator-sidebar">
        <div class="selfany-avatar-wrapper">
          ${avatarDisplay}
        </div>

        <div class="selfany-creator-title-row">
          <h2 class="selfany-creator-name">${escapeHtml(instructorName)}</h2>
          <span class="selfany-verified-badge" title="Verified Rimostage Creator">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="#2563eb">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1.2 14.2l-3.5-3.5 1.41-1.41 2.09 2.08 5.3-5.3 1.41 1.41-6.71 6.72z" fill="#2563eb"/>
              <path d="M9.3 12.7l-2.1-2.1-1.4 1.4 3.5 3.5 6.7-6.7-1.4-1.4-5.3 5.3z" fill="#ffffff"/>
            </svg>
          </span>
        </div>

        <p class="selfany-creator-bio">
          ${escapeHtml(instructorBio)}
        </p>

        <div class="selfany-trust-box">
          <div class="selfany-trust-item">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2.2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
            <span>Verified Creator</span>
          </div>
          <div class="selfany-trust-item">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#059669" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
            <span>Lifetime Video Access</span>
          </div>
          <div class="selfany-trust-item">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#6366f1" stroke-width="2.2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>
            <span>Handouts &amp; Study Notes</span>
          </div>
        </div>

        <!-- Customized Course Share Link -->
        <div class="selfany-share-card">
          <div class="selfany-share-label">Custom Course Link</div>
          <div class="selfany-share-input-group">
            <input type="text" id="share-course-input" readonly value="${escapeHtml(shareCourseUrl)}" class="selfany-share-input">
            <button type="button" class="selfany-copy-btn" onclick="window.copyCourseShareLink()">Copy</button>
          </div>
          <div id="course-copy-feedback" class="selfany-copy-feedback" style="display: none;">Copied to clipboard!</div>
        </div>

        ${isHost ? `
          <div style="margin-top: 1.25rem;">
            <button class="btn btn-secondary btn-sm" style="width: 100%; font-weight: 700;" onclick="window.openEditCourseModal()">
              Customize Banner &amp; Bio
            </button>
          </div>
        ` : ''}
      </aside>

      <!-- Right Column: Banner, Pass Card & Description -->
      <main class="selfany-main-content">
        <!-- 16:9 Cover Banner -->
        <div class="selfany-banner-container">
          ${bannerImgDisplay}
        </div>
        ${galleryThumbsHtml}

        <!-- Title & Badges -->
        <div class="selfany-title-section">
          <div style="display: flex; gap: 0.5rem; align-items: center; margin-bottom: 0.5rem; flex-wrap: wrap;">
            <span class="badge-role ${priceKobo > 0 ? 'badge-host' : 'badge-student'}">${priceDisplay}</span>
            <span class="badge-role" style="background: #f1f5f9; color: #475569;">${escapeHtml(course.category || 'Technology')}</span>
            <span class="badge-role" style="background: #eff6ff; color: #2563eb;">${escapeHtml(course.level || 'All Levels')}</span>
          </div>
          <h1 class="selfany-program-title">${escapeHtml(course.title)}</h1>
        </div>

        <!-- Selfany Ticket / Access Pass Card -->
        <div class="selfany-ticket-card">
          <div class="selfany-ticket-row">
            <label class="selfany-ticket-label">
              <span style="display: inline-block; width: 14px; height: 14px; border-radius: 50%; background: var(--blue-primary); border: 3px solid #ffffff; box-shadow: 0 0 0 1.5px var(--blue-primary);"></span>
              <span>COMPLETE COURSE PASS</span>
              <span class="selfany-ticket-price">${priceDisplay}</span>
            </label>
            <div class="selfany-urgency-badge">
              Instant Enrollment Access
            </div>
          </div>

          <div class="selfany-ticket-desc">
            Full access to video lessons, live classroom stages, downloadable study notes, and direct community discussion.
          </div>

          <div class="buyer-safety-notice">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            <div>
              <strong>Buyer Awareness &amp; Scam Prevention:</strong> Review the curriculum, instructor profile, and course details carefully before purchasing. Only transact through Rimostage's verified checkout or wallet.
            </div>
          </div>

          <div style="margin-top: 1rem;">
            ${actionCtaHtml}
          </div>
        </div>

        <!-- Description -->
        <div class="selfany-editorial-section">
          <h3 style="font-size: 1.15rem; font-weight: 800; color: var(--navy-dark); margin-bottom: 0.75rem;">
            About this Course
          </h3>
          <div class="selfany-editorial-body">
            ${escapeHtml(course.description || 'Welcome to this interactive masterclass. Join the live sessions and explore the curriculum modules below.')}
          </div>
        </div>

        <!-- Creator Signature Card -->
        <div class="selfany-signature-card">
          <div style="display: flex; align-items: center; gap: 0.75rem;">
            ${miniAvatarDisplay}
            <span style="font-size: 0.95rem; font-weight: 700; color: var(--navy-dark);">
              By ${escapeHtml(instructorName)}
              <span style="color: #2563eb; margin-left: 3px;">✓</span>
            </span>
          </div>
          <div class="selfany-payment-methods-badge">
            <span>Multiple Payment Methods: </span>
            <strong>Cards &bull; Bank Transfer &bull; USSD &bull; Paystack</strong>
          </div>
        </div>
      </main>
    </div>
  `;

  // Global helper for course share copy
  window.copyCourseShareLink = () => {
    const input = document.getElementById('share-course-input');
    const fb = document.getElementById('course-copy-feedback');
    if (input && input.value) {
      navigator.clipboard.writeText(input.value).then(() => {
        if (fb) { fb.style.display = 'block'; setTimeout(() => { fb.style.display = 'none'; }, 2500); }
      }).catch(() => {
        input.select();
        document.execCommand('copy');
        if (fb) { fb.style.display = 'block'; setTimeout(() => { fb.style.display = 'none'; }, 2500); }
      });
    }
  };

  // Host-only actions and tabs visibility
  if (isHost) {
    const hostActions = document.getElementById('host-actions');
    const studentsBtn = document.getElementById('tab-students-btn');
    if (hostActions) hostActions.style.display = 'flex';
    if (studentsBtn) studentsBtn.style.display = 'inline-flex';
    document.querySelectorAll('.host-only-element').forEach(el => el.style.display = 'inline-flex');
  }

  const heroTitle = document.getElementById('hero-course-title');
  const heroSubtitle = document.getElementById('hero-course-subtitle');
  const heroCta = document.getElementById('hero-course-cta');
  const backLink = document.getElementById('btn-back-to-dashboard');

  if (heroTitle) heroTitle.textContent = course.title;
  if (heroSubtitle) heroSubtitle.textContent = course.description || 'Masterclass curriculum with live interactive stages and video lessons.';
  if (heroCta) heroCta.innerHTML = actionCtaHtml;
  if (backLink) backLink.href = isHost ? 'host-dashboard.html#studio' : 'student-dashboard.html#library';
}

/**
 * 3. Dynamic Banner Styling (Gradient Presets or Custom URL)
 */
function applyCourseBanner(banner) {
  const headerEl = document.querySelector('.page-header-geometric');
  if (!headerEl) return;

  if (banner && banner.startsWith('http')) {
    headerEl.style.backgroundImage = `linear-gradient(rgba(5, 13, 33, 0.75), rgba(5, 13, 33, 0.88)), url('${banner}')`;
    headerEl.style.backgroundSize = 'cover';
    headerEl.style.backgroundPosition = 'center';
  } else if (banner === 'gradient-emerald') {
    headerEl.style.background = 'linear-gradient(135deg, #064e3b 0%, #047857 55%, #10b981 100%)';
  } else if (banner === 'gradient-sunset') {
    headerEl.style.background = 'linear-gradient(135deg, #4c0519 0%, #831843 55%, #db2777 100%)';
  } else if (banner === 'gradient-cyber') {
    headerEl.style.background = 'linear-gradient(135deg, #1e1b4b 0%, #312e81 55%, #4f46e5 100%)';
  } else {
    headerEl.style.background = 'linear-gradient(135deg, #091a3e 0%, #0f2b5c 55%, #163a75 100%)';
  }
}

/**
 * 4. Populate Edit Course Modal
 */
function populateEditModal() {
  if (!currentCourse) return;
  const titleInput = document.getElementById('edit-course-title');
  const descInput = document.getElementById('edit-course-desc');
  const priceInput = document.getElementById('edit-course-price');
  const levelInput = document.getElementById('edit-course-level');
  const bannerUrlInput = document.getElementById('edit-course-banner-url');
  const instructorNameInput = document.getElementById('edit-instructor-name');
  const instructorAvatarInput = document.getElementById('edit-instructor-avatar');
  const instructorBioInput = document.getElementById('edit-instructor-bio');

  if (titleInput) titleInput.value = currentCourse.title || '';
  if (descInput) descInput.value = currentCourse.description || '';
  if (priceInput) priceInput.value = currentCourse.price || ((currentCourse.price_kobo || 0) / 100);
  if (levelInput) levelInput.value = currentCourse.level || 'All Levels';
  if (bannerUrlInput) bannerUrlInput.value = currentCourse.banner_url?.startsWith('http') ? currentCourse.banner_url : '';
  if (instructorNameInput) instructorNameInput.value = currentCourse.profiles?.full_name || '';
  const avatarInput = document.getElementById('edit-course-creator-avatar') || instructorAvatarInput;
  const bioInput = document.getElementById('edit-course-creator-bio') || instructorBioInput;
  if (avatarInput) avatarInput.value = currentCourse.profiles?.avatar_url || '';
  if (bioInput) bioInput.value = currentCourse.profiles?.bio || currentCourse.profiles?.headline || '';

  // Preset buttons
  document.querySelectorAll('.btn-banner-preset').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.btn-banner-preset').forEach(b => b.style.border = '1px solid var(--border-color)');
      btn.style.border = '2px solid #3b82f6';
      const presetInput = document.getElementById('edit-course-banner-preset');
      if (presetInput) presetInput.value = btn.dataset.preset;
      if (bannerUrlInput) bannerUrlInput.value = '';
    };
  });
}

/**
 * 5. Handle Course Edit Submit
 */
function setupEditCourseHandler() {
  const form = document.getElementById('form-edit-course');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-submit-edit-course');
    btn.disabled = true;
    btn.textContent = 'Saving Changes...';

    const title = document.getElementById('edit-course-title').value.trim();
    const desc = document.getElementById('edit-course-desc').value.trim();
    const price = parseFloat(document.getElementById('edit-course-price').value || 0) || 0;
    const priceKobo = Math.round(price * 100);
    const level = document.getElementById('edit-course-level').value;
    const customBanner = document.getElementById('edit-course-banner-url').value.trim();
    const presetBanner = document.getElementById('edit-course-banner-preset')?.value || 'gradient-mesh';
    const bannerUrl = customBanner || presetBanner;

    const instructorName = document.getElementById('edit-instructor-name')?.value.trim();
    const instructorAvatar = (document.getElementById('edit-course-creator-avatar') || document.getElementById('edit-instructor-avatar'))?.value.trim();
    const instructorBio = (document.getElementById('edit-course-creator-bio') || document.getElementById('edit-instructor-bio'))?.value.trim();

    try {
      const apiBase = getApiBaseUrl();
      const res = await fetch(`${apiBase}/api/courses/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: courseId,
          title,
          description: desc,
          price,
          priceKobo,
          level,
          bannerUrl
        })
      });

      // Update profile info if changed
      if (instructorName || instructorAvatar || instructorBio) {
        const sb = await getSupabase();
        await sb.from('profiles').update({
          full_name: instructorName,
          avatar_url: instructorAvatar,
          bio: instructorBio,
          headline: instructorBio
        }).eq('id', currentUser.user.id);
      }

      window.closeEditCourseModal();
      await loadCourseDetails();
      alert('Course details & visual branding updated successfully!');
    } catch (err) {
      alert('Error updating course: ' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save & Update Live Page';
    }
  });
}

/**
 * 6. Load Live Classroom Sessions
 */
async function loadCourseSessions() {
  const sb = await getSupabase();
  const listEl = document.getElementById('sessions-container');

  const { data: sessions, error } = await sb
    .from('sessions')
    .select('*')
    .eq('course_id', courseId)
    .order('scheduled_at', { ascending: true });

  if (error) {
    listEl.innerHTML = `<div class="alert alert-error">${error.message}</div>`;
    return;
  }

  if (!sessions || sessions.length === 0) {
    listEl.innerHTML = `
      <div style="color: var(--text-muted); padding: 2rem; background: var(--bg-surface); border-radius: var(--radius-md); text-align: center;">
        <div style="font-weight: 700; color: var(--navy-dark); margin-bottom: 0.25rem;">No live broadcast sessions scheduled yet</div>
        <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 1rem;">Schedule dynamic live classrooms with screen sharing, composite canvas, and interactive chat.</div>
        ${isHost ? '<button class="btn btn-primary btn-sm" onclick="window.openCourseMeetModal()">+ Schedule First Stage</button>' : ''}
      </div>
    `;
    return;
  }

  const tabSessionsBadge = document.getElementById('tab-sessions-count');
  if (tabSessionsBadge) tabSessionsBadge.textContent = sessions.length;

  listEl.innerHTML = sessions.map(session => {
    const isLive = session.status === 'live';
    const dateFormatted = new Date(session.scheduled_at).toLocaleString();
    const sessionPriceKobo = session.price_kobo > 0 ? session.price_kobo : (session.price > 0 ? Math.round(session.price * 100) : 0);
    const sessionPriceDisplay = formatKoboToNGN(sessionPriceKobo);

    let sessionBtnHtml = '';
    if (isHost) {
      sessionBtnHtml = `
        <a href="room.html?sessionId=${session.id}&room=${encodeURIComponent(session.livekit_room_name)}&isHost=true" class="btn btn-primary btn-sm">
          Enter Live Stage &rarr;
        </a>
      `;
    } else if (hasCourseAccess) {
      sessionBtnHtml = `
        <a href="room.html?sessionId=${session.id}&room=${encodeURIComponent(session.livekit_room_name)}" class="btn btn-primary btn-sm">
          Join Live Class &rarr;
        </a>
      `;
    } else {
      sessionBtnHtml = `
        <button class="btn btn-secondary btn-sm" onclick="window.checkoutCourse('${courseId}')">
          Enroll in Course to Join
        </button>
      `;
    }

    return `
      <div class="card" style="margin-bottom: 1rem; cursor: pointer;" onclick="if (!event.target.closest('a') && !event.target.closest('button')) window.location.href='room.html?sessionId=${session.id}&room=${encodeURIComponent(session.livekit_room_name)}${isHost ? '&isHost=true' : ''}'">
        <div class="card-header">
          <div>
            <h4 class="card-title">${escapeHtml(session.title)}</h4>
            <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 0.2rem;">Scheduled: ${dateFormatted}</div>
          </div>
          <div style="display: flex; gap: 0.5rem; align-items: center;">
            <span class="badge-role ${sessionPriceKobo > 0 ? 'badge-host' : 'badge-student'}">${sessionPriceDisplay}</span>
            <span class="badge-role ${isLive ? 'badge-student' : 'badge-host'}">${isLive ? 'LIVE' : session.status.toUpperCase()}</span>
          </div>
        </div>
        <div class="card-footer">
          <span style="font-size: 0.8rem; color: var(--text-muted);">${session.record_enabled ? 'Recording Active' : 'No Recording'}</span>
          ${sessionBtnHtml}
        </div>
      </div>
    `;
  }).join('');
}

/**
 * 7. Load Cohorts & Batches
 */
async function loadCourseCohorts() {
  const container = document.getElementById('cohorts-container');
  if (!container) return;

  const cohorts = currentCourse?.cohorts || [];
  const tabCohortsBadge = document.getElementById('tab-cohorts-count');
  if (tabCohortsBadge) tabCohortsBadge.textContent = cohorts.length;

  if (cohorts.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: 2.5rem; background: var(--bg-surface); border-radius: 12px; border: 1px dashed var(--border-color);">
        <div style="font-weight: 700; color: var(--navy-dark); font-size: 1.05rem; margin-bottom: 0.35rem;">No cohort batches active yet</div>
        <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 1rem;">Cohorts allow learners to learn together in weekly scheduled groups with peer accountability.</div>
        ${isHost ? '<button class="btn btn-primary btn-sm" onclick="window.openCourseCohortModal()">+ Create First Cohort Batch</button>' : ''}
      </div>
    `;
    return;
  }

  container.innerHTML = `
    <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 1.25rem;">
      ${cohorts.map((c, idx) => `
        <div class="card" style="box-shadow: var(--shadow-sm); display: flex; flex-direction: column; justify-content: space-between; border-radius: 14px;">
          <div class="card-header" style="border-bottom: 1px solid var(--border-color); padding-bottom: 0.75rem;">
            <div>
              <span class="badge-role badge-student" style="font-size: 0.7rem; font-weight: 700;">BATCH ${idx + 1}</span>
              <h3 style="font-size: 1.1rem; font-weight: 800; color: var(--navy-dark); margin-top: 0.35rem;">${escapeHtml(c.title)}</h3>
            </div>
          </div>
          <div class="card-body" style="padding: 1rem 1.25rem;">
            <div style="font-size: 0.82rem; color: var(--text-secondary); margin-bottom: 0.5rem;">
              <strong>Start Date:</strong> ${c.startDate ? new Date(c.startDate).toLocaleDateString() : 'Rolling'}
            </div>
            <div style="font-size: 0.82rem; color: var(--text-secondary); margin-bottom: 0.75rem;">
              <strong>Seats Limit:</strong> ${c.maxSeats || 30} Students
            </div>
            <p style="font-size: 0.8rem; color: var(--text-muted); line-height: 1.5;">
              ${escapeHtml(c.description || 'Interactive weekly live stage calls, code reviews, and group study.')}
            </p>
          </div>
          <div class="card-footer" style="background: var(--bg-surface); padding: 0.75rem 1.25rem;">
            <button class="btn btn-primary btn-sm" style="width: 100%;" onclick="window.joinCohortBatch('${escapeHtml(c.title)}')">
              ${hasCourseAccess ? 'Select This Cohort Batch' : 'Enroll & Join Cohort'}
            </button>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function joinCohortBatch(batchTitle) {
  if (hasCourseAccess) {
    alert(`You are registered for "${batchTitle}". You will receive meeting invites before each live stage.`);
  } else {
    const priceKobo = currentCourse?.price_kobo || (currentCourse?.price ? currentCourse.price * 100 : 0);
    if (userWalletBalanceKobo >= priceKobo) {
      enrollWithWallet(courseId, priceKobo, currentCourse?.title, currentCourse?.host_id);
    } else {
      openWalletDepositForCourse(priceKobo);
    }
  }
}

/**
 * 8. Add Cohort Batch Handler
 */
function setupAddCohortHandler() {
  const form = document.getElementById('form-course-cohort');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-submit-course-cohort');
    btn.disabled = true;
    btn.textContent = 'Adding Batch...';

    const title = document.getElementById('cohort-batch-title').value.trim();
    const startDate = document.getElementById('cohort-batch-start').value;
    const maxSeats = parseInt(document.getElementById('cohort-batch-seats').value, 10) || 30;
    const description = document.getElementById('cohort-batch-desc').value.trim();

    const newCohort = {
      id: `cohort-${Date.now()}`,
      title,
      startDate,
      maxSeats,
      description,
      enrolledCount: 0,
      createdAt: new Date().toISOString()
    };

    const existingCohorts = currentCourse.cohorts || [];
    existingCohorts.push(newCohort);

    try {
      const apiBase = getApiBaseUrl();
      await fetch(`${apiBase}/api/courses/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: courseId,
          cohorts: existingCohorts
        })
      });

      currentCourse.cohorts = existingCohorts;
      window.closeCourseCohortModal();
      form.reset();
      await loadCourseCohorts();
      alert(`Cohort batch "${title}" created successfully!`);
    } catch (err) {
      alert('Error creating cohort: ' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Add Cohort Batch';
    }
  });
}

/**
 * 9. Synchronized Wallet Course Enrollment
 */
async function enrollWithWallet(id, amountKobo, title, hostId) {
  if (!confirm(`Confirm enrollment in "${title}" for ${amountKobo > 0 ? formatKoboToNGN(amountKobo) : 'Free'} using your Rimostage Wallet?`)) {
    return;
  }

  try {
    const apiBase = getApiBaseUrl();
    const res = await fetch(`${apiBase}/api/wallet/pay-course`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: currentUser.user.id,
        courseId: id,
        hostId: hostId,
        amountKobo,
        courseTitle: title
      })
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Enrollment failed');
    }

    alert(`Celebrate Success! ${data.message}`);
    await loadUserWallet();
    await loadCourseDetails();
  } catch (err) {
    alert(err.message || 'Error processing enrollment');
  }
}

function openWalletDepositForCourse(targetKobo) {
  const depositInput = document.getElementById('quick-deposit-amt');
  if (depositInput) {
    const diffKobo = Math.max(0, targetKobo - userWalletBalanceKobo);
    depositInput.value = Math.ceil(diffKobo / 100);
  }
  window.openWalletModal();
}

/**
 * 10. Quick Wallet Deposit Handler
 */
function setupWalletDepositHandler() {
  const form = document.getElementById('form-quick-deposit');
  if (!form) return;

  document.querySelectorAll('.deposit-preset-btn').forEach(btn => {
    btn.onclick = () => {
      const amtInput = document.getElementById('quick-deposit-amt');
      if (amtInput) amtInput.value = btn.dataset.amt;
    };
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-quick-deposit-submit');
    const amtInput = document.getElementById('quick-deposit-amt');
    const amtNGN = parseFloat(amtInput?.value || 0);

    if (!amtNGN || amtNGN <= 0) {
      alert('Please enter a deposit amount');
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Processing Deposit...';

    try {
      const apiBase = getApiBaseUrl();
      const res = await fetch(`${apiBase}/api/wallet/deposit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: currentUser.user.id,
          amountNGN: amtNGN,
          description: 'Wallet funding on Course Page'
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to process deposit');
      }

      alert(`Deposit of ₦${amtNGN.toLocaleString('en-NG', { minimumFractionDigits: 2 })} credited successfully!`);
      window.closeWalletModal();
      form.reset();
      await loadUserWallet();
      await loadCourseDetails();
    } catch (err) {
      alert(err.message || 'Error during deposit');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Fund Wallet Now';
    }
  });
}

/**
 * 11. Other Course Tabs: Videos, Resources & Enrolled Students
 */
async function loadCourseVideosAndReplays() {
  const sb = await getSupabase();
  const listEl = document.getElementById('videos-container');
  if (!listEl) return;

  const [videosRes, replaysRes] = await Promise.all([
    sb.from('course_videos').select('*').eq('course_id', courseId).order('lesson_number', { ascending: true }),
    sb.from('recordings').select('*').eq('course_id', courseId).order('created_at', { ascending: false })
  ]);

  const videos = videosRes.data || [];
  const replays = replaysRes.data || [];

  const tabVideosBadge = document.getElementById('tab-videos-count');
  if (tabVideosBadge) tabVideosBadge.textContent = videos.length + replays.length;

  if (videos.length === 0 && replays.length === 0) {
    listEl.innerHTML = `
      <div style="color: var(--text-muted); padding: 2rem; background: var(--bg-surface); border-radius: var(--radius-md); text-align: center;">
        <div style="font-weight: 700; color: var(--navy-dark); margin-bottom: 0.25rem;">No curriculum video lessons yet</div>
        <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 1rem;">Upload or embed high-definition on-demand video lessons for your students.</div>
        ${isHost ? '<button class="btn btn-primary btn-sm" onclick="window.openLessonVideoModal()">+ Add Video Lesson</button>' : ''}
      </div>
    `;
    return;
  }

  let html = '';
  videos.forEach(v => {
    html += `
      <div class="card" style="margin-bottom: 0.75rem;">
        <div class="card-header">
          <div>
            <span class="badge-role badge-student" style="font-size: 0.7rem; font-weight: 700;">LESSON ${v.lesson_number}</span>
            <h4 class="card-title" style="margin-top: 0.25rem;">${escapeHtml(v.title)}</h4>
          </div>
          ${v.duration_seconds ? `<span style="font-size: 0.78rem; color: var(--text-muted);">${formatDuration(v.duration_seconds)}</span>` : ''}
        </div>
        ${v.description ? `<div class="card-body"><p style="font-size: 0.84rem; color: var(--text-secondary);">${escapeHtml(v.description)}</p></div>` : ''}
        <div class="card-footer">
          ${hasCourseAccess ? `<button class="btn btn-primary btn-sm" onclick="alert('Playing lesson: ${escapeHtml(v.title)}')">Watch Lesson</button>` : `<button class="btn btn-secondary btn-sm" onclick="window.checkoutCourse('${courseId}')">Enroll to Unlock</button>`}
        </div>
      </div>
    `;
  });

  listEl.innerHTML = html;
}

function formatDuration(totalSeconds) {
  if (!totalSeconds || isNaN(totalSeconds)) return '0:00';
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

async function loadCourseResources() {
  const sb = await getSupabase();
  const notesEl = document.getElementById('notes-container');
  const resEl = document.getElementById('resources-container');

  const [notesRes, resourcesRes] = await Promise.all([
    sb.from('notes').select('*').eq('course_id', courseId).order('created_at', { ascending: false }),
    sb.from('resources').select('*').eq('course_id', courseId).order('created_at', { ascending: false })
  ]);

  if (notesEl) {
    if (notesRes.data && notesRes.data.length > 0) {
      notesEl.innerHTML = notesRes.data.map(n => `
        <div class="resource-item" style="padding: 0.75rem; border: 1px solid var(--border-color); border-radius: 8px; margin-bottom: 0.5rem;">
          <strong>${escapeHtml(n.title)}</strong>
          <div style="font-size: 0.85rem; color: var(--text-secondary); margin-top: 0.25rem;">${escapeHtml(n.content)}</div>
        </div>
      `).join('');
    } else {
      notesEl.innerHTML = `<div style="color: var(--text-muted); font-size: 0.85rem;">No study notes added yet.</div>`;
    }
  }

  if (resEl) {
    if (resourcesRes.data && resourcesRes.data.length > 0) {
      resEl.innerHTML = resourcesRes.data.map(r => `
        <div class="resource-item" style="padding: 0.75rem; border: 1px solid var(--border-color); border-radius: 8px; margin-bottom: 0.5rem; display: flex; justify-content: space-between; align-items: center;">
          <div>
            <strong>${escapeHtml(r.title)}</strong>
            <div style="font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase;">${escapeHtml(r.type)}</div>
          </div>
          <a href="${escapeHtml(r.url)}" target="_blank" class="btn btn-secondary btn-sm" style="font-size: 0.75rem; padding: 0.25rem 0.6rem;">Open Link</a>
        </div>
      `).join('');
    } else {
      resEl.innerHTML = `<div style="color: var(--text-muted); font-size: 0.85rem;">No handouts or links added yet.</div>`;
    }
  }

  const tabResBadge = document.getElementById('tab-resources-count');
  if (tabResBadge) tabResBadge.textContent = (notesRes.data?.length || 0) + (resourcesRes.data?.length || 0);
}

async function loadCourseStudents() {
  const listEl = document.getElementById('course-students-list');
  if (!listEl) return;

  const sb = await getSupabase();
  const { data: students, error } = await sb
    .from('enrollments')
    .select('created_at, profiles(full_name, email)')
    .eq('course_id', courseId)
    .order('created_at', { ascending: false });

  if (error || !students || students.length === 0) {
    listEl.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">No students enrolled yet.</td></tr>`;
    return;
  }

  const countBadge = document.getElementById('tab-students-count');
  if (countBadge) countBadge.textContent = students.length;

  listEl.innerHTML = students.map(s => `
    <tr>
      <td style="font-weight: 700; color: var(--navy-dark);">${escapeHtml(s.profiles?.full_name || 'Student')}</td>
      <td>${escapeHtml(s.profiles?.email || '—')}</td>
      <td>${new Date(s.created_at).toLocaleDateString()}</td>
      <td><span class="badge-role badge-student" style="font-size: 0.7rem;">Active</span></td>
    </tr>
  `).join('');
}

function setupCourseTabs() {
  document.querySelectorAll('#course-tabs .filter-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#course-tabs .filter-pill').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.course-tab-panel').forEach(p => p.style.display = 'none');
      btn.classList.add('active');
      const tabId = `course-tab-${btn.dataset.courseTab}`;
      const panel = document.getElementById(tabId);
      if (panel) panel.style.display = 'block';
    });
  });
}

function setupModalHandlers() {
  setupEditCourseHandler();
  setupAddCohortHandler();

  window.openCourseMeetModal = () => {
    const m = document.getElementById('modal-schedule-meet');
    if (m) m.classList.add('active');
  };
  window.closeCourseMeetModal = () => {
    const m = document.getElementById('modal-schedule-meet');
    if (m) m.classList.remove('active');
  };

  window.openLessonVideoModal = () => {
    const m = document.getElementById('modal-add-video');
    if (m) m.classList.add('active');
  };
  window.closeLessonVideoModal = () => {
    const m = document.getElementById('modal-add-video');
    if (m) m.classList.remove('active');
  };

  window.openResourceModal = () => {
    const m = document.getElementById('modal-add-resource');
    if (m) m.classList.add('active');
  };
  window.closeResourceModal = () => {
    const m = document.getElementById('modal-add-resource');
    if (m) m.classList.remove('active');
  };

  window.openNoteModal = () => {
    const m = document.getElementById('modal-add-note');
    if (m) m.classList.add('active');
  };
  window.closeNoteModal = () => {
    const m = document.getElementById('modal-add-note');
    if (m) m.classList.remove('active');
  };
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}


/* ========================================================
   COURSE RATINGS & REVIEWS CONTROLLER
   ======================================================== */
let selectedRatingVal = 0;

function setupReviewsModule() {
  const starInput = document.getElementById('star-rating-input');
  if (starInput) {
    const stars = starInput.querySelectorAll('span');
    stars.forEach(s => {
      s.addEventListener('mouseenter', () => {
        const val = parseInt(s.dataset.val, 10);
        stars.forEach(st => {
          st.style.color = parseInt(st.dataset.val, 10) <= val ? '#f59e0b' : '#cbd5e1';
        });
      });
      s.addEventListener('mouseleave', () => {
        stars.forEach(st => {
          st.style.color = parseInt(st.dataset.val, 10) <= selectedRatingVal ? '#f59e0b' : '#cbd5e1';
        });
      });
      s.addEventListener('click', () => {
        selectedRatingVal = parseInt(s.dataset.val, 10);
        starInput.dataset.selected = selectedRatingVal;
        stars.forEach(st => {
          if (parseInt(st.dataset.val, 10) <= selectedRatingVal) {
            st.classList.add('active');
            st.style.color = '#f59e0b';
          } else {
            st.classList.remove('active');
            st.style.color = '#cbd5e1';
          }
        });
      });
    });
  }

  // Only show review form if enrolled or host
  const formBox = document.getElementById('review-form-container');
  if (formBox) {
    if (hasCourseAccess || isHost) {
      formBox.style.display = 'block';
    } else {
      formBox.style.display = 'none';
    }
  }

  const submitBtn = document.getElementById('btn-submit-review');
  if (submitBtn) {
    submitBtn.addEventListener('click', submitCourseReview);
  }
}

async function submitCourseReview() {
  if (!currentUser) {
    alert('Please sign in to submit a review.');
    return;
  }
  if (!selectedRatingVal || selectedRatingVal < 1) {
    alert('Please tap on the stars to pick a rating from 1 to 5.');
    return;
  }

  const reviewText = document.getElementById('review-text-input')?.value?.trim() || '';
  const msgEl = document.getElementById('review-submit-msg');
  const submitBtn = document.getElementById('btn-submit-review');

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Submitting...';
  }

  try {
    const apiBase = getApiBaseUrl();
    const resp = await fetch(`${apiBase}/api/courses/${courseId}/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: currentUser.user.id,
        rating: selectedRatingVal,
        reviewText
      })
    });

    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || 'Failed to submit review');
    }

    if (msgEl) {
      msgEl.textContent = ' Review submitted!';
      msgEl.style.color = '#10b981';
      msgEl.style.display = 'inline-block';
    }

    // Refresh review list & stats
    await loadCourseReviews();
  } catch (err) {
    if (msgEl) {
      msgEl.textContent = 'Error:  ' + err.message;
      msgEl.style.color = '#ef4444';
      msgEl.style.display = 'inline-block';
    }
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit Review';
    }
  }
}

async function loadCourseReviews() {
  try {
    const apiBase = getApiBaseUrl();
    const resp = await fetch(`${apiBase}/api/courses/${courseId}/reviews`);
    if (!resp.ok) return;

    const data = await resp.json();
    const reviews = data.reviews || [];
    const avgScore = data.averageRating || '0.0';
    const totalCount = data.totalCount || reviews.length;

    // Update Tab count
    const tabCount = document.getElementById('tab-reviews-count');
    if (tabCount) tabCount.textContent = totalCount;

    // Update Average Score & Stars
    const scoreEl = document.getElementById('reviews-avg-score');
    if (scoreEl) scoreEl.textContent = avgScore;

    const starsEl = document.getElementById('reviews-stars-display');
    if (starsEl) {
      const num = parseFloat(avgScore) || 0;
      const full = Math.floor(num);
      const half = (num - full) >= 0.5;
      starsEl.textContent = '★'.repeat(full) + (half ? '½' : '') + '☆'.repeat(Math.max(0, 5 - full - (half ? 1 : 0)));
    }

    const totalEl = document.getElementById('reviews-total-label');
    if (totalEl) totalEl.textContent = `${totalCount} student rating${totalCount !== 1 ? 's' : ''}`;

    // Update Distribution Bars
    const barsContainer = document.getElementById('rating-bars-container');
    if (barsContainer) {
      const counts = [5, 4, 3, 2, 1].map(s => ({
        star: s,
        count: reviews.filter(r => r.rating === s).length
      }));
      barsContainer.innerHTML = counts.map(item => {
        const pct = totalCount > 0 ? Math.round((item.count / totalCount) * 100) : 0;
        return `
          <div class="rating-bar-row">
            <span>${item.star}★</span>
            <div class="rating-bar-track">
              <div class="rating-bar-fill" style="width: ${pct}%;"></div>
            </div>
            <span>${item.count}</span>
          </div>
        `;
      }).join('');
    }

    // Render Review List
    const listEl = document.getElementById('reviews-list');
    const emptyEl = document.getElementById('reviews-empty');
    if (!listEl) return;

    if (reviews.length === 0) {
      listEl.innerHTML = '';
      if (emptyEl) emptyEl.style.display = 'block';
      return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    listEl.innerHTML = reviews.map(r => {
      const name = r.profiles?.full_name || 'Verified Student';
      const ratingStars = '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating);
      const dateStr = r.created_at ? new Date(r.created_at).toLocaleDateString('en-NG', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
      return `
        <div class="review-card">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <div class="reviewer-name">${escapeHtml(name)}</div>
            <div class="review-date">${dateStr}</div>
          </div>
          <div class="review-stars">${ratingStars}</div>
          ${r.review_text ? `<div class="review-body">${escapeHtml(r.review_text)}</div>` : ''}
        </div>
      `;
    }).join('');
  } catch (err) {
    console.warn('Could not load course reviews:', err);
  }
}
