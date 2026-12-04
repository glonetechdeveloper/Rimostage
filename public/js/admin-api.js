/**
 * Rimostage Admin API Service
 * Handles Supabase JWT + optional Admin Key headers and safe JSON parsing.
 */
import { getSupabase, getApiBaseUrl, parseJsonResponse } from './supabase.js';

export function getAdminKey() {
  return sessionStorage.getItem('rimostage_admin_key') || '';
}

export function setAdminKey(key) {
  if (key) sessionStorage.setItem('rimostage_admin_key', key.trim());
  else sessionStorage.removeItem('rimostage_admin_key');
}

export async function adminFetch(endpoint, options = {}) {
  const sb = await getSupabase().catch(() => null);
  let token = '';
  if (sb) {
    const { data } = await sb.auth.getSession().catch(() => ({ data: null }));
    token = data?.session?.access_token || '';
  }

  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const adminKey = getAdminKey();
  if (adminKey) headers['x-admin-key'] = adminKey;

  const base = getApiBaseUrl();
  const url = endpoint.startsWith('http') ? endpoint : `${base}${endpoint}`;
  const res = await fetch(url, { ...options, headers });
  const data = await parseJsonResponse(res);
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export function downloadCsv(filename, rows) {
  if (!rows || rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const csvLines = [
    headers.join(','),
    ...rows.map(r => headers.map(h => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(','))
  ];
  const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}
