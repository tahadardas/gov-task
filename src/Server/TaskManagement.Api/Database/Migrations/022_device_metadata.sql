-- Device metadata is operational inventory only. Never store IMEI, SIM identifiers,
-- phone numbers, advertising IDs, or raw user-agent strings in the identity database.
BEGIN;
ALTER TABLE auth.device
  ADD COLUMN platform text NOT NULL DEFAULT 'unknown' CHECK(platform IN ('unknown','web','android')),
  ADD COLUMN device_type text NOT NULL DEFAULT 'unknown' CHECK(length(device_type) BETWEEN 1 AND 32),
  ADD COLUMN manufacturer text CHECK(manufacturer IS NULL OR length(manufacturer) BETWEEN 1 AND 100),
  ADD COLUMN model text CHECK(model IS NULL OR length(model) BETWEEN 1 AND 150),
  ADD COLUMN os_name text CHECK(os_name IS NULL OR length(os_name) BETWEEN 1 AND 64),
  ADD COLUMN os_version text CHECK(os_version IS NULL OR length(os_version) BETWEEN 1 AND 64),
  ADD COLUMN app_version text CHECK(app_version IS NULL OR length(app_version) BETWEEN 1 AND 64),
  ADD COLUMN browser_name text CHECK(browser_name IS NULL OR length(browser_name) BETWEEN 1 AND 64),
  ADD COLUMN browser_version text CHECK(browser_version IS NULL OR length(browser_version) BETWEEN 1 AND 64),
  ADD COLUMN last_seen_at timestamptz,
  ADD COLUMN metadata_updated_at timestamptz;
CREATE INDEX device_last_seen_idx ON auth.device(last_seen_at DESC, id);
INSERT INTO core.schema_version(version) VALUES(22);
COMMIT;
