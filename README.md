<p align="center">
  <img src="docs/assets/readme/logo.png" width="96" height="96" alt="">
</p>

<h1 align="center">Moonly Stream</h1>

<p align="center">
  Farmea drops y recompensas de Twitch y Kick solo, y comenta en el chat de Kick con IA según lo que pasa en el live.<br>
  Creado por <a href="https://github.com/TVALEJO">TVALEJO</a> · parte de la familia <b>Moonly</b>.
</p>

<p align="center">
  <a href="https://github.com/TVALEJO/Moonly-Stream/releases/latest">Descargar</a>
  ·
  <a href="https://github.com/TVALEJO/Moonly-Stream/releases">Novedades</a>
  ·
  <a href="privacy-policy.md">Privacidad</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/popup-dark.png">
    <img src="docs/assets/readme/popup-light.png" width="720" alt="Popup de Moonly Stream con la cola de drops">
  </picture>
</p>

## Versiones

- **v2 — Moonly Stream** (actual): farmeo de Twitch y Kick + Chat IA en una sola extensión. Antes se llamaba Moonly Farm MSJ.
- **v1 — Kick AI Chat**: el bot de chat para Kick. Su historial sigue en este mismo repo.

## Qué farmea

**Twitch:** drops, insignias de suscriptor, puntos de canal, lista de canales, y Fortnite / NoPixel (opcional, en *Ajustes → Twitch*).

**Kick:** drops, recompensas diarias y lista de canales.

Cada plataforma tiene su propio interruptor, juegos y canales. Con **«Mismos juegos en Twitch y Kick»** eliges los juegos una sola vez para las dos.

## Cómo funciona

Inicias sesión en Twitch o Kick como siempre, activas la plataforma y lo dejas corriendo. Moonly Stream ve qué puedes ganar, elige un canal en vivo que cuente, cambia solo cuando el stream se apaga o el drop termina, y reclama lo que ganas.

Casi todo pasa en segundo plano, sin video ni anuncios. Si hace falta, abre una pestaña silenciada de ese canal.

## Chat IA

- Escucha el audio del live de Kick, lee el chat y comenta como mínimo cada 3 minutos, en español latino neutro.
- Un revisor de IA descarta mensajes raros, repetidos o fuera de contexto; ignora música, bots, mods y comandos.
- **Bitácora:** guarda lo que se dice y arma la historia de cada streamer. Todo queda en tu PC.
- Usa **Groq** (gratis): cada persona pone su propia key en *Chat IA → Ajustes del bot*.

Úsalo con responsabilidad: comentar de forma automática puede ir contra las reglas de algunos canales o de Kick.

## Instalar (Mac, con actualización automática)

Pega esto en la Terminal una sola vez:

```bash
curl -fsSL https://raw.githubusercontent.com/TVALEJO/Moonly-Stream/main/scripts/mac/instalar.sh | bash
```

1. Abre `chrome://extensions` y activa **Modo de desarrollador**.
2. Pulsa **Cargar descomprimida** y elige la carpeta `~/Moonly Stream/extension`.
3. Inicia sesión en Twitch, Kick o ambos, y activa las plataformas en el popup.

Desde ahí se actualiza sola: cada hora revisa si hay una versión nueva en GitHub, la descarga y la extensión se recarga sin perder tus ajustes. Para quitar la actualización automática: `bash scripts/mac/desinstalar.sh`.

Sin Mac: descarga el `.zip` de la [última versión](https://github.com/TVALEJO/Moonly-Stream/releases/latest), descomprímelo y cárgalo igual (sin actualización automática).

Funciona en Chrome, Edge, Brave, Opera y Vivaldi.

## Compilar desde el código

```bash
pnpm install
cd packages/extension && pnpm build
```

La extensión queda en `packages/extension/.output/chrome-mv3`. Más detalles en [BUILDING.md](BUILDING.md).

## Privacidad

No hay servidores de Moonly: tus sesiones, ajustes e historial se quedan en tu navegador. El Chat IA solo envía audio y texto a Groq con tu propia key. Ver [privacy-policy.md](privacy-policy.md).

## Licencia

Apache-2.0. Ver [LICENSE](LICENSE) y [NOTICE](NOTICE).
