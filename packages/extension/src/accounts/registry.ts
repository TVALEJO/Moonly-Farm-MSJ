import type { Platform } from "@moonly-farm/shared/models";
import type { VaultStorageArea } from "./vault";

// Moonly Stream · registro de cuentas secundarias, por plataforma.
//
// La cuenta principal de cada plataforma es la sesión del navegador y no se
// guarda aquí. Cada cuenta secundaria tiene su propia lista de canales, juegos y
// filtros (ajustes propios) y farmea a la vez que la principal, sin pestañas. El
// bot de Chat IA solo usa la cuenta principal. Encender o apagar el farmeo de
// una cuenta es su propio interruptor de plataforma, en sus ajustes.
//
// Aquí solo hay datos no secretos (nombre y plataforma). El token va cifrado en
// la bóveda (vault.ts) con el mismo id.

export const ACCOUNTS_KEY = "moonly.accounts";
export const ACCOUNT_KEY_PREFIX = "moonly.acct.";
export const MAX_ACCOUNTS_PER_PLATFORM = 10;

export interface AccountRecord {
  id: string;
  platform: Platform;
  login: string;
  displayName: string;
  userId?: string;
  addedAt: string;
}

/** Lo que va cifrado en la bóveda para cada cuenta. */
export interface AccountSecret {
  token: string;
  // Twitch: el Client-ID para el que se emitió el token (Smart TV).
  clientId?: string;
}

export const accountSettingsKey = (id: string) => `${ACCOUNT_KEY_PREFIX}${id}.settings`;
export const accountStateKey = (id: string) => `${ACCOUNT_KEY_PREFIX}${id}.state`;

const ID_PATTERN = /^[a-z0-9-]{8,64}$/;

function normalizeRecord(value: unknown): AccountRecord | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const r = value as Partial<AccountRecord>;
  if (typeof r.id !== "string" || !ID_PATTERN.test(r.id)) return undefined;
  if (r.platform !== "twitch" && r.platform !== "kick") return undefined;
  if (typeof r.login !== "string" || !r.login.trim()) return undefined;
  return {
    id: r.id,
    platform: r.platform,
    login: r.login.trim().toLowerCase(),
    displayName:
      typeof r.displayName === "string" && r.displayName.trim() ? r.displayName : r.login,
    ...(typeof r.userId === "string" && r.userId ? { userId: r.userId } : {}),
    addedAt: typeof r.addedAt === "string" ? r.addedAt : new Date(0).toISOString(),
  };
}

export async function loadAccounts(storage: VaultStorageArea): Promise<AccountRecord[]> {
  const raw = (await storage.get(ACCOUNTS_KEY))[ACCOUNTS_KEY];
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const out: AccountRecord[] = [];
  for (const entry of list) {
    const record = normalizeRecord(entry);
    if (!record || seen.has(record.id)) continue;
    seen.add(record.id);
    out.push(record);
  }
  return out;
}

export async function saveAccounts(
  storage: VaultStorageArea,
  accounts: readonly AccountRecord[],
): Promise<void> {
  await storage.set({ [ACCOUNTS_KEY]: accounts.map((a) => ({ ...a })) });
}

export function newAccountId(random: () => string = () => crypto.randomUUID()): string {
  return random().toLowerCase();
}
