---
name: service-layer
description: Use when adding or modifying TS services in src/services/, writing integration tests against real SQLite, picking transaction boundaries, generating IDs, or wiring a new service into the UI. Triggers on edits to src/services/**, src/services/__tests__/**, or any file that imports from `./db` or `./services/`.
---

# Service layer architecture

The TS service layer is the home of business logic. Rust (`src-tauri/`) is intentionally a thin SQL host — services own transactions, validation, and orchestration. UI components only call services; they never touch the DB directly.

## Module layout

```
src/services/
  db.ts                  # Db interface + SqlValue type
  db-tauri.ts            # production impl over @tauri-apps/plugin-sql
  db-node.ts             # tests-only impl over better-sqlite3
  types.ts               # cross-service domain types

  errors.ts              # AppError + AppErrorCode
  voyageGuard.ts         # withVoyageGuard — closed-voyage mutation guard; fn gets the Db to write through
  SessionService.ts      # operator identity (app_session): start (PIN for supervisor/admin, ADR-0012)/current
  RolePinService.ts      # role PINs: verify (5 attempts → 60 s lockout), first admin PIN, set/remove by a verified admin
  pinHash.ts             # PBKDF2-SHA-256 over WebCrypto, salt per PIN, 600 000 iterations stored per row
  sessionTrust.ts        # in-memory proof that this run's supervisor/admin passed the PIN check
  ShiftHandoverService.ts # watch handover: last session, recent operators, the others' audit rows since my last one
  wheat.ts               # nameSaysWheat — the 0012 name rule, only for data without the is_wheat flag
  AutoBackupService.ts   # snapshot / rotate the timer snapshots to 10 (event snapshots stay) / startTimer — AutoBackupHook
  BackupStore.ts         # BackupStore interface + MemoryBackupStore (tests)

  VoyageService.ts       # voyages CRUD + close (idempotent) + copy
  ReferenceService.ts    # vessels, cargoes, holds, cranes: create + update* with a reason
  PortService.ts         # ports with an IANA time zone (NFR-13): create, update with a reason
  SofEventTypeService.ts # typical SOF events (FR-02): list, create, update, remove an unused one
  OperationService.ts    # shift (hold → hold, LIFO, shift_allocations), history of all operations (FR-04)
  HoldParametersService.ts # SF and cargo of a hold for a voyage (hold form, S-3 step 2)
  CargoLotService.ts     # add (lot + layer + auto-SF + loading operation), correct / reverse with a reason, list (overload guard)
  OgvService.ts          # availableBySource, discharge (LIFO, executeBatch), reverse (storno, last of the hold)
  CalculationService.ts  # one big SQL → per-hold view-model + totals
  SofService.ts          # SOF events CRUD with HH:MM normalization
  CraneShiftService.ts   # 4 crane modes, measurements (excluded), working k, shift sheet, correct()
  OgvVesselService.ts    # the voyage's OGV: holds + cargo plan, barge receipts, sequence plan
  AuditLogService.ts     # read-only viewer over audit_log (+ user_role/reason)
  BackupService.ts       # exportToJson / importFromJson (every table but app_session, schema_version 7 with the role_pins hashes — ADR-0012; audit log carried verbatim — ADR-0006);
                         # exportVoyageToJson / importVoyageFromJson — the voyage project file (FR-15, ADR-0011)
  ImportService.ts       # parse the working xlsx (load plan, SOF, OGV, CRANE CORR.) → applyImport
  importSheets.ts        # pure readers of the SOF, OGV and CRANE CORR. sheets
  xlsxLimits.ts          # import size / unpacked size / row limits
  DocumentEngine.ts      # generateLoadPlan(voyage_id) → 4-sheet xlsx bytes
  HoldLotsView.ts        # joined read for the OGV expansion UI
  sofCategories.ts       # 17 built-in SOF event types — the seed of sof_event_types

  __tests__/
    helpers.ts           # openTestDb (reads src-tauri/migrations/ by filename), seedReferenceData, NOOP_AUTO_BACKUP
    *.test.ts            # one file per service
```

## The Db abstraction

```ts
// src/services/db.ts
export interface Db {
  execute(sql: string, params?: SqlValue[]): Promise<void>;
  select<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  /** All statements on one connection in one IMMEDIATE transaction; any failure rolls back everything. */
  executeBatch(batch: BatchStatement[]): Promise<number[]>;
}
```

`executeBatch` is the only multi-table mutation primitive: `TauriDb.executeBatch` calls the Rust `execute_batch` command, which acquires one connection from `tauri-plugin-sql`'s own pool and runs the whole batch inside a single `BEGIN IMMEDIATE`, removing the "two writers" risk that `db.transaction`'s separate IPC calls (`BEGIN`/statements/`COMMIT`) don't fully rule out. Every multi-table write uses it: `OgvService.discharge`, `VoyageService.copy`, `CargoLotService.add`, `ImportService.applyImport` (the whole import), `BackupService.importFromJson`; see `docs/adr/0002-atomic-writes-execute-batch.md` for the rejected alternatives.

All services accept `Db` in their constructor. **Don't import a specific impl** — that breaks test isolation. The two impls:

| Impl | Use | Notes |
|---|---|---|
| `TauriDb` | Production runtime | `Database.load('sqlite:vessel_assistant.db')`. Lazy singleton via `src/db.ts` `getDb()`. |
| `NodeDb` | Vitest only | `better-sqlite3` in-memory. **Don't** import `node:sqlite` — Vite/Vitest can't resolve `node:` URIs in worker pools (this was a real blocker; `better-sqlite3` is the workaround). |

Parameters use `?` positional placeholders (works for both impls). SQL string identical in tests and prod.

## Writing a new service

1. Define types in `src/services/types.ts` (or local file if very specific).
2. Class with `constructor(private readonly db: Db) {}`.
3. **Multi-table mutations — use `executeBatch`, not `db.transaction`.** Build a `BatchStatement[]` and call `this.db.executeBatch(batch)`; Rust runs the whole array on one pooled connection inside a single `BEGIN IMMEDIATE` (`docs/adr/0002-atomic-writes-execute-batch.md`). The example pattern (from `VoyageService.copy`):

   ```ts
   const batch: BatchStatement[] = [
     {
       sql: `INSERT INTO voyages (id, vessel_id, voyage_no, ...) VALUES (?, ?, ?, ...)`,
       params: [copyId, source.vessel_id, voyage_no, ...],
     },
     ...params.map((p) => ({
       sql: `INSERT INTO hold_cargo_parameters (id, voyage_id, ...) VALUES (?, ?, ...)`,
       params: [crypto.randomUUID(), copyId, ...],
     })),
   ];
   await this.db.executeBatch(batch);
   ```

   A failed statement, or an `expectRowsAffected` mismatch, rolls back the entire batch — nothing partially commits. No service uses `db.transaction` any more — on `TauriDb` its BEGIN/statements/COMMIT are separate IPC calls the plugin pool may serve from different connections (observed live: `cannot rollback - no transaction is active`). Do not reintroduce it.

4. **IDs:** `crypto.randomUUID()` for all `TEXT PRIMARY KEY` columns. The only INTEGER AUTOINCREMENT key is `audit_log.id`.
5. **No manual audit log writes.** SQL triggers in migrations 0002/0003 cover all 8 audited tables and stamp the actor from `app_session`. If you mutate an audited table, a row will appear in `audit_log` automatically. Don't duplicate.
6. **Errors are `AppError`** (`src/services/errors.ts`), not a plain `Error`/string:
   ```ts
   export class AppError extends Error {
     constructor(readonly code: AppErrorCode, readonly params: Record<string, string | number> = {}) {}
   }
   ```
   Validation of user input is an `AppError` too (`sof.time_invalid`, `crane.date_invalid`, `ogv.receipt_tons_invalid`, …): `src/__tests__/error-contract.test.ts` fails on a bare `new Error(` in `src/services/*.ts` outside its listed exceptions and on a code without an `error.<code>` text.
   Throw `new AppError('voyage.not_found', { voyage_id })` etc. UI never sees the raw error — it calls `describeError(e)` (`src/i18n/errors.ts`), which maps a known `AppError` code to a localized, parameterized string and falls back to `error.unexpected` + `reportError(e)` for anything else. **Never `setError(String(e))`** in new code (see `CLAUDE.md` → What NOT to do). No exception remains: since PROJ-0021/13 the AT-05 overload of `CargoLotService.add` is `AppError('lot.add_overload', {hold_id, hold_no, capacity_tons, projected_remain_tons, overshoot_tons})`, which `AddLotForm` reads from `e.params`; `BackupService` refuses a foreign version or a broken envelope with `backup.schema_unsupported` / `backup.invalid`. Reference rows are deactivated or deleted through `ReferenceService.setActive/remove` (ADR-0013); pickers of new input use `activeOnly`.
7. **A mutating method on a voyage-scoped service that a closed voyage should reject** goes through `withVoyageGuard(db, voyage_id, opts, async (db) => …)` (`src/services/voyageGuard.ts`) — see `CargoLotService.add`, `OgvService.discharge`, `SofService.create/update/delete` for the pattern. It resolves `voyage.not_found` / `voyage.closed` / `voyage.closed_reason_required`. **Write through the `db` the callback gets, never `this.db`:** on a closed voyage it wraps every `execute`/`executeBatch` in `withReason(reason, …)`, so the reason is set and cleared inside the write's own transaction (P2-10: it cannot stamp a concurrent mutation of another voyage or outlive an interrupted run). Reads may use `this.db`.
   **A correction of an input error carries a reason** (ADR-0007): `requireReason(opts.reason)` first, then the statements wrapped in `withReason(reason, batch)` — it sets `app_session.override_reason` as the first statement and clears it as the last, inside the same `executeBatch`, so the audit triggers stamp the reason on every row the correction writes and it cannot leak. Pass the same reason as `closed_voyage_reason` to `withVoyageGuard`. A storno removes rows in stack order (`OgvService.reverse` — the last discharge of a hold only; `CargoLotService.reverse` — a lot nothing was discharged from); the immutable `audit_log` keeps the old values. Shared reference data uses `assertCanEditShared(db, closedVoyageNo)` instead of the voyage guard.
   **Every mutating method checks the role** (NFR-10): `withVoyageGuard` calls `assertCanWrite(db)` for an open voyage; a method outside the guard calls `await assertCanWrite(this.db)` before its first write. A `viewer` session gets `AppError('role.read_only')`; a `supervisor`/`admin` row that did not pass the PIN check in this run gets `pin.session_unverified` (ADR-0012) — in a test sign such a role in with `signInVerified(db, {...})` from `helpers.ts`. Add the new method to `MUTATIONS` in `src/services/__tests__/role-guard.test.ts`.
8. **A service that mutates data reachable by "close voyage / import Excel / restore backup"** takes an `AutoBackupHook` as a constructor parameter — not optional, not defaulted to a no-op in production code. `VoyageService`, `ImportService`, `BackupService` (restore and the voyage file, trigger `import_project`) are the current three; each snapshots (`hook.snapshot(trigger)`) before the mutation, and a throwing hook aborts the whole action. Tests use `NOOP_AUTO_BACKUP` from `src/services/__tests__/helpers.ts` — never import it outside `__tests__/`.

## Integration tests

Pattern (from any `__tests__/*.test.ts`):

```ts
beforeEach(async () => {
  db = await openTestDb();   // fresh in-memory SQLite + migrations 0001 + 0002 applied
  // seedReferenceData inserts a vessel + holds + cargo with sane defaults
  const seed = await seedReferenceData(db, { vesselName: 'X', holdNos: [1, 2, 3] });
  // build voyage / lots / etc. via the existing services
});

afterEach(() => {
  db.close();
});
```

`seedReferenceData` defaults `holdVolumeM3` to 100 000 m³ — large enough to never trip the AT-05 overload guard in tests not focused on it. For overload-specific tests, pass `holdVolumeM3: 1000` to get a tight 784-tonne capacity at SF=1.25 / fill=0.98.

## Two-tier SF (subtle gotcha)

`hold_cargo_parameters.sf` is a *cache* — automatically populated by `CargoLotService.add` from the first lot's SF per `(voyage, hold, cargo)` triple. Subsequent lots in the same hold do NOT overwrite. `CalculationService.calculate` reads SF from `hold_cargo_parameters` for capacity computation — i.e. ALL lots in a given hold share the SF declared by the first lot for that cargo. This matches the original Excel which had ONE SF per hold row.

The AT-05 overload guard uses `input.sf` (the new lot's SF), NOT the cached one — see comment in `CargoLotService.add`. Rationale: if the operator is declaring a different cargo physics now, that's what they should be guarded against.

## Wiring into UI

- One-shot lookups: pages call `getDb()` once, instantiate the service, call methods. State managed locally in `useState`. After mutation, refresh by re-running the read.
- Heavy services (DocumentEngine, ImportService — both pull `exceljs`): UI components MUST use `await import('../services/...')` lazy-load. Eager imports balloon initial bundle to >1 MB.
- See `src/components/ExportButton.tsx` and `src/components/ImportPanel.tsx` for the lazy pattern.

## When to extend vs create a new service

- **Extend** when the new method works on the same aggregate root (e.g. `VoyageService.archive` would belong in `VoyageService`).
- **New service** when the responsibility is independent (e.g. `BackupService`, `ImportService`, `DocumentEngine` are all cross-cutting).
- **Pure functions** for anything that can be expressed without DB access — put in `src/calc/` and unit-test there. The calc engine is where most logic gets verified deterministically.

## Common pitfalls

- **Sync `node:sqlite` import** — won't resolve under Vitest/Vite. Use `better-sqlite3`.
- **Using single `execute()` calls for a multi-table mutation instead of `executeBatch`** — partial writes on error.
- **Reading from a service inside another service's transaction.** Each service has its own `db` reference; nested transactions on better-sqlite3 require SAVEPOINTs which we don't expose. If you need cross-service work in one tx, pass `tx` explicitly or refactor.
- **Manual audit writes** — duplicate rows. Triggers cover everything.
- **Hardcoding SQL column lists in two places.** `BackupService.ts` keeps one canonical `TABLES` array used for SELECT, DELETE, INSERT — follow this pattern for any new bulk-table operation.
- **Mixing types in `select<T>`.** SQLite returns `null` for missing values, REAL for numbers — match your `T` shape carefully (`number | null`, not `number`).
