-- FR-04 (PROJ-0021/10, ADR-0008):
--  * operations.cargo_lot_id — a `loading` operation is recorded with each lot; the operations audit
--    triggers are rewritten to carry the new column.
--  * shift_allocations — a `shifting` operation moves tons hold → hold: LIFO off the source, a new
--    layer of the same lot on the target. Not a discharge: no discharge_allocations row.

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
