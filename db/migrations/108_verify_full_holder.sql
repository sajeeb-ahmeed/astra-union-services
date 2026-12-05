-- Md's verify-page spec (5 Dec 2026): the public certificate verification
-- result shows the holder in FULL — full name, father's name, certificate
-- number, service, office, issue date and status (valid / cancelled). Only
-- the NID and the mobile number stay masked; there is no partial name.
--
-- One SECURITY DEFINER read serves both lookups (QR token digest or printed
-- number), so the two verify paths always return the same record. It never
-- returns the NID itself: only the stored, already-masked nid_hint. The mobile
-- number is masked by the API before it leaves the server.

CREATE FUNCTION public_verify_holder(token_digest text, cert_number text)
RETURNS TABLE(
  number text,
  name_bn text,
  name_en text,
  father_name_bn text,
  father_name_en text,
  nid_hint text,
  contact_mobile text
)
LANGUAGE sql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT c.number, ct.full_name_bn, ct.full_name_en, ct.father_name_bn, ct.father_name_en,
         ct.nid_hint, ct.contact_mobile
  FROM certificates c
  JOIN applications a ON a.id = c.application_id AND a.tenant_id = c.tenant_id
  JOIN citizens ct ON ct.id = a.citizen_id AND ct.tenant_id = a.tenant_id
  WHERE (token_digest IS NOT NULL AND c.token_hash = token_digest)
     OR (cert_number IS NOT NULL AND c.number = cert_number)
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public_verify_holder(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_verify_holder(text, text) TO astra_app;
