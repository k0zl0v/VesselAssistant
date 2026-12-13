-- Local PIN of the supervisor and administrator roles (PROJ-0021/11, ADR-0012). One row per
-- person name and role. Only a salted PBKDF2-SHA-256 hash is stored, never the PIN; the audit
-- triggers record who set, reset or removed a PIN for whom, never the salt or the hash, and a
-- wrong attempt (failed_attempts, locked_until) writes no audit row.

CREATE TABLE role_pins (
    id              TEXT PRIMARY KEY,
    person_name     TEXT NOT NULL CHECK (length(trim(person_name)) > 0),
    role            TEXT NOT NULL CHECK (role IN ('supervisor', 'admin')),
    salt            TEXT NOT NULL,
    hash            TEXT NOT NULL,
    iterations      INTEGER NOT NULL CHECK (iterations > 0),
    failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    locked_until    TEXT,
    updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (person_name, role)
);

CREATE TRIGGER audit_role_pins_insert
AFTER INSERT ON role_pins
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'role_pins', NEW.id, 'insert',
        NULL,
        json_object('id', NEW.id, 'person_name', NEW.person_name, 'role', NEW.role),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_role_pins_update
AFTER UPDATE ON role_pins
WHEN OLD.hash IS NOT NEW.hash OR OLD.person_name IS NOT NEW.person_name OR OLD.role IS NOT NEW.role
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'role_pins', NEW.id, 'update',
        json_object('id', OLD.id, 'person_name', OLD.person_name, 'role', OLD.role),
        json_object('id', NEW.id, 'person_name', NEW.person_name, 'role', NEW.role),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_role_pins_delete
AFTER DELETE ON role_pins
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'role_pins', OLD.id, 'delete',
        json_object('id', OLD.id, 'person_name', OLD.person_name, 'role', OLD.role),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;
