import { formatSfs } from '../calc/round';
import ExcelJS from 'exceljs';
import { AuditLogService } from './AuditLogService';
import { CalculationService } from './CalculationService';
import { AppError } from './errors';
import type { Db } from './db';
import type { PdfFontBytes } from './documents/fonts';
import { formatLocalStamp } from './documents/localTime';
import {
  loadCargoLabels,
  loadCargoOrigin,
  loadCraneDoc,
  loadDocHeader,
  loadLotLines,
  loadOgvRows,
  loadSofDoc,
  momentText,
  proteinText,
  SHEET_FACT_FIELDS,
  SHEET_TIME_FIELDS,
  type CargoOriginDoc,
  type CraneDoc,
  type DocHeader,
  type LotLine,
  type OgvRow,
  type SofDoc,
} from './documents/model';
import type { PdfColumn, PdfLayout, PdfRow } from './documents/pdf';
import {
  auditActionText,
  auditEntityText,
  auditRoleText,
  craneModeText,
  docT,
  fixed1,
  fixed3,
  sofCategoryText,
  voyageStatusText,
  type DocLang,
} from './documents/text';

const NUM_FMT = '0.000';
// Print colours of the XLSX (file content, not a UI theme): header and total row fills.
const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFE9ECF1' },
};
const TOTAL_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F5FB' },
};

/** Rows of one Excel sheet (Excel 2007+); the audit export refuses a trail that does not fit. */
const EXCEL_MAX_ROWS = 1_048_576;
const AUDIT_HEADER_ROW = 4;
const AUDIT_COLUMNS = ['time', 'entity', 'entity_id', 'action', 'operator', 'role', 'reason', 'old', 'new'] as const;

export interface ExportOptions {
  /** Document language (NFR-13); the UI passes the operator's choice, default English. */
  lang?: DocLang;
  /** Clock of the «Generated» stamp — a parameter so tests are deterministic. */
  now?: Date;
}

/** The four documents of FR-09, in the workbook order. */
export type PdfDocumentKind = 'load_plan' | 'sof' | 'ogv' | 'crane';
export const PDF_DOCUMENTS: readonly PdfDocumentKind[] = ['load_plan', 'sof', 'ogv', 'crane'];

interface Ctx {
  lang: DocLang;
  stamp: string;
  header: DocHeader;
}

type CalcResult = Awaited<ReturnType<CalculationService['calculate']>>;

/**
 * Generates the voyage documents. Output is a byte array that the caller writes to disk
 * (save dialog + plugin-fs) and records as a revision.
 *
 * Rules (TZ §6 FR-09/FR-22, §8 rule 16, excel-export skill, ADR 0009):
 *  - XLSX: values only, no formulas; tonnage cells `0.000`, Empty Vol % `0.0`, Hold # `0`.
 *  - PDF: the same values as text with the same decimals, generated in the webview by pdf-lib with the
 *    embedded IBM Plex font (strict CSP: no eval, no remote font).
 *  - The vessel name comes from `vessels.name`; «KAVKAZ IV» is never hard-coded.
 *  - Times of the voyage are the port's local wall-clock time as entered — never converted;
 *    «Generated» is the PC's local time with its UTC offset.
 *  - Workbook order: (vessel name) → SOF → OGV → CRANE CORR.
 */
export class DocumentEngine {
  /** `fonts` overrides the embedded IBM Plex bytes; by default they load with the PDF chunk. */
  constructor(
    private readonly db: Db,
    private readonly fonts?: () => PdfFontBytes,
  ) {}

  private async ctx(voyage_id: string, opts: ExportOptions | undefined): Promise<Ctx> {
    return {
      lang: opts?.lang ?? 'en',
      stamp: formatLocalStamp(opts?.now ?? new Date()),
      header: await loadDocHeader(this.db, voyage_id),
    };
  }

  // ───────────────────────────────────────────────────────────────────
  // XLSX
  // ───────────────────────────────────────────────────────────────────

  async generateLoadPlan(voyage_id: string, opts?: ExportOptions): Promise<Uint8Array> {
    const ctx = await this.ctx(voyage_id, opts);
    const calc = await new CalculationService(this.db).calculate(voyage_id);
    const lots = await loadLotLines(this.db, voyage_id);
    const cargoByHold = await loadCargoLabels(this.db, voyage_id, lots);

    const wb = newWorkbook();
    // Load Plan first so it's what opens by default in Excel / Numbers — SOF / OGV / Crane Corr
    // can be empty for fresh voyages and an empty first sheet looks like a broken export.
    this.buildLoadPlanSheet(wb, ctx, calc, cargoByHold, lots);
    this.buildSofSheet(wb, ctx, await loadSofDoc(this.db, voyage_id));
    this.buildOgvSheet(wb, ctx, await loadOgvRows(this.db, voyage_id));
    this.buildCraneCorrSheet(wb, ctx, await loadCraneDoc(this.db, voyage_id));
    return writeWorkbook(wb);
  }

  /** FR-18 / S-6 step 3: remains by source vessel, layers and write-offs as one sheet. */
  async generateCargoOriginXlsx(voyage_id: string, opts?: ExportOptions): Promise<Uint8Array> {
    const ctx = await this.ctx(voyage_id, opts);
    const origin = await loadCargoOrigin(this.db, voyage_id);
    const wb = newWorkbook();
    this.buildCargoOriginSheet(wb, ctx, origin);
    return writeWorkbook(wb);
  }

