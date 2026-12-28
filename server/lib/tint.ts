/** The design has four friend colours: orange, pink, blue and green. */
export const TINT_COUNT = 4;

/**
 * A person's colour, dealt once when the account is made (ADR-0026), so that
 * one friend has one colour on every phone. FNV-1a over the address.
 */
export function tintFor(email: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(email.trim().toLowerCase())) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  }
  return hash % TINT_COUNT;
}
