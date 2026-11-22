/**
 * Pre-recorded Course Videos Manager
 * Handles Mux Direct Upload with progress bar, lesson grouping, and ordering
 */
import { getSupabase, apiFetch } from './supabase.js';

let currentHostId = null;
let currentCourses = [];

export async function initVideosManager(hostId, courses = []) {
  currentHostId = hostId;
  currentCourses = courses;
  await loadCourseVideos();
  setupUploadModalHandlers();
}

export async function loadCourseVideos() {
  const container = document.getElementById('course-videos-container');
  if (!container) return;

  container.innerHTML = `
    <div class="skeleton-card"><div class="skeleton skeleton-title"></div><div class="skeleton skeleton-line"></div></div>
  `;

  try {
    const sb = await getSupabase();
    const { data: videos, error } = await sb
      .from('course_videos')
      .select('*, courses!inner(id, title, host_id)')
      .eq('courses.host_id', currentHostId)
      .order('position', { ascending: true });

    if (error) {
      container.innerHTML = `<div class="alert alert-error">Failed to load videos: ${escapeHtml(error.message)}</div>`;
      return;
    }

    if (!videos || videos.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"></rect><line x1="7" y1="2" x2="7" y2="22"></line><line x1="17" y1="2" x2="17" y2="22"></line><line x1="2" y1="12" x2="22" y2="12"></line><line x1="2" y1="7" x2="7" y2="7"></line><line x1="2" y1="17" x2="7" y2="17"></line><line x1="17" y1="17" x2="22" y2="17"></line><line x1="17" y1="7" x2="22" y2="7"></line></svg>
          </div>
          <div class="empty-state-title">No pre-recorded lessons uploaded</div>
          <div class="empty-state-desc">Upload video lessons for student on-demand learning, organized by course module.</div>
          <button class="btn btn-secondary btn-sm" onclick="window.openUploadVideoModal()">+ Upload Lesson Video</button>
        </div>
      `;
      return;
    }

    // Group videos by course
    const grouped = {};
    videos.forEach(v => {
      const cId = v.course_id;
      if (!grouped[cId]) {
        grouped[cId] = {
          courseTitle: v.courses?.title || 'Course',
          lessons: []
        };
      }
      grouped[cId].lessons.push(v);
    });

    let html = '';
    for (const [courseId, data] of Object.entries(grouped)) {
      html += `
        <div style="margin-bottom: 2rem;">
          <h3 style="font-size: 1.15rem; font-weight: 700; margin-bottom: 0.75rem; color: var(--accent-secondary);">
            ${escapeHtml(data.courseTitle)}
          </h3>
          <div style="display: flex; flex-direction: column; gap: 0.5rem;">
            ${data.lessons.map((lesson, idx) => `
              <div class="lesson-item" id="lesson-row-${lesson.id}">
                <!-- Order controls (Up/Down) -->
                <div style="display: flex; align-items: center;">
                  <div class="lesson-order-btns">
                    <button class="btn-order btn-move-up" data-id="${lesson.id}" data-pos="${lesson.position}" ${idx === 0 ? 'disabled style="opacity:0.3;"' : ''} title="Move Up">▲</button>
                    <button class="btn-order btn-move-down" data-id="${lesson.id}" data-pos="${lesson.position}" ${idx === data.lessons.length - 1 ? 'disabled style="opacity:0.3;"' : ''} title="Move Down">▼</button>
                  </div>
                  <div>
                    <div style="font-weight: 600; font-size: 0.95rem;">
                      Lesson ${lesson.lesson_number}: ${escapeHtml(lesson.title)}
                    </div>
                    <div style="font-size: 0.75rem; color: var(--text-muted);">
                      Duration: ${formatDuration(lesson.duration_seconds)} • Status: <span class="badge-role ${lesson.status === 'ready' ? 'badge-student' : 'badge-host'}">${lesson.status.toUpperCase()}</span>
                    </div>
                  </div>
                </div>

                <!-- Right controls: price, publish, preview, delete -->
                <div style="display: flex; align-items: center; gap: 0.75rem;">
                  <div style="display: flex; align-items: center; gap: 0.25rem;">
                    <span style="font-size: 0.75rem; color: var(--text-muted);">₦</span>
                    <input type="number" class="form-control video-price-input" data-id="${lesson.id}" value="${lesson.price || 0}" min="0" step="100" style="width: 80px; font-size: 0.8rem; padding: 0.25rem 0.4rem;">
                  </div>

                  <label class="form-switch" style="font-size: 0.8rem;" title="Publish to enrolled students">
                    <input type="checkbox" class="video-publish-toggle" data-id="${lesson.id}" ${lesson.is_published ? 'checked' : ''}>
                    <span>Publish</span>
                  </label>

                  ${lesson.status === 'ready'
                    ? `<a href="/replay.html?videoId=${lesson.id}" class="btn btn-primary btn-sm">Play</a>`
                    : `<button class="btn btn-secondary btn-sm" disabled>Processing...</button>`
                  }

                  <button class="btn btn-secondary btn-sm btn-delete-video" data-id="${lesson.id}" title="Delete Video" style="color: var(--accent-danger);">Delete</button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    container.innerHTML = html;
    bindVideoEvents(videos);
  } catch (err) {
    console.error('Error loading course videos:', err);
    container.innerHTML = `<div class="alert alert-error">${err.message}</div>`;
  }
}

function bindVideoEvents(videos) {
  const sbPromise = getSupabase();

  // Price change
  document.querySelectorAll('.video-price-input').forEach(input => {
    input.addEventListener('change', async () => {
      const id = input.getAttribute('data-id');
      const price = parseFloat(input.value) || 0;
      const sb = await sbPromise;
      await sb.from('course_videos').update({
        price,
        price_kobo: Math.round(price * 100)
      }).eq('id', id);
    });
  });

  // Publish toggle
  document.querySelectorAll('.video-publish-toggle').forEach(toggle => {
    toggle.addEventListener('change', async () => {
      const id = toggle.getAttribute('data-id');
      const is_published = toggle.checked;
      const sb = await sbPromise;
      await sb.from('course_videos').update({ is_published }).eq('id', id);
    });
  });

  // Reorder Up
  document.querySelectorAll('.btn-move-up').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const pos = parseInt(btn.getAttribute('data-pos'), 10);
      const curr = videos.find(v => v.id === id);
      const prev = videos.filter(v => v.course_id === curr?.course_id && v.position < pos).pop();
      if (curr && prev) {
        const sb = await sbPromise;
        await Promise.all([
          sb.from('course_videos').update({ position: prev.position }).eq('id', curr.id),
          sb.from('course_videos').update({ position: curr.position }).eq('id', prev.id)
        ]);
        await loadCourseVideos();
      }
    });
  });

  // Reorder Down
  document.querySelectorAll('.btn-move-down').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const pos = parseInt(btn.getAttribute('data-pos'), 10);
      const curr = videos.find(v => v.id === id);
      const next = videos.find(v => v.course_id === curr?.course_id && v.position > pos);
      if (curr && next) {
        const sb = await sbPromise;
        await Promise.all([
          sb.from('course_videos').update({ position: next.position }).eq('id', curr.id),
          sb.from('course_videos').update({ position: curr.position }).eq('id', next.id)
        ]);
        await loadCourseVideos();
      }
    });
  });

  // Delete Video
  document.querySelectorAll('.btn-delete-video').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      if (confirm('Delete this lesson video?')) {
        const sb = await sbPromise;
        const { error } = await sb.from('course_videos').delete().eq('id', id);
        if (!error) {
          document.getElementById(`lesson-row-${id}`)?.remove();
        } else {
          alert('Delete failed: ' + error.message);
        }
      }
    });
  });
}

function setupUploadModalHandlers() {
  const modal = document.getElementById('modal-upload-video');
  const form = document.getElementById('form-upload-video');
  const progressBox = document.getElementById('upload-progress-box');
  const progressBar = document.getElementById('upload-progress-bar');
  const progressStatus = document.getElementById('upload-progress-status');

  window.openUploadVideoModal = () => {
    // Populate course select options
    const select = document.getElementById('video-course-id');
    if (select && currentCourses.length > 0) {
      select.innerHTML = currentCourses.map(c => `<option value="${c.id}">${escapeHtml(c.title)}</option>`).join('');
    }
    progressBox.style.display = 'none';
    progressBar.style.width = '0%';
    modal?.classList.add('active');
  };

  window.closeUploadVideoModal = () => {
    modal?.classList.remove('active');
  };

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fileInput = document.getElementById('video-file');
    const file = fileInput.files[0];
    if (!file) {
      alert('Please select a video file.');
      return;
    }

    // Type and Size Checks (Security Hardening)
    const validExtensions = /\.(mp4|webm|mov|mkv|ogg)$/i;
    const isVideoMime = file.type.startsWith('video/') || validExtensions.test(file.name);
    if (!isVideoMime) {
      alert('Invalid file format. Please select an MP4, WebM, MOV, or MKV video.');
      return;
    }

    const maxSizeBytes = 2 * 1024 * 1024 * 1024; // 2GB Max Limit
    if (file.size > maxSizeBytes) {
      alert('The selected video file exceeds the maximum allowed limit of 2GB.');
      return;
    }

    const courseId = document.getElementById('video-course-id').value;
    const title = document.getElementById('video-title').value.trim();
    const description = document.getElementById('video-desc').value.trim();
    const lessonNumber = parseInt(document.getElementById('video-lesson-num').value, 10) || 1;
    const price = parseFloat(document.getElementById('video-price').value) || 0;

    const submitBtn = form.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    progressBox.style.display = 'block';
    progressStatus.textContent = 'Requesting direct upload URL...';
    progressBar.style.width = '5%';

    try {
      // 1. Get authenticated direct upload URL from server.js
      const { res: uploadInitRes, data } = await apiFetch('/api/mux/direct-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseId, title, lessonNumber })
      });

      const { uploadUrl, uploadId, error } = data || {};
      if (!uploadInitRes.ok || !uploadUrl) {
        throw new Error(error || 'Failed to initialize direct upload');
      }

      progressStatus.textContent = 'Uploading video file to Mux...';

      // 2. Upload file via XMLHttpRequest with progress tracking
      await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', uploadUrl, true);
        xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) {
            const percent = Math.round((ev.loaded / ev.total) * 100);
            progressBar.style.width = `${percent}%`;
            progressStatus.textContent = `Uploading: ${percent}% (${(ev.loaded / (1024 * 1024)).toFixed(1)} MB / ${(ev.total / (1024 * 1024)).toFixed(1)} MB)`;
          }
        };

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
          } else {
            reject(new Error(`Upload failed with status ${xhr.status}`));
          }
        };

        xhr.onerror = () => reject(new Error('Network error during upload'));
        xhr.send(file);
      });

      progressBar.style.width = '100%';
      progressStatus.textContent = 'Upload complete! Saving to course...';

      // 3. Insert row into Supabase course_videos
      const sb = await getSupabase();
      await sb.from('course_videos').insert({
        course_id: courseId,
        title,
        description,
        lesson_number: lessonNumber,
        position: lessonNumber,
        mux_upload_id: uploadId,
        status: uploadId.startsWith('mock-') ? 'ready' : 'processing',
        mux_playback_id: uploadId.startsWith('mock-') ? `mock-pb-${uploadId}` : null,
        duration_seconds: uploadId.startsWith('mock-') ? 300 : null,
        is_published: true,
        price,
        price_kobo: Math.round(price * 100)
      });

      alert('Video lesson uploaded successfully!');
      window.closeUploadVideoModal();
      form.reset();
      await loadCourseVideos();
    } catch (err) {
      console.error('Direct upload error:', err);
      alert('Upload failed: ' + err.message);
    } finally {
      submitBtn.disabled = false;
    }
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
