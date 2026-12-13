export const DEFAULT_KDF_ITERATIONS = 600_000;

export async function deriveKek(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations = DEFAULT_KDF_ITERATIONS,
): Promise<CryptoKey> {
  const bytes = new TextEncoder().encode(password.normalize('NFC'));
  try {
    const material = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  } finally {
    bytes.fill(0);
  }
}
