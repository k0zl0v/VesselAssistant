// Types of scripts/updater-manifest.mjs for the tests (src/__tests__/updater-manifest.test.ts).
export interface SignedAsset {
  name: string;
  signature: string;
}
export interface Manifest {
  version: string;
  notes: string;
  pub_date: string;
  platforms: Record<string, { signature: string; url: string }>;
}
export const PLATFORMS: { keys: string[]; matches: (name: string) => boolean }[];
export function decodePublicKey(pubkeyB64: string): { keyId: Buffer; key: Buffer };
export function verifySignature(pubkeyB64: string, sigB64: string, data: Buffer): string;
export function buildManifest(input: {
  version: string;
  notes: string;
  pubDate: string;
  baseUrl: string;
  assets: SignedAsset[];
  only?: string;
}): Manifest;
export function signedAssets(dir: string, pubkey: string): SignedAsset[];