  /**
   * FR-10: one voyage's audit trail as a single-sheet XLSX, raw JSON snapshots kept verbatim.
   * FR-11: title, sheet name, columns, tables, actions and roles in the document language; the
   * operator's name and reason are printed as typed.
   */
  async generateAuditLog(voyage_id: string, opts?: ExportOptions): Promise<Uint8Array> {
    const lang = opts?.lang ?? 'en';
    const [voyage] = await this.db.select<{ voyage_no: string; vessel_name: string }>(
      `SELECT v.voyage_no AS voyage_no, vs.name AS vessel_name
         FROM voyages v JOIN vessels vs ON vs.id = v.vessel_id
        WHERE v.id = ?`,
      [voyage_id],
    );
    if (!voyage) throw new AppError('voyage.not_found', { voyage_id });
    // The whole trail, never a silent cut: NFR-11 scale already gives 13 006 rows for one voyage.
    const entries = await new AuditLogService(this.db).listForVoyage(voyage_id);
    if (entries.length > EXCEL_MAX_ROWS - AUDIT_HEADER_ROW) {
      throw new AppError('export.too_many_rows', { rows: entries.length, max: EXCEL_MAX_ROWS - AUDIT_HEADER_ROW });
    }

    const wb = newWorkbook();
    const sheet = wb.addWorksheet(safeSheetName(docT(lang, 'doc.audit.sheet')));
    sheet.columns = [
      { width: 20 }, // Time
      { width: 22 }, // Entity
      { width: 38 }, // Entity ID
      { width: 12 }, // Action (`изменение`)
      { width: 16 }, // Operator
      { width: 12 }, // Role
      { width: 28 }, // Reason
      { width: 60 }, // Old value
      { width: 60 }, // New value
    ];

    sheet.getCell('A1').value = docT(lang, 'doc.audit.title', { vessel: voyage.vessel_name, voyage: voyage.voyage_no });
    sheet.getCell('A1').font = { bold: true, size: 14 };
    sheet.getCell('A2').value = docT(lang, 'doc.generated', { stamp: formatLocalStamp(opts?.now ?? new Date()) });

    headerRow(sheet, AUDIT_HEADER_ROW, AUDIT_COLUMNS.map((c) => docT(lang, `doc.audit.col.${c}`)), []);
    entries.forEach((e, i) => {
      sheet.getRow(AUDIT_HEADER_ROW + 1 + i).values = [
        e.created_at,
        auditEntityText(lang, e.entity_type),
        e.entity_id,
        auditActionText(lang, e.action),
        e.user_id ?? '',
        auditRoleText(lang, e.user_role),
        e.reason ?? '',
        e.old_value ?? '',
        e.new_value ?? '',
      ];
    });
    return writeWorkbook(wb);
  }

  private buildLoadPlanSheet(
    wb: ExcelJS.Workbook,
    { lang, stamp, header }: Ctx,
    calc: CalcResult,
    cargoByHold: Map<string, string>,
    lots: readonly LotLine[],
  ): void {
    const t = (k: Parameters<typeof docT>[1], p?: Record<string, string | number>) => docT(lang, k, p);
    const sheet = wb.addWorksheet(safeSheetName(header.vessel.name));
    sheet.columns = [8, 18, 11, 10, 12, 12, 12, 13, 13, 13, 12].map((width) => ({ width }));

    // ── Header block ────────────────────────────────────────────────
    sheet.getCell('A1').value = t('doc.mv', { vessel: header.vessel.name });
    sheet.getCell('A1').font = { bold: true, size: 14 };
    sheet.mergeCells('A1:D1');
    const none = t('doc.none');
    sheet.getCell('A2').value = t('doc.flag', { value: header.vessel.flag ?? none });
    sheet.getCell('A3').value = t('doc.voyage_no', { value: header.voyage.voyage_no });
    sheet.getCell('A4').value = t('doc.status', { value: voyageStatusText(lang, header.voyage.status) });
    sheet.getCell('F2').value = t('doc.loading_port', { value: header.ports.loading ?? none });
    sheet.getCell('F3').value = t('doc.discharging_port', { value: header.ports.discharging ?? none });
    sheet.getCell('F4').value = t('doc.generated', { stamp });

    // ── Hold table ──────────────────────────────────────────────────
    const HEADER_ROW = 6;
    headerRow(sheet, HEADER_ROW, loadPlanColumns(lang), [2, 3, 4, 5, 6, 7, 8, 9, 10]);

    let rowNum = HEADER_ROW + 1;
    for (const h of calc.holds) {
      const r = sheet.getRow(rowNum);
      r.getCell(1).value = `№${h.hold_no}`;
      r.getCell(2).value = cargoByHold.get(h.hold_id) ?? none;
      const values = [h.sf, h.volume_m3, h.loaded_tons, h.discharged_tons, h.remain_tons, h.capacity_tons_98, h.empty_space_98];
      values.forEach((v, i) => num(r, 3 + i, v));
      if (h.sfs.length > 1) {
        // Text, so that a sum over the column in tons does not take the m³.
        for (const [col, text] of [[3, formatSfs(h.sfs)], [9, mixedFree(lang, h)]] as const) {
          r.getCell(col).value = text;
          r.getCell(col).alignment = { horizontal: 'right' };
        }
      }
      num(r, 10, h.empty_volume_percent, '0.0');
      num(r, 11, shiftedNet(h));
      rowNum++;
    }

    // ── Totals row ─────────────────────────────────────────────────
    const totalsRow = sheet.getRow(rowNum);
    totalsRow.getCell(1).value = t('doc.total');
    totalsRow.getCell(1).font = { bold: true };
    num(totalsRow, 5, calc.totals.total_loaded);
    num(totalsRow, 6, calc.totals.total_discharged);
    num(totalsRow, 7, calc.totals.on_board);
    num(totalsRow, 9, calc.totals.total_empty_98);
    num(totalsRow, 11, calc.holds.reduce((sum, h) => sum + shiftedNet(h), 0));
    for (const c of [5, 6, 7, 8, 9, 11]) {
      totalsRow.getCell(c).font = { bold: true };
      totalsRow.getCell(c).fill = TOTAL_FILL;
      totalsRow.getCell(c).border = { top: { style: 'thin' } };
    }
    rowNum += 2;

    // ── Aggregate footer ──────────────────────────────────────────
    for (const [label, value] of loadPlanAggregates(lang, calc)) {
      sheet.getCell(rowNum, 1).value = label;
      num(sheet.getRow(rowNum), 2, value);
      rowNum++;
    }

    // ── Lots: protein per lot (AT-10) ─────────────────────────────
    rowNum += 1;
    sheet.getCell(rowNum, 1).value = t('doc.lots.title');
    sheet.getCell(rowNum, 1).font = { bold: true };
    rowNum++;
    headerRow(sheet, rowNum++, lotColumns(lang), [6, 7]);
    for (const l of lots) {
      const r = sheet.getRow(rowNum++);
      lotCells(l).forEach((v, i) => (r.getCell(i + 1).value = v));
      num(r, 7, l.loaded_tons);
      num(r, 8, l.remaining_tons);
    }

    printSetup(sheet, 'landscape', stamp, lang, `${HEADER_ROW}:${HEADER_ROW}`);
  }

