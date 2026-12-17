const MASK = '[REDACTED]';

function redactString(value: string): string {
  // 区切りの多い長大な入力での正規表現の再走査と、切り詰めによる秘密の部分露出を防ぐ。
  if (value.length > 4096) return MASK;
  return value
    .replace(/otpauth(?:-migration)?:\/\/[^\s"'`]+/gi, MASK)
    .replace(/data:image\/[^\s"'`]+/gi, MASK)
    .replace(/[A-Z2-7]{16,}=*/g, MASK)
    .replace(
      /(?<![A-Za-z0-9])(?:[A-Z2-7]{4}(?:[ -][A-Z2-7]{4}){3,}|(?=[a-z2-7 -]*[2-7])[a-z2-7]{4}(?:[ -][a-z2-7]{4}){3,}|(?=[a-z2-7]*[2-7])(?=[a-z2-7]*[a-z])[a-z2-7]{16,})=*(?![A-Za-z0-9])/g,
      MASK,
    )
    .replace(/(?<!\d)(?:\d{6,8}|\d{3,4} \d{3,4})(?!\d)/g, MASK);
}

const sensitiveName = /secret|password|passphrase|otpauth|uri|url|image|dek|kek|(?:code|key)$/i;
const maxDepth = 10;

function copy(value: unknown, parents: Set<object>): unknown {
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' || typeof value === 'bigint') {
    return /^\d{6,8}$/.test(String(value)) ? MASK : value;
  }
  if (typeof value === 'function' || typeof value === 'symbol') return MASK;
  if (value === null || typeof value !== 'object') return value;

  if (value instanceof ArrayBuffer) return '[ArrayBuffer]';
  if (ArrayBuffer.isView(value)) return `[${value.constructor.name}]`;
  if (typeof CryptoKey !== 'undefined' && value instanceof CryptoKey) return '[CryptoKey]';
  if (parents.has(value) || parents.size >= maxDepth) return MASK;

  parents.add(value);
  try {
    if (value instanceof Error) {
      return {
        name: redactString(value.name),
        message: redactString(value.message),
        stack: value.stack && redactString(value.stack),
        cause: copy(value.cause, parents),
      };
    }
    if (Array.isArray(value)) return value.map((item) => copy(item, parents));

    return Object.fromEntries(
      Object.keys(value).map((key) => {
        // ログのために getter を実行しない。
        const property = Object.getOwnPropertyDescriptor(value, key);
        const hidden = sensitiveName.test(key) || !property || !('value' in property);
        return [redactString(key), hidden ? MASK : copy(property.value, parents)];
      }),
    );
  } finally {
    parents.delete(value);
  }
}

export function redact(value: unknown): unknown {
  try {
    return copy(value, new Set());
  } catch {
    // 読み取れないオブジェクトでも元の値や例外を出力しない。
    return MASK;
  }
}
