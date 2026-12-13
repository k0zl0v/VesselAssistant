import type { BatchStatement, Db } from './db';
import { AppError } from './errors';
import { assertCanWrite } from './voyageGuard';

/** What the first-run wizard collects: vessel → holds → cargoes → voyage (PROJ-0021/08). */
export interface OnboardingInput {
  vessel: { name: string; imo?: string | null; flag?: string | null };
  /** Volume in m³ of hold 1, 2, … in order. */
  holds: number[];
  cargoes: { name: string; is_wheat: boolean }[];
  voyage_no: string;
}

export interface OnboardingResult {
  vessel_id: string;
  voyage_id: string;
  hold_ids: string[];
  cargo_ids: string[];
}

export const MAX_ONBOARDING_HOLDS = 20;

/**
 * The first run on an empty working database: one vessel with its holds, the cargoes and the
 * first open voyage, written as one batch — a failure leaves the database empty, so the wizard can
 * be run again. Reference rows go through the same audit triggers as `ReferenceService.create*`.
 */
export class OnboardingService {
  constructor(private readonly db: Db) {}

  /** The wizard is offered only while there is no vessel and no voyage. */
  async isEmpty(): Promise<boolean> {
    const [row] = await this.db.select<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM vessels) + (SELECT COUNT(*) FROM voyages) AS n`,
    );
    return row!.n === 0; // COUNT always answers one row
  }

  async setUp(input: OnboardingInput): Promise<OnboardingResult> {
    await assertCanWrite(this.db);
    const vesselName = input.vessel.name.trim();
    if (!vesselName) throw new AppError('reference.name_required');
    if (input.holds.length === 0 || input.holds.length > MAX_ONBOARDING_HOLDS) {
      throw new AppError('onboarding.holds_required', { max: MAX_ONBOARDING_HOLDS });
    }
    input.holds.forEach((v, i) => {
      if (!Number.isFinite(v) || v <= 0) throw new AppError('hold.volume_invalid', { hold_no: i + 1 });
    });
    const cargoes = input.cargoes
      .map((c) => ({ name: c.name.trim(), is_wheat: c.is_wheat }))
      .filter((c) => c.name !== '');
    if (cargoes.length === 0) throw new AppError('onboarding.cargo_required');
    const voyageNo = input.voyage_no.trim();
    if (!voyageNo) throw new AppError('onboarding.voyage_no_required');

    if (!(await this.isEmpty())) throw new AppError('onboarding.not_empty');
    // Cargo names are unique; a name already in the list (a cargo left from an earlier attempt) is reused.
    const existing = await this.db.select<{ id: string; name: string }>(`SELECT id, name FROM cargoes`);
    const byName = new Map(existing.map((c) => [c.name.toLowerCase(), c.id]));

    const vessel_id = crypto.randomUUID();
    const voyage_id = crypto.randomUUID();
    const now = new Date().toISOString();
    const batch: BatchStatement[] = [
      {
        sql: `INSERT INTO vessels (id, name, flag, imo) VALUES (?, ?, ?, ?)`,
        params: [vessel_id, vesselName, input.vessel.flag?.trim() || null, input.vessel.imo?.trim() || null],
      },
    ];
    const hold_ids = input.holds.map((volume, i) => {
      const id = crypto.randomUUID();
      batch.push({
        sql: `INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, ?, ?)`,
        params: [id, vessel_id, i + 1, volume],
      });
      return id;
    });
    const cargo_ids: string[] = [];
    for (const c of cargoes) {
      const key = c.name.toLowerCase();
      const known = byName.get(key);
      if (known) {
        if (!cargo_ids.includes(known)) cargo_ids.push(known);
        continue;
      }
      const id = crypto.randomUUID();
      byName.set(key, id);
      cargo_ids.push(id);
      batch.push({
        sql: `INSERT INTO cargoes (id, name, is_wheat) VALUES (?, ?, ?)`,
        params: [id, c.name, c.is_wheat ? 1 : 0],
      });
    }
    batch.push({
      sql: `INSERT INTO voyages (id, vessel_id, voyage_no, loading_port_id, discharging_port_id, status, created_at, updated_at)
            VALUES (?, ?, ?, NULL, NULL, 'open', ?, ?)`,
      params: [voyage_id, vessel_id, voyageNo, now, now],
    });
    await this.db.executeBatch(batch);
    return { vessel_id, voyage_id, hold_ids, cargo_ids };
  }
}
