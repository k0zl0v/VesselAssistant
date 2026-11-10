/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../App';
import { KAVKAZ_IV_HOLDS } from '../../fixtures/kavkaz-iv';
import { __resetForTests, setLang } from '../../i18n';
import { ReferenceService } from '../../services/ReferenceService';
import { openTestDb } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';

const env = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../../db', () => ({ getDb: async () => env.db }));
// Tests only: the real hook writes a snapshot through the Tauri fs plugin.
vi.mock('../../autoBackup', () => ({ getAutoBackup: async () => ({ snapshot: async () => undefined }) }));

/** The vessel of S-3: new to the catalogue. */
const VESSEL = 'NORD STAR';

describe('NewVoyageDialog in the app shell (S-3, step 1: a voyage for a new vessel)', () => {
  let db: NodeDb;
  let vesselId: string;

  /** S-3 precondition: no voyages; the vessel and its five holds are entered through the reference service. */
  beforeEach(async () => {
    db = await openTestDb();
    env.db = db;
    setLang('ru');
    const ref = new ReferenceService(db);
    expect(await ref.listVessels()).toEqual([]);
    vesselId = (await ref.createVessel({ name: VESSEL })).id;
    for (const h of KAVKAZ_IV_HOLDS) {
      await ref.createHold({ vessel_id: vesselId, hold_no: h.hold_no, volume_m3: h.volume_m3 });
    }
  });

  afterEach(() => {
    cleanup();
    __resetForTests();
    db.close();
  });

  it('S-3: creates an open voyage for NORD STAR and lands on its Load Plan with the vessel name in the page header', async () => {
    const user = userEvent.setup();
    render(<App />);

    // No voyages yet: the empty state offers to create one.
    await user.click(await screen.findByTestId('voyage-empty-new'));
    const dialog = screen.getByTestId('voyage-new-dialog');
    const vessel = within(dialog).getByLabelText('Судно') as HTMLSelectElement;
    expect(Array.from(vessel.options).map((o) => o.textContent)).toEqual([VESSEL]);
    expect(vessel.selectedOptions[0]!.textContent).toBe(VESSEL);

    await user.type(within(dialog).getByTestId('voyage-new-no'), 'NS-01');
    await user.click(within(dialog).getByTestId('voyage-new-submit'));

    await waitFor(() => expect(screen.queryByTestId('voyage-new-dialog')).toBeNull());
    expect(screen.queryByTestId('voyage-new-error')).toBeNull();
    expect(
      await db.select(`SELECT voyage_no, vessel_id, status FROM voyages`),
    ).toEqual([{ voyage_no: 'NS-01', vessel_id: vesselId, status: 'open' }]);

    expect((await screen.findByTestId('voyage-heading')).textContent).toBe('Рейс NS-01');
    const header = screen.getByTestId('voyage-heading').closest('header')!;
    expect(header.textContent).toContain(VESSEL);
    expect(within(header).getByTestId('voyage-status').textContent).toBe('открыт');
    // The five holds of the new vessel are on the plan, in order.
    expect(screen.getAllByTestId(/^hold-row-\d+$/).map((r) => r.dataset.testid)).toEqual(
      KAVKAZ_IV_HOLDS.map((h) => `hold-row-${h.hold_no}`),
    );
  });
});
