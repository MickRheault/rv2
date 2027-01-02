-- Migration: Support resolutionReason and actorType in stage_change_proposal_with_report candidateOps
-- Issue: #298 (Auto-close stale unresolved candidates when a new complete proposal lands for the shop)
-- Note: Reuses existing 'excluded' candidate state and 'system' actor_type (no table/constraint changes).

CREATE OR REPLACE FUNCTION public.stage_change_proposal_with_report(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_shop_id UUID;
  v_agent_run_id TEXT;
  v_payload_digest TEXT;
  v_existing_proposal RECORD;
  v_existing_report RECORD;
  v_proposal_id UUID;
  v_report_id UUID;
  v_item JSONB;
  v_inserted_item_id UUID;
  v_item_map JSONB := '{}'::jsonb;
  v_cand_op JSONB;
  v_cand_id UUID;
  v_cand_map JSONB := '{}'::jsonb;
  v_entry JSONB;
  v_entry_id UUID;
  v_ref_client_id TEXT;
  v_superseded_id UUID;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin or service_role required';
  END IF;

  v_shop_id := (p_payload->>'shopId')::UUID;
  v_agent_run_id := p_payload->>'agentRunId';
  v_payload_digest := p_payload->>'payloadDigest';

  -- Check (shop_id, agent_run_id) idempotency
  SELECT id, payload_digest, status, coverage_status, reconciliation_status, application_status, version
  INTO v_existing_proposal
  FROM public.change_proposals
  WHERE shop_id = v_shop_id
    AND agent_run_id = v_agent_run_id
    AND payload_digest IS NOT NULL
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing_proposal.payload_digest = v_payload_digest THEN
      SELECT id, report_version, report_digest, server_counts
      INTO v_existing_report
      FROM public.reconciliation_reports
      WHERE proposal_id = v_existing_proposal.id;

      RETURN jsonb_build_object(
        'replayed', true,
        'proposalId', v_existing_proposal.id,
        'proposalVersion', v_existing_proposal.version,
        'proposalStatus', v_existing_proposal.status,
        'coverageStatus', v_existing_proposal.coverage_status,
        'reconciliationStatus', v_existing_proposal.reconciliation_status,
        'applicationStatus', v_existing_proposal.application_status,
        'reportId', v_existing_report.id,
        'reportVersion', v_existing_report.report_version,
        'reportDigest', v_existing_report.report_digest,
        'serverCounts', v_existing_report.server_counts
      );
    ELSE
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: Different payload already staged for shop % and agentRunId %', v_shop_id, v_agent_run_id
        USING ERRCODE = '23505';
    END IF;
  END IF;

  -- Supersede prior pending proposals for the same shop + scope
  IF jsonb_typeof(p_payload->'supersededProposalIds') = 'array' THEN
    FOR v_superseded_id IN
      SELECT (val #>> '{}')::UUID
      FROM jsonb_array_elements(p_payload->'supersededProposalIds') AS val
    LOOP
      UPDATE public.change_proposals
      SET status = 'superseded',
          version = version + 1
      WHERE id = v_superseded_id
        AND shop_id = v_shop_id
        AND status = 'pending';

      IF FOUND THEN
        INSERT INTO public.proposal_decision_events (
          proposal_id, shop_id, decision, proposal_version, notes
        )
        SELECT id, shop_id, 'supersede', version, 'Superseded by newer agentRunId ' || v_agent_run_id
        FROM public.change_proposals
        WHERE id = v_superseded_id;

        -- Revert any ready_for_proposal candidates linked to the superseded proposal back to open
        INSERT INTO public.unresolved_candidate_events (
          candidate_id, shop_id, event_type, actor_type, agent_run_id, proposal_id, previous_state, new_state, reason, issues_snapshot, evidence_snapshot
        )
        SELECT id, shop_id, 'proposal_superseded', 'system', v_agent_run_id, v_superseded_id, 'ready_for_proposal', 'open',
               'Linked pending proposal superseded before application', current_issues, latest_evidence
        FROM public.unresolved_candidates
        WHERE shop_id = v_shop_id
          AND state = 'ready_for_proposal'
          AND latest_proposal_id = v_superseded_id;

        UPDATE public.unresolved_candidates
        SET state = 'open',
            linked_proposal_item_id = NULL,
            version = version + 1
        WHERE shop_id = v_shop_id
          AND state = 'ready_for_proposal'
          AND latest_proposal_id = v_superseded_id;
      END IF;
    END LOOP;
  END IF;

  -- 1. Insert parent change_proposals row
  INSERT INTO public.change_proposals (
    shop_id,
    agent_run_id,
    source_url,
    raw_snapshot,
    status,
    coverage_status,
    reconciliation_status,
    application_status,
    payload_digest,
    summary_counts
  )
  VALUES (
    v_shop_id,
    v_agent_run_id,
    p_payload->>'sourceUrl',
    COALESCE(p_payload->'rawSnapshot', '{}'::jsonb),
    (p_payload->>'initialProposalStatus')::public.proposal_status,
    p_payload->>'coverageStatus',
    p_payload->>'reconciliationStatus',
    p_payload->>'applicationStatus',
    v_payload_digest,
    COALESCE(p_payload->'summaryCounts', '{"add":0,"update":0,"delist":0,"unchanged":0}'::jsonb)
  )
  RETURNING id INTO v_proposal_id;

  -- 2. Insert actionable change_proposal_items and map client_item_id -> id
  IF jsonb_typeof(p_payload->'items') = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'items')
    LOOP
      INSERT INTO public.change_proposal_items (
        proposal_id,
        client_item_id,
        entity_type,
        action,
        entity_id,
        brand_name,
        model_name,
        original_data,
        proposed_data,
        diff_summary,
        status
      )
      VALUES (
        v_proposal_id,
        NULLIF(v_item->>'client_item_id', ''),
        (v_item->>'entity_type')::public.proposal_entity_type,
        (v_item->>'action')::public.proposal_action,
        NULLIF(v_item->>'entity_id', '')::UUID,
        v_item->>'brand_name',
        v_item->>'model_name',
        v_item->'original_data',
        COALESCE(v_item->'proposed_data', '{}'::jsonb),
        v_item->'diff_summary',
        (v_item->>'status')::public.proposal_item_status
      )
      RETURNING id INTO v_inserted_item_id;

      IF NULLIF(v_item->>'client_item_id', '') IS NOT NULL THEN
        v_item_map := v_item_map || jsonb_build_object(v_item->>'client_item_id', v_inserted_item_id);
      END IF;
    END LOOP;
  END IF;

  -- 3. Apply candidate operations and record immutable candidate events
  IF jsonb_typeof(p_payload->'candidateOps') = 'array' THEN
    FOR v_cand_op IN SELECT * FROM jsonb_array_elements(p_payload->'candidateOps')
    LOOP
      IF (v_cand_op->>'mode') = 'insert' THEN
        INSERT INTO public.unresolved_candidates (
          shop_id,
          identity_key,
          brand_name,
          model_name,
          year,
          year_to,
          variant_label,
          source_identity,
          state,
          flagged_for_review,
          current_issues,
          next_action,
          latest_evidence,
          originating_run_id,
          originating_proposal_id,
          latest_run_id,
          latest_proposal_id,
          linked_proposal_item_id
        )
        VALUES (
          v_shop_id,
          NULLIF(v_cand_op->>'identityKey', ''),
          v_cand_op->>'brandName',
          v_cand_op->>'modelName',
          (v_cand_op->>'year')::INT,
          (v_cand_op->>'yearTo')::INT,
          NULLIF(v_cand_op->>'variantLabel', ''),
          COALESCE(v_cand_op->'sourceIdentity', '{}'::jsonb),
          v_cand_op->>'newState',
          COALESCE((v_cand_op->>'flaggedForReview')::BOOLEAN, false),
          COALESCE(v_cand_op->'issues', '[]'::jsonb),
          v_cand_op->>'nextAction',
          COALESCE(v_cand_op->'evidence', '[]'::jsonb),
          v_agent_run_id,
          v_proposal_id,
          v_agent_run_id,
          v_proposal_id,
          CASE
            WHEN NULLIF(v_cand_op->>'linkedClientItemId', '') IS NOT NULL
              THEN (v_item_map->>(v_cand_op->>'linkedClientItemId'))::UUID
            ELSE NULL
          END
        )
        RETURNING id INTO v_cand_id;
      ELSE
        v_cand_id := (v_cand_op->>'candidateId')::UUID;
        UPDATE public.unresolved_candidates
        SET state = v_cand_op->>'newState',
            flagged_for_review = COALESCE((v_cand_op->>'flaggedForReview')::BOOLEAN, flagged_for_review),
            current_issues = COALESCE(v_cand_op->'issues', current_issues),
            next_action = COALESCE(v_cand_op->>'nextAction', next_action),
            latest_evidence = COALESCE(v_cand_op->'evidence', latest_evidence),
            resolution_reason = CASE
              WHEN v_cand_op ? 'resolutionReason'
                THEN NULLIF(v_cand_op->>'resolutionReason', '')
              ELSE resolution_reason
            END,
            latest_run_id = v_agent_run_id,
            latest_proposal_id = v_proposal_id,
            linked_proposal_item_id = CASE
              WHEN NULLIF(v_cand_op->>'linkedClientItemId', '') IS NOT NULL
                THEN (v_item_map->>(v_cand_op->>'linkedClientItemId'))::UUID
              WHEN (v_cand_op->>'clearLinkedItem')::BOOLEAN IS TRUE
                THEN NULL
              ELSE linked_proposal_item_id
            END,
            version = version + 1
        WHERE id = v_cand_id
          AND shop_id = v_shop_id;
      END IF;

      IF NULLIF(v_cand_op->>'entryKey', '') IS NOT NULL THEN
        v_cand_map := v_cand_map || jsonb_build_object(v_cand_op->>'entryKey', v_cand_id);
      END IF;

      INSERT INTO public.unresolved_candidate_events (
        candidate_id,
        shop_id,
        event_type,
        actor_type,
        agent_run_id,
        proposal_id,
        previous_state,
        new_state,
        reason,
        issues_snapshot,
        evidence_snapshot
      )
      VALUES (
        v_cand_id,
        v_shop_id,
        v_cand_op->>'eventType',
        CASE
          WHEN (v_cand_op->>'actorType') IN ('agent', 'admin', 'system')
            THEN v_cand_op->>'actorType'
          ELSE 'agent'
        END,
        v_agent_run_id,
        v_proposal_id,
        NULLIF(v_cand_op->>'previousState', ''),
        v_cand_op->>'newState',
        NULLIF(v_cand_op->>'reason', ''),
        v_cand_op->'issues',
        v_cand_op->'evidence'
      );
    END LOOP;
  END IF;

  -- 4. Insert immutable reconciliation_reports snapshot
  INSERT INTO public.reconciliation_reports (
    proposal_id,
    shop_id,
    agent_run_id,
    schema_version,
    report_version,
    report_digest,
    scope,
    coverage,
    server_counts,
    raw_report
  )
  VALUES (
    v_proposal_id,
    v_shop_id,
    v_agent_run_id,
    1,
    1,
    p_payload->>'reportDigest',
    p_payload->'scope',
    p_payload->'coverage',
    p_payload->'serverCounts',
    p_payload->'rawReport'
  )
  RETURNING id INTO v_report_id;

  -- 5. Insert reconciliation_report_entries and reconciliation_entry_item_links
  IF jsonb_typeof(p_payload->'entries') = 'array' THEN
    FOR v_entry IN SELECT * FROM jsonb_array_elements(p_payload->'entries')
    LOOP
      INSERT INTO public.reconciliation_report_entries (
        report_id,
        proposal_id,
        entry_index,
        entry_key,
        brand_name,
        model_name,
        year,
        year_to,
        variant_label,
        existing_motorcycle_id,
        candidate_id,
        disposition,
        compared_attributes,
        issues,
        next_action,
        reason,
        duplicate_of_entry_key,
        duplicate_of_motorcycle_id,
        evidence
      )
      VALUES (
        v_report_id,
        v_proposal_id,
        (v_entry->>'entryIndex')::INT,
        v_entry->>'entryKey',
        v_entry->>'brandName',
        v_entry->>'modelName',
        NULLIF(v_entry->>'year', '')::INT,
        NULLIF(v_entry->>'yearTo', '')::INT,
        NULLIF(v_entry->>'variantLabel', ''),
        NULLIF(v_entry->>'existingMotorcycleId', '')::UUID,
        COALESCE(
          NULLIF(v_entry->>'candidateId', '')::UUID,
          (v_cand_map->>(v_entry->>'entryKey'))::UUID
        ),
        v_entry->>'disposition',
        v_entry->'comparedAttributes',
        v_entry->'issues',
        NULLIF(v_entry->>'nextAction', ''),
        NULLIF(v_entry->>'reason', ''),
        NULLIF(v_entry->>'duplicateOfEntryKey', ''),
        NULLIF(v_entry->>'duplicateOfMotorcycleId', '')::UUID,
        COALESCE(v_entry->'evidence', '[]'::jsonb)
      )
      RETURNING id INTO v_entry_id;

      IF jsonb_typeof(v_entry->'proposalItemRefs') = 'array' THEN
        FOR v_ref_client_id IN
          SELECT val #>> '{}'
          FROM jsonb_array_elements(v_entry->'proposalItemRefs') AS val
        LOOP
          IF NOT (v_item_map ? v_ref_client_id) THEN
            RAISE EXCEPTION 'Missing item ref % for reconciliation entry', v_ref_client_id
              USING ERRCODE = 'P0001';
          END IF;
          INSERT INTO public.reconciliation_entry_item_links (
            entry_id,
            proposal_item_id,
            client_item_id
          )
          VALUES (
            v_entry_id,
            (v_item_map->>v_ref_client_id)::UUID,
            v_ref_client_id
          );
        END LOOP;
      END IF;
    END LOOP;
  END IF;

  -- 6. Persist learned extraction hints atomically ONLY after full validation & staging succeed
  IF jsonb_typeof(p_payload->'learnedConfig') = 'object' THEN
    INSERT INTO public.shop_agent_configs (
      shop_id,
      source_url,
      extraction_hints
    )
    VALUES (
      v_shop_id,
      COALESCE(NULLIF(p_payload->'learnedConfig'->>'discoveredSourceUrl', ''), p_payload->>'sourceUrl'),
      NULLIF(p_payload->'learnedConfig'->>'extractionHints', '')
    )
    ON CONFLICT (shop_id) DO UPDATE
    SET extraction_hints = COALESCE(NULLIF(p_payload->'learnedConfig'->>'extractionHints', ''), public.shop_agent_configs.extraction_hints),
        source_url = COALESCE(NULLIF(p_payload->'learnedConfig'->>'discoveredSourceUrl', ''), public.shop_agent_configs.source_url);
  END IF;

  RETURN jsonb_build_object(
    'replayed', false,
    'proposalId', v_proposal_id,
    'proposalVersion', 1,
    'proposalStatus', p_payload->>'initialProposalStatus',
    'coverageStatus', p_payload->>'coverageStatus',
    'reconciliationStatus', p_payload->>'reconciliationStatus',
    'applicationStatus', p_payload->>'applicationStatus',
    'reportId', v_report_id,
    'reportVersion', 1,
    'reportDigest', p_payload->>'reportDigest',
    'serverCounts', p_payload->'serverCounts'
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.stage_change_proposal_with_report(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stage_change_proposal_with_report(JSONB) TO service_role;
