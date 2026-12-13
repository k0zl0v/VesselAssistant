-- FR-02 (PROJ-0021/13): vessels, holds, cranes and ports get the `active` flag cargoes have had since
-- 0001. A deactivated row is hidden from the pickers of new input and stays in the history, the
-- documents and the backups; a row nothing references can be deleted instead. The audit triggers of
-- the four tables are recreated with the new column, so a deactivation is logged with its reason.

ALTER TABLE vessels ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1));
ALTER TABLE holds ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1));
ALTER TABLE cranes ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1));
ALTER TABLE ports ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1));

DROP TRIGGER audit_vessels_insert;
DROP TRIGGER audit_vessels_update;
DROP TRIGGER audit_vessels_delete;

CREATE TRIGGER audit_vessels_insert
AFTER INSERT ON vessels
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'vessels', NEW.id, 'insert',
        NULL,
        json_object(
            'id', NEW.id,
            'name', NEW.name,
            'flag', NEW.flag,
            'owner', NEW.owner,
            'imo', NEW.imo,
            'default_fill_percent', NEW.default_fill_percent,
            'active', NEW.active
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_vessels_update
AFTER UPDATE ON vessels
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'vessels', NEW.id, 'update',
        json_object(
            'id', OLD.id,
            'name', OLD.name,
            'flag', OLD.flag,
            'owner', OLD.owner,
            'imo', OLD.imo,
            'default_fill_percent', OLD.default_fill_percent,
            'active', OLD.active
        ),
        json_object(
            'id', NEW.id,
            'name', NEW.name,
            'flag', NEW.flag,
            'owner', NEW.owner,
            'imo', NEW.imo,
            'default_fill_percent', NEW.default_fill_percent,
            'active', NEW.active
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_vessels_delete
AFTER DELETE ON vessels
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'vessels', OLD.id, 'delete',
        json_object(
            'id', OLD.id,
            'name', OLD.name,
            'flag', OLD.flag,
            'owner', OLD.owner,
            'imo', OLD.imo,
            'default_fill_percent', OLD.default_fill_percent,
            'active', OLD.active
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

DROP TRIGGER audit_holds_insert;
DROP TRIGGER audit_holds_update;
DROP TRIGGER audit_holds_delete;

CREATE TRIGGER audit_holds_insert
AFTER INSERT ON holds
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'holds', NEW.id, 'insert',
        NULL,
        json_object(
            'id', NEW.id,
            'vessel_id', NEW.vessel_id,
            'hold_no', NEW.hold_no,
            'volume_m3', NEW.volume_m3,
            'notes', NEW.notes,
            'active', NEW.active
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_holds_update
AFTER UPDATE ON holds
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'holds', NEW.id, 'update',
        json_object(
            'id', OLD.id,
            'vessel_id', OLD.vessel_id,
            'hold_no', OLD.hold_no,
            'volume_m3', OLD.volume_m3,
            'notes', OLD.notes,
            'active', OLD.active
        ),
        json_object(
            'id', NEW.id,
            'vessel_id', NEW.vessel_id,
            'hold_no', NEW.hold_no,
            'volume_m3', NEW.volume_m3,
            'notes', NEW.notes,
            'active', NEW.active
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_holds_delete
AFTER DELETE ON holds
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'holds', OLD.id, 'delete',
        json_object(
            'id', OLD.id,
            'vessel_id', OLD.vessel_id,
            'hold_no', OLD.hold_no,
            'volume_m3', OLD.volume_m3,
            'notes', OLD.notes,
            'active', OLD.active
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

DROP TRIGGER audit_cranes_insert;
DROP TRIGGER audit_cranes_update;
DROP TRIGGER audit_cranes_delete;

CREATE TRIGGER audit_cranes_insert
AFTER INSERT ON cranes
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'cranes', NEW.id, 'insert',
        NULL,
        json_object(
            'id', NEW.id,
            'name', NEW.name,
            'notes', NEW.notes,
            'active', NEW.active
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_cranes_update
AFTER UPDATE ON cranes
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'cranes', NEW.id, 'update',
        json_object(
            'id', OLD.id,
            'name', OLD.name,
            'notes', OLD.notes,
            'active', OLD.active
        ),
        json_object(
            'id', NEW.id,
            'name', NEW.name,
            'notes', NEW.notes,
            'active', NEW.active
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_cranes_delete
AFTER DELETE ON cranes
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'cranes', OLD.id, 'delete',
        json_object(
            'id', OLD.id,
            'name', OLD.name,
            'notes', OLD.notes,
            'active', OLD.active
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

DROP TRIGGER audit_ports_insert;
DROP TRIGGER audit_ports_update;
DROP TRIGGER audit_ports_delete;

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
            'time_zone', NEW.time_zone,
            'active', NEW.active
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
            'time_zone', OLD.time_zone,
            'active', OLD.active
        ),
        json_object(
            'id', NEW.id,
            'name', NEW.name,
            'code', NEW.code,
            'time_zone', NEW.time_zone,
            'active', NEW.active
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
            'time_zone', OLD.time_zone,
            'active', OLD.active
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;
