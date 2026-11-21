/**
 * Supabase client setup for Rimostage
 * Loads dynamically using @supabase/supabase-js via CDN
 */

let supabaseInstance = null;
let cachedConfig = null;

export async function getConfig() {
  if (cachedConfig) return cachedConfig;
  try {
    const res = await fetch('/api/config');
    if (res.ok) {
      cachedConfig = await res.json();
      return cachedConfig;
    }
  } catch (err) {
    console.warn('Could not fetch server /api/config, falling back to local or defaults', err);
  }
  return {
    supabaseUrl: '',
    supabaseAnonKey: '',
    livekitUrl: ''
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
  const sb = await getSupabase();
  const { data: { session }, error } = await sb.auth.getSession();
  if (error || !session) return null;

  // Retrieve user profile with role
  const { data: profile } = await sb
    .from('profiles')
    .select('*')
    .eq('id', session.user.id)
    .single();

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
}
