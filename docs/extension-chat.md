# Extensión de atención al cliente

El propietario descarga el ZIP en **Canales → Descargar extensión multicanal**. Cada canal funciona de forma independiente. `CHANNEL_PUBLIC_BASE_URL` debe apuntar al dominio HTTPS del portal donde accede el equipo. El ZIP identifica al bot y al servidor. Cada integrante necesita su propia cuenta con acceso a ese bot.

## Instalar o actualizar

1. Quita la extensión de visitante anterior si la instalaste. Descarga el nuevo ZIP de atención y descomprímelo en una carpeta propia para cada bot.
2. Abre `chrome://extensions` o `edge://extensions` en el navegador de escritorio, activa el modo de desarrollador y selecciona **Cargar descomprimida**. Elige la carpeta que contiene `manifest.json` y consérvala.
3. En ese mismo perfil del navegador, inicia sesión en el portal. Fija el icono de la extensión y púlsalo para abrir la bandeja lateral.
4. Si se solicita acceso otra vez, comprueba el dominio, la cuenta y los permisos de acceso de la extensión al sitio. Las restricciones del navegador sobre cookies pueden impedir compartir la sesión. En ese caso puedes usar la bandeja del portal.

## Atender

La bandeja reúne hasta 200 conversaciones por canal en orden de actividad. Selecciona **Todos**, **WhatsApp**, **Telegram** o **Chat web**. Cada filtro muestra los pendientes del canal y el icono suma los tres. Busca por cliente, número o vista previa. Cada cuenta tiene su propio contador de mensajes sin leer. Al abrir un chat y llegar al final se marca como leído hasta el último mensaje visible. Al instalar la versión por primera vez, los mensajes recibidos sin registro de lectura aparecen como pendientes.

**Tomar chat** pausa las respuestas automáticas de esa conversación. Enviar una respuesta también activa la atención humana. **Devolver al bot** reactiva la automatización. El modo humano es compartido por el equipo y no reserva la conversación para un agente concreto.

Propietarios y agentes pueden responder. Los usuarios de solo lectura pueden consultar los chats. La extensión muestra hasta 200 mensajes por conversación de WhatsApp y 100 en Telegram y chat web y actualiza la bandeja abierta cada 3,5 segundos. Los borradores se conservan en memoria al cambiar de cliente. Cierra la sesión del portal cuando termines.

Las respuestas de texto salen por el canal de origen. Comprueba el nombre del canal en la cabecera antes de enviar. Para adjuntos y funciones avanzadas usa el portal. Cuando un canal se desconecta puedes consultar el historial. Para actualizar el código, descarga la nueva versión y recarga la extensión desde la misma carpeta.

## Icono y mensajes sin leer

Fija la extensión en la barra del navegador. La versión 3.0 usa el logo del widget de chat web y, si falta, el logo de la plataforma o su icono de aplicación. El ZIP incluye la imagen al descargarlo. Para actualizar el logo, reemplaza los archivos de la carpeta instalada y pulsa **Recargar** en la página de extensiones.

Con el panel cerrado, la extensión consulta el total de mensajes sin leer de la bandeja del agente cada 30 segundos en navegadores Chromium 120 o posteriores y cada minuto en versiones anteriores compatibles. El navegador debe estar en ejecución y la sesión del portal debe estar activa. El navegador puede retrasar una consulta durante la suspensión. El contador muestra hasta 999 y después indica **999+**. Al pasar el cursor por el icono se ve la cantidad exacta. Si no quedan pendientes o se pierde el acceso, se oculta el contador.
