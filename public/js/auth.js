/**
 * Authentication & Role Guard System for Rimostage
 */
import { getSupabase, getCurrentUser, getApiBaseUrl } from './supabase.js';

/**
 * Validate that email belongs strictly to @gmail or @yahoo
 */
export function isAllowedEmailDomain(email) {
  if (!email || typeof email !== 'string') return false;
  const parts = email.trim().toLowerCase().split('@');
  if (parts.length !== 2) return false;
  const domain = parts[1];
  if (domain === 'gmail.com') return true;
  if (domain === 'yahoo.com' || /^yahoo\.[a-z]{2,}(\.[a-z]{2})?$/.test(domain)) return true;
  return false;
}

/**
 * Validate strong password: min 8 chars, 1 uppercase, 1 lowercase, 1 number, 1 special char
 */
export function validateStrongPassword(password) {
  if (!password || typeof password !== 'string') {
    return { valid: false, message: 'Password is required.' };
  }
  if (password.length < 8) {
    return { valid: false, message: 'Password must be at least 8 characters long.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one uppercase letter (A-Z).' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one lowercase letter (a-z).' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one number (0-9).' };
  }
  if (!/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?~`]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one special character (!@#$%^&* etc).' };
  }
  return { valid: true };
}

/**
 * Sign up a new user with email, password, full name, and role ('host' | 'student')
 */
export async function signUp({ email, password, full_name, role }) {
  // Pre-validate email domain
  if (!isAllowedEmailDomain(email)) {
    throw new Error('Only @gmail and @yahoo email accounts are permitted on Rimostage.');
  }

  // Pre-validate password strength
  const pwdCheck = validateStrongPassword(password);
  if (!pwdCheck.valid) {
    throw new Error(pwdCheck.message);
  }

  // 1. Attempt server-side creation with instant email confirmation
  try {
    const apiBase = getApiBaseUrl();
    const res = await fetch(`${apiBase}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, full_name, role })
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      const result = await res.json();
      if (result.success) {
        // User registered with email_confirm: true! Sign in directly to establish active browser session
        const sb = await getSupabase();
        const loginRes = await sb.auth.signInWithPassword({ email, password });
        if (loginRes.error) throw loginRes.error;
        return loginRes.data;
      }
      if (result.fallbackToClient) {
        console.info('Switching to client SDK signup...');
      }
    } else if (res.status === 400 && contentType.includes('application/json')) {
      const result = await res.json();
      if (result.error && !result.error.includes('API key') && !result.error.includes('Unregistered')) {
        throw new Error(result.error);
      }
      console.warn('Server signup returned key notice, proceeding with client SDK:', result.error);
    }
  } catch (serverErr) {
    if (serverErr.message && !serverErr.message.includes('fetch') && !serverErr.message.includes('JSON') && !serverErr.message.includes('API key') && !serverErr.message.includes('Unregistered')) {
      throw serverErr;
    }
    console.warn('Server signup fallback to client SDK:', serverErr.message);
  }

  // 2. Fallback to client-side Supabase SDK
  const sb = await getSupabase();
  const { data, error } = await sb.auth.signUp({
    email,
    password,
    options: {
      data: {
        full_name,
        role: role || 'student'
      }
    }
  });

  if (error) {
    const isAlreadyRegistered = error.message && /already|exists|registered/i.test(error.message);
    if (isAlreadyRegistered && role === 'host') {
      const loginRes = await sb.auth.signInWithPassword({ email, password });
      if (loginRes.error || !loginRes.data?.user) {
        throw new Error('An account with this email already exists. Enter your existing password to upgrade to Instructor.');
      }
      const user = loginRes.data.user;
      const updatedName = full_name || user.user_metadata?.full_name || email.split('@')[0];
      await sb.auth.updateUser({ data: { full_name: updatedName, role: 'host' } });
      await sb.from('profiles').upsert({
        id: user.id,
        email: user.email,
        full_name: updatedName,
        role: 'host'
      });
      return loginRes.data;
    }
    throw error;
  }

  // Ensure profile row exists in public.profiles
  if (data?.user && data?.session) {
    try {
      await sb.from('profiles').upsert({
        id: data.user.id,
        email: data.user.email,
        full_name: full_name || email.split('@')[0],
        role: role || 'student'
      });
    } catch (profileErr) {
      console.warn('Profile creation fallback notice:', profileErr);
    }
  }

  return data;
}

/**
 * Sign in with email and password
 */