  /**
   * The SOF as a document for signature: the Standard Time Sheet header with the numbered fields of the
   * printed form, the journal with human-readable categories, remarks, and Master / Agent signature blocks.
   */
  private buildSofSheet(wb: ExcelJS.Workbook, { lang, stamp, header }: Ctx, sof: SofDoc): void {
    const t = (k: Parameters<typeof docT>[1], p?: Record<string, string | number>) => docT(lang, k, p);
    const sheet = wb.addWorksheet(safeSheetName('SOF'));
    sheet.columns = [12, 8, 8, 22, 40, 12, 12].map((width) => ({ width }));

    sheet.getCell('A1').value = t('doc.sof.title');
    sheet.getCell('A1').font = { bold: true, size: 14 };
    sheet.mergeCells('A1:G1');
    sheet.getCell('A2').value = t('doc.vessel_voyage', { vessel: header.vessel.name, voyage_no: header.voyage.voyage_no });
    sheet.mergeCells('A2:G2');
    sheet.getCell('A3').value = t('doc.generated', { stamp });
    sheet.mergeCells('A3:G3');

    let rowNum = 5;
    for (const f of sofFields(lang, header, sof)) {
      const r = sheet.getRow(rowNum);
      r.getCell(1).value = f.label;
      r.getCell(1).font = { bold: true };
      if (typeof f.value === 'number') num(r, 4, f.value);
      else r.getCell(4).value = f.value;
      r.getCell(4).alignment = { horizontal: 'left', wrapText: true };
      sheet.mergeCells(rowNum, 1, rowNum, 3);
      sheet.mergeCells(rowNum, 4, rowNum, 7);
      rowNum++;
    }
    sheet.getCell(rowNum, 1).value = t('doc.local_time_note');
    sheet.getCell(rowNum, 1).font = { italic: true };
    sheet.mergeCells(rowNum, 1, rowNum, 7);
    rowNum += 2;

    const tableHeader = rowNum;
    headerRow(sheet, rowNum++, sofColumns(lang), [5, 6]);
    for (const ev of sof.events) {
      const r = sheet.getRow(rowNum++);
      r.getCell(1).value = ev.event_date;
      r.getCell(2).value = ev.time_from ?? '';
      r.getCell(3).value = ev.time_to ?? '';
      r.getCell(4).value = sofCategoryText(lang, ev.category, sof.typeNames);
      r.getCell(5).value = ev.description ?? '';
      r.getCell(5).alignment = { wrapText: true, vertical: 'top' };
      if (ev.daily_qty !== null && ev.daily_qty !== undefined) num(r, 6, ev.daily_qty);
      if (ev.total_qty !== null && ev.total_qty !== undefined) num(r, 7, ev.total_qty);
    }
    if (sof.events.length === 0) sheet.getCell(rowNum++, 1).value = t('doc.sof.no_events');

    // Remarks: a framed area of three rows for the Master's / Agent's comments (TZ §4.1 item 7).
    rowNum += 1;
    sheet.getCell(rowNum, 1).value = t('doc.sof.remarks');
    sheet.getCell(rowNum, 1).font = { bold: true };
    rowNum++;
    sheet.mergeCells(rowNum, 1, rowNum + 2, 7);
    sheet.getCell(rowNum, 1).border = boxBorder();
    rowNum += 4;

    // Signatures: Master on the left (A:C), Agent on the right (E:G).
    const parties: [number, string][] = [
      [1, t('doc.sign.master')],
      [5, t('doc.sign.agent')],
    ];
    for (const [col, role] of parties) {
      sheet.getCell(rowNum, col).value = role;
      sheet.getCell(rowNum, col).font = { bold: true };
    }
    signLines(lang).forEach((label, i) => {
      for (const [col] of parties) {
        const cell = sheet.getCell(rowNum + 1 + i, col);
        cell.value = `${label}:`;
        const line = sheet.getCell(rowNum + 1 + i, col + 1);
        line.border = { bottom: { style: 'thin' } };
        sheet.getCell(rowNum + 1 + i, col + 2).border = { bottom: { style: 'thin' } };
        sheet.getRow(rowNum + 1 + i).height = 24;
      }
    });

    printSetup(sheet, 'portrait', stamp, lang, `${tableHeader}:${tableHeader}`);
  }

