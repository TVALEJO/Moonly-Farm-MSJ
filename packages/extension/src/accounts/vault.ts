// Moonly Stream · bóveda de secretos de las cuentas secundarias.
//
// Los tokens de las cuentas que añades (Twitch por código de dispositivo, Kick
// por enlace de TV) se guardan cifrados con AES-GCM de 256 bits. La clave es una
// CryptoKey NO extraíble que vive en IndexedDB: ningún script puede leer sus
// bytes, solo pedirle al navegador que cifre o descifre con ella.
//
// Qué protege y qué no (dicho claro):
// - Protege de leer los tokens a simple vista en chrome.storage, de que acaben
//   en una exportación de ajustes, en el respaldo de Google o en un log.
// - No protege de un programa malicioso con acceso a tu disco y a tu perfil de
//   Chrome: la clave también está en ese perfil. Chrome cifra sus propias
//   cookies con el llavero del sistema, pero esa API no está disponible para
//   extensiones.
//
// Nunca se registran tokens: los errores de este módulo no incluyen el secreto.

export interface VaultStorageArea {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export interface VaultKeyStore {
  load(): Promise<CryptoKey | undefined>;
  save(key: CryptoKey): Promise<void>;
}

interface SealedSecret {
  v: 1;
  iv: string;
  data: string;
}

export const VAULT_PREFIX = "moonly.vault.";

const toBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

function isSealed(value: unknown): value is SealedSecret {
  return (
    typeof value === "object"
    && value !== null
    && (value as SealedSecret).v === 1
    && typeof (value as SealedSecret).iv === "string"
    && typeof (value as SealedSecret).data === "string"
  );
}

/** Clave guardada en IndexedDB (las CryptoKey no extraíbles se pueden guardar ahí tal cual). */
export function indexedDbKeyStore(dbName = "moonly-vault", factory?: IDBFactory): VaultKeyStore {
  const idb = () => factory ?? indexedDB;
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = idb().open(dbName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("keys");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error("No se pudo abrir la bóveda"));
    });
  const run = async <T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>) => {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const request = fn(db.transaction("keys", mode).objectStore("keys"));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(new Error("Error de la bóveda"));
      });
    } finally {
      db.close();
    }
  };
  return {
    load: async () => (await run("readonly", (store) => store.get("aes"))) as CryptoKey | undefined,
    save: async (key) => {
      await run("readwrite", (store) => store.put(key, "aes"));
    },
  };
}

export class SecretVault {
  private key: Promise<CryptoKey> | undefined;

  constructor(
    private readonly storage: VaultStorageArea,
    private readonly keys: VaultKeyStore,
    private readonly subtle: SubtleCrypto = globalThis.crypto.subtle,
    private readonly random: (bytes: Uint8Array<ArrayBuffer>) => void = (bytes) =>
      globalThis.crypto.getRandomValues(bytes),
  ) {}

  private cryptoKey(): Promise<CryptoKey> {
    this.key ??= (async () => {
      const existing = await this.keys.load();
      if (existing) return existing;
      const created = await this.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
        "encrypt",
        "decrypt",
      ]);
      await this.keys.save(created);
      return created;
    })().catch((error: unknown) => {
      this.key = undefined;
      throw error;
    });
    return this.key;
  }

  async put(id: string, secret: string): Promise<void> {
    const iv = new Uint8Array(12);
    this.random(iv);
    const data = await this.subtle.encrypt(
      { name: "AES-GCM", iv },
      await this.cryptoKey(),
      new TextEncoder().encode(secret),
    );
    const sealed: SealedSecret = { v: 1, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
    await this.storage.set({ [VAULT_PREFIX + id]: sealed });
  }

  /** El secreto, o undefined si no existe o no se puede descifrar (clave perdida). */
  async get(id: string): Promise<string | undefined> {
    const sealed = (await this.storage.get(VAULT_PREFIX + id))[VAULT_PREFIX + id];
    if (!isSealed(sealed)) return undefined;
    try {
      const plain = await this.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64(sealed.iv) },
        await this.cryptoKey(),
        fromBase64(sealed.data),
      );
      return new TextDecoder().decode(plain);
    } catch {
      return undefined;
    }
  }

  async remove(id: string): Promise<void> {
    await this.storage.remove(VAULT_PREFIX + id);
  }
}
