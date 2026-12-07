/**
 * Supabase client setup for Rimostage
 * Loads dynamically using @supabase/supabase-js via CDN
 */

let supabaseInstance = null;
let cachedConfig = null;

/**
 * Dynamic API Base URL resolution:
 * If accessing directly on the Node server (port 3030), use relative paths.
 * If accessing via VS Code Live Server (port 5500), Vite, file://, or other dev server,
 * route requests to the backend server at http://localhost:3030.
 */
export function getApiBaseUrl() {
  if (typeof window === 'undefined') return '';
  const { protocol, hostname, port } = window.location;
  // Route to Express backend on port 3030 when opened from file:// or a separate local dev server (3000, 5500, 5501, 5173, 8080)
  if (protocol === 'file:' || (['localhost', '127.0.0.1'].includes(hostname) && port && port !== '3030')) {
    return 'http://localhost:3030';
  }
  return '';
}

/**
 * Safely parse a fetch response as JSON.
 * If the response contains HTML or is not JSON, throws a friendly error instead of crashing.
 */
export async function parseJsonResponse(res) {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const text = await res.text().catch(() => '');
    if (text.includes('<!DOCTYPE') || text.includes('<html')) {
      throw new Error(`Cannot reach Rimostage API (${res.status}). Please ensure the Node server is running.`);
    }
    throw new Error(text || `Server responded with status ${res.status}`);
  }
  return await res.json();
}

/**
 * Perform a fetch with automatic API base URL resolution and safe JSON parsing
 */
export async function apiFetch(endpoint, options = {}) {
  const apiBase = getApiBaseUrl();
  const fullUrl = endpoint.startsWith('http')
    ? endpoint
    : `${apiBase}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;
  try {
    const res = await fetch(fullUrl, options);
    const data = await parseJsonResponse(res);
    return { res, data };
  } catch (err) {
    if (err?.name === 'TypeError' || String(err?.message || '').includes('Failed to fetch')) {
      throw new Error('Server connection unavailable. Please ensure the Rimostage server (node server.js) is running.');
    }
    throw err;
  }
}

export async function getConfig() {
  if (cachedConfig) return cachedConfig;
  try {
    const apiBase = getApiBaseUrl();
    const res = await fetch(`${apiBase}/api/config`);
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      cachedConfig = await res.json();
      return cachedConfig;
    }
  } catch (err) {
    console.warn('Could not fetch server /api/config, falling back to local or defaults', err);
  }
  return {
    supabaseUrl: 'https://iblirfqiykbqwpndiasp.supabase.co',
    supabaseAnonKey: 'sb_publishable_-Rz5P6eqZENDkivI8-twEA_EVJ4PXnR',
    livekitUrl: 'wss://demo.livekit.cloud'
  };
}

export async function getSupabase() {
  if (supabaseInstance) return supabaseInstance;

  // Ensure Supabase JS library is loaded
  if (!window.supabase) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
      script.onload = resolve;
      script.onerror = () => reject(new Error('Failed to load Supabase JS SDK from CDN'));
      document.head.appendChild(script);
    });
  }

  const config = await getConfig();
  const url = config.supabaseUrl || localStorage.getItem('rimostage_supabase_url');
  const key = config.supabaseAnonKey || localStorage.getItem('rimostage_supabase_key');

  if (!url || !key || url.includes('placeholder')) {
    console.warn('Supabase URL and Anon Key are not yet fully configured.');
  }

  supabaseInstance = window.supabase.createClient(
    url || 'https://placeholder.supabase.co',
    key || 'placeholder-anon-key'
  );

  return supabaseInstance;
}

/**
 * Get current session and profile
 */
export async function getCurrentUser() {
  try {
    const sb = await getSupabase();
    const { data: { session }, error } = await sb.auth.getSession();
    if (error || !session) return null;

    // Retrieve user profile with role safely
    let profile = null;
    try {
      const { data } = await sb
        .from('profiles')
        .select('*')
        .eq('id', session.user.id)
        .maybeSingle();
      profile = data;
    } catch (_) {}

    return {
      user: session.user,
      session,
      profile: profile || {
        id: session.user.id,
        email: session.user.email,
        role: session.user.user_metadata?.role || 'student',
        full_name: session.user.user_metadata?.full_name || session.user.email.split('@')[0]
      }
    };
  } catch (err) {
    console.warn('getCurrentUser could not get active session:', err.message);
    return null;
  }
}
