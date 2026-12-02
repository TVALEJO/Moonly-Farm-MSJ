# CLAUDE.md — Moonly Stream

Extensión de Chrome (MV3) que farmea drops de Twitch y Kick y comenta en el chat de Kick con IA (Groq). Dueño: **TVALEJO**.

## Cómo hablar con el usuario

- Siempre en **español**, corto y solo lo importante.
- Planifica antes de construir: di qué vas a hacer en pocas líneas y luego hazlo.

## GitHub es la PC principal

- Todo vive en este repo. Nada se queda solo en una PC: al terminar, todo está subido y las copias locales de trabajo se borran.
- Se puede trabajar desde cualquier PC o desde la nube (claude.ai/code) con la misma cuenta.

## Flujo obligatorio

1. Rama descriptiva (`feat/...`, `fix/...`, `docs/...`, `chore/...`) y Pull Request. Nunca directo a `main` en cambios de código.
2. Commits atómicos con Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).
3. Antes de fusionar: `pnpm typecheck`, `pnpm test` y `pnpm build` en verde. Si los runners de GitHub se quedan en *pending*, verifica en local y dilo.
4. Si hace falta CI o pruebas nuevas, se crean en `.github/workflows/`.
5. Al terminar una versión: sube `version` en el `package.json` **raíz** (semver; es la única fuente de la versión), fusiona, crea el tag `vX.Y.Z` y la Release con las notas en español.
   El workflow **Release** compila y adjunta `moonly-stream-X.Y.Z-chrome.zip` solo. No subas el zip a mano.

## Estructura

- `packages/extension`: la extensión (WXT + React + Tailwind v4).
  - `entrypoints/background.ts`: service worker.
  - `src/chatbot/bot.ts`: el bot de chat de Kick.
  - `entrypoints/socketHost`: documento offscreen (sockets del farm y audio del bot).
- `packages/core`, `shared`, `popup-ui`, `app-ui`, `locales`, `cli`: lógica y UI compartidas.
- `scripts/mac` y `scripts/windows`: instaladores con actualización automática.

Comandos: `pnpm install --frozen-lockfile`, `pnpm dev`, `pnpm build`, `pnpm test`, `pnpm typecheck`. Requisitos: Node 24 y pnpm 12.

## Actualización automática (no romper)

Los usuarios no usan la Chrome Web Store; la extensión se actualiza sola desde las Releases de GitHub.

- **`key` del manifest** (`wxt.config.ts`): fija el ID `eodjhmgifkbkmcfcmjamocfcljhkpelh`. **Nunca la cambies ni la borres**: si cambia, todos pierden sus ajustes y la actualización automática.
- `src/core/selfUpdate.ts`: cada 30 min y al arrancar mira la última Release. Si es nueva, pide al ayudante nativo `com.tvalejo.moonly_stream` que la descargue y recarga la extensión.
- `src/core/settingsBackup.ts`: copia los ajustes (claves de Groq, canales, juegos…) en `chrome.storage.sync` y los restaura en una instalación nueva. Si añades un ajuste que el usuario configura, **añádelo a la lista del respaldo**.
- Instaladores: Mac `curl -fsSL https://raw.githubusercontent.com/TVALEJO/Moonly-Stream/main/scripts/mac/instalar.sh | bash`; Windows `irm .../scripts/windows/instalar.ps1 | iex`. Instalan en una carpeta oculta, registran el ayudante nativo y una tarea que actualiza cada hora.
- El instalador de Windows no está probado en un Windows real.

## Bot de chat

- Habla en español neutro: nada de jerga mexicana ni frases sin sentido.
- Evita repetir lo que ya se dijo en el chat (`similarToChat`) y espera unos segundos aleatorios antes de enviar, por si hay más bots en el mismo canal.
- Pool de claves de Groq con rotación y estado por clave en el popup. Funciona con el popup cerrado gracias al keepalive del offscreen.

## Restricciones

- Nada de marca ni créditos de Lurkloot (nombres, logos, textos). Solo se conserva el aviso mínimo de licencia Apache-2.0 en `LICENSE` y `NOTICE`: no los borres.
- Nunca escribas ni pidas claves API, contraseñas o tokens: el usuario las pega él mismo. Nunca subas secretos al repo.
