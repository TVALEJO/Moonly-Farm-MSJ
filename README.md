# Kick AI Chat · v1.0

Bot que escucha el live de tu streamer favorito en Kick y comenta en el chat según lo que está pasando. Usa **Groq**, una IA gratuita.

## Instalar (2 minutos)
1. Descarga `kick-ai-chat-v1.0.0.zip` desde [Releases](https://github.com/TVAlejo20/Moonly-Farm-MSJ/releases/latest) y descomprímelo.
2. Abre Chrome → `chrome://extensions` → activa **Modo desarrollador** (arriba a la derecha).
3. Pulsa **Cargar descomprimida** y elige la carpeta que descomprimiste.
4. Inicia sesión en **kick.com** con la cuenta que va a comentar.
5. Abre la extensión (ícono verde) y sigue la bienvenida:
   - Crea tu key gratis en https://console.groq.com/keys (con Google sirve) y pégala.
   - Escribe el canal de tu streamer (ej: `streameruniversitario`).

Listo: cuando prenda live, el bot se conecta solo. No hace falta tener la pestaña abierta: solo Chrome encendido y la extensión activada.

## Qué hace
- Escucha el audio del live, lee el chat y comenta **1 vez cada 3 minutos** como mínimo.
- Un revisor de IA descarta mensajes raros, repetidos o que no encajan.
- Ignora bots, mods y comandos. No comenta música de fondo.
- Si un moderador borra un mensaje, hace una pausa de 3 minutos.
- **Canales compartidos:** si varias personas se turnan el canal, detecta quién está transmitiendo y le habla a esa persona.
- **Bitácora:** guarda lo que se dice en cada stream y escribe la historia de cada streamer (quién es, qué le gusta, lo que ha contado…). Puedes preguntarle "¿qué sabes de X?". Todo se guarda solo en tu PC y se puede exportar.

## Preguntas
- **¿Es gratis?** Sí. Groq da un uso gratuito diario. Cada persona usa su propia key.
- **¿Puedo aprobar los mensajes antes?** Sí: Ajustes → Envío → "Aprobar yo".
- **Se acabó la cuota de Groq:** el bot espera y sigue solo cuando se libera.

Úsalo con responsabilidad: comentar de forma automática puede ir contra las reglas de algunos canales o de Kick. Cada usuario asume el riesgo de su cuenta.
