const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64encode(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function b64decode(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const b64url = (bytes: Uint8Array) => b64encode(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export async function sha256Hex(s: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export function newToken(prefix: string): string {
  return `${prefix}_${b64url(randomBytes(32))}`;
}

export const hashToken = sha256Hex;

const PBKDF2_MAX = 100_000;

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations = PBKDF2_MAX): Promise<string> {
  const iters = Math.min(Math.max(iterations, 10_000), PBKDF2_MAX);
  const salt = randomBytes(16);
  const hash = await pbkdf2(password, salt, iters);
  return `pbkdf2-sha256$${iters}$${b64encode(salt)}$${b64encode(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, iters, salt, hash] = stored.split("$");
  if (alg !== "pbkdf2-sha256" || !iters || !salt || !hash) return false;
  const got = await pbkdf2(password, b64decode(salt), Number(iters));
  return timingSafeEqual(got, b64decode(hash));
}

async function importAesKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (raw.length !== 32) throw new Error("AES key must be 32 bytes");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function seal(key: CryptoKey, plaintext: Uint8Array<ArrayBuffer>, aad: string): Promise<string> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, plaintext),
  );
  return `v1.${b64encode(iv)}.${b64encode(ct)}`;
}

async function open(key: CryptoKey, sealed: string, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  const [v, iv, ct] = sealed.split(".");
  if (v !== "v1" || !iv || !ct) throw new Error("unsupported ciphertext format");
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64decode(iv), additionalData: enc.encode(aad) },
    key,
    b64decode(ct),
  );
  return new Uint8Array(pt);
}

export class Keyring {
  private master: Promise<CryptoKey>;
  private envKeys = new Map<string, Promise<CryptoKey>>();

  constructor(masterKeyB64: string) {
    this.master = importAesKey(b64decode(masterKeyB64.trim()));
  }

  async newWrappedKey(): Promise<string> {
    return seal(await this.master, randomBytes(32), "envslot:env-key");
  }

  private envKey(wrapped: string): Promise<CryptoKey> {
    let k = this.envKeys.get(wrapped);
    if (!k) {
      k = this.master.then((m) => open(m, wrapped, "envslot:env-key")).then(importAesKey);
      this.envKeys.set(wrapped, k);
    }
    return k;
  }

  async encryptFile(wrapped: string, fileId: number, version: number, content: Uint8Array<ArrayBuffer>): Promise<string> {
    return seal(await this.envKey(wrapped), content, `envslot:file:${fileId}:${version}`);
  }

  async decryptFile(wrapped: string, fileId: number, version: number, sealed: string): Promise<Uint8Array<ArrayBuffer>> {
    return open(await this.envKey(wrapped), sealed, `envslot:file:${fileId}:${version}`);
  }
}

export function isValidMasterKey(b64: string | undefined): boolean {
  if (!b64) return false;
  try {
    return b64decode(b64.trim()).length === 32;
  } catch {
    return false;
  }
}

export function generateMasterKey(): string {
  return b64encode(randomBytes(32));
}

export const utf8 = { encode: (s: string) => enc.encode(s), decode: (b: Uint8Array) => dec.decode(b) };