export async function signIn({ email, password }) {
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanPassword = password || '';

  // 1. Try server-assisted login first (avoids browser CDN/CORS/network quirks)
  try {
    const apiBase = getApiBaseUrl();
    const res = await fetch(`${apiBase}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, password: cleanPassword })
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const result = await res.json();
      if (res.ok && result.success && result.session) {
        // Sync session into client-side Supabase instance
        try {
          const sb = await getSupabase();
          await sb.auth.setSession({
            access_token: result.session.access_token,
            refresh_token: result.session.refresh_token
          });
        } catch (_) {}
        return result;
      } else if (result.error) {
        throw new Error(result.error);
      }
    }
  } catch (serverErr) {
    if (serverErr.message && (
      serverErr.message.toLowerCase().includes('credential') ||
      serverErr.message.toLowerCase().includes('password') ||
      serverErr.message.toLowerCase().includes('email')
    )) {
      throw serverErr;
    }
    console.warn('Server login fallback to client SDK:', serverErr.message);
  }

  // 2. Direct client-side SDK fallback
  const sb = await getSupabase();
  const { data, error } = await sb.auth.signInWithPassword({
    email: cleanEmail,
    password: cleanPassword
  });

  if (error) {
    const isAlreadyRegistered = error.message && /already|exists|registered/i.test(error.message);
    if (isAlreadyRegistered && role === 'host') {
      const loginRes = await sb.auth.signInWithPassword({ email, password });
      if (loginRes.error || !loginRes.data?.user) {
        throw new Error('An account with this email already exists. Enter your existing password to upgrade to Instructor.');
      }
      const user = loginRes.data.user;
      const updatedName = full_name || user.user_metadata?.full_name || email.split('@')[0];
      await sb.auth.updateUser({ data: { full_name: updatedName, role: 'host' } });
      await sb.from('profiles').upsert({
        id: user.id,
        email: user.email,
        full_name: updatedName,
        role: 'host'
      });
      return loginRes.data;
    }
    throw error;
  }
  return data;
}

/**
 * Sign out current user
 */
export async function signOut() {
  const sb = await getSupabase();
  await sb.auth.signOut();
  window.location.href = '/login.html';
}

/**
 * Guard page access based on role
 * @param {Object} options
 * @param {'host' | 'student' | null} options.requiredRole - Role needed to access page
 */
export async function protectPage(options = {}) {
  const { requiredRole = null } = options;
  const current = await getCurrentUser();

  if (!current) {
    // User is not logged in
    sessionStorage.setItem('rimostage_redirect_after_login', window.location.pathname + window.location.search);
    window.location.href = '/login.html';
    return null;
  }

  const { profile } = current;
  const userRole = profile?.role || 'student';

  // Role validation
  if (requiredRole && userRole !== requiredRole) {
    console.warn(`Role mismatch: user is "${userRole}", page requires "${requiredRole}"`);
    if (userRole === 'host') {
      window.location.href = '/host-dashboard.html';
    } else {
      window.location.href = '/student-dashboard.html';
    }
    return null;
  }

  // Populate UI user status badge and logout button if present
  updateNavUser(current);

  return current;
}

/**
 * Check if already logged in (used on login.html or landing page)
 */
export async function redirectIfAuthenticated() {
  const current = await getCurrentUser();
  if (current) {
    const role = current.profile?.role || 'student';
    const redirectUrl = sessionStorage.getItem('rimostage_redirect_after_login');
    sessionStorage.removeItem('rimostage_redirect_after_login');

    if (redirectUrl) {
      window.location.href = redirectUrl;
    } else if (role === 'host') {
      window.location.href = '/host-dashboard.html';
    } else {
      window.location.href = '/student-dashboard.html';
    }
  }
}

/**
 * Sign in using Google OAuth SSO
 */
export async function signInWithGoogle() {
  const sb = await getSupabase();
  const redirectUrl = window.location.origin + '/student-dashboard.html';
  const { data, error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: redirectUrl
    }
  });
  if (error) {
    const isAlreadyRegistered = error.message && /already|exists|registered/i.test(error.message);
    if (isAlreadyRegistered && role === 'host') {
      const loginRes = await sb.auth.signInWithPassword({ email, password });
      if (loginRes.error || !loginRes.data?.user) {
        throw new Error('An account with this email already exists. Enter your existing password to upgrade to Instructor.');
      }
      const user = loginRes.data.user;
      const updatedName = full_name || user.user_metadata?.full_name || email.split('@')[0];
      await sb.auth.updateUser({ data: { full_name: updatedName, role: 'host' } });
      await sb.from('profiles').upsert({
        id: user.id,
        email: user.email,
        full_name: updatedName,
        role: 'host'
      });
      return loginRes.data;
    }
    throw error;
  }
  return data;
}

/**
 * Updates navbar user profile elements
 */
function updateNavUser({ user, profile }) {
  const navUserEl = document.getElementById('nav-user');
  if (!navUserEl) return;

  const role = profile?.role || 'student';
  const name = profile?.full_name || user.email.split('@')[0];

  navUserEl.innerHTML = `
    <div class="user-badge">
      <span>${name}</span>
      <span class="badge-role badge-${role}">${role}</span>
    </div>
    <button id="logout-btn" class="btn btn-secondary btn-sm" title="Sign out">Log Out</button>
  `;

  document.getElementById('logout-btn')?.addEventListener('click', signOut);
}
