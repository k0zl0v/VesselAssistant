/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ExcelJS from 'exceljs';
import { HoldTable } from '../HoldTable';
import { ShipProfileStrip } from '../ShipProfile';
import { LoadPlanPreview } from '../documents/LoadPlanPreview';
import { LayerStacks } from '../layers/LayerStacks';
import { buildStacks } from '../layers/model';
import { __resetForTests, setLang } from '../../i18n';
import { CalculationService, type VoyageCalcResult } from '../../services/CalculationService';
import { CargoLotService } from '../../services/CargoLotService';
import { DocumentEngine } from '../../services/DocumentEngine';
import { VoyageService } from '../../services/VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';

const plain = (s: string | null | undefined) => s?.replace(/[\u202F\u00A0]/g, ' ');

/** Hold 1 of 10 000 m³: 1000 t of SF 1.3 and 1000 t of SF 1.5. Hold 2 of 5000 m³: 1000 t of SF 1.25. */
describe('a hold with layers of different SF (FR-05, FR-20)', () => {
  let db: NodeDb;
  let voyageId: string;
  let calc: VoyageCalcResult;

  beforeEach(async () => {
    setLang('ru');
    db = await openTestDb();
    const vesselId = crypto.randomUUID();
    const cargoId = crypto.randomUUID();
    const holds = [crypto.randomUUID(), crypto.randomUUID()];
    await db.execute(`INSERT INTO vessels (id, name) VALUES (?, 'MIX STAR')`, [vesselId]);
    await db.execute(`INSERT INTO cargoes (id, name) VALUES (?, 'WHEAT')`, [cargoId]);
    await db.execute(`INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, 1, 10000), (?, ?, 2, 5000)`, [
      holds[0], vesselId, holds[1], vesselId,
    ]);
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vesselId, voyage_no: 'M-1' })).id;
    const lots = new CargoLotService(db);
    for (const [hold, sf] of [[0, 1.3], [0, 1.5], [1, 1.25]] as const) {
      await lots.add({
        voyage_id: voyageId, hold_id: holds[hold]!, cargo_id: cargoId, source_vessel: 'V', sf, planned_tons: 1000, loaded_tons: 1000,
      });
    }
    calc = await new CalculationService(db).calculate(voyageId);
  });
  afterEach(() => {
    cleanup();
    __resetForTests();
    db.close();
  });

  it('given SF 1.3 and 1.5 in hold 1, when the hold table is shown, then the hold has both SF, its free volume and its fill, and no tons of capacity', () => {
    render(<HoldTable holds={calc.holds} totals={calc.totals} summaries={{}} />);
    const cell = (id: string) => plain(screen.getAllByTestId(id)[0]!.textContent);
    expect(cell('hold-sf')).toBe('1.300 / 1.500');
    expect(cell('hold-capacity-98')).toBe('—');
    expect(cell('hold-empty-98')).toBe('7 000.000 м³');
    expect(cell('hold-fill')).toContain('28.6 %');
    expect(plain(screen.getAllByTestId('hold-empty-98')[1]!.textContent)).toBe('2 920.000');
    expect(cell('totals-capacity-98')).toBe('—');
    expect(cell('totals-empty-98')).toBe('2 920.000и 7 000.000 м³');
    expect(cell('totals-mixed-100')).toBe('и 7 200.000 м³');
  });

  it('given SF 1.3 and 1.5 in hold 1, when the ship profile is shown, then the hold is not marked as one without an SF', () => {
    render(<ShipProfileStrip holds={calc.holds} summaries={{}} cranes={null} onOpenCranes={() => {}} />);
    expect(screen.queryByTestId('profile-no-sf')).toBeNull();
    expect(plain(screen.getAllByTestId('profile-free')[1]!.textContent)).toBe('7 200.000');
  });

  it('given SF 1.3 and 1.5 in hold 1, when the layers are shown, then the caption has both SF and the free volume, and there is no line of capacity in tons', () => {
    render(<LayerStacks stacks={buildStacks(calc.holds, [])} cargoNames={[]} selectedHoldId={null} onSelectHold={() => {}} />);
    const caption = plain(screen.getByTestId('layers-hold-select-1').textContent);
    expect(caption).toContain('SF 1.300 / 1.500');
    expect(caption).toContain('7 000.000 м³');
    expect(screen.queryByTestId('layers-cap-1')).toBeNull();
    expect(screen.getByTestId('layers-cap-2')).toBeTruthy();
  });

  it('given SF 1.3 and 1.5 in hold 1, when the print view is shown, then it reads as the hold table', () => {
    render(
      <LoadPlanPreview vessel_name="MIX STAR" voyage_no="M-1" route="" asOf="25.12.2026" calc={calc} cargoByHold={null} sheets={[]} />,
    );
    const row = [...screen.getAllByTestId('documents-preview-row')[0]!.querySelectorAll('td')].map((c) => plain(c.textContent));
    expect(row[2]).toBe('1.300 / 1.500');
    expect(row[row.length - 1]).toBe('7 000.000 м³');
    expect(plain(screen.getByTestId('documents-preview-summary').textContent)).toContain('7 000.000');
  });

  it('given SF 1.3 and 1.5 in hold 1, when the workbook is exported, then the row has both SF and the free volume as text, and the footer has the volume', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await new DocumentEngine(db).generateLoadPlan(voyageId, { lang: 'ru' })) as never);
    const sheet = wb.worksheets[0]!;
    const row = sheet.getRow(7);
    expect([3, 8, 9].map((c) => row.getCell(c).value)).toEqual(['1.300 / 1.500', null, '7000.000 м³']);
    expect(sheet.getRow(9).getCell(9).value).toBeCloseTo(2920, 6);
    const footer: Record<string, unknown> = {};
    sheet.eachRow((r) => (footer[String(r.getCell(1).value)] = r.getCell(2).value));
    expect(footer['Свободно 98% в трюмах с разным SF, м³']).toBeCloseTo(7000, 6);
  });
});
