# Compilar Moonly Stream

## Requisitos

- [Node.js](https://nodejs.org/) 24
- [pnpm](https://pnpm.io/) 12, por ejemplo `npm install -g pnpm@12`

## Compilar

```bash
pnpm install --frozen-lockfile
pnpm build
```

La extensión de Chrome queda en `packages/extension/.output/chrome-mv3/`. Para instalarla, abre `chrome://extensions`, activa **Modo de desarrollador** y pulsa **Cargar descomprimida**.

## Pruebas

```bash
pnpm typecheck
pnpm test
```

## Publicar una versión

1. Sube el número en `package.json` (semver: `X.Y.Z`).
2. Crea el tag `vX.Y.Z` y la release en GitHub.
3. El workflow **Release** compila la extensión y adjunta `moonly-stream-X.Y.Z-chrome.zip` a la release.

## Firefox (AMO reviewers)

Requirements: Node.js 24 and pnpm 12 (`npm install -g pnpm@12`). From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm build:firefox
```

The add-on is built to `packages/extension/.output/firefox-mv2/`; it matches the uploaded package. `pnpm zip:firefox` produces the same zip. The code is bundled by WXT (Vite); no remote code is loaded. The AI chat bot (Chat IA) and the self-updater are Chrome-only and do not run in Firefox.
