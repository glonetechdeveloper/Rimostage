/**
 * Authentication & Role Guard System for Rimostage
 */
import { getSupabase, getCurrentUser } from './supabase.js';

/**
 * Sign up a new user with email, password, full name, and role ('host' | 'student')
 */
export async function signUp({ email, password, full_name, role }) {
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

  if (error) throw error;

  // Ensure profile row exists in public.profiles
  if (data?.user) {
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
  const sb = await getSupabase();
  const { data, error } = await sb.auth.signInWithPassword({
    email,
    password
  });

  if (error) throw error;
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
