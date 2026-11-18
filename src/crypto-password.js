import { APIGERENCIADOR } from './config-web'

let publicKeyPromise

function pemToArrayBuffer(pem) {
  const base64 = pem
    .replace('-----BEGIN PUBLIC KEY-----', '')
    .replace('-----END PUBLIC KEY-----', '')
    .replace(/\s/g, '')
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes.buffer
}

async function getPublicKey() {
  if (!publicKeyPromise) {
    publicKeyPromise = fetch(`http://${APIGERENCIADOR}/chave-publica`)
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok || typeof data.publicKey !== 'string') {
          throw new Error(data.message || 'Não foi possível obter a chave de criptografia')
        }
        return crypto.subtle.importKey(
          'spki',
          pemToArrayBuffer(data.publicKey),
          { name: 'RSA-OAEP', hash: 'SHA-256' },
          false,
          ['encrypt'],
        )
      })
  }
  return publicKeyPromise
}

export async function encryptPassword(password) {
  const publicKey = await getPublicKey()
  const bytes = new TextEncoder().encode(password)
  const encrypted = await crypto.subtle.encrypt(
    { name: 'RSA-OAEP' },
    publicKey,
    bytes,
  )

  const encryptedBytes = new Uint8Array(encrypted)
  let binary = ''
  for (const byte of encryptedBytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}
