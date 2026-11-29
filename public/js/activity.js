/**
 * Recent Activity Tracker for Rimostage
 * Tracks recently joined meets, watched course videos/replays, and visited courses/cohorts.
 */

const MAX_ITEMS = 12;

function getStorageKey(userId) {
  return `rimostage_recent_activity_${userId || 'guest'}`;
}

export function recordRecentActivity({ userId, type, title, subtitle, url, itemId }) {
  if (!title || !url) return;
  try {
    const key = getStorageKey(userId);
    const existing = JSON.parse(localStorage.getItem(key) || '[]');
    const dedupeKey = itemId ? `${type}:${itemId}` : url;

    const filtered = Array.isArray(existing)
      ? existing.filter(item => (item.dedupeKey || item.url) !== dedupeKey && item.url !== url)
      : [];

    filtered.unshift({
      dedupeKey,
      type: type || 'Activity',
      title: String(title).trim(),
      subtitle: subtitle ? String(subtitle).trim() : '',
      url,
      itemId: itemId || null,
      timestamp: new Date().toISOString()
    });

    localStorage.setItem(key, JSON.stringify(filtered.slice(0, MAX_ITEMS)));
  } catch (err) {
    console.warn('Could not record recent activity:', err);
  }
}

export function getRecentActivities(userId, limit = 6) {
  try {
    const key = getStorageKey(userId);
    const items = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(items)) return [];
    return items.slice(0, limit);
  } catch {
    return [];
  }
}

export function clearRecentActivities(userId) {
  try {
    localStorage.removeItem(getStorageKey(userId));
  } catch {
    // ignore
  }
}

export function formatRelativeTime(isoString) {
  if (!isoString) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoString).getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(isoString).toLocaleDateString();
}
