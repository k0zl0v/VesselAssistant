-- FR-19, PROJ-0021/04 (Research/06 H-34): whether a cargo takes protein is a property of the cargo
-- in the reference data, not a guess from its name in the form — the old substring check on
-- `wheat` gave «ПШЕНИЦА» no protein field. Existing cargoes whose name says wheat get the flag
-- once; afterwards it is set when a cargo is created and edited with a reason on «Справочники».
--
-- The audit triggers of cargoes are recreated to carry the new column. The update trigger is
-- dropped before the back-fill, so the migration itself writes no audit rows in the name of
-- whoever signed in last.

DROP TRIGGER audit_cargoes_insert;
DROP TRIGGER audit_cargoes_update;
DROP TRIGGER audit_cargoes_delete;

ALTER TABLE cargoes ADD COLUMN is_wheat INTEGER NOT NULL DEFAULT 0 CHECK (is_wheat IN (0, 1));

-- SQLite lower() folds ASCII only: the Cyrillic spellings are listed in their three cases.
UPDATE cargoes SET is_wheat = 1
 WHERE lower(name) LIKE '%wheat%'
    OR name LIKE '%пшениц%' OR name LIKE '%Пшениц%' OR name LIKE '%ПШЕНИЦ%';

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
            'active', NEW.active,
            'is_wheat', NEW.is_wheat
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
            'active', OLD.active,
            'is_wheat', OLD.is_wheat
        ),
        json_object(
            'id', NEW.id,
            'name', NEW.name,
            'default_protein', NEW.default_protein,
            'unit', NEW.unit,
            'density', NEW.density,
            'active', NEW.active,
            'is_wheat', NEW.is_wheat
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
            'active', OLD.active,
            'is_wheat', OLD.is_wheat
        ),
        NULL,
        (SELECT operator_name   FROM app_session WHERE id = 1),
        (SELECT operator_role   FROM app_session WHERE id = 1),
        (SELECT override_reason FROM app_session WHERE id = 1)
    );
END;
