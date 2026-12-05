import { requestTwitchExtensionGrant } from "../../src/extensions/grantCompletion";
import { createRuntimeRequestSender } from "../../src/core/runtimeRequests";
import { browser } from "wxt/browser";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import {
  Popup,
  StoreArtwork,
  type AccountScope,
  type AccountsHostApi,
  StorePromo,
  createDemoPopupAdapter,
  openHttpsLink,
  screenshotVariant,
  type PopupAdapter,
} from "@moonly-farm/popup-ui";
import { SUPPORTED_LOCALES } from "@moonly-farm/shared/settings";
import type { RuntimeSnapshot } from "@moonly-farm/shared/messages";
import type { LanguageOverride, SupportedLocale } from "@moonly-farm/shared/models";
import { INTRO_SEEN_KEY, WelcomeIntro } from "@moonly-farm/popup-ui";
import { COMPATIBILITY_REGISTRY, resolveCompatibility } from "@moonly-farm/core";
import { dismissPendingOnboarding, loadPendingOnboarding } from "../../src/core/onboarding";
import {
  changelogUrl,
  dismissPendingChangelogVersion,
  loadPendingChangelogVersion,
} from "../../src/core/updateNotice";
import { EXTENSION_REVIEW_STORE } from "../../src/core/reviewStore";
import { scopedPopupAdapter } from "../../src/accounts/popupScope";
import { isNewer, UPDATE_STATUS_KEY, type UpdateStatus } from "../../src/core/selfUpdate";

const URL_PARAMS = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");

function localeFromUrl(): SupportedLocale | undefined {
  const value = URL_PARAMS.get("locale");
  return value && SUPPORTED_LOCALES.includes(value as SupportedLocale)
    ? (value as SupportedLocale)
    : undefined;
}

export const SCREENSHOT_MODE = URL_PARAMS.get("screenshot") === "store";
export const PROMO_MODE = URL_PARAMS.get("screenshot") === "promo";
// Moonly Stream: el popup real con datos de demostración, sin el marco de la tienda (para revisar el diseño).
export const POPUP_PREVIEW_MODE = URL_PARAMS.get("screenshot") === "popup";
export const PROMO_FORMAT: "small" | "marquee" =
  URL_PARAMS.get("format") === "marquee" ? "marquee" : "small";
export const POPUP_LOCALE = localeFromUrl();

export function createExtensionPopupAdapter(): PopupAdapter {
  const send = createRuntimeRequestSender((message) => browser.runtime.sendMessage(message));
  return {
    version: browser.runtime.getManifest().version,
    requestTwitchExtensionPermission: (provider) =>
      requestTwitchExtensionGrant(
        {
          storage: browser.storage.local,
          request: (details) => browser.permissions.request(details),
          now: Date.now,
        },
        provider,
      ),
    send,
    getStorage: (keys) => browser.storage.local.get(keys),
    setStorage: (values) => browser.storage.local.set(values),
    getMessage: (key, substitutions) => browser.i18n.getMessage(key as never, substitutions),
    getUiLanguage: () => browser.i18n.getUILanguage(),
    openLink: (url) => openHttpsLink(url, (safeUrl) => void browser.tabs.create({ url: safeUrl })),
    reviewStore: EXTENSION_REVIEW_STORE,
    getPendingChangelogVersion: loadPendingChangelogVersion,
    // Moonly Stream: versión nueva que no se instaló sola (selfUpdate.ts).
    getUpdateProblem: async () => {
      const status = (await browser.storage.local.get(UPDATE_STATUS_KEY))[UPDATE_STATUS_KEY] as
        | UpdateStatus
        | undefined;
      const current = browser.runtime.getManifest().version;
      if (!status || !isNewer(status.latest, current)) return undefined;
      return { latest: status.latest, current, problem: status.problem };
    },
    dismissPendingChangelogVersion,
    changelogUrl,
    getPendingOnboarding: loadPendingOnboarding,
    dismissPendingOnboarding,
    exportCredentials: (blob) => {
      // Download the credential blob the CLI's `login --import` consumes. The
      // popup is a normal extension page, so a Blob URL + anchor works without
      // the downloads permission.
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(blob, null, 2)], { type: "application/json" }),
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "moonly-farm-credentials.json";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    },
    exportSettings: (payload) => {
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "moonly-farm-settings.json";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    },
    downloadFile: (filename, contents, mimeType = "text/plain") => {
      const url = URL.createObjectURL(new Blob([contents], { type: mimeType }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    },
    importSettings: () =>
      new Promise<unknown | null>((resolve, reject) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "application/json";
        let settled = false;
        const settle = (result: Promise<unknown | null> | unknown | null) => {
          if (settled) return;
          settled = true;
          Promise.resolve(result).then(resolve, reject);
        };
        input.onchange = () => {
          const file = input.files?.[0];
          settle(file ? file.text().then((text) => JSON.parse(text)) : null);
        };
        // Some browsers never fire onchange when the picker is dismissed without
        // a selection. `focus` fires right after the dialog closes either way; by
        // then `input.files` already reflects the user's choice, so this only
        // resolves the no-selection case. If a file WAS chosen, do nothing here —
        // onchange (already in flight or about to fire) owns settling the promise.
        window.addEventListener(
          "focus",
          () =>
            setTimeout(() => {
              if (!input.files?.length) settle(null);
            }, 300),
          { once: true },
        );
        input.click();
      }),
    writeClipboard: async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Clipboard access can be denied or unavailable; the caller falls back
        // to showing the text for manual copying.
        return false;
      }
    },
    resetExtension: () => send({ type: "resetExtension" }),
    compatibilityRegistry: COMPATIBILITY_REGISTRY,
    resolveCompatibility: (settings) =>
      resolveCompatibility(settings, { host: "extension", twitchIdentity: "web" }),
  };
}

