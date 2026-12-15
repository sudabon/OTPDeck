export const DEFAULT_KDF_ITERATIONS = 600_000;
export const MAX_KDF_ITERATIONS = 10_000_000;

export function assertKdfIterations(iterations: number) {
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_KDF_ITERATIONS)
    throw new RangeError('Invalid KDF iterations');
}

export async function deriveKek(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations = DEFAULT_KDF_ITERATIONS,
): Promise<CryptoKey> {
  // 合成済みの文字と結合文字列で同じパスワードから同じ鍵を導出できるようにする。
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
