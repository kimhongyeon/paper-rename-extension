// 키 보관소의 암호(PLAN.md 11.7, 5.8). 잠금 암호 → PBKDF2-SHA256 → AES-GCM 256. 항목마다 IV 12바이트 무작위.
// 암호문에 추가 인증 데이터(AAD)로 무엇의 암호문인지(제공자·출처)를 묶는다: 평문으로 옆에 둔 출처(origin)는 키를 보낼 곳을
// 정하므로, local을 쓸 수 있는 누군가가 출처를 바꾸거나 다른 제공자 칸으로 암호문을 옮기면 복호화가 실패해야 한다(advisor).
// 백그라운드에서만 쓴다(콘텐츠 스크립트에 들어가지 않는다, check:build).

/** 운영 반복 횟수(11.7). 설정은 늘 이 값을 쓴다(시험만 낮춘다) */
export const PBKDF2_ITERATIONS = 600_000;
/** 잠금 해제 때 받는 최소 반복 횟수(저장된 값이 이보다 낮으면 변조로 본다) */
export const PBKDF2_MIN_ITERATIONS = 100_000;

export interface Sealed {
  iv: string;
  ct: string;
}

const subtle = () => globalThis.crypto.subtle;

export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(length)));
}

const encoder = new TextEncoder();

/** 잠금 암호와 salt로 AES-GCM 키를 만든다. 내보낼 수 있게(세션에 두려고) 만든다 */
export async function deriveKey(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

export async function exportKey(key: CryptoKey): Promise<string> {
  return toBase64(new Uint8Array(await subtle().exportKey('raw', key)));
}

export async function importKey(raw: string): Promise<CryptoKey> {
  return subtle().importKey('raw', fromBase64(raw), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}

export async function seal(key: CryptoKey, plaintext: string, aad: string): Promise<Sealed> {
  const iv = randomBytes(12);
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(aad) },
    key,
    encoder.encode(plaintext),
  );
  return { iv: toBase64(iv), ct: toBase64(new Uint8Array(ct)) };
}

/** 풀지 못하면(틀린 키·변조·다른 AAD) null */
export async function open(key: CryptoKey, sealed: Sealed, aad: string): Promise<string | null> {
  try {
    const plain = await subtle().decrypt(
      { name: 'AES-GCM', iv: fromBase64(sealed.iv), additionalData: encoder.encode(aad) },
      key,
      fromBase64(sealed.ct),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}
