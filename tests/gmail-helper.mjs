// Encrypts a fake Gmail refresh token the same way the worker does, so the
// test suite can seed a "connected" Gmail account without real credentials.
export async function encryptTokenForTest(token, env) {
  const raw = Uint8Array.from(Buffer.from(env.GOOGLE_TOKEN_ENCRYPTION_KEY.replace(/-/g, '+').replace(/_/g, '/'), 'base64'))
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token))
  const b64url = (bytes) => Buffer.from(bytes).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
  return { ciphertext: b64url(new Uint8Array(ciphertext)), iv: b64url(iv) }
}
