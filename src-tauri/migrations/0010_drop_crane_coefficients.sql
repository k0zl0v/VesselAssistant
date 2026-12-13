-- crane_coefficients has been read by nothing since 0006, which carried its
-- discharging/loading rows over into crane_measurements (vessel-specific) and
-- crane_working_coefficients (vessel-agnostic); shifting rows had no mode and
-- were dropped by that decision. The pre-migration snapshot the host takes
-- before Database.load (src-tauri/src/premigrate.rs) keeps the table as it was.
-- The audit_log rows about it stay: the log is immutable (0004).

DROP TRIGGER IF EXISTS audit_crane_coefficients_insert;
DROP TRIGGER IF EXISTS audit_crane_coefficients_update;
DROP TRIGGER IF EXISTS audit_crane_coefficients_delete;
DROP TABLE crane_coefficients;
