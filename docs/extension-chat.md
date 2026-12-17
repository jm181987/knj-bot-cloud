# Chat en el panel lateral

Desde **Canales → Chat web**, el propietario de un bot activo puede usar **Descargar extensión para Chrome y Edge**. El servidor crea un ZIP específico para ese bot con el dominio HTTPS configurado en `CHANNEL_PUBLIC_BASE_URL`. Si falta el dominio, el panel muestra qué variable configurar.

1. Descomprime el ZIP en una carpeta independiente para cada bot y consérvala.
2. Abre `chrome://extensions` o `edge://extensions` en un navegador de escritorio con panel lateral compatible.
3. Activa el modo de desarrollador, pulsa **Cargar descomprimida** y elige la carpeta que contiene `manifest.json`.
4. Fija el icono del bot y ábrelo. Prueba el envío y localiza **Visitante de extensión** en la bandeja multicanal del bot.
5. Cambia de pestaña y vuelve a abrir el panel. El historial de este visitante se conserva en el mismo perfil.

La extensión es para visitantes del chat público. Usa una identidad aleatoria guardada en el perfil local y separada del chat de la página. Cualquier persona con el ZIP puede conversar con el bot activo y consumir su cuota. El paquete contiene el enlace público del chat. No incluye credenciales de gestión ni acceso a las páginas visitadas.

La apariencia se actualiza desde la configuración del widget. Pausar el chat web detiene también el acceso desde la extensión. Para cambiar de servidor, enlace público o versión del código, descarga el ZIP actualizado, reemplaza el contenido de la misma carpeta y recarga la extensión. Esta instalación es manual y no cuenta con actualizaciones desde una tienda.
