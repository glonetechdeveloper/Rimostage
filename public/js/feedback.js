/**
 * In-App Beta Feedback Widget
 * Floating feedback trigger button and modal form submitting to /api/feedback
 */
import { getCurrentUser, apiFetch } from './supabase.js';

(function() {
  function initFeedbackWidget() {
    // Avoid creating duplicate triggers
    if (document.getElementById('feedback-widget-trigger')) return;

    // 1. Floating Trigger Button
    const trigger = document.createElement('button');
    trigger.id = 'feedback-widget-trigger';
    trigger.className = 'feedback-trigger';
    trigger.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
      <span>Feedback</span>
    `;
    document.body.appendChild(trigger);

    // 2. Feedback Modal
    const modal = document.createElement('div');
    modal.id = 'feedback-widget-modal';
    modal.className = 'modal-overlay';
    modal.innerHTML = `
      <div class="modal-content" style="max-width: 440px; text-align: left;">
        <div class="modal-header" style="border-bottom: 1px solid var(--border-color); padding-bottom: 0.75rem; margin-bottom: 1rem;">
          <div>
            <h3 style="font-weight: 700; color: var(--navy-dark); font-size: 1.15rem; margin: 0;">Beta Feedback</h3>
            <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 0.2rem;">Help us polish the Rimostage live experience.</div>
          </div>
          <button class="modal-close" id="feedback-modal-close">&times;</button>
        </div>

        <form id="feedback-form">
          <div class="form-group" style="margin-bottom: 1rem;">
            <label class="form-label" for="feedback-category">Feedback Category</label>
            <select id="feedback-category" class="form-control" required style="font-size: 0.85rem;">
              <option value="general">General Suggestion</option>
              <option value="bug">Report an Issue or Bug</option>
              <option value="ux">Audio / Video Streaming Quality</option>
              <option value="feature">Feature Request</option>
            </select>
          </div>

          <div class="form-group" style="margin-bottom: 1rem;">
            <label class="form-label">How would you rate your experience? (1 - 5)</label>
            <div style="display: flex; gap: 0.5rem; margin-top: 0.25rem;">
              <label style="cursor: pointer; display: flex; align-items: center; gap: 0.25rem; font-size: 0.85rem;">
                <input type="radio" name="feedback-rating" value="1"> 1
              </label>
              <label style="cursor: pointer; display: flex; align-items: center; gap: 0.25rem; font-size: 0.85rem;">
                <input type="radio" name="feedback-rating" value="2"> 2
              </label>
              <label style="cursor: pointer; display: flex; align-items: center; gap: 0.25rem; font-size: 0.85rem;">
                <input type="radio" name="feedback-rating" value="3"> 3
              </label>
              <label style="cursor: pointer; display: flex; align-items: center; gap: 0.25rem; font-size: 0.85rem;">
                <input type="radio" name="feedback-rating" value="4"> 4
              </label>
              <label style="cursor: pointer; display: flex; align-items: center; gap: 0.25rem; font-size: 0.85rem;">
                <input type="radio" name="feedback-rating" value="5" checked> 5
              </label>
            </div>
          </div>

          <div class="form-group" style="margin-bottom: 1.25rem;">
            <label class="form-label" for="feedback-message">Details & Comments</label>
            <textarea id="feedback-message" class="form-control" rows="3" placeholder="What went well or what can we improve?" required style="font-size: 0.85rem;"></textarea>
          </div>

          <div style="display: flex; justify-content: flex-end; gap: 0.5rem;">
            <button type="button" class="btn btn-secondary btn-sm" id="feedback-modal-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary btn-sm" id="feedback-submit-btn">Send Feedback</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(modal);

    // Event Handlers
    trigger.addEventListener('click', () => modal.classList.add('active'));
    document.getElementById('feedback-modal-close')?.addEventListener('click', () => modal.classList.remove('active'));
    document.getElementById('feedback-modal-cancel')?.addEventListener('click', () => modal.classList.remove('active'));

    const form = document.getElementById('feedback-form');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById('feedback-submit-btn');
      submitBtn.disabled = true;

      const category = document.getElementById('feedback-category').value;
      const message = document.getElementById('feedback-message').value.trim();
      const rating = parseInt(document.querySelector('input[name="feedback-rating"]:checked')?.value || '5', 10);

      let user = null;
      try {
        user = await getCurrentUser();
      } catch {
        // anonymous
      }

      try {
        const { res } = await apiFetch('/api/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: user?.user?.id || null,
            userEmail: user?.user?.email || null,
            category,
            rating,
            message,
            url: window.location.href
          })
        });

        if (!res.ok) throw new Error('Submission error');

        alert('Thank you! Your feedback has been received.');
        modal.classList.remove('active');
        form.reset();
      } catch (err) {
        alert('Could not submit feedback: ' + err.message);
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initFeedbackWidget);
  } else {
    initFeedbackWidget();
  }
})();
