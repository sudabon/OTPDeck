export function toBase64(bytes: Uint8Array): string {
  // 3 の倍数で区切り、途中にパディングを入れない。
  const chunkSize = 3 * 8192;
  let encoded = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    encoded += btoa(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return encoded;
}

export function fromBase64(encoded: string): Uint8Array<ArrayBuffer> {
  if (typeof encoded !== 'string' || encoded.length % 4 !== 0) throw new Error('Invalid Base64');
  const bytes = new Uint8Array((encoded.length / 4) * 3);
  const chunkSize = 4 * 8192;
  let offset = 0;
  for (let i = 0; i < encoded.length; i += chunkSize) {
    const chunk = encoded.slice(i, i + chunkSize);
    const binary = atob(chunk);
    if (btoa(binary) !== chunk || (i + chunkSize < encoded.length && chunk.includes('='))) {
      throw new Error('Invalid Base64');
    }
    for (let j = 0; j < binary.length; j++) bytes[offset++] = binary.charCodeAt(j);
  }
  return bytes.subarray(0, offset);
}
