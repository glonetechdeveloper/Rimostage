/**
 * Notes & Resources Management in the Live Room
 * Includes the "Push to Stage" integration with StageCompositor
 */
import { getSupabase } from './supabase.js';

export class RoomNotesManager {
  constructor({ courseId, sessionId, isHost, stageCompositor, containerId, livekitRoom }) {
    this.courseId = courseId;
    this.sessionId = sessionId;
    this.isHost = isHost;
    this.stage = stageCompositor;
    this.container = document.getElementById(containerId);
    this.room = livekitRoom;

    this.notes = [];
    this.resources = [];
    this.activePushedId = null;

    this.loadCourseMaterials();
  }

  async loadCourseMaterials() {
    if (!this.container) return;
    this.container.innerHTML = '<div style="color: var(--text-muted); font-size: 0.85rem;">Loading notes & resources...</div>';

    try {
      const sb = await getSupabase();
      const [notesRes, resourcesRes] = await Promise.all([
        sb.from('notes').select('*').eq('course_id', this.courseId).order('created_at', { ascending: false }),
        sb.from('resources').select('*').eq('course_id', this.courseId).order('created_at', { ascending: false })
      ]);

      this.notes = notesRes.data || [];
      this.resources = resourcesRes.data || [];

      this.render();
    } catch (err) {
      console.warn('Error loading course materials in room:', err);
      this.container.innerHTML = `<div style="color: var(--accent-warning); font-size: 0.85rem;">Offline notes mode.</div>`;
    }
  }

  render() {
    if (!this.container) return;

    if (this.notes.length === 0 && this.resources.length === 0) {
      this.container.innerHTML = `
        <div style="color: var(--text-muted); font-size: 0.85rem; text-align: center; padding: 2rem 0;">
          No notes or resources attached to this course yet.
        </div>
      `;
      return;
    }

    let html = '';

    // Active Stage Push status header if host
    if (this.isHost && this.stage?.overlays?.pushedItem) {
      html += `
        <div class="alert alert-info" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
          <span>Active on Stage</span>
          <button class="btn btn-secondary btn-sm" id="btn-clear-stage-push">Clear</button>
        </div>
      `;
    }

    // Render Notes
    if (this.notes.length > 0) {
      html += `<div style="font-weight: 700; font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase; margin-bottom: 0.5rem; letter-spacing: 0.05em;">Lecture Notes</div>`;
      this.notes.forEach(note => {
        const isPushed = this.activePushedId === note.id;
        html += `
          <div class="resource-item" style="${isPushed ? 'border-color: var(--accent-success);' : ''}">
            <div class="resource-header">
              <strong style="color: var(--text-primary); font-size: 0.9rem;">${this.escapeHtml(note.title)}</strong>
              <span class="resource-badge">Note</span>
            </div>
            <div style="font-size: 0.8rem; color: var(--text-secondary); margin: 0.4rem 0; white-space: pre-wrap; max-height: 80px; overflow-y: auto;">
              ${this.escapeHtml(note.content)}
            </div>
            ${this.isHost ? `
              <div style="display: flex; justify-content: flex-end; margin-top: 0.4rem;">
                <button class="btn ${isPushed ? 'btn-secondary' : 'btn-primary'} btn-sm btn-push-note" data-id="${note.id}">
                  ${isPushed ? 'Active on Stage' : 'Push to Stage'}
                </button>
              </div>
            ` : ''}
          </div>
        `;
      });
    }

    // Render Resources
    if (this.resources.length > 0) {
      html += `<div style="font-weight: 700; font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase; margin: 1rem 0 0.5rem 0; letter-spacing: 0.05em;">Resources & Links</div>`;
      this.resources.forEach(res => {
        const isPushed = this.activePushedId === res.id;
        html += `
          <div class="resource-item" style="${isPushed ? 'border-color: var(--accent-success);' : ''}">
            <div class="resource-header">
              <strong style="color: var(--text-primary); font-size: 0.9rem;">${this.escapeHtml(res.title)}</strong>
              <span class="resource-badge">${this.escapeHtml(res.type)}</span>
            </div>
            <a href="${this.escapeHtml(res.url)}" target="_blank" rel="noopener noreferrer" style="font-size: 0.8rem; word-break: break-all; display: block; margin: 0.3rem 0;">
              ${this.escapeHtml(res.url)}
            </a>
            ${this.isHost ? `
              <div style="display: flex; justify-content: flex-end; margin-top: 0.4rem;">
                <button class="btn ${isPushed ? 'btn-secondary' : 'btn-primary'} btn-sm btn-push-res" data-id="${res.id}">
                  ${isPushed ? 'Active on Stage' : 'Push to Stage'}
                </button>
              </div>
            ` : ''}
          </div>
        `;
      });
    }

    this.container.innerHTML = html;
    this.bindEvents();
  }

  bindEvents() {
    document.getElementById('btn-clear-stage-push')?.addEventListener('click', () => {
      this.activePushedId = null;
      this.stage?.clearPushedItem();
      this.render();
    });

    // Push Note
    this.container.querySelectorAll('.btn-push-note').forEach(btn => {
      btn.addEventListener('click', () => {
        const noteId = btn.getAttribute('data-id');
        const note = this.notes.find(n => n.id === noteId);
        if (note && this.stage) {
          this.activePushedId = noteId;
          this.stage.pushToStage({
            type: 'note',
            title: note.title,
            content: note.content
          });
          this.render();
        }
      });
    });

    // Push Resource
    this.container.querySelectorAll('.btn-push-res').forEach(btn => {
      btn.addEventListener('click', () => {
        const resId = btn.getAttribute('data-id');
        const item = this.resources.find(r => r.id === resId);
        if (item && this.stage) {
          this.activePushedId = resId;
          this.stage.pushToStage({
            type: item.type || 'link',
            title: item.title,
            url: item.url
          });
          this.render();
        }
      });
    });
  }

  escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>'"]/g, tag => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    }[tag] || tag));
  }
}