  private buildOgvSheet(wb: ExcelJS.Workbook, { lang, stamp }: Ctx, rows: readonly OgvRow[]): void {
    const sheet = wb.addWorksheet(safeSheetName('OGV'));
    sheet.columns = [12, 10, 10, 20, 8, 16].map((width) => ({ width }));
    headerRow(sheet, 1, ogvColumns(lang), [4, 5]);

    let rowNum = 2;
    for (const r of rows) {
      const row = sheet.getRow(rowNum++);
      row.getCell(1).value = r.event_date;
      row.getCell(2).value = r.time_from ?? '';
      row.getCell(3).value = r.time_to ?? '';
      row.getCell(4).value = r.source_vessel;
      num(row, 5, r.hold_no, '0');
      num(row, 6, r.discharged_tons);
    }
    if (rows.length > 0) {
      const total = sheet.getRow(rowNum);
      total.getCell(1).value = docT(lang, 'doc.total');
      num(total, 6, rows.reduce((s, r) => s + r.discharged_tons, 0));
      totalStyle(total);
    }
    printSetup(sheet, 'portrait', stamp, lang, '1:1');
  }

  /**
   * The crane sheet as the operators keep it: shift lines per date / mode / crane (scale,
   * coefficient, corrected, delta) with a total per shift, then the working coefficients
   * with the average over included measurements beside them. Values only.
   */
  private buildCraneCorrSheet(wb: ExcelJS.Workbook, { lang, stamp }: Ctx, crane: CraneDoc): void {
    const sheet = wb.addWorksheet(safeSheetName('CRANE CORR.'));
    sheet.columns = [12, 26, 14, 14, 13, 16, 14, 26, 22].map((width) => ({ width }));

    headerRow(sheet, 1, craneShiftColumns(lang), [3, 4, 5, 6]);
    let rowNum = 2;
    for (const shift of crane.shifts) {
      for (const line of shift.lines) {
        const r = line.record;
        const row = sheet.getRow(rowNum++);
        row.getCell(1).value = r.shift_date;
        row.getCell(2).value = craneModeText(lang, r.mode);
        row.getCell(3).value = line.crane_name;
        num(row, 4, r.scale_tons);
        num(row, 5, r.coefficient);
        num(row, 6, r.corrected_tons);
        num(row, 7, r.corrected_tons - r.scale_tons);
        row.getCell(8).value = operationText(lang, line.operation);
        row.getCell(9).value = r.note ?? '';
      }
      const row = sheet.getRow(rowNum++);
      row.getCell(1).value = shift.date;
      row.getCell(2).value = docT(lang, 'doc.total');
      num(row, 4, shift.totals.scale_tons);
      num(row, 6, shift.totals.corrected_tons);
      num(row, 7, shift.totals.delta_tons);
      totalStyle(row);
    }

    rowNum += 1;
    headerRow(sheet, rowNum++, craneWorkingColumns(lang), [2, 4, 5]);
    for (const w of crane.working) {
      const row = sheet.getRow(rowNum++);
      row.getCell(1).value = w.crane_name;
      row.getCell(2).value = craneModeText(lang, w.mode);
      num(row, 3, w.coefficient);
      row.getCell(4).value = w.valid_from;
      if (w.average !== null) num(row, 5, w.average);
      row.getCell(6).value = `${w.included} / ${w.measured}`;
      row.getCell(6).alignment = { horizontal: 'right' };
    }
    printSetup(sheet, 'landscape', stamp, lang, '1:1');
  }

  private buildCargoOriginSheet(wb: ExcelJS.Workbook, { lang, stamp, header }: Ctx, origin: CargoOriginDoc): void {
    const t = (k: Parameters<typeof docT>[1], p?: Record<string, string | number>) => docT(lang, k, p);
    const sheet = wb.addWorksheet(safeSheetName(t('doc.origin.sheet')));
    sheet.columns = [12, 22, 12, 22, 14, 14, 14].map((width) => ({ width }));

    sheet.getCell('A1').value = t('doc.origin.title');
    sheet.getCell('A1').font = { bold: true, size: 14 };
    sheet.mergeCells('A1:G1');
    sheet.getCell('A2').value = t('doc.vessel_voyage', { vessel: header.vessel.name, voyage_no: header.voyage.voyage_no });
    sheet.getCell('A3').value = t('doc.generated', { stamp });

    const section = (rowNum: number, title: string): number => {
      sheet.getCell(rowNum, 1).value = title;
      sheet.getCell(rowNum, 1).font = { bold: true };
      return rowNum + 1;
    };

    let rowNum = section(5, t('doc.origin.by_source'));
    headerRow(sheet, rowNum++, originSourceColumns(lang), [2, 3, 4]);
    for (const s of origin.sources) {
      const r = sheet.getRow(rowNum++);
      r.getCell(1).value = s.source_vessel;
      r.getCell(2).value = holdList(s.hold_nos);
      num(r, 3, s.loaded_tons);
      num(r, 4, s.discharged_tons);
      num(r, 5, s.remaining_tons);
    }
    const total = sheet.getRow(rowNum++);
    total.getCell(1).value = t('doc.total');
    num(total, 3, origin.sources.reduce((s, x) => s + x.loaded_tons, 0));
    num(total, 4, origin.sources.reduce((s, x) => s + x.discharged_tons, 0));
    num(total, 5, origin.on_board);
    totalStyle(total);

    rowNum = section(rowNum + 1, t('doc.origin.layers'));
    headerRow(sheet, rowNum++, originLayerColumns(lang), [5, 6]);
    for (const l of origin.lots) {
      const r = sheet.getRow(rowNum++);
      originLayerCells(l).forEach((v, i) => (r.getCell(i + 1).value = v));
      num(r, 6, l.loaded_tons);
      num(r, 7, l.remaining_tons);
    }

    rowNum = section(rowNum + 1, t('doc.origin.write_offs'));
    headerRow(sheet, rowNum++, originWriteOffColumns(lang), [5]);
    for (const w of origin.writeOffs) {
      const r = sheet.getRow(rowNum++);
      originWriteOffCells(w).forEach((v, i) => (r.getCell(i + 1).value = v));
      num(r, 6, w.tons);
    }
    if (origin.writeOffs.length === 0) sheet.getCell(rowNum++, 1).value = t('doc.origin.no_discharges');

    printSetup(sheet, 'portrait', stamp, lang);
  }

