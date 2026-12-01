-- LTS DOCUMENTI V1.0 — race-safe duplicate guard. APPLY TO QA FIRST; production
-- only after explicit authorization (see docs/lts-documenti-v1-release.md).
-- Mirrors the Edge pre-check: the same PDF bytes cannot be active twice for the
-- same driver and year. Archived (revoked) documents are excluded, so history is
-- preserved and no existing row is modified, published or deleted.
-- Pre-check on production 2026-11-30: 0 conflicting active rows.
create unique index if not exists lts_payroll_documents_active_unique_pdf
  on public.lts_payroll_documents (driver_id, document_year, sha256_hex)
  where state <> 'archived';
