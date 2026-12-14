-- ==============================================================================
-- GREENVERSE MIGRATION 15: AUTHENTICATION TRIGGER & PROFILE SAFETY HARDENING
-- File: supabase/migrations/15_auth_system_hardening.sql
-- Description:
--   Idempotent, additive authentication hardening migration:
--   1. Ensures public.handle_new_user() safely creates the public.profiles row
--      and defensively initializes wallet/impact tables only if present, so user
--      signups never fail due to partial schema deployments.
--   2. Re-attaches on_auth_user_created and on_auth_user_email_updated triggers
--      on auth.users unconditionally.
--   3. Preserves strict RLS and least-privilege grants on public.profiles and
--      public.public_profiles.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
    -- 1. Create or update profile (canonical identity record)
    INSERT INTO public.profiles (
        id, full_name, email, role, avatar_url, organization, created_at, updated_at
    )
    VALUES (
        NEW.id,
        COALESCE(
            NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
            NULLIF(TRIM(NEW.raw_user_meta_data->>'name'), ''),
            NULLIF(split_part(NEW.email, '@', 1), ''),
            'Citizen Forester'
        ),
        NEW.email,
        'Citizen Forester',
        COALESCE(
            NULLIF(NEW.raw_user_meta_data->>'avatar_url', ''),
            NULLIF(NEW.raw_user_meta_data->>'picture', ''),
            ''
        ),
        COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'organization'), ''), ''),
        NOW(),
        NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
        email        = COALESCE(EXCLUDED.email, public.profiles.email),
        full_name    = COALESCE(NULLIF(public.profiles.full_name, ''), EXCLUDED.full_name),
        avatar_url   = COALESCE(NULLIF(public.profiles.avatar_url, ''), EXCLUDED.avatar_url),
        organization = COALESCE(NULLIF(public.profiles.organization, ''), EXCLUDED.organization),
        updated_at   = NOW();

    -- 2. Initialize green wallet if table exists
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'user_wallets'
    ) THEN
        INSERT INTO public.user_wallets (
            user_id,
            green_points_balance,
            total_points_earned,
            total_points_redeemed,
            pending_points,
            currency,
            is_locked,
            last_activity_at,
            created_at
        )
        VALUES (
            NEW.id,
            100,
            100,
            0,
            0,
            'VERD_PTS',
            FALSE,
            NOW(),
            NOW()
        )
        ON CONFLICT (user_id) DO NOTHING;
    END IF;

    -- 3. Record welcome bonus ledger transaction if table exists
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'wallet_transactions'
    ) THEN
        INSERT INTO public.wallet_transactions (
            user_id,
            transaction_type,
            amount,
            status,
            reference_id,
            reference_type,
            description,
            balance_after,
            audit_hash,
            created_at
        )
        SELECT
            NEW.id,
            'welcome_bonus',
            100,
            'completed',
            NEW.id::text,
            'signup',
            'Welcome to Greenverse: Starter Forest Stewardship Points',
            100,
            encode(sha256((NEW.id::text || 'welcome_bonus' || NOW()::text)::bytea), 'hex'),
            NOW()
        WHERE NOT EXISTS (
            SELECT 1 FROM public.wallet_transactions
            WHERE user_id = NEW.id AND transaction_type = 'welcome_bonus'
        );
    END IF;

    -- 4. Initialize personal impact metrics baseline if table exists
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'personal_impact_metrics'
    ) THEN
        INSERT INTO public.personal_impact_metrics (
            user_id,
            trees_planted_total,
            trees_verified,
            green_points_earned,
            last_synced_at
        )
        VALUES (
            NEW.id,
            0,
            0,
            100,
            NOW()
        )
        ON CONFLICT (user_id) DO NOTHING;
    END IF;

    RETURN NEW;
END;
$$;

-- Guarantee auth.users triggers are attached
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();

DROP TRIGGER IF EXISTS on_auth_user_email_updated ON auth.users;
CREATE TRIGGER on_auth_user_email_updated
    AFTER UPDATE OF email ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_user_email_change();