  // ───────────────────────────────────────────────────────────────────
  // PDF (FR-09, AT-06, AT-13, S-9)
  // ───────────────────────────────────────────────────────────────────

  /** One PDF with the chosen documents, each starting on its own page with its own page numbers. */
  async generatePdf(
    voyage_id: string,
    opts?: ExportOptions & { documents?: readonly PdfDocumentKind[] },
  ): Promise<Uint8Array> {
    const ctx = await this.ctx(voyage_id, opts);
    const kinds = opts?.documents ?? PDF_DOCUMENTS;
    const pdf = await this.newPdf(ctx, kinds.length === 1 && kinds[0] === 'sof' ? docT(ctx.lang, 'doc.sof.title') : docT(ctx.lang, 'doc.load_plan.title'));
    for (const kind of PDF_DOCUMENTS.filter((k) => kinds.includes(k))) {
      if (kind === 'load_plan') {
        const calc = await new CalculationService(this.db).calculate(voyage_id);
        const lots = await loadLotLines(this.db, voyage_id);
        this.pdfLoadPlan(pdf, ctx, calc, await loadCargoLabels(this.db, voyage_id, lots), lots);
      } else if (kind === 'sof') this.pdfSof(pdf, ctx, await loadSofDoc(this.db, voyage_id));
      else if (kind === 'ogv') this.pdfOgv(pdf, ctx, await loadOgvRows(this.db, voyage_id));
      else this.pdfCrane(pdf, ctx, await loadCraneDoc(this.db, voyage_id));
    }
    return pdf.save();
  }

  async generateCargoOriginPdf(voyage_id: string, opts?: ExportOptions): Promise<Uint8Array> {
    const ctx = await this.ctx(voyage_id, opts);
    const origin = await loadCargoOrigin(this.db, voyage_id);
    const t = (k: Parameters<typeof docT>[1]) => docT(ctx.lang, k);
    const pdf = await this.newPdf(ctx, t('doc.origin.title'));
    pdf.section(t('doc.origin.title'), subtitle(ctx));

    pdf.heading(t('doc.origin.by_source'));
    pdf.table(pdfColumns(originSourceColumns(ctx.lang), [3, 2, 1.6, 1.6, 1.6], [2, 3, 4]), [
      ...origin.sources.map((s) => ({
        cells: [s.source_vessel, holdList(s.hold_nos), fixed3(s.loaded_tons), fixed3(s.discharged_tons), fixed3(s.remaining_tons)],
      })),
      {
        cells: [
          t('doc.total'),
          '',
          fixed3(origin.sources.reduce((s, x) => s + x.loaded_tons, 0)),
          fixed3(origin.sources.reduce((s, x) => s + x.discharged_tons, 0)),
          fixed3(origin.on_board),
        ],
        bold: true,
      },
    ]);
    pdf.heading(t('doc.origin.layers'));
    pdf.table(
      pdfColumns(originLayerColumns(ctx.lang), [1, 0.8, 2.4, 2.2, 1.6, 1.6, 1.6], [5, 6]),
      origin.lots.map((l) => ({ cells: [...originLayerCells(l), fixed3(l.loaded_tons), fixed3(l.remaining_tons)] })),
    );
    pdf.heading(t('doc.origin.write_offs'));
    if (origin.writeOffs.length === 0) pdf.paragraph(t('doc.origin.no_discharges'));
    else {
      pdf.table(
        pdfColumns(originWriteOffColumns(ctx.lang), [1.1, 1.4, 1.4, 0.9, 2.6, 1.6], [5]),
        origin.writeOffs.map((w) => ({ cells: [...originWriteOffCells(w), fixed3(w.tons)] })),
      );
    }
    return pdf.save();
  }

  /** pdf-lib, fontkit and the base64 fonts are a chunk of their own: the XLSX export does not load them. */
  private async newPdf(ctx: Ctx, title: string): Promise<PdfLayout> {
    const [{ PdfLayout }, { pdfFontBytes }] = await Promise.all([import('./documents/pdf'), import('./documents/fonts')]);
    const generated = docT(ctx.lang, 'doc.generated', { stamp: ctx.stamp });
    return PdfLayout.create((this.fonts ?? pdfFontBytes)(), {
      title: `${title} — ${ctx.header.vessel.name} ${ctx.header.voyage.voyage_no}`,
      footer: (n, total, section) => `${generated} · ${section} · ${docT(ctx.lang, 'doc.page', { n, total })}`,
    });
  }

