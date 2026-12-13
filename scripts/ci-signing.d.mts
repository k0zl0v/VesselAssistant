// Types of scripts/ci-signing.mjs for the tests (src/__tests__/ci-signing.test.ts).
export interface SigningPlan {
  signed: boolean;
  notarized: boolean;
  exportEnv: Record<string, string>;
  files: { path: string; content: string }[];
  configs: string[];
  notes: string[];
}
export const MAC_SIGNING: string[];
export const MAC_NOTARY: string[];
export const WIN_SIGNING: string[];
export const UPDATER_KEY: string;
export function planSigning(input: {
  platform: string;
  env: Record<string, string | undefined>;
  tempDir: string;
  workspace: string;
  release: boolean;
}): SigningPlan;
export function githubEnvBlock(vars: Record<string, string>): string;
