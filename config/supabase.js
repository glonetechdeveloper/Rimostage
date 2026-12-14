import { createClient } from '@supabase/supabase-js';
import { supabaseUrl, supabaseKey, supabaseAnonKey } from './env.js';

/**
 * Initialize Supabase Admin Client (if configured).
 */
export const supabase = (supabaseUrl && supabaseKey && !supabaseUrl.includes('placeholder'))
  ? createClient(supabaseUrl, supabaseKey)
  : null;

/**
 * Create a short-lived anon/auth client for password verification or user login.
 */
export function createSupabaseAuthClient({ persistSession = true } = {}) {
  const key = process.env.SUPABASE_ANON_KEY || supabaseAnonKey || supabaseKey;
  return createClient(
    process.env.SUPABASE_URL || supabaseUrl,
    key,
    persistSession ? undefined : { auth: { persistSession: false } }
  );
}
