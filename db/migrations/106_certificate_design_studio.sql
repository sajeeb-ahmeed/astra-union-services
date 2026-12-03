-- Owner certificate design studio (Md add-on 2, 3 Dec 2026).
--
-- A format is a free-layout certificate design (certificate-studio.ts). Every
-- save is a new immutable version; a service (or the global default) is
-- assigned a format and issuance uses that format's latest version at that
-- moment. Each certificate records the format version it was issued with and
-- keeps its stored PDF — editing a format never changes issued certificates.
-- Services with no assignment keep the built-in Template v7.
DO $$ BEGIN
 IF current_user = 'astra_app' OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
  RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
 END IF;
END $$;

CREATE TABLE certificate_formats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text CHECK (description IS NULL OR length(description) <= 500),
  service_no integer REFERENCES service_catalog(service_no),
  created_by uuid NOT NULL REFERENCES platform_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
REVOKE ALL ON certificate_formats FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE ON certificate_formats TO astra_app;

CREATE TABLE certificate_format_versions (
  format_id uuid NOT NULL REFERENCES certificate_formats(id),
  version integer NOT NULL CHECK (version >= 1),
  design jsonb NOT NULL,
  note text CHECK (note IS NULL OR length(note) <= 300),
  created_by uuid NOT NULL REFERENCES platform_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (format_id, version)
);
CREATE TRIGGER certificate_format_versions_immutable BEFORE UPDATE OR DELETE ON certificate_format_versions
  FOR EACH ROW EXECUTE FUNCTION immutable_record();
REVOKE ALL ON certificate_format_versions FROM PUBLIC, astra_app;
GRANT SELECT, INSERT ON certificate_format_versions TO astra_app;

-- scope: 'global' or 'service:<1-47>'. No row = the built-in Template v7.
CREATE TABLE certificate_format_assignments (
  scope text PRIMARY KEY CHECK (scope = 'global' OR scope ~ '^service:([1-9]|[1-3][0-9]|4[0-7])$'),
  format_id uuid NOT NULL REFERENCES certificate_formats(id),
  assigned_by uuid NOT NULL REFERENCES platform_users(id),
  assigned_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON certificate_format_assignments FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON certificate_format_assignments TO astra_app;

ALTER TABLE certificates
  ADD COLUMN format_id uuid REFERENCES certificate_formats(id),
  ADD COLUMN format_version integer,
  ADD CONSTRAINT certificates_format_version_pair CHECK ((format_id IS NULL) = (format_version IS NULL));

-- Owner-wide "issued with this version" counts. Certificates are tenant-scoped
-- (RLS), so the owner console reads only these aggregates — no certificate
-- data — through this narrow definer function.
CREATE FUNCTION owner_certificate_format_usage()
RETURNS TABLE (format_id uuid, format_version integer, issued bigint)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT c.format_id, c.format_version, count(*)
  FROM certificates c
  WHERE c.format_id IS NOT NULL
  GROUP BY c.format_id, c.format_version;
$$;
REVOKE ALL ON FUNCTION owner_certificate_format_usage() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_certificate_format_usage() TO astra_app;
