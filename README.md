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

### Varios canales de Kick a la vez

En *Ajustes del bot → Bot → Varios canales* eliges cuántos canales de Kick ver a la vez (1 a 4). Los extra salen de tu lista de canales de Kick, en su orden, y se ven sin pestaña para sumar puntos en todos. El bot de Chat IA sigue escuchando un solo canal. Más canales a la vez = más riesgo de que Kick limite la cuenta.

## Multicuentas

El botón de cuentas (abajo a la izquierda, junto a Ajustes) gestiona cuentas extra **por plataforma**: Twitch y Kick tienen listas separadas.

- **Cuenta principal:** la sesión del navegador. Es la única que usa el bot de Chat IA.
- **Cuentas extra:** farmean a la vez que la principal, sin pestañas, cada una con sus propios juegos, canales y filtros. Con *Configurar* el popup entero pasa a esa cuenta; la franja de arriba te devuelve a la principal.
- **Añadir una cuenta no cierra tu sesión.** Twitch: abre `twitch.tv/activate` con la otra cuenta (en el móvil o en incógnito) y escribe el código. Kick: escanea el QR con el móvil (o abre el enlace), en la app de Kick con la otra cuenta, y confirma el código.
- **Actividad por cuenta:** en *Actividad* eliges ver todas las cuentas, solo la principal o una extra; cada sesión lleva la etiqueta de su cuenta.
- **Seguridad:** el acceso de cada cuenta extra se guarda cifrado (AES-GCM, clave no extraíble) solo en este navegador. No se sube a tu cuenta de Google ni aparece en los registros. Si reinstalas la extensión, tendrás que volver a añadirlas.

Límites reales: Chrome solo tiene una sesión por plataforma, así que las cuentas extra no abren pestañas ni usan el bot; en Twitch reclaman drops sin el token de integridad de la página, y Twitch puede rechazar algunos reclamos (los vuelve a intentar).

### Proxy residencial (Colombia)

En *Multicuentas → Proxy residencial* (solo Chrome) pones el proveedor (Bright Data, Oxylabs, Decodo, IPRoyal o personalizado), host, puerto, usuario y contraseña, y eliges si usarlo en Twitch, Kick o ambos. **Probar conexión** muestra la IP y el país de salida.

- Solo Twitch y Kick van por el proxy; el resto de tu navegación va directa.
- Límites de Chrome: es **un proxy para todo el navegador**, así que se elige por plataforma, no por cuenta (la principal y las extra de una plataforma salen por la misma IP). SOCKS5 con usuario y contraseña no funciona: usa HTTP/HTTPS. Si otra extensión controla el proxy, Chrome no deja usar este.
- Si el proxy cae, Twitch/Kick no cargan (tu IP real no se filtra). La contraseña se guarda cifrada y no entra en el respaldo de Google.

## Chat IA

- Escucha el audio del live de Kick, lee el chat y comenta como mínimo cada 3 minutos, en español latino neutro.
- Un revisor de IA descarta mensajes raros, repetidos o fuera de contexto; ignora música, bots, mods y comandos.
- **Bitácora:** guarda lo que se dice y arma la historia de cada streamer. Todo queda en tu PC.
- Usa **Groq** (gratis): cada persona pone su propia key en *Chat IA → Ajustes del bot*.

Úsalo con responsabilidad: comentar de forma automática puede ir contra las reglas de algunos canales o de Kick.

## Instalar (se actualiza sola)

Una sola vez por PC:

**Mac** — en la Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/TVALEJO/Moonly-Stream/main/scripts/mac/instalar.sh | bash
```

**Windows** — en PowerShell:

```powershell
irm https://raw.githubusercontent.com/TVALEJO/Moonly-Stream/main/scripts/windows/instalar.ps1 | iex
```

Luego, en Chrome: abre `chrome://extensions`, activa **Modo de desarrollador**, pulsa **Cargar descomprimida** y elige la carpeta que muestra el instalador.