  private pdfLoadPlan(
    pdf: PdfLayout,
    ctx: Ctx,
    calc: CalcResult,
    cargoByHold: Map<string, string>,
    lots: readonly LotLine[],
  ): void {
    const { lang, header } = ctx;
    const t = (k: Parameters<typeof docT>[1], p?: Record<string, string | number>) => docT(lang, k, p);
    const none = t('doc.none');
    pdf.section(t('doc.load_plan.title'), subtitle(ctx), 'landscape');
    pdf.paragraph(
      [
        t('doc.flag', { value: header.vessel.flag ?? none }),
        t('doc.status', { value: voyageStatusText(lang, header.voyage.status) }),
        t('doc.loading_port', { value: header.ports.loading ?? none }),
        t('doc.discharging_port', { value: header.ports.discharging ?? none }),
      ].join(' · '),
    );
    const rows: PdfRow[] = calc.holds.map((h) => ({
      cells: [
        `№${h.hold_no}`,
        cargoByHold.get(h.hold_id) ?? none,
        formatSfs(h.sfs),
        ...[h.volume_m3, h.loaded_tons, h.discharged_tons, h.remain_tons, h.capacity_tons_98].map((v) => (v === null ? '' : fixed3(v))),
        h.sfs.length > 1 ? mixedFree(lang, h) : h.empty_space_98 === null ? '' : fixed3(h.empty_space_98),
        h.empty_volume_percent === null ? '' : fixed1(h.empty_volume_percent),
        fixed3(shiftedNet(h)),
      ],
    }));
    rows.push({
      cells: [
        t('doc.total'),
        '',
        '',
        '',
        fixed3(calc.totals.total_loaded),
        fixed3(calc.totals.total_discharged),
        fixed3(calc.totals.on_board),
        '',
        fixed3(calc.totals.total_empty_98),
        '',
        fixed3(calc.holds.reduce((sum, h) => sum + shiftedNet(h), 0)),
      ],
      bold: true,
    });
    pdf.table(pdfColumns(loadPlanColumns(lang), [0.8, 2.4, 1, 1.2, 1.3, 1.3, 1.3, 1.4, 1.3, 1.1, 1.2], [2, 3, 4, 5, 6, 7, 8, 9, 10]), rows);
    pdf.fields(loadPlanAggregates(lang, calc).map(([label, v]) => [label, fixed3(v)]), 2);
    pdf.heading(t('doc.lots.title'));
    pdf.table(
      pdfColumns(lotColumns(lang), [0.8, 0.7, 2.4, 1.6, 1.6, 1, 1.4, 1.4], [6, 7]),
      lots.map((l) => ({ cells: [...lotCells(l), fixed3(l.loaded_tons), fixed3(l.remaining_tons)] })),
    );
  }

  private pdfSof(pdf: PdfLayout, ctx: Ctx, sof: SofDoc): void {
    const { lang, header } = ctx;
    const t = (k: Parameters<typeof docT>[1]) => docT(lang, k);
    pdf.section(t('doc.sof.title'), subtitle(ctx), 'portrait');
    pdf.fields(
      sofFields(lang, header, sof).map((f) => [f.label, typeof f.value === 'number' ? fixed3(f.value) : f.value || t('doc.none')]),
      2,
    );
    pdf.paragraph(t('doc.local_time_note'));
    if (sof.events.length === 0) pdf.paragraph(t('doc.sof.no_events'));
    else {
      pdf.table(
        pdfColumns(sofColumns(lang), [1.25, 0.65, 0.65, 1.9, 3.6, 1.1, 1.1], [5, 6]),
        sof.events.map((ev) => ({
          cells: [
            ev.event_date,
            ev.time_from ?? '',
            ev.time_to ?? '',
            sofCategoryText(lang, ev.category, sof.typeNames),
            ev.description ?? '',
            ev.daily_qty == null ? '' : fixed3(ev.daily_qty),
            ev.total_qty == null ? '' : fixed3(ev.total_qty),
          ],
        })),
      );
    }
    pdf.box(t('doc.sof.remarks'), 60);
    const lines = signLines(lang);
    pdf.signatures([
      { role: t('doc.sign.master'), lines },
      { role: t('doc.sign.agent'), lines },
    ]);
  }

  private pdfOgv(pdf: PdfLayout, ctx: Ctx, rows: readonly OgvRow[]): void {
    pdf.section(docT(ctx.lang, 'doc.ogv.title'), subtitle(ctx), 'portrait');
    const body: PdfRow[] = rows.map((r) => ({
      cells: [r.event_date, r.time_from ?? '', r.time_to ?? '', r.source_vessel, String(r.hold_no), fixed3(r.discharged_tons)],
    }));
    if (rows.length > 0) {
      body.push({
        cells: [docT(ctx.lang, 'doc.total'), '', '', '', '', fixed3(rows.reduce((s, r) => s + r.discharged_tons, 0))],
        bold: true,
      });
    }
    pdf.table(pdfColumns(ogvColumns(ctx.lang), [1.2, 1, 1, 2.4, 0.8, 1.6], [4, 5]), body);
  }

  private pdfCrane(pdf: PdfLayout, ctx: Ctx, crane: CraneDoc): void {
    const { lang } = ctx;
    pdf.section(docT(lang, 'doc.crane.title'), subtitle(ctx), 'landscape');
    const rows: PdfRow[] = [];
    for (const shift of crane.shifts) {
      for (const line of shift.lines) {
        const r = line.record;
        rows.push({
          cells: [
            r.shift_date,
            craneModeText(lang, r.mode),
            line.crane_name,
            fixed3(r.scale_tons),
            fixed3(r.coefficient),
            fixed3(r.corrected_tons),
            fixed3(r.corrected_tons - r.scale_tons),
            operationText(lang, line.operation),
            r.note ?? '',
          ],
        });
      }
      rows.push({
        cells: [
          shift.date,
          docT(lang, 'doc.total'),
          '',
          fixed3(shift.totals.scale_tons),
          '',
          fixed3(shift.totals.corrected_tons),
          fixed3(shift.totals.delta_tons),
          '',
          '',
        ],
        bold: true,
      });
    }
    pdf.table(pdfColumns(craneShiftColumns(lang), [1.1, 2, 1.2, 1.1, 1, 1.2, 1.1, 2, 1.6], [3, 4, 5, 6]), rows);
    pdf.heading(docT(lang, 'doc.crane.working'));
    pdf.table(
      pdfColumns(craneWorkingColumns(lang), [1.4, 2.2, 1.1, 1.2, 1.1, 1.1], [2, 4, 5]),
      crane.working.map((w) => ({
        cells: [
          w.crane_name,
          craneModeText(lang, w.mode),
          fixed3(w.coefficient),
          w.valid_from,
          w.average === null ? '' : fixed3(w.average),
          `${w.included} / ${w.measured}`,
        ],
      })),
    );
  }
}