export const POPUP_ADAPTER: PopupAdapter =
  SCREENSHOT_MODE || PROMO_MODE || POPUP_PREVIEW_MODE
    ? createDemoPopupAdapter({
        locale: POPUP_LOCALE,
        version: browser.runtime.getManifest().version,
      })
    : createExtensionPopupAdapter();

// Moonly Stream · Multicuentas. El popup puede mostrar la cuenta principal (la
// sesión del navegador) o una cuenta secundaria; la elegida se recuerda mientras
// el navegador sigue abierto (storage.session).
const ACCOUNT_SCOPE_KEY = "popup:accountScope";

function accountsApi(
  base: PopupAdapter,
  scope: AccountScope | undefined,
  openScope: (scope: AccountScope | null) => void,
): AccountsHostApi {
  // Los mensajes de cuentas van siempre al gestor, nunca a una cuenta concreta.
  const send = <T,>(message: { type: string; [key: string]: unknown }) =>
    base.send<T>(message as never);
  return {
    list: () => send({ type: "accounts:list" }),
    startLogin: (platform) => send({ type: "accounts:startLogin", platform }),
    loginStatus: () => send({ type: "accounts:loginStatus" }),
    cancelLogin: () => send({ type: "accounts:cancelLogin" }),
    remove: (id) => send({ type: "accounts:remove", id }),
    setFarming: (id, enabled) => send({ type: "accounts:setFarming", id, enabled }),
    openScope,
    // El proxy es del navegador entero: solo se toca desde la cuenta principal.
    ...(import.meta.env.FIREFOX || scope
      ? {}
      : {
          proxy: {
            get: () => send({ type: "proxy:get" }),
            save: (config, credentials) =>
              send({ type: "proxy:save", config, ...(credentials ? { credentials } : {}) }),
            test: () => send({ type: "proxy:test" }),
            clearCredentials: () => send({ type: "proxy:clearCredentials" }),
          },
        }),
    ...(scope ? { scope } : {}),
  };
}

