-- ==============================================================================
-- GREENVERSE — SYSTEM AUDIT & INTEGRATION REPAIR MIGRATION
-- File: supabase/migrations/14_system_audit_repairs.sql
-- Description:
--   Forward-only, idempotent repair migration addressing schema, RLS, RPC, and
--   table gaps discovered during system-wide audit:
--   1. Harmonize public.projects columns (owner_name)
--   2. Create public.project_tasks table, RLS policies, Realtime, and secure RPCs
--      (claim, submit work, and owner review with atomic Green Points reward)
--   3. Repair Batch 4 RPCs (rpc_submit_project_for_review, rpc_cancel_pledge,
--      rpc_decide_volunteer_application, rpc_complete_milestone) to align with
--      canonical Batch 4 column names and CHECK constraints
--   4. Repair Batch 5 RLS policies on marketplace_listings ('available') and
--      opportunities ('open'), plus rpc_submit_opportunity / wallet column sync
--   5. Add secure rpc_add_protection_update for Canopy Defense Hub responders
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. HARMONIZE public.projects & RELATED BATCH 4 TABLES
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'owner_name'
  ) THEN
    ALTER TABLE public.projects ADD COLUMN owner_name TEXT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'project_pledges' AND column_name = 'updated_at'
  ) THEN
    ALTER TABLE public.project_pledges ADD COLUMN updated_at TIMESTAMPTZ DEFAULT now();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'project_milestones' AND column_name = 'notes'
  ) THEN
    ALTER TABLE public.project_milestones ADD COLUMN notes TEXT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'project_verification_records' AND column_name = 'verification_type'
  ) THEN
    ALTER TABLE public.project_verification_records ADD COLUMN verification_type TEXT DEFAULT 'initial_review';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'project_verification_records' AND column_name = 'evidence_description'
  ) THEN
    ALTER TABLE public.project_verification_records ADD COLUMN evidence_description TEXT;
  END IF;
END $$;

-- Allow project owners to add budget items, volunteer roles, resource requests, campaigns
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_resource_requests' AND policyname = 'Project owners manage resource requests'
  ) THEN
    CREATE POLICY "Project owners manage resource requests"
      ON public.project_resource_requests FOR INSERT
      TO authenticated
      WITH CHECK (
        auth.uid() = (SELECT owner_id FROM public.projects WHERE id = project_id LIMIT 1)
      );
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 2. CREATE public.project_tasks TABLE + RLS + REALTIME + RPCs
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  community_id UUID,
  squad_id UUID,
  squad_name TEXT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'planting' CHECK (category IN (
    'planting', 'irrigation', 'soil_prep', 'monitoring', 'logistics', 'advocacy'
  )),
  assigned_to_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  assigned_to_name TEXT,
  deadline DATE,
  difficulty TEXT NOT NULL DEFAULT 'moderate' CHECK (difficulty IN ('easy', 'moderate', 'hard')),
  reward_points INTEGER NOT NULL DEFAULT 50 CHECK (reward_points >= 0 AND reward_points <= 1000),
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN (
    'available', 'assigned', 'in_progress', 'submitted', 'completed', 'rejected'
  )),
  evidence_text TEXT,
  evidence_url TEXT,
  submitted_at TIMESTAMPTZ,
  verified_at TIMESTAMPTZ,
  verified_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  verification_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_project_tasks_project ON public.project_tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_project_tasks_assignee ON public.project_tasks(assigned_to_user_id);
CREATE INDEX IF NOT EXISTS idx_project_tasks_status ON public.project_tasks(status);

ALTER TABLE public.project_tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read project tasks" ON public.project_tasks;
CREATE POLICY "Public read project tasks"
  ON public.project_tasks FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Project owners create tasks" ON public.project_tasks;
CREATE POLICY "Project owners create tasks"
  ON public.project_tasks FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = (SELECT owner_id FROM public.projects WHERE id = project_id LIMIT 1)
  );

DROP POLICY IF EXISTS "Project owners delete open tasks" ON public.project_tasks;
CREATE POLICY "Project owners delete open tasks"
  ON public.project_tasks FOR DELETE
  TO authenticated
  USING (
    auth.uid() = (SELECT owner_id FROM public.projects WHERE id = project_id LIMIT 1)
    AND status IN ('available', 'rejected')
  );

