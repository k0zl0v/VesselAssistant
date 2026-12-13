# 0012. Local PIN for the supervisor and administrator roles

- Status: accepted
- Date: 2026-12-13
- Amends: [0001](./0001-operator-identity-app-session.md) — its alternative 3 («full authentication — rejected») no longer holds for the two roles with the right to correct a closed voyage. The `app_session` row and the audit triggers of 0001 stay as they are.

## Контекст

ADR-0001 let the operator pick any role at sign-in without a check. The right to correct a closed voyage (FR-01, S-14, `withVoyageGuard`) and to edit reference data used by a closed voyage (`assertCanEditShared`, ADR-0007) therefore protected nothing: anyone could sign in as `admin` and change a closed voyage with any reason (review 13.12.2026, P1-5; UX H-32). The NFR «Безопасность» asks for «запрет редактирования закрытых рейсов без отдельного права». Owner decision 13.12.2026: supervisor and administrator sign in with a local PIN; operator and viewer do not. The product is offline, one console at a time, no server (FR-13).

## Решение

- **Table `role_pins`** (`0016_role_pins.sql`): one row per person name and role (`supervisor`, `admin`), PIN of 4–8 digits stored as PBKDF2-HMAC-SHA-256 over WebCrypto, 16-byte random salt, 600 000 iterations stored per row (`src/services/pinHash.ts`). The PIN itself is stored nowhere. The audit triggers `audit_role_pins_*` record who set, reset or removed a PIN for whom — name and role only, never salt or hash; a wrong attempt writes no audit row.
- **Sign-in** (`SessionService.start`, `RolePinService.verify`): a PIN role needs the PIN of that very name and role. Five wrong PINs in a row lock the name and role for 60 s, the right PIN included; the counter and `locked_until` live in the row, so a restart does not reset them. The very first administrator sign-in, while no administrator PIN exists, sets the PIN in the same batch that writes the session row (`SessionGate` asks for it twice).
- **Management** (`RolePinService.set/remove`, panel «PIN-коды ролей» on «Инструменты»): only a PIN-verified administrator sets, resets or removes supervisor and administrator PINs; the last administrator PIN cannot be removed.
- **Trust lives in memory, enforced in the service layer** (`src/services/sessionTrust.ts`): after a passed PIN check the name and role are recorded in a per-`Db` in-memory registry. `assertCanWrite`, the closed-voyage branch of `withVoyageGuard` and `assertCanEditShared` refuse a supervisor or administrator `app_session` row that is not in the registry (`pin.session_unverified`). The row outlives the run and anybody can write it; the registry starts empty in every run.
- **Backup** (`schema_version` 7): the envelope carries `role_pins` without the lockout columns, so a database restored on a new computer keeps its administrators. On restore the snapshot PINs replace the local ones only when the snapshot has an administrator PIN and either the local database has no PIN or a PIN-verified administrator restores; otherwise the local PINs stay. The removal of local PINs is audited.

## Альтернативы

1. **A password per user with a user table and a login screen.** The users of the console are a watch crew that changes by voyage; a user directory to keep up to date is more than the owner asked for and has no admin outside the ship. Rejected.
2. **One shared PIN per role.** Simpler, but a supervisor who leaves takes the PIN of every supervisor with them, and the audit log cannot tell whose PIN opened the role. Rejected in favour of one PIN per name and role.
3. **A flag `verified` in `app_session`.** The row persists across runs and is plain SQL: a verified flag written once proves the next run nothing. Rejected; the proof is in memory.
4. **A plain or fast hash (SHA-256 of the PIN).** With 10⁴–10⁸ possible PINs a fast hash of the database file is reversed in seconds. PBKDF2 with 600 000 iterations raises the cost; WebCrypto has it in the webview and in Node, so no Rust command and no new dependency. scrypt/Argon2 are not in WebCrypto. Rejected.
5. **PINs stay out of backups.** A restore on a new computer would leave no administrator and the first person to sign in as administrator would set the PIN. Rejected.
6. **Lockout in memory only.** A restart would reset it. Rejected.

## Последствия

- A 4-digit PIN protects against choosing the role at the console, not against someone who holds the database file: a PIN of 4 digits under 600 000 iterations is brute-forced offline in hours, and whoever can write the file can also edit any table directly. Protection of the file is the operating system's account.
- After the upgrade to 0016 a database has no PIN: whoever signs in as administrator first sets the administrator PIN. The first launch of the new version is the moment to do it.
- A forgotten administrator PIN with no second administrator has no recovery path in the app: restore a backup taken while a known PIN was set, as an administrator, or on a database without PINs.
- Every test that signs in as supervisor or administrator goes through `signInVerified` (`src/services/__tests__/helpers.ts`) or a real PIN; the PIN check itself is tested in `role-pins.test.ts`, `SessionGate.test.tsx`, `RolePinsPanel.test.tsx`, `backup.test.ts` and `e2e/specs/role-pin.spec.ts`.
- The watch handover (ADR-0010) still keys on the name: two people with the same name are one person to it.
