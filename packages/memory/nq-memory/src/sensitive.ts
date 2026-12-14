/**
 * Conservative pattern checks that keep obvious credentials out of durable
 * memory. This is not a semantic secret classifier; callers should still apply
 * deployment authorization and model guidance.
 * @module
 */

/** A visible non-empty value after a credential-like key. */
const ASSIGNMENT_RE = new RegExp(
  '(?:^|[\\s*_`"\')])(?:api[_ -]?key|apikey|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|'
  + 'secret[_ -]?key|password|passwd|pwd|passcode|authorization|credential|cookie|private[_ -]?key|'
  + '密钥|访问令牌|刷新令牌|密码|口令|凭据)\\s*[:=：]\\s*\\S+',
  'iu',
)
/** Credential material in a common header or token form. */
const TOKEN_RE = new RegExp(
  '(?:^|[\\s,;\'"`(])(?:bearer\\s+[a-z0-9._~+/=-]{8,}|basic\\s+[a-z0-9+/=]{12,}|'
  + 'aws4-hmac-sha256\\s+credential=|sk-[a-z0-9_-]{12,})',
  'iu',
)
/** Encrypted-key containers, including deployment-specific algorithm labels. */
const PRIVATE_KEY_HEADER_RE = /-----BEGIN[ \t]+[A-Z0-9 ]*[ \t]?PRIVATE KEY(?: BLOCK)?-----/

/**
 * Whether text contains an obvious credential, token, cookie value, or key.
 * @param text - title, content, or tag text proposed for storage.
 * @returns true when persistence should be rejected.
 */
export function containsSensitiveMaterial(text: string): boolean {
  return ASSIGNMENT_RE.test(text) || TOKEN_RE.test(text) || PRIVATE_KEY_HEADER_RE.test(text)
}
