/*
 * Per-screen dictionaries merged into `en.ts` / `ru.ts`. One file per screen
 * so screens can be edited in parallel without touching the shared files.
 */
import * as addLot from './addLot';
import * as corrections from './corrections';
import * as cranes from './cranes';
import * as discharge from './discharge';
import * as display from './display';
import * as docExport from './docExport';
import * as documents from './documents';
import * as input from './input';
import * as layers from './layers';
import * as lifecycle from './lifecycle';
import * as onboarding from './onboarding';
import * as pins from './pins';
import * as loadPlan from './loadPlan';
import * as reference from './reference';
import * as shell from './shell';
import * as sof from './sof';
import * as tools from './tools';
import * as updates from './updates';
import * as voyageData from './voyageData';

export const partsEn = {
  ...shell.en,
  ...loadPlan.en,
  ...addLot.en,
  ...discharge.en,
  ...layers.en,
  ...sof.en,
  ...documents.en,
  ...reference.en,
  ...tools.en,
  ...cranes.en,
  ...display.en,
  ...corrections.en,
  ...docExport.en,
  ...input.en,
  ...voyageData.en,
  ...pins.en,
  ...lifecycle.en,
  ...onboarding.en,
  ...updates.en,
} as const;

export const partsRu: { [K in keyof typeof partsEn]: string } = {
  ...shell.ru,
  ...loadPlan.ru,
  ...addLot.ru,
  ...discharge.ru,
  ...layers.ru,
  ...sof.ru,
  ...documents.ru,
  ...reference.ru,
  ...tools.ru,
  ...cranes.ru,
  ...display.ru,
  ...corrections.ru,
  ...docExport.ru,
  ...input.ru,
  ...voyageData.ru,
  ...pins.ru,
  ...lifecycle.ru,
  ...onboarding.ru,
  ...updates.ru,
};
