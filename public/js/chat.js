/**
 * Real-time Chat via LiveKit Data Channels + Supabase Persistence
 */
import { getSupabase } from './supabase.js';

export class RoomChat {
  constructor({ room, sessionId, currentUser, messagesContainerId, inputId, sendBtnId }) {
    this.room = room;
    this.sessionId = sessionId;
    this.currentUser = currentUser;
    this.container = document.getElementById(messagesContainerId);
    this.input = document.getElementById(inputId);
    this.sendBtn = document.getElementById(sendBtnId);

    this.setupListeners();
    this.loadHistory();
  }

  setupListeners() {
    // Send on button click
    this.sendBtn?.addEventListener('click', () => this.sendMessage());

    // Send on Enter key press
    this.input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.sendMessage();
      }
    });

    // Receive data channel packets from LiveKit
    if (this.room) {
      this.room.on('dataReceived', (payload, participant) => {
        try {
          const decoder = new TextDecoder();
          const str = decoder.decode(payload);
          const data = JSON.parse(str);

          if (data.type === 'chat') {
            this.appendMessage({
              sender_name: data.sender_name || participant?.name || 'Attendee',
              content: data.content,
              created_at: data.created_at || new Date().toISOString(),
              isOwn: participant?.identity === this.currentUser?.user?.id
            });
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
      const { data: messages, error } = await sb
        .from('messages')
        .select('*')
        .eq('session_id', this.sessionId)
        .order('created_at', { ascending: true })
        .limit(100);

      if (messages && messages.length > 0) {
        messages.forEach(msg => {
          this.appendMessage({
            sender_name: msg.sender_name,
            content: msg.content,
            created_at: msg.created_at,
            isOwn: msg.sender_id === this.currentUser?.user?.id
          });
        });
      }
    } catch (err) {
      console.warn('Could not load chat history:', err);
    }
  }

  async sendMessage() {
    const text = this.input.value.trim();
    if (!text) return;

    const senderName = this.currentUser?.profile?.full_name || this.currentUser?.user?.email?.split('@')[0] || 'User';
    const senderId = this.currentUser?.user?.id;
    const now = new Date().toISOString();

    const msgObj = {
      type: 'chat',
      sender_name: senderName,
      sender_id: senderId,
      content: text,
      created_at: now
    };

    // 1. Send via LiveKit Data Channel (reliable mode)
    if (this.room && this.room.localParticipant) {
      try {
        const encoder = new TextEncoder();
        const data = encoder.encode(JSON.stringify(msgObj));
        await this.room.localParticipant.publishData(data, { reliable: true });
      } catch (lkErr) {
        console.warn('LiveKit DataChannel publish error:', lkErr);
      }
    }

    // Append to local UI immediately
    this.appendMessage({
      sender_name: senderName,
      content: text,
      created_at: now,
      isOwn: true
    });

    this.input.value = '';

    // 2. Persist to Supabase messages table in background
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

  appendMessage({ sender_name, content, created_at, isOwn }) {
    if (!this.container) return;

    const timeStr = new Date(created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const bubble = document.createElement('div');
    bubble.className = `chat-bubble ${isOwn ? 'own' : ''}`;
    bubble.innerHTML = `
      <div class="chat-sender">
        <span>${this.escapeHtml(sender_name)} ${isOwn ? '(You)' : ''}</span>
        <span class="chat-time">${timeStr}</span>
      </div>
      <div>${this.escapeHtml(content)}</div>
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
