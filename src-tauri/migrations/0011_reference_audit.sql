-- Audit of the reference tables (FR-02, FR-10): vessels, holds, cargoes and cranes are edited
-- with a reason since task PROJ-0021/03 (a hold's volume feeds the capacity of every voyage of its
-- vessel). Same shape as 0003/0009: the actor and the reason come from the single app_session row.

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
            'default_fill_percent', NEW.default_fill_percent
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
            'default_fill_percent', OLD.default_fill_percent
        ),
        json_object(
            'id', NEW.id,
            'name', NEW.name,
            'flag', NEW.flag,
            'owner', NEW.owner,
            'imo', NEW.imo,
            'default_fill_percent', NEW.default_fill_percent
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
            'default_fill_percent', OLD.default_fill_percent
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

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
            'notes', NEW.notes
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
            'notes', OLD.notes
        ),
        json_object(
            'id', NEW.id,
            'vessel_id', NEW.vessel_id,
            'hold_no', NEW.hold_no,
            'volume_m3', NEW.volume_m3,
            'notes', NEW.notes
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
            'notes', OLD.notes
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_cargoes_insert
AFTER INSERT ON cargoes
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'cargoes', NEW.id, 'insert',
        NULL,
        json_object(
            'id', NEW.id,
            'name', NEW.name,
            'default_protein', NEW.default_protein,
            'unit', NEW.unit,
            'density', NEW.density,
            'active', NEW.active
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_cargoes_update
AFTER UPDATE ON cargoes
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'cargoes', NEW.id, 'update',
        json_object(
            'id', OLD.id,
            'name', OLD.name,
            'default_protein', OLD.default_protein,
            'unit', OLD.unit,
            'density', OLD.density,
            'active', OLD.active
        ),
        json_object(
            'id', NEW.id,
            'name', NEW.name,
            'default_protein', NEW.default_protein,
            'unit', NEW.unit,
            'density', NEW.density,
            'active', NEW.active
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_cargoes_delete
AFTER DELETE ON cargoes
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'cargoes', OLD.id, 'delete',
        json_object(
            'id', OLD.id,
            'name', OLD.name,
            'default_protein', OLD.default_protein,
            'unit', OLD.unit,
            'density', OLD.density,
            'active', OLD.active
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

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
            'notes', NEW.notes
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
            'notes', OLD.notes
        ),
        json_object(
            'id', NEW.id,
            'name', NEW.name,
            'notes', NEW.notes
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
            'notes', OLD.notes
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;
