-- FR-02 (PROJ-0021/10): the reference of typical SOF events instead of constants in code. Seeded
-- with the former constants of src/services/sofCategories.ts before the audit triggers exist, so the
-- seed writes no audit rows; `name` NULL is the built-in, localised label of `key`.

CREATE TABLE sof_event_types (
    id                   TEXT PRIMARY KEY,
    key                  TEXT NOT NULL UNIQUE,
    name                 TEXT,
    default_description  TEXT,
    active               INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    sort_order           INTEGER NOT NULL
);

INSERT INTO sof_event_types (id, key, name, default_description, active, sort_order) VALUES
    ('sof-type-arrival', 'arrival', NULL, 'Vessel arrived at anchorage / port', 1, 1),
    ('sof-type-nor_tendered', 'nor_tendered', NULL, 'Notice of Readiness tendered', 1, 2),
    ('sof-type-nor_accepted', 'nor_accepted', NULL, 'Notice of Readiness accepted', 1, 3),
    ('sof-type-berthed', 'berthed', NULL, 'Vessel all fast at berth', 1, 4),
    ('sof-type-loading_commenced', 'loading_commenced', NULL, 'Loading operations commenced', 1, 5),
    ('sof-type-loading_completed', 'loading_completed', NULL, 'Loading operations completed', 1, 6),
    ('sof-type-discharging_commenced', 'discharging_commenced', NULL, 'Discharging operations commenced', 1, 7),
    ('sof-type-discharging_completed', 'discharging_completed', NULL, 'Discharging operations completed', 1, 8),
    ('sof-type-shifting', 'shifting', NULL, 'Shifting from / to berth', 1, 9),
    ('sof-type-waiting', 'waiting', NULL, 'Vessel waiting', 1, 10),
    ('sof-type-weather', 'weather', NULL, 'Weather hold-up', 1, 11),
    ('sof-type-formalities', 'formalities', NULL, 'Customs / agent / port formalities', 1, 12),
    ('sof-type-bunkering', 'bunkering', NULL, 'Bunkering operations', 1, 13),
    ('sof-type-maintenance', 'maintenance', NULL, 'Vessel maintenance / repair', 1, 14),
    ('sof-type-cast_off', 'cast_off', NULL, 'Vessel cast off', 1, 15),
    ('sof-type-departure', 'departure', NULL, 'Vessel sailed', 1, 16),
    ('sof-type-other', 'other', NULL, NULL, 1, 17);

CREATE TRIGGER audit_sof_event_types_insert
AFTER INSERT ON sof_event_types
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'sof_event_types', NEW.id, 'insert',
        NULL,
        json_object(
            'id', NEW.id,
            'key', NEW.key,
            'name', NEW.name,
            'default_description', NEW.default_description,
            'active', NEW.active,
            'sort_order', NEW.sort_order
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_sof_event_types_update
AFTER UPDATE ON sof_event_types
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'sof_event_types', NEW.id, 'update',
        json_object(
            'id', OLD.id,
            'key', OLD.key,
            'name', OLD.name,
            'default_description', OLD.default_description,
            'active', OLD.active,
            'sort_order', OLD.sort_order
        ),
        json_object(
            'id', NEW.id,
            'key', NEW.key,
            'name', NEW.name,
            'default_description', NEW.default_description,
            'active', NEW.active,
            'sort_order', NEW.sort_order
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_sof_event_types_delete
AFTER DELETE ON sof_event_types
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'sof_event_types', OLD.id, 'delete',
        json_object(
            'id', OLD.id,
            'key', OLD.key,
            'name', OLD.name,
            'default_description', OLD.default_description,
            'active', OLD.active,
            'sort_order', OLD.sort_order
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;
