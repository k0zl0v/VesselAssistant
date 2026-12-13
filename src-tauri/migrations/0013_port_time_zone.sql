-- NFR-13 (PROJ-0021/10): a port keeps the IANA zone its local times are in; the times of a voyage
-- are the local times of its port. NULL on the existing rows means «not set»: the app falls back to
-- the machine zone. Ports are audited from now on (FR-02: edited with a reason), as 0011 does.

ALTER TABLE ports ADD COLUMN time_zone TEXT;

CREATE TRIGGER audit_ports_insert
AFTER INSERT ON ports
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'ports', NEW.id, 'insert',
        NULL,
        json_object(
            'id', NEW.id,
            'name', NEW.name,
            'code', NEW.code,
            'time_zone', NEW.time_zone
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_ports_update
AFTER UPDATE ON ports
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'ports', NEW.id, 'update',
        json_object(
            'id', OLD.id,
            'name', OLD.name,
            'code', OLD.code,
            'time_zone', OLD.time_zone
        ),
        json_object(
            'id', NEW.id,
            'name', NEW.name,
            'code', NEW.code,
            'time_zone', NEW.time_zone
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_ports_delete
AFTER DELETE ON ports
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'ports', OLD.id, 'delete',
        json_object(
            'id', OLD.id,
            'name', OLD.name,
            'code', OLD.code,
            'time_zone', OLD.time_zone
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;
