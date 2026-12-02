# Política de privacidad de Moonly Stream

Última actualización: 2 de diciembre de 2026

Moonly Stream no tiene servidores propios, no envía tus datos al desarrollador ni a servicios de analítica, y no vende datos.

## Qué se guarda en tu PC

Tus ajustes, el progreso de las campañas, el registro de actividad, las keys de Groq y la Bitácora del Chat IA se guardan solo en el almacenamiento de la extensión dentro de tu navegador. Puedes borrarlos desinstalando la extensión.

## Respaldo en tu cuenta de Google

Tus ajustes (juegos, plataformas, keys de Groq, streamers y ajustes del bot) se copian en el almacenamiento sincronizado de Chrome, asociado a tu cuenta de Google, para restaurarlos si reinstalas la extensión o cambias de PC. Solo los puede leer esta extensión.

## Actualizaciones

La extensión consulta la última versión publicada en GitHub (api.github.com). Si instalaste el ayudante de actualización, este descarga la versión nueva desde GitHub en tu PC.

## Twitch y Kick

La extensión usa tu sesión ya iniciada en Twitch y Kick para ver campañas, avanzar el progreso, reclamar recompensas y, en Kick, enviar los mensajes del Chat IA. Lee los valores de sesión de cada plataforma solo para hablar con la propia API de esa plataforma. Nunca pide tu contraseña ni envía esos valores a nadie más.

Las integraciones opcionales de Twitch (NoPixel y Fortnite) vienen apagadas. Si las activas, la extensión se conecta directamente con el servicio de ese juego para ver y reclamar recompensas.

## Multicuentas

Si añades cuentas extra, la extensión guarda su acceso (el token que te da Twitch o Kick al aprobar el código) cifrado con AES-GCM en el almacenamiento de la extensión, con una clave que solo puede usar el navegador. Ese token no se copia al respaldo de tu cuenta de Google ni a los registros, y solo se envía a Twitch (id.twitch.tv, gql.twitch.tv) o a Kick (kick.com) para farmear con esa cuenta. Al quitar una cuenta se borran su token, sus ajustes y su estado.

## Proxy residencial

Si configuras un proxy, el usuario y la contraseña se guardan cifrados igual que los tokens de las cuentas extra y solo se envían a ese proxy cuando lo pide. Solo el tráfico de Twitch y Kick pasa por él; tu proveedor de proxy ve a qué dominios de esas plataformas te conectas. La prueba de conexión pide `kick.com/cdn-cgi/trace` para leer la IP de salida.

## Chat IA (Groq)

Si activas el Chat IA, la extensión envía a Groq fragmentos de audio del live, el texto del chat reciente y el contexto necesario para escribir un comentario. Usa tus propias keys de Groq, y Groq trata esos datos según su propia política de privacidad.

## Código remoto

La extensión no carga código remoto: todo el código va dentro del paquete instalado.

## Contacto

Preguntas sobre privacidad: abre un issue en https://github.com/TVALEJO/Moonly-Stream/issues
