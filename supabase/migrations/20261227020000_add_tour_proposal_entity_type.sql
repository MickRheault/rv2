-- Migration: Add 'tour' to public.proposal_entity_type enum
-- Spec: docs/specs/2026-12-27-tours-on-shop-page-spec.md (Section 9)

ALTER TYPE public.proposal_entity_type ADD VALUE IF NOT EXISTS 'tour';
