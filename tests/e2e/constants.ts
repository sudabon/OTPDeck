// E2E 用の既知の値。シークレットは実在しないテスト用の値。
export const E2E_PORT = 4317;
export const E2E_SECRET = 'JBSWY3DPEHPK3PXP';
export const E2E_ISSUER = 'TOTP Tree E2E';
export const E2E_ACCOUNT = 'e2e-user@example.test';
export const E2E_URI = `otpauth://totp/${encodeURIComponent(E2E_ISSUER)}:${encodeURIComponent(
  E2E_ACCOUNT,
)}?secret=${E2E_SECRET}&issuer=${encodeURIComponent(E2E_ISSUER)}`;
export const E2E_PASSWORD = 'e2e-master-password';
export const PAGE_ORIGIN = `http://localhost:${E2E_PORT}`;
export const IFRAME_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;
