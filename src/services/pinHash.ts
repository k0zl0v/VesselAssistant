/**
 * Salted slow hash of a role PIN (ADR-0012): PBKDF2-SHA-256 over WebCrypto, which the webview
 * and Node both have. The PIN itself is never stored, logged or exported — only this hash.
 */

/** OWASP 2023 figure for PBKDF2-HMAC-SHA-256. Stored per row, so it can be raised later. */
export const PIN_ITERATIONS = 600_000;

const SALT_BYTES = 16;
const HASH_BITS = 256;

/** 4 to 8 digits, nothing else. */
export const PIN_PATTERN = /^\d{4,8}$/;

export interface PinHash {
  salt: string;
  hash: string;
  iterations: number;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function derive(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, HASH_BITS);
  return toHex(new Uint8Array(bits));
}

/** A fresh random salt per call: two people with the same PIN get different hashes. */
export async function hashPin(pin: string, iterations: number = PIN_ITERATIONS): Promise<PinHash> {
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(SALT_BYTES)));
  return { salt: toHex(salt), hash: await derive(pin, salt, iterations), iterations };
}

/** Recomputes the hash with the stored salt and iterations; the comparison does not stop at the first difference. */
export async function pinMatches(pin: string, stored: PinHash): Promise<boolean> {
  const candidate = await derive(pin, fromHex(stored.salt), stored.iterations);
  if (candidate.length !== stored.hash.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i++) diff |= candidate.charCodeAt(i) ^ stored.hash.charCodeAt(i);
  return diff === 0;
}
