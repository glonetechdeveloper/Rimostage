-- ============================================================================
-- Rimostage Migration 003 (E3): Split Payouts, Coupons, Bundles, Subscriptions
-- Safe & idempotent: uses IF NOT EXISTS and DROP POLICY IF EXISTS.
-- ============================================================================

-- 1. Configurable Platform Fee Settings (single source of truth)
CREATE TABLE IF NOT EXISTS public.platform_settings (
    key TEXT PRIMARY KEY,
    platform_fee_percent NUMERIC NOT NULL DEFAULT 10,
    platform_fee_fixed_kobo BIGINT NOT NULL DEFAULT 0,
    default_currency TEXT NOT NULL DEFAULT 'NGN',
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.platform_settings (key, platform_fee_percent, platform_fee_fixed_kobo, default_currency)
VALUES ('default', 10, 0, 'NGN')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read platform_settings" ON public.platform_settings;
CREATE POLICY "Public read platform_settings" ON public.platform_settings
    FOR SELECT TO anon, authenticated USING (true);

-- 2. Coupons & Discount Codes
CREATE TABLE IF NOT EXISTS public.coupons (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    code TEXT UNIQUE NOT NULL,
    discount_type TEXT NOT NULL DEFAULT 'percentage', -- 'percentage' | 'fixed'
    discount_value BIGINT NOT NULL DEFAULT 0,
    max_uses INT,
    used_count INT NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ,
    item_type TEXT,
    item_id TEXT,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coupons_code ON public.coupons(code);
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Hosts manage own coupons" ON public.coupons;
CREATE POLICY "Hosts manage own coupons" ON public.coupons
    FOR ALL TO authenticated USING (auth.uid() = host_id) WITH CHECK (auth.uid() = host_id);

-- 3. Bundles & Pay-What-You-Want
CREATE TABLE IF NOT EXISTS public.bundles (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    price_kobo BIGINT NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'NGN',
    items JSONB DEFAULT '[]'::jsonb,
    is_pwyw BOOLEAN DEFAULT FALSE,
    min_price_kobo BIGINT DEFAULT 0,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.bundles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read active bundles" ON public.bundles;
CREATE POLICY "Public read active bundles" ON public.bundles
    FOR SELECT TO anon, authenticated USING (active = TRUE);

DROP POLICY IF EXISTS "Hosts manage own bundles" ON public.bundles;
CREATE POLICY "Hosts manage own bundles" ON public.bundles
    FOR ALL TO authenticated USING (auth.uid() = host_id) WITH CHECK (auth.uid() = host_id);

-- 4. Subscriptions / Memberships (Paystack Plans)
CREATE TABLE IF NOT EXISTS public.subscriptions (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    plan_name TEXT NOT NULL,
    interval TEXT NOT NULL DEFAULT 'monthly', -- 'monthly' | 'yearly'
    amount_kobo BIGINT NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'NGN',
    paystack_plan_code TEXT,
    paystack_subscription_code TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    current_period_end TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_user_id ON public.subscriptions(user_id);
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own subscriptions" ON public.subscriptions;
CREATE POLICY "Users view own subscriptions" ON public.subscriptions
    FOR SELECT TO authenticated USING (auth.uid() = user_id OR auth.uid() = host_id);

-- 5. Host Payout Ledger
CREATE TABLE IF NOT EXISTS public.payouts (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    payment_id UUID,
    reference TEXT,
    gross_amount_kobo BIGINT NOT NULL DEFAULT 0,
    platform_fee_kobo BIGINT NOT NULL DEFAULT 0,
    processing_fee_kobo BIGINT NOT NULL DEFAULT 0,
    net_host_kobo BIGINT NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'NGN',
    fee_bearer TEXT NOT NULL DEFAULT 'host',
    subaccount_code TEXT,
    status TEXT NOT NULL DEFAULT 'settled',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payouts_host_id ON public.payouts(host_id);
ALTER TABLE public.payouts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Hosts view own payouts" ON public.payouts;
CREATE POLICY "Hosts view own payouts" ON public.payouts
    FOR SELECT TO authenticated USING (auth.uid() = host_id);

-- 6. Safe column additions to profiles & payments
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS fee_bearer TEXT DEFAULT 'host';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS preferred_currency TEXT DEFAULT 'NGN';

ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS coupon_code TEXT;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS discount_kobo BIGINT DEFAULT 0;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS platform_fee_kobo BIGINT DEFAULT 0;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS processing_fee_kobo BIGINT DEFAULT 0;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS fee_bearer TEXT DEFAULT 'host';
