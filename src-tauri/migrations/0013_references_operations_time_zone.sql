-- PROJ-0021/10 (FR-02, FR-04, NFR-13).
--  * ports get an IANA time zone (NFR-13): the times of a voyage are the local times of its port.
--    NULL on the existing rows means «not set»: the app falls back to the machine zone.
--  * sof_event_types — the reference of typical SOF events (FR-02) instead of constants in code.
--    Seeded with the former constants; `name` NULL means the built-in, localised label of `key`.
--  * operations.cargo_lot_id — a `loading` operation is recorded with each lot (FR-04).
--  * shift_allocations — a `shifting` operation moves tons hold → hold: LIFO off the source,
--    a new layer of the same lot on the target. Not a discharge: no discharge_allocations row.
-- Every new or changed table is audited like 0003/0011 (`audit_<table>_<action>`, ADR-0006).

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

ALTER TABLE operations ADD COLUMN cargo_lot_id TEXT REFERENCES cargo_lots(id);
CREATE INDEX idx_operations_cargo_lot ON operations(cargo_lot_id);

DROP TRIGGER audit_operations_insert;
CREATE TRIGGER audit_operations_insert
AFTER INSERT ON operations
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'operations', NEW.id, 'insert',
        NULL,
        json_object(
            'id', NEW.id,
            'voyage_id', NEW.voyage_id,
            'type', NEW.type,
            'event_date', NEW.event_date,
            'time_from', NEW.time_from,
            'time_to', NEW.time_to,
            'source_hold', NEW.source_hold,
            'target_hold', NEW.target_hold,
            'crane_id', NEW.crane_id,
            'tons', NEW.tons,
            'description', NEW.description,
            'cargo_lot_id', NEW.cargo_lot_id
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

DROP TRIGGER audit_operations_update;
CREATE TRIGGER audit_operations_update
AFTER UPDATE ON operations
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'operations', NEW.id, 'update',
        json_object(
            'id', OLD.id,
            'voyage_id', OLD.voyage_id,
            'type', OLD.type,
            'event_date', OLD.event_date,
            'time_from', OLD.time_from,
            'time_to', OLD.time_to,
            'source_hold', OLD.source_hold,
            'target_hold', OLD.target_hold,
            'crane_id', OLD.crane_id,
            'tons', OLD.tons,
            'description', OLD.description,
            'cargo_lot_id', OLD.cargo_lot_id
        ),
        json_object(
            'id', NEW.id,
            'voyage_id', NEW.voyage_id,
            'type', NEW.type,
            'event_date', NEW.event_date,
            'time_from', NEW.time_from,
            'time_to', NEW.time_to,
            'source_hold', NEW.source_hold,
            'target_hold', NEW.target_hold,
            'crane_id', NEW.crane_id,
            'tons', NEW.tons,
            'description', NEW.description,
            'cargo_lot_id', NEW.cargo_lot_id
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

DROP TRIGGER audit_operations_delete;
CREATE TRIGGER audit_operations_delete
AFTER DELETE ON operations
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'operations', OLD.id, 'delete',
        json_object(
            'id', OLD.id,
            'voyage_id', OLD.voyage_id,
            'type', OLD.type,
            'event_date', OLD.event_date,
            'time_from', OLD.time_from,
            'time_to', OLD.time_to,
            'source_hold', OLD.source_hold,
            'target_hold', OLD.target_hold,
            'crane_id', OLD.crane_id,
            'tons', OLD.tons,
            'description', OLD.description,
            'cargo_lot_id', OLD.cargo_lot_id
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TABLE shift_allocations (
    id              TEXT PRIMARY KEY,
    operation_id    TEXT NOT NULL REFERENCES operations(id) ON DELETE RESTRICT,
    cargo_lot_id    TEXT NOT NULL REFERENCES cargo_lots(id) ON DELETE RESTRICT,
    from_layer_id   TEXT NOT NULL REFERENCES cargo_layers(id) ON DELETE RESTRICT,
    to_layer_id     TEXT NOT NULL REFERENCES cargo_layers(id) ON DELETE RESTRICT,
    source_hold_id  TEXT NOT NULL REFERENCES holds(id) ON DELETE RESTRICT,
    target_hold_id  TEXT NOT NULL REFERENCES holds(id) ON DELETE RESTRICT,
    source_vessel   TEXT NOT NULL,
    tons            REAL NOT NULL CHECK (tons > 0),
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_shift_allocations_operation ON shift_allocations(operation_id);

CREATE TRIGGER audit_shift_allocations_insert
AFTER INSERT ON shift_allocations
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'shift_allocations', NEW.id, 'insert',
        NULL,
        json_object(
            'id', NEW.id,
            'operation_id', NEW.operation_id,
            'cargo_lot_id', NEW.cargo_lot_id,
            'from_layer_id', NEW.from_layer_id,
            'to_layer_id', NEW.to_layer_id,
            'source_hold_id', NEW.source_hold_id,
            'target_hold_id', NEW.target_hold_id,
            'source_vessel', NEW.source_vessel,
            'tons', NEW.tons
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_shift_allocations_update
AFTER UPDATE ON shift_allocations
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'shift_allocations', NEW.id, 'update',
        json_object(
            'id', OLD.id,
            'operation_id', OLD.operation_id,
            'cargo_lot_id', OLD.cargo_lot_id,
            'from_layer_id', OLD.from_layer_id,
            'to_layer_id', OLD.to_layer_id,
            'source_hold_id', OLD.source_hold_id,
            'target_hold_id', OLD.target_hold_id,
            'source_vessel', OLD.source_vessel,
            'tons', OLD.tons
        ),
        json_object(
            'id', NEW.id,
            'operation_id', NEW.operation_id,
            'cargo_lot_id', NEW.cargo_lot_id,
            'from_layer_id', NEW.from_layer_id,
            'to_layer_id', NEW.to_layer_id,
            'source_hold_id', NEW.source_hold_id,
            'target_hold_id', NEW.target_hold_id,
            'source_vessel', NEW.source_vessel,
            'tons', NEW.tons
        ),
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;

CREATE TRIGGER audit_shift_allocations_delete
AFTER DELETE ON shift_allocations
BEGIN
    INSERT INTO audit_log (entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason)
    VALUES (
        'shift_allocations', OLD.id, 'delete',
        json_object(
            'id', OLD.id,
            'operation_id', OLD.operation_id,
            'cargo_lot_id', OLD.cargo_lot_id,
            'from_layer_id', OLD.from_layer_id,
            'to_layer_id', OLD.to_layer_id,
            'source_hold_id', OLD.source_hold_id,
            'target_hold_id', OLD.target_hold_id,
            'source_vessel', OLD.source_vessel,
            'tons', OLD.tons
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;
