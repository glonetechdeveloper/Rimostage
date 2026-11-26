/**
 * Real-time Chat via LiveKit Data Channels + Supabase Persistence
 * Includes Host Moderation (Mute Participant, Delete Message, URL Link Blocker) & XSS Protection
 */
import { getSupabase } from './supabase.js';

export class RoomChat {
  constructor({ room, sessionId, currentUser, isHost, messagesContainerId, inputId, sendBtnId }) {
    this.room = room;
    this.sessionId = sessionId;
    this.currentUser = currentUser;
    this.isHost = isHost || currentUser?.profile?.role === 'host';
    this.container = document.getElementById(messagesContainerId);
    this.input = document.getElementById(inputId);
    this.sendBtn = document.getElementById(sendBtnId);
    this.linksAllowed = true;

    this.setupListeners();
    this.loadHistory();
  }

  setupListeners() {
    this.sendBtn?.addEventListener('click', () => this.sendMessage());

    this.input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.sendMessage();
      }
    });

    if (this.room) {
      this.room.on('dataReceived', (payload, participant) => {
        try {
          const decoder = new TextDecoder();
          const str = decoder.decode(payload);
          const data = JSON.parse(str);

          if (data.type === 'chat') {
            this.appendMessage({
              id: data.id,
              sender_id: data.sender_id || participant?.identity,
              sender_name: data.sender_name || participant?.name || 'Attendee',
              content: data.content,
              is_question: Boolean(data.is_question),
              created_at: data.created_at || new Date().toISOString(),
              isOwn: participant?.identity === this.currentUser?.user?.id
            });
          } else if (data.type === 'chat_delete' && data.messageId) {
            const el = document.getElementById(`chat-msg-${data.messageId}`);
            if (el) {
              el.innerHTML = '<span style="color: var(--text-muted); font-style: italic; font-size: 0.75rem;">Message removed by host</span>';
            }
          } else if (data.type === 'links_toggle') {
            this.linksAllowed = Boolean(data.allowed);
          }
        } catch (err) {
          console.warn('Failed to parse incoming data channel message:', err);
        }
      });
    }
  }

  async loadHistory() {
    if (!this.sessionId) return;
    try {
      const sb = await getSupabase();

      // Check session link settings
      const { data: session } = await sb.from('sessions').select('links_allowed').eq('id', this.sessionId).maybeSingle();
      if (session) this.linksAllowed = session.links_allowed !== false;

      const { data: messages, error } = await sb
        .from('messages')
        .select('*')
        .eq('session_id', this.sessionId)
        .order('created_at', { ascending: true })
        .limit(100);

      if (messages && messages.length > 0) {
        messages.forEach(msg => {
          if (!msg.is_deleted) {
            this.appendMessage({
              id: msg.id,
              sender_id: msg.sender_id,
              sender_name: msg.sender_name,
              content: msg.content,
              created_at: msg.created_at,
              isOwn: msg.sender_id === this.currentUser?.user?.id
            });
          }
        });
      }
    } catch (err) {
      console.warn('Could not load chat history:', err);
    }
  }

  async sendMessage() {
    const text = this.input.value.trim();
    if (!text) return;

    // Check link restrictions for students
    const hasLink = /(https?:\/\/|www\.)/i.test(text);
    if (!this.isHost && !this.linksAllowed && hasLink) {
      alert('Posting links has been disabled by the instructor in this session.');
      return;
    }

    const isQuestion = Boolean(document.getElementById('chat-is-question')?.checked);
    const senderName = this.currentUser?.profile?.full_name || this.currentUser?.user?.email?.split('@')[0] || 'User';
    const senderId = this.currentUser?.user?.id;
    const now = new Date().toISOString();
    const tempId = 'msg-' + Date.now().toString(36);

    const msgObj = {
      type: 'chat',
      id: tempId,
      sender_name: senderName,
      sender_id: senderId,
      content: text,
      is_question: isQuestion,
      created_at: now
    };

    // 1. Send via LiveKit Data Channel
    if (this.room && this.room.localParticipant) {
      try {
        const encoder = new TextEncoder();
        const data = encoder.encode(JSON.stringify(msgObj));
        await this.room.localParticipant.publishData(data, { reliable: true });
      } catch (lkErr) {
        console.warn('LiveKit DataChannel publish error:', lkErr);
      }
    }

    // Append to local UI
    this.appendMessage({
      id: tempId,
      sender_id: senderId,
      sender_name: senderName,
      content: text,
      is_question: isQuestion,
      created_at: now,
      isOwn: true
    });

    this.input.value = '';
    const qCheckbox = document.getElementById('chat-is-question');
    if (qCheckbox) qCheckbox.checked = false;

    // 2. Persist to Supabase
    if (this.sessionId && senderId) {
      try {
        const sb = await getSupabase();
        await sb.from('messages').insert({
          session_id: this.sessionId,
          sender_id: senderId,
          sender_name: senderName,
          content: text
        });
      } catch (sbErr) {
        console.warn('Supabase message persist notice:', sbErr);
      }
    }
  }

  appendMessage({ id, sender_id, sender_name, content, is_question, created_at, isOwn }) {
    if (!this.container) return;

    const timeStr = new Date(created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const isQ = Boolean(is_question);

    const bubble = document.createElement('div');
    bubble.className = `chat-bubble chat-msg-row ${isOwn ? 'own' : ''} ${isQ ? 'is-question' : ''}`;
    if (id) bubble.id = `chat-msg-${id}`;

    bubble.innerHTML = `
      <div class="chat-sender" style="display: flex; justify-content: space-between; align-items: center;">
        <span style="display: inline-flex; align-items: center; gap: 0.35rem;">
          <strong>${this.escapeHtml(sender_name)}</strong> ${isOwn ? '<span style="font-size:0.7rem; color:var(--text-muted);">(You)</span>' : ''}
          ${isQ ? '<span style="background: rgba(59, 130, 246, 0.2); color: #60a5fa; font-size: 0.68rem; font-weight: 800; padding: 0.1rem 0.4rem; border-radius: 4px;"> QUESTION</span>' : ''}
        </span>
        <span class="chat-time" style="font-size: 0.7rem; color: var(--text-muted);">${timeStr}</span>
      </div>
      <div class="chat-text" style="word-break: break-word; margin-top: 0.25rem; font-size: 0.88rem; line-height: 1.45;">${this.escapeHtml(content)}</div>
      ${this.isHost && !isOwn ? `
        <div style="display: flex; gap: 0.5rem; justify-content: flex-end; margin-top: 0.4rem; font-size: 0.7rem;">
          <button class="btn btn-secondary btn-sm" style="padding: 0.1rem 0.4rem; font-size: 0.7rem;" onclick="window.moderateDeleteMessage('${id}')">Delete</button>
          <button class="btn btn-danger btn-sm" style="padding: 0.1rem 0.4rem; font-size: 0.7rem;" onclick="window.moderateRemoveUser('${sender_id}', '${this.escapeHtml(sender_name)}')">Remove User</button>
        </div>
      ` : ''}
    `;

    this.container.appendChild(bubble);
    this.container.scrollTop = this.container.scrollHeight;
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
