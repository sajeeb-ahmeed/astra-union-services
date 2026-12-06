-- QA Fix 3 (C-3, 6 Dec 2026): issued certificates carry a SHA-256 of the
-- final PDF bytes so a presented copy can be compared against the record
-- (certificate number alone was the only verify key). Hashes are stored
-- at issuance by the API; existing rows are backfilled here from the
-- stored bytes. public_verify_holder now also returns the hashes so the
-- public verify result publishes them for comparison.

ALTER TABLE certificates
  ADD COLUMN pdf_sha256 text,
  ADD COLUMN pdf_en_sha256 text;

UPDATE certificates
   SET pdf_sha256 = encode(sha256(pdf), 'hex')
 WHERE pdf IS NOT NULL AND pdf_sha256 IS NULL;

UPDATE certificates
   SET pdf_en_sha256 = encode(sha256(pdf_en), 'hex')
 WHERE pdf_en IS NOT NULL AND pdf_en_sha256 IS NULL;

DROP FUNCTION public_verify_holder(text, text);

CREATE FUNCTION public_verify_holder(token_digest text, cert_number text)
RETURNS TABLE(
  number text,
  name_bn text,
  name_en text,
  father_name_bn text,
  father_name_en text,
  nid_hint text,
  contact_mobile text,
  pdf_sha256 text,
  pdf_en_sha256 text
)
LANGUAGE sql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT c.number, ct.full_name_bn, ct.full_name_en, ct.father_name_bn, ct.father_name_en,
         ct.nid_hint, ct.contact_mobile, c.pdf_sha256, c.pdf_en_sha256
  FROM certificates c
  JOIN applications a ON a.id = c.application_id AND a.tenant_id = c.tenant_id
  JOIN citizens ct ON ct.id = a.citizen_id AND ct.tenant_id = a.tenant_id
  WHERE (token_digest IS NOT NULL AND c.token_hash = token_digest)
     OR (cert_number IS NOT NULL AND c.number = cert_number)
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public_verify_holder(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_verify_holder(text, text) TO astra_app;