function LivePopup(): React.ReactElement {
  const [scope, setScope] = useState<AccountScope | null | undefined>(undefined);
  const [landing, setLanding] = useState<"settings" | "accounts" | "activity" | undefined>(
    undefined,
  );
  // Filtro de cuenta de Actividad en la principal (undefined = todas las cuentas).
  const [activityAccount, setActivityAccount] = useState<string | undefined>(undefined);

  useEffect(() => {
    void (async () => {
      const stored = (await browser.storage.session.get(ACCOUNT_SCOPE_KEY))[ACCOUNT_SCOPE_KEY] as
        | AccountScope
        | null
        | undefined;
      if (!stored) return null;
      // La cuenta pudo borrarse mientras el popup estaba cerrado.
      const listing = await POPUP_ADAPTER.send<{
        accounts: Array<{ id: string; needsLogin: boolean }>;
      }>({
        type: "accounts:list",
      } as never);
      return listing.accounts.some((a) => a.id === stored.id && !a.needsLogin) ? stored : null;
    })()
      .then((valid) => setScope(valid))
      .catch(() => setScope(null));
  }, []);

  const adapter = useMemo(() => {
    if (scope === undefined) return undefined;
    const openScope = (next: AccountScope | null) => {
      void browser.storage.session
        .set({ [ACCOUNT_SCOPE_KEY]: next ?? null })
        .catch(() => undefined);
      setLanding(next ? "settings" : "accounts");
      setScope(next);
    };
    const api = accountsApi(POPUP_ADAPTER, scope ?? undefined, openScope);
    if (scope) return scopedPopupAdapter(POPUP_ADAPTER, scope, api);
    const base: PopupAdapter = POPUP_ADAPTER;
    return {
      ...base,
      // Cada lectura de Actividad lleva el filtro de cuenta elegido.
      send: <T,>(message: Parameters<PopupAdapter["send"]>[0]) =>
        base.send<T>(
          activityAccount !== undefined
            && (message.type === "getActivity" || message.type === "getActivitySessions")
            ? ({ ...message, account: activityAccount } as typeof message)
            : message,
        ),
      accounts: {
        ...api,
        ...(activityAccount !== undefined ? { activityAccount } : {}),
        setActivityAccount: (next: string | undefined) => {
          setLanding("activity");
          setActivityAccount(next);
        },
      },
    };
  }, [scope, activityAccount]);

  if (!adapter) return <></>;
  return (
    <>
      <Popup
        key={scope?.id ?? `principal:${activityAccount ?? "*"}`}
        adapter={adapter}
        {...(landing ? { initialState: { view: landing } } : {})}
      />
      <FirstRunIntro />
    </>
  );
}

// Moonly Stream · intro de bienvenida: solo la primera vez que se abre el popup.
function FirstRunIntro(): React.ReactElement | null {
  const [show, setShow] = useState(false);
  const [language, setLanguage] = useState<LanguageOverride>("browser");

  useEffect(() => {
    void browser.storage.local
      .get([INTRO_SEEN_KEY, "settings"])
      .then((stored) => {
        if (stored[INTRO_SEEN_KEY] === true) return;
        const saved = (stored.settings as { languageOverride?: LanguageOverride } | undefined)
          ?.languageOverride;
        if (saved) setLanguage(saved);
        setShow(true);
      })
      .catch(() => undefined);
  }, []);

  if (!show) return null;
  return (
    <WelcomeIntro
      language={language}
      browserLanguage={browser.i18n.getUILanguage()}
      onLanguageChange={(value) => {
        setLanguage(value);
        void POPUP_ADAPTER.send({
          type: "saveSettings",
          settingsPatch: { languageOverride: value },
        }).catch(() => undefined);
      }}
      onDone={() => {
        setShow(false);
        void browser.storage.local.set({ [INTRO_SEEN_KEY]: true }).catch(() => undefined);
      }}
    />
  );
}

export function PopupApp(): React.ReactElement {
  if (PROMO_MODE) {
    return <StorePromo format={PROMO_FORMAT} locale={POPUP_LOCALE} />;
  }

  if (POPUP_PREVIEW_MODE) {
    return (
      <Popup
        adapter={POPUP_ADAPTER}
        initialState={{ preview: true, locale: POPUP_LOCALE, variant: screenshotVariant("drops") }}
      />
    );
  }

  if (SCREENSHOT_MODE) {
    const requested = URL_PARAMS.get("story");
    const story =
      requested === "games"
      || requested === "kick"
      || requested === "watchlist"
      || requested === "free"
        ? requested
        : "queue";
    return (
      <StoreArtwork story={story} locale={POPUP_LOCALE}>
        <Popup
          adapter={POPUP_ADAPTER}
          initialState={{
            preview: true,
            view: story === "games" ? "games" : undefined,
            locale: POPUP_LOCALE,
            variant: screenshotVariant(story === "watchlist" ? "extras" : "drops"),
          }}
        />
      </StoreArtwork>
    );
  }

  return <LivePopup />;
}
