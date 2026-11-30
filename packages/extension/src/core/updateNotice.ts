import { browser } from "wxt/browser";

const PENDING_CHANGELOG_VERSION_KEY = "pendingChangelogVersion";

export async function loadPendingChangelogVersion(): Promise<string | undefined> {
  const stored = await browser.storage.local.get(PENDING_CHANGELOG_VERSION_KEY);
  return typeof stored[PENDING_CHANGELOG_VERSION_KEY] === "string"
    ? stored[PENDING_CHANGELOG_VERSION_KEY]
    : undefined;
}

export async function savePendingChangelogVersion(version: string): Promise<void> {
  await browser.storage.local.set({ [PENDING_CHANGELOG_VERSION_KEY]: version });
}

export async function dismissPendingChangelogVersion(): Promise<void> {
  await browser.storage.local.remove(PENDING_CHANGELOG_VERSION_KEY);
}

// Moonly Farm: por ahora las novedades viven en el GitHub del proyecto.
export const MOONLY_GITHUB_URL = "https://github.com/TVAlejo20/Moonly-Farm-MSJ";

export function changelogUrl(_version: string): string {
  return MOONLY_GITHUB_URL;
}
