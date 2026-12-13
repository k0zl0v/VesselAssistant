import type { Db } from '../../services/db';
import { loadCargoLabels } from '../../services/documents/model';

/**
 * Per-hold cargo label exactly as the Load Plan sheet writes it ("WHEAT 11.5% / 12.5%"): the same
 * read model as DocumentEngine, so the preview shows the export's text. No ExcelJS on this path.
 */
export function loadCargoByHold(db: Db, voyage_id: string): Promise<Map<string, string>> {
  return loadCargoLabels(db, voyage_id);
}
