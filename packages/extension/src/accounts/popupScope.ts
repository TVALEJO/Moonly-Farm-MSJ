import type { AccountScope, AccountsHostApi, PopupAdapter } from "@moonly-farm/popup-ui";

// Moonly Stream · el popup sobre una cuenta secundaria. Sin efectos al importar,
// para poder probarlo sin la API del navegador.

const SELECTED_PLATFORM_KEY = "popup:selectedPlatform";

/** El popup completo sobre una cuenta secundaria: sus ajustes, su cola, su estado. */
export function scopedPopupAdapter(
  base: PopupAdapter,
  scope: AccountScope,
  accounts: AccountsHostApi,
): PopupAdapter {
  return {
    ...base,
    accounts,
    send: (message) => base.send({ ...message, accountId: scope.id } as never),
    // La plataforma de la cuenta queda fija; el resto de preferencias de la UI se comparten.
    getStorage: async (keys) => {
      const stored = await base.getStorage(keys);
      const asked = keys === undefined ? [] : typeof keys === "string" ? [keys] : keys;
      return asked.includes(SELECTED_PLATFORM_KEY)
        ? { ...stored, [SELECTED_PLATFORM_KEY]: scope.platform }
        : stored;
    },
    setStorage: async (values) => {
      const { [SELECTED_PLATFORM_KEY]: _platform, ...rest } = values;
      if (Object.keys(rest).length) await base.setStorage(rest);
    },
    // Nada de esto se hace desde una cuenta secundaria.
    resetExtension: undefined,
    exportCredentials: undefined,
    getPendingOnboarding: undefined,
    dismissPendingOnboarding: undefined,
  };
}
