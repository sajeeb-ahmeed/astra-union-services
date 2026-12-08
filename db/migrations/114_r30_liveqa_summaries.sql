-- R30 live-QA bugfix (HIGH 1): public_service_summaries() leaked test/demo
-- policies into citizen-facing fee cards and the /fees chart.
--
-- The aggregate used to span ALL ACTIVE tenants, while the per-office
-- endpoints (GET /offices/:slug, GET /services/:no/office-info) only list
-- ACTIVE + VERIFIED offices and drop demo offices in official mode — so a
-- second (test/demo/unverified) tenant's policy showed up inside the
-- aggregate (live proof 2026-12-08: offices=2 for svc42) while the
-- per-office view showed only Belabo.
--
-- Fix: the aggregate now matches the per-office endpoints — only
-- verification_status='VERIFIED' AND demo=false tenants contribute.
-- The demo filter applies UNCONDITIONALLY here (not only when
-- ISSUANCE_MODE=official): the aggregate is a public cross-office
-- figure, and a demo/test office must never shape a citizen-facing fee
-- range in any mode. Keep the MIN/MAX aggregation and the same signature;
-- services with no contributing policy stay absent (the cards then show
-- the honest "not yet published" line). No values are inferred.
--
-- The chairman+system fee breakdown (service fee + system fee = total) is
-- NOT computed in this SQL — the API layer enriches the rows through the
-- single fee resolver (apps/api/src/fee-resolver.ts), so the breakdown
-- logic lives in exactly one place.
CREATE OR REPLACE FUNCTION public_service_summaries() RETURNS TABLE(
  service_no integer, fee_min_minor integer, fee_max_minor integer,
  days_min integer, days_max integer, offices integer)
LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT s.service_no,
   MIN(p.statutory_fee_minor + p.processing_fee_minor)::int,
   MAX(p.statutory_fee_minor + p.processing_fee_minor)::int,
   MIN(p.charter_days)::int,
   MAX(p.charter_days)::int,
   COUNT(*)::int
 FROM tenants t
 JOIN tenant_service_configuration c ON c.tenant_id = t.id AND c.enabled
 JOIN service_catalog s ON s.service_no = c.service_no
 JOIN LATERAL (SELECT * FROM service_order_policies o WHERE o.tenant_id = c.tenant_id AND o.service_no = c.service_no ORDER BY o.version DESC LIMIT 1) p ON true
 WHERE t.status = 'ACTIVE' AND t.verification_status = 'VERIFIED' AND t.demo = false AND p.version IS NOT NULL
 GROUP BY s.service_no ORDER BY s.service_no;
$$;
REVOKE ALL ON FUNCTION public_service_summaries() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_service_summaries() TO astra_app;