**Qué pasa después:**

- **Se actualiza sola.** Cada vez que abres Chrome (y cada 30 min) la extensión pregunta a GitHub si hay versión nueva; si la hay, se descarga y la extensión se recarga. Si Chrome está cerrado, una tarea lo revisa cada hora.
- **Tus ajustes no se pierden.** Juegos, keys de Groq, streamers y ajustes del bot se respaldan en tu cuenta de Google (sincronización de Chrome) y vuelven solos si reinstalas o cambias de PC.
- **No hay nada que tocar en tu PC.** La extensión vive en una carpeta del sistema (`~/Library/Application Support/Moonly Stream` en Mac, `%LOCALAPPDATA%\Moonly Stream` en Windows).

Para quitarla: `scripts/mac/desinstalar.sh` o `scripts/windows/desinstalar.ps1`.

Funciona en Chrome, Edge, Brave y Vivaldi.

### ⚠️ No borres la carpeta de la extensión

Con **Cargar descomprimida** el navegador **no copia** la extensión: solo guarda la ruta de la carpeta y lee los archivos de ahí cada vez que arranca. Si borras o mueves esa carpeta, la extensión deja de funcionar. Es así en todos los navegadores Chromium y no se puede cambiar desde el código.

Por eso el instalador la deja en una carpeta fija del sistema que no tienes que tocar (ver arriba). Es la forma recomendada.

### Instalación manual con el ZIP (sin instalador)

Si prefieres no usar el instalador:

1. Descarga `moonly-stream-X.Y.Z-chrome.zip` de la [última versión](https://github.com/TVALEJO/Moonly-Stream/releases/latest).
2. **Antes de cargarla**, descomprímelo en una carpeta que no vayas a borrar, por ejemplo `Documentos/Moonly Stream` (no en Descargas ni en el Escritorio).
3. En `chrome://extensions` activa **Modo de desarrollador**, pulsa **Cargar descomprimida** y elige la carpeta `moonly-stream-X.Y.Z` (la que tiene `manifest.json`).
4. Para actualizar a mano: borra el **contenido** de esa misma carpeta, pon dentro los archivos de la versión nueva y pulsa ↻ en la tarjeta de la extensión. Usa siempre la misma carpeta.

Sin instalador **no hay actualización automática** (la extensión no puede escribir en su propia carpeta; lo hace el ayudante del instalador).

**Si ya la borraste:** quita la extensión rota en `chrome://extensions` y vuelve a cargarla desde una carpeta fija. Tus ajustes vuelven solos si tienes la sincronización de Chrome activada (la extensión siempre tiene el mismo id, así que encuentra su respaldo). Sin sincronización, usa *Ajustes → Acciones avanzadas → Exportar configuración* antes de quitarla (guarda los ajustes de farmeo; los del Chat IA, como las keys de Groq y los canales, solo vuelven con la sincronización).

## Compilar desde el código

```bash
pnpm install
cd packages/extension && pnpm build
```

La extensión queda en `packages/extension/.output/chrome-mv3`. Más detalles en [BUILDING.md](BUILDING.md).

Para generar el mismo zip que se publica en las releases (comprueba que la versión del manifest coincide con el `package.json` raíz y que lleva la `key` fija):

```bash
pnpm package:chrome
```

Sale en `dist/moonly-stream-X.Y.Z-chrome.zip`. No lo subas a mano: al publicar la release `vX.Y.Z`, el workflow **Release** ejecuta este mismo script y lo adjunta.

## Privacidad

No hay servidores de Moonly: tus sesiones, ajustes e historial se quedan en tu navegador. El Chat IA solo envía audio y texto a Groq con tu propia key. Ver [privacy-policy.md](privacy-policy.md).

## Licencia

Apache-2.0. Ver [LICENSE](LICENSE) y [NOTICE](NOTICE).
