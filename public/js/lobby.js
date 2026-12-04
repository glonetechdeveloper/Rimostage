/**
 * Pre-Event Lobby Countdown Controller (E5)
 */
async function initLobby() {
  const params = new URLSearchParams(window.location.search);
  const slug = params.get('slug');
  if (!slug) {
    document.getElementById('lobby-title').textContent = 'Event Lobby';
    return;
  }

  try {
    const res = await fetch(`/api/events/by-slug/${encodeURIComponent(slug)}`);
    const data = await res.json();
    if (!res.ok || !data.event) throw new Error('Event not found');

    const ev = data.event;
    document.getElementById('lobby-title').textContent = ev.title;
    document.getElementById('lobby-host-msg').textContent = ev.description || 'The host will start the broadcast shortly.';
    document.getElementById('lobby-back-link').href = `/e/${encodeURIComponent(slug)}`;
    document.getElementById('btn-enter-lobby-room').href = `/e/${encodeURIComponent(slug)}`;

    const targetTime = new Date(ev.starts_at || Date.now()).getTime();
    const tick = () => {
      const diff = Math.max(0, targetTime - Date.now());
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      document.getElementById('cd-days').textContent = String(d).padStart(2, '0');
      document.getElementById('cd-hours').textContent = String(h).padStart(2, '0');
      document.getElementById('cd-mins').textContent = String(m).padStart(2, '0');
      document.getElementById('cd-secs').textContent = String(s).padStart(2, '0');
    };
    tick();
    setInterval(tick, 1000);
  } catch (err) {
    document.getElementById('lobby-title').textContent = 'Lobby Unavailable';
    document.getElementById('lobby-host-msg').textContent = err.message;
  }
}

initLobby();
