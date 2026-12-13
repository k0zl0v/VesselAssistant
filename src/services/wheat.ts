/**
 * The name rule migration 0012 used to flag existing cargoes as wheat (FR-19). Only for data
 * that has no flag of its own — an older backup and a workbook being imported; everywhere
 * else `cargoes.is_wheat` decides, never the name.
 */
export function nameSaysWheat(name: string): boolean {
  return /wheat|пшениц/i.test(name);
}