// ── Column sets shared by the XLSX and the PDF ─────────────────────────

type Key = Parameters<typeof docT>[1];
const labels = (lang: DocLang, keys: readonly Key[]): string[] => keys.map((k) => docT(lang, k));

/**
 * Shifted in minus shifted out (FR-04): a shifting is not a discharge, so without it
 * `Loaded − Discharged ≠ Remain` for the two holds; with it `Loaded − Discharged + Shifted = Remain`.
 */
const shiftedNet = (h: { shifted_in_tons: number; shifted_out_tons: number }): number => h.shifted_in_tons - h.shifted_out_tons;

const loadPlanColumns = (lang: DocLang): string[] =>
  labels(lang, [
    'doc.load_plan.col.hold',
    'doc.load_plan.col.cargo',
    'doc.load_plan.col.sf',
    'doc.load_plan.col.volume',
    'doc.load_plan.col.loaded',
    'doc.load_plan.col.discharged',
    'doc.load_plan.col.remain',
    'doc.load_plan.col.capacity_98',
    'doc.load_plan.col.empty_98',
    'doc.load_plan.col.empty_vol_pct',
    // Last, so the columns operators already read keep their places (PROJ-0021/13).
    'doc.load_plan.col.shifted',
  ]);

const lotColumns = (lang: DocLang): string[] =>
  labels(lang, [
    'doc.lots.col.hold',
    'doc.lots.col.seq',
    'doc.lots.col.source',
    'doc.lots.col.bl',
    'doc.lots.col.cargo',
    'doc.lots.col.protein',
    'doc.lots.col.loaded',
    'doc.lots.col.remaining',
  ]);

/** Text cells of a lot row; the two tonnages follow. Layer number is text: it is an ordinal, not a quantity. */
const lotCells = (l: LotLine): string[] => [
  `№${l.hold_no}`,
  String(l.load_sequence),
  l.source_vessel,
  l.bl_no ?? '',
  l.cargo_name,
  proteinText(l.protein_percent),
];

const sofColumns = (lang: DocLang): string[] =>
  labels(lang, [
    'doc.sof.col.date',
    'doc.sof.col.from',
    'doc.sof.col.to',
    'doc.sof.col.category',
    'doc.sof.col.description',
    'doc.sof.col.daily_qty',
    'doc.sof.col.total_qty',
  ]);

const ogvColumns = (lang: DocLang): string[] =>
  labels(lang, ['doc.ogv.col.date', 'doc.ogv.col.from', 'doc.ogv.col.to', 'doc.ogv.col.source', 'doc.ogv.col.hold', 'doc.ogv.col.tons']);

const craneShiftColumns = (lang: DocLang): string[] =>
  labels(lang, [
    'doc.crane.col.date',
    'doc.crane.col.mode',
    'doc.crane.col.crane',
    'doc.crane.col.scale',
    'doc.crane.col.coefficient',
    'doc.crane.col.corrected',
    'doc.crane.col.delta',
    'doc.crane.col.operation',
    'doc.crane.col.note',
  ]);

const craneWorkingColumns = (lang: DocLang): string[] =>
  labels(lang, [
    'doc.crane.col.crane',
    'doc.crane.col.mode',
    'doc.crane.col.coefficient',
    'doc.crane.col.valid_from',
    'doc.crane.col.average',
    'doc.crane.col.measurements',
  ]);

const originSourceColumns = (lang: DocLang): string[] =>
  labels(lang, ['doc.origin.col.source', 'doc.origin.col.holds', 'doc.origin.col.loaded', 'doc.origin.col.discharged', 'doc.origin.col.remaining']);

const originLayerColumns = (lang: DocLang): string[] =>
  labels(lang, [
    'doc.origin.col.hold',
    'doc.origin.col.layer',
    'doc.origin.col.source',
    'doc.origin.col.cargo',
    'doc.origin.col.bl',
    'doc.origin.col.loaded',
    'doc.origin.col.remaining',
  ]);

const originLayerCells = (l: LotLine): string[] => [
  `№${l.hold_no}`,
  String(l.load_sequence),
  l.source_vessel,
  [l.cargo_name, proteinText(l.protein_percent)].filter(Boolean).join(' '),
  l.bl_no ?? '',
];

const originWriteOffColumns = (lang: DocLang): string[] =>
  labels(lang, ['doc.origin.col.operation', 'doc.origin.col.date', 'doc.origin.col.time', 'doc.origin.col.hold', 'doc.origin.col.source', 'doc.origin.col.tons']);

const originWriteOffCells = (w: CargoOriginDoc['writeOffs'][number]): string[] => [
  `#${w.seq}`,
  w.event_date,
  [w.time_from, w.time_to].filter(Boolean).join('–'),
  `№${w.hold_no}`,
  w.source_vessel,
];

const holdList = (nos: readonly number[]): string => nos.map((n) => `№${n}`).join(', ');

/** Room of a hold with layers of different SF: a volume, tons need the SF of the next cargo. */
const mixedFree = (lang: DocLang, h: { free_volume_98_m3: number }): string =>
  docT(lang, 'doc.load_plan.volume', { m3: fixed3(h.free_volume_98_m3) });

function loadPlanAggregates(lang: DocLang, calc: CalcResult): [string, number][] {
  return [
    [docT(lang, 'doc.load_plan.on_board'), calc.totals.on_board],
    [docT(lang, 'doc.load_plan.discharged'), calc.totals.total_discharged],
    [docT(lang, 'doc.load_plan.empty_100'), calc.totals.total_empty_100],
    [docT(lang, 'doc.load_plan.empty_98'), calc.totals.total_empty_98],
    ...(calc.totals.mixed_free_98_m3 === null
      ? []
      : [[docT(lang, 'doc.load_plan.mixed_free_98'), calc.totals.mixed_free_98_m3] as [string, number]]),
  ];
}

