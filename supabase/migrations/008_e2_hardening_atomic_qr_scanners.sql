-- ============================================================================
-- Rimostage Migration 008 (E2 Hardening): Signed QR Versions, Atomic Inventory
-- Reservations, View Tokens & Door-Staff Scanner Links
-- Safe & idempotent: uses IF NOT EXISTS and CREATE OR REPLACE.
-- ============================================================================

-- 1. Extend tickets for QR rotation & unguessable view tokens
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS view_token TEXT;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS qr_version INT NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_view_token ON public.tickets(view_token);

-- 2. Ticket Reservations (prevents race-condition overselling during checkout)
CREATE TABLE IF NOT EXISTS public.ticket_reservations (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    tier_id UUID REFERENCES public.ticket_tiers(id) ON DELETE CASCADE,
    buyer_email TEXT NOT NULL,
    quantity INT NOT NULL DEFAULT 1,
    reference TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL DEFAULT 'reserved', -- 'reserved' | 'completed' | 'released' | 'expired'
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ticket_res_tier_status ON public.ticket_reservations(tier_id, status, expires_at);
ALTER TABLE public.ticket_reservations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Hosts view reservations for own events" ON public.ticket_reservations;
CREATE POLICY "Hosts view reservations for own events" ON public.ticket_reservations
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = ticket_reservations.event_id AND e.host_id = auth.uid()));

-- 3. Door-Staff Scan-Only Links
CREATE TABLE IF NOT EXISTS public.scanner_links (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    token TEXT UNIQUE NOT NULL,
    staff_name TEXT NOT NULL DEFAULT 'Door Staff',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scanner_links_token ON public.scanner_links(token);
ALTER TABLE public.scanner_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Hosts manage scanner links for own events" ON public.scanner_links;
CREATE POLICY "Hosts manage scanner links for own events" ON public.scanner_links
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = scanner_links.event_id AND e.host_id = auth.uid()))
    WITH CHECK (EXISTS (SELECT 1 FROM public.events e WHERE e.id = scanner_links.event_id AND e.host_id = auth.uid()));

-- 4. Atomic Inventory Reservation RPC (SELECT ... FOR UPDATE prevents overselling)
CREATE OR REPLACE FUNCTION public.reserve_ticket_tier(
    p_event_id UUID,
    p_tier_id UUID,
    p_buyer_email TEXT,
    p_quantity INT,
    p_reference TEXT,
    p_hold_minutes INT DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_tier RECORD;
    v_reserved_qty INT;
    v_existing_buyer_qty INT;
    v_remaining INT;
    v_email TEXT := LOWER(TRIM(p_buyer_email));
BEGIN
    IF p_quantity IS NULL OR p_quantity < 1 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Invalid quantity');
    END IF;

    -- Lock tier row to prevent concurrent overselling
    SELECT * INTO v_tier
    FROM public.ticket_tiers
    WHERE id = p_tier_id AND event_id = p_event_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_tier.is_active THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Ticket tier not found or inactive');
    END IF;

    IF v_tier.sale_start IS NOT NULL AND v_tier.sale_start > NOW() THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Ticket sales have not started yet');
    END IF;

    IF v_tier.sale_end IS NOT NULL AND v_tier.sale_end < NOW() THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Ticket sales have ended');
    END IF;

    -- Expire stale reservations
    UPDATE public.ticket_reservations
    SET status = 'expired'
    WHERE tier_id = p_tier_id AND status = 'reserved' AND expires_at < NOW();

    -- Sum active holds
    SELECT COALESCE(SUM(quantity), 0) INTO v_reserved_qty
    FROM public.ticket_reservations
    WHERE tier_id = p_tier_id AND status = 'reserved' AND expires_at >= NOW();

    -- Enforce per-person limit by email (issued valid/used tickets + active holds)
    SELECT (
        COALESCE((
            SELECT SUM(quantity) FROM public.tickets
            WHERE tier_id = p_tier_id AND LOWER(buyer_email) = v_email AND status IN ('valid', 'used')
        ), 0) +
        COALESCE((
            SELECT SUM(quantity) FROM public.ticket_reservations
            WHERE tier_id = p_tier_id AND LOWER(buyer_email) = v_email AND status = 'reserved' AND expires_at >= NOW()
        ), 0)
    ) INTO v_existing_buyer_qty;

    IF (v_existing_buyer_qty + p_quantity) > COALESCE(v_tier.per_person_limit, 5) THEN
        RETURN jsonb_build_object(
            'ok', false,
            'error', format('Per-person limit (%s) exceeded for %s', COALESCE(v_tier.per_person_limit, 5), v_email)
        );
    END IF;

    v_remaining := GREATEST(0, COALESCE(v_tier.quantity, 0) - COALESCE(v_tier.quantity_sold, 0) - v_reserved_qty);
    IF v_remaining < p_quantity THEN
        RETURN jsonb_build_object(
            'ok', false,
            'soldOut', v_remaining <= 0,
            'remaining', v_remaining,
            'error', CASE WHEN v_remaining <= 0 THEN 'Sold out! Join the waitlist.' ELSE format('Only %s ticket(s) remaining.', v_remaining) END
        );
    END IF;

    INSERT INTO public.ticket_reservations (event_id, tier_id, buyer_email, quantity, reference, status, expires_at)
    VALUES (p_event_id, p_tier_id, v_email, p_quantity, p_reference, 'reserved', NOW() + make_interval(mins => p_hold_minutes));

    RETURN jsonb_build_object(
        'ok', true,
        'price_kobo', v_tier.price_kobo,
        'tier_name', v_tier.name,
        'remaining', v_remaining - p_quantity
    );
END;
$$;
