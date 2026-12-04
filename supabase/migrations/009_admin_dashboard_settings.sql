-- ============================================================================
-- Rimostage Migration 009: Production Admin Dashboard Settings & Soft-Archive
-- Safe & idempotent: uses IF NOT EXISTS.
-- ============================================================================

ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS feature_flags JSONB DEFAULT '{"guest_join":true,"ticketing":true,"cohorts":true,"storefronts":true,"mux_replays":true,"waitlist":true}'::jsonb;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS maintenance_mode BOOLEAN DEFAULT FALSE;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS maintenance_banner TEXT DEFAULT '';
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS max_upload_mb INT DEFAULT 12;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS default_max_attendees INT DEFAULT 100;

ALTER TABLE public.events ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.admin_audit_logs ADD COLUMN IF NOT EXISTS admin_actor_email TEXT;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS resolution_note TEXT;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS resolved_by TEXT;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;