const signLines = (lang: DocLang): string[] => labels(lang, ['doc.sign.name', 'doc.sign.signature', 'doc.sign.date', 'doc.sign.stamp']);

function operationText(lang: DocLang, op: CraneDoc['shifts'][number]['lines'][number]['operation']): string {
  if (!op) return '';
  return [op.event_date, op.time_from, op.hold_no === null ? null : docT(lang, 'doc.crane.hold', { no: op.hold_no })]
    .filter(Boolean)
    .join(' · ');
}

const subtitle = (ctx: Ctx): string =>
  docT(ctx.lang, 'doc.vessel_voyage', { vessel: ctx.header.vessel.name, voyage_no: ctx.header.voyage.voyage_no });

/**
 * The numbered fields of the Standard Time Sheet header, as the SOF screen shows them:
 * facts 1, 2, 3, 4, 8, 13, 14, then the times from the journal (16, 15, 18, 5, 6, 7, 9, 10, 11, 12).
 */
function sofFields(lang: DocLang, header: DocHeader, sof: SofDoc): { label: string; value: string | number }[] {
  const s = sof.sheet;
  const label = (no: number) => `${no}. ${docT(lang, `sof.sheet.field.${no}` as Key)}`;
  const facts: Record<(typeof SHEET_FACT_FIELDS)[number], string | number | null> = {
    1: s?.shipping_company ?? null,
    2: header.vessel.name,
    3: header.ports.loading ?? header.ports.discharging,
    4: header.vessel.owner,
    8: s?.cargo_description ?? (sof.loadedCargo.length > 0 ? sof.loadedCargo.join(' · ') : null),
    13: s?.charter_party ?? null,
    14: s?.bill_weight_tons ?? null,
  };
  const out = SHEET_FACT_FIELDS.map((no) => ({ label: label(no), value: facts[no] ?? '' }));
  for (const f of SHEET_TIME_FIELDS) {
    let value = f.milestone ? (momentText(sof.milestones[f.milestone]) ?? '') : (s?.cargo_documents_on_board ?? '');
    if (f.no === 18 && s?.nor_accepted_note) value = [value, s.nor_accepted_note].filter(Boolean).join(' — ');
    out.push({ label: label(f.no), value });
  }
  return out;
}

// ── XLSX helpers ────────────────────────────────────────────────────────

function newWorkbook(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'VesselAssistant';
  wb.created = new Date();
  return wb;
}

async function writeWorkbook(wb: ExcelJS.Workbook): Promise<Uint8Array> {
  assertNoFormulas(wb);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

function headerRow(sheet: ExcelJS.Worksheet, rowNum: number, labelsOf: readonly string[], right: readonly number[]): void {
  labelsOf.forEach((label, i) => {
    const cell = sheet.getCell(rowNum, i + 1);
    cell.value = label;
    cell.font = { bold: true };
    cell.fill = HEADER_FILL;
    cell.alignment = { horizontal: right.includes(i) ? 'right' : 'left', wrapText: true };
    cell.border = { bottom: { style: 'thin' } };
  });
}

function num(row: ExcelJS.Row, col: number, value: number | null, fmt = NUM_FMT): void {
  const cell = row.getCell(col);
  cell.value = value;
  if (value === null) return;
  cell.numFmt = fmt;
  cell.alignment = { horizontal: 'right' };
}

function totalStyle(row: ExcelJS.Row): void {
  row.eachCell((c) => {
    c.font = { bold: true };
    c.fill = TOTAL_FILL;
  });
}

function boxBorder(): Partial<ExcelJS.Borders> {
  const thin = { style: 'thin' as const };
  return { top: thin, left: thin, bottom: thin, right: thin };
}

/** A4, one page wide, the table header repeated on every page, «Generated … · Page n of N» in the footer. */
function printSetup(
  sheet: ExcelJS.Worksheet,
  orientation: 'portrait' | 'landscape',
  stamp: string,
  lang: DocLang,
  printTitlesRow?: string,
): void {
  sheet.pageSetup = {
    paperSize: 9, // A4
    orientation,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: true,
    margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.7, header: 0.3, footer: 0.3 },
    ...(printTitlesRow ? { printTitlesRow } : {}),
  };
  const esc = (s: string) => s.replace(/&/g, '&&');
  sheet.headerFooter = {
    oddFooter: `&L${esc(docT(lang, 'doc.generated', { stamp }))}&R${esc(docT(lang, 'doc.page', { n: '&P', total: '&N' }))
      .replace('&&P', '&P')
      .replace('&&N', '&N')}`,
  };
}

/** Columns of the PDF from the shared labels: relative widths, right-aligned numeric columns. */
function pdfColumns(labelsOf: readonly string[], weights: readonly number[], right: readonly number[]): PdfColumn[] {
  return labelsOf.map((label, i) => ({ label, weight: weights[i] ?? 1, align: right.includes(i) ? 'right' : 'left' }));
}

/** Last-line defence: exports carry values only, never formulas (TZ §6 FR-22). */
function assertNoFormulas(wb: ExcelJS.Workbook): void {
  wb.eachSheet((sheet) => {
    sheet.eachRow((row) => {
      row.eachCell((cell) => {
        if (cell.value !== null && typeof cell.value === 'object' && 'formula' in (cell.value as object)) {
          throw new Error(`Cell ${sheet.name}!${cell.address} contains a formula — exports must be values only`);
        }
      });
    });
  });
}

/** Excel sheet name limits: max 31 chars, no [ ] : * ? / \ */
function safeSheetName(name: string): string {
  return name.replace(/[[\]:*?/\\]/g, '_').slice(0, 31);
}