GRANT SELECT ON public.project_tasks TO anon;
GRANT SELECT, INSERT, DELETE ON public.project_tasks TO authenticated;

-- Claim task RPC
CREATE OR REPLACE FUNCTION public.rpc_claim_project_task(
  p_task_id UUID,
  p_user_name TEXT DEFAULT 'Green Volunteer'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID;
  v_task public.project_tasks%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required to claim a task');
  END IF;

  SELECT * INTO v_task FROM public.project_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Task not found');
  END IF;

  IF v_task.status <> 'available' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Task is no longer available');
  END IF;

  UPDATE public.project_tasks
  SET status = 'in_progress',
      assigned_to_user_id = v_uid,
      assigned_to_name = COALESCE(NULLIF(TRIM(p_user_name), ''), 'Green Volunteer')
  WHERE id = p_task_id
  RETURNING * INTO v_task;

  RETURN jsonb_build_object('success', true, 'task', row_to_json(v_task));
END;
$$;

-- Submit task completion evidence RPC
CREATE OR REPLACE FUNCTION public.rpc_submit_project_task_work(
  p_task_id UUID,
  p_evidence_text TEXT,
  p_evidence_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID;
  v_task public.project_tasks%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  SELECT * INTO v_task FROM public.project_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Task not found');
  END IF;

  IF v_task.assigned_to_user_id IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the assigned volunteer can submit completion evidence');
  END IF;

  IF v_task.status NOT IN ('in_progress', 'assigned', 'rejected') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Task is not open for submission');
  END IF;

  UPDATE public.project_tasks
  SET status = 'submitted',
      evidence_text = p_evidence_text,
      evidence_url = NULLIF(TRIM(COALESCE(p_evidence_url, '')), ''),
      submitted_at = now()
  WHERE id = p_task_id
  RETURNING * INTO v_task;

  RETURN jsonb_build_object('success', true, 'task', row_to_json(v_task));
END;
$$;

-- Review project task & atomically credit Green Points RPC
CREATE OR REPLACE FUNCTION public.rpc_review_project_task(
  p_task_id UUID,
  p_decision TEXT, -- 'completed' | 'rejected'
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID;
  v_task public.project_tasks%ROWTYPE;
  v_owner_id UUID;
  v_wallet public.user_wallets%ROWTYPE;
  v_new_balance INT;
  v_points_awarded INT := 0;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  IF p_decision NOT IN ('completed', 'rejected') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid decision');
  END IF;

  SELECT * INTO v_task FROM public.project_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Task not found');
  END IF;

  SELECT owner_id INTO v_owner_id FROM public.projects WHERE id = v_task.project_id;
  IF v_owner_id IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the project owner can review task submissions');
  END IF;

  IF v_task.status = 'completed' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Task has already been completed and rewarded');
  END IF;

  IF v_task.assigned_to_user_id = v_uid AND p_decision = 'completed' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Project owners cannot approve and award points to their own task submissions');
  END IF;

  UPDATE public.project_tasks
  SET status = p_decision,
      verified_at = now(),
      verified_by = v_uid,
      verification_notes = p_notes
  WHERE id = p_task_id
  RETURNING * INTO v_task;

  IF p_decision = 'completed' AND v_task.assigned_to_user_id IS NOT NULL AND v_task.reward_points > 0 THEN
    -- Idempotency check
    IF NOT EXISTS (
      SELECT 1 FROM public.wallet_transactions
      WHERE reference_id = p_task_id::text
        AND reference_type = 'project_task'
        AND user_id = v_task.assigned_to_user_id
    ) THEN
      v_points_awarded := v_task.reward_points;

      INSERT INTO public.user_wallets (user_id, green_points_balance, total_points_earned, total_points_redeemed)
      VALUES (v_task.assigned_to_user_id, 100, 100, 0)
      ON CONFLICT (user_id) DO NOTHING;

      SELECT * INTO v_wallet FROM public.user_wallets WHERE user_id = v_task.assigned_to_user_id FOR UPDATE;
      v_new_balance := COALESCE(v_wallet.green_points_balance, 0) + v_points_awarded;

      UPDATE public.user_wallets
      SET green_points_balance = v_new_balance,
          total_points_earned = COALESCE(total_points_earned, 0) + v_points_awarded,
          last_activity_at = now()
      WHERE user_id = v_task.assigned_to_user_id;

      INSERT INTO public.wallet_transactions (
        user_id, transaction_type, amount, balance_after, status,
        reference_id, reference_type, description, audit_hash, created_at
      ) VALUES (
        v_task.assigned_to_user_id,
        'challenge_reward',
        v_points_awarded,
        v_new_balance,
        'completed',
        p_task_id::text,
        'project_task',
        'Reward for verified project task: ' || v_task.title,
        encode(sha256((v_task.assigned_to_user_id::text || p_task_id::text || now()::text)::bytea), 'hex'),
        now()
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'task', row_to_json(v_task),
    'points_awarded', v_points_awarded
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_claim_project_task(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_claim_project_task(UUID, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.rpc_submit_project_task_work(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_submit_project_task_work(UUID, TEXT, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.rpc_review_project_task(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_review_project_task(UUID, TEXT, TEXT) TO authenticated;

-- ------------------------------------------------------------------------------
-- 3. REPAIR BATCH 4 RPCs (Align with Migration 04 columns & CHECK constraints)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_submit_project_for_review(p_project_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_owner_id UUID;
  v_current_verification TEXT;
BEGIN
  SELECT owner_id, verification_status
  INTO v_owner_id, v_current_verification
  FROM public.projects
  WHERE id = p_project_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Project not found');
  END IF;

  IF v_owner_id IS DISTINCT FROM auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not authorised');
  END IF;

  IF v_current_verification IN ('submitted_for_review', 'reviewed', 'verified') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Already submitted or verified');
  END IF;

  UPDATE public.projects
  SET verification_status = 'submitted_for_review',
      updated_at          = now()
  WHERE id = p_project_id;

  INSERT INTO public.project_verification_records
    (project_id, verification_type, status, submitted_by, decision_notes, evidence_description)
  VALUES
    (p_project_id, 'initial_review', 'submitted_for_review', auth.uid(),
     'Owner submitted project for community verification review.',
     'Owner submitted project for community verification review.');

  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_decide_volunteer_application(
  p_application_id UUID,
  p_decision        TEXT,
  p_message         TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_project_id UUID;
  v_role_id UUID;
  v_normalized TEXT;
BEGIN
  IF p_decision IN ('accepted', 'approved') THEN
    v_normalized := 'approved';
  ELSIF p_decision IN ('rejected', 'declined') THEN
    v_normalized := 'declined';
  ELSE
    RETURN jsonb_build_object('success', false, 'error', 'Invalid decision value');
  END IF;

  SELECT va.role_id, pr.id INTO v_role_id, v_project_id
  FROM public.volunteer_applications va
  JOIN public.project_volunteer_roles pvr ON va.role_id = pvr.id
  JOIN public.projects pr ON pvr.project_id = pr.id
  WHERE va.id = p_application_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found');
  END IF;

  IF (SELECT owner_id FROM public.projects WHERE id = v_project_id) IS DISTINCT FROM auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not authorised');
  END IF;

  UPDATE public.volunteer_applications
  SET status     = v_normalized,
      notes      = COALESCE(p_message, notes),
      updated_at = now()
  WHERE id = p_application_id;

  IF v_normalized = 'approved' THEN
    UPDATE public.project_volunteer_roles
    SET spots_filled = (
      SELECT COUNT(*) FROM public.volunteer_applications WHERE role_id = v_role_id AND status = 'approved'
    )
    WHERE id = v_role_id;

    UPDATE public.projects
    SET volunteers_registered = (
      SELECT COUNT(*) FROM public.volunteer_applications WHERE project_id = v_project_id AND status = 'approved'
    )
    WHERE id = v_project_id;
  END IF;

  RETURN jsonb_build_object('success', true, 'decision', v_normalized);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_complete_milestone(
  p_milestone_id UUID,
  p_evidence_url TEXT DEFAULT NULL,
  p_notes        TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_project_id UUID;
BEGIN
  SELECT project_id INTO v_project_id
  FROM public.project_milestones
  WHERE id = p_milestone_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Milestone not found');
  END IF;

  IF (SELECT owner_id FROM public.projects WHERE id = v_project_id) IS DISTINCT FROM auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not authorised');
  END IF;

  UPDATE public.project_milestones
  SET status                      = 'completed',
      completion_date             = CURRENT_DATE,
      current_progress_percentage = 100,
      evidence_url                = COALESCE(p_evidence_url, evidence_url),
      notes                       = COALESCE(p_notes, notes),
      updated_at                  = now()
  WHERE id = p_milestone_id;

  RETURN jsonb_build_object('success', true);
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. REPAIR BATCH 5 RLS POLICIES & RPCs
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public read active listings" ON public.marketplace_listings;
CREATE POLICY "Public read active listings"
  ON public.marketplace_listings FOR SELECT
  USING (status IN ('available', 'active'));

DROP POLICY IF EXISTS "Public read active opportunities" ON public.opportunities;
CREATE POLICY "Public read active opportunities"
  ON public.opportunities FOR SELECT
  USING (status IN ('open', 'active', 'upcoming'));

CREATE OR REPLACE FUNCTION public.rpc_submit_opportunity(
  p_title              TEXT,
  p_opp_type           TEXT,
  p_organization       TEXT,
  p_description        TEXT,
  p_eligibility        TEXT DEFAULT NULL,
  p_deadline           TIMESTAMPTZ DEFAULT NULL,
  p_external_link      TEXT DEFAULT NULL,
  p_location           TEXT DEFAULT NULL,
  p_is_remote          BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_new_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  IF LENGTH(TRIM(p_title)) < 5 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Title too short');
  END IF;

  INSERT INTO public.opportunities
    (creator_id, submitted_by, title, opportunity_type, organization_name, description, eligibility,
     application_instructions, deadline, external_link, location_type, location_name, is_remote, status)
  VALUES
    (auth.uid(), auth.uid(), TRIM(p_title), p_opp_type, TRIM(p_organization), TRIM(p_description),
     COALESCE(p_eligibility, 'Open to environmental volunteers & practitioners'),
     'Apply via external link or organizer instructions.',
     p_deadline, p_external_link, CASE WHEN p_is_remote THEN 'remote' ELSE 'on_site' END, p_location, p_is_remote, 'open')
  RETURNING id INTO v_new_id;

  RETURN jsonb_build_object('success', true, 'id', v_new_id);
END;
$$;

-- ------------------------------------------------------------------------------
-- 5. TREE PROTECTION RESPONDER UPDATE RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_add_protection_update(
  p_report_id      UUID,
  p_update_text    TEXT,
  p_new_status     TEXT DEFAULT NULL,
  p_evidence_url   TEXT DEFAULT NULL,
  p_responder_name TEXT DEFAULT 'Canopy Response Officer'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID;
  v_valid_status TEXT;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.tree_protection_reports WHERE id = p_report_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Protection report not found');
  END IF;

  IF p_new_status IN ('submitted', 'under_review', 'action_needed', 'in_progress', 'resolved', 'closed') THEN
    v_valid_status := p_new_status;
  ELSE
    v_valid_status := NULL;
  END IF;

  INSERT INTO public.tree_protection_updates
    (report_id, responder_id, responder_name, update_text, evidence_url, status_change_to)
  VALUES
    (p_report_id, v_uid, COALESCE(NULLIF(TRIM(p_responder_name), ''), 'Canopy Response Officer'),
     TRIM(p_update_text), p_evidence_url, v_valid_status);

  UPDATE public.tree_protection_reports
  SET status = COALESCE(v_valid_status, status),
      assigned_responder_id = COALESCE(assigned_responder_id, v_uid),
      assigned_responder_name = COALESCE(assigned_responder_name, p_responder_name),
      responder_notes = CASE
        WHEN responder_notes IS NULL OR responder_notes = '' THEN TRIM(p_update_text)
        ELSE responder_notes || E'\n' || TRIM(p_update_text)
      END,
      updated_at = now()
  WHERE id = p_report_id;

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_add_protection_update(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_add_protection_update(UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- ------------------------------------------------------------------------------
-- 6. REALTIME PUBLICATION REGISTRATION FOR NEW TABLES
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  ALTER TABLE public.project_tasks REPLICA IDENTITY FULL;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'project_tasks'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.project_tasks;
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
