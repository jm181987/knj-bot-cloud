# Instagram Direct para clientes

Canal `instagram` en KNJ BOT CLOUD, al lado de Telegram y chat web: misma IA,
prompt, conocimiento, agenda, cuota, modo humano y bandeja multicanal/extensión.
Vía: **Instagram API with Unified Login** (la vigente para apps nuevas), host
`graph.facebook.com`, permisos mínimos `instagram_basic` +
`instagram_manage_messages`. Sin comentarios, publicación ni ads.

## Configuración en Meta (una vez, app de la plataforma)

1. App propiedad del portfolio de negocio, caso de uso «Administrar mensajes y
   contenido en Instagram», datos básicos completos: dominios, política de
   privacidad, términos, URL de eliminación de datos, ícono, categoría, correo.
2. **API setup with Unified login** → crear configuración de Facebook Login for
   Business: activo = cuenta de Instagram (requerido), permisos solo
   `instagram_basic` + `instagram_manage_messages` (quitar
   `instagram_manage_comments`, `instagram_content_publish`, `ads_management`,
   `ads_read` de la configuración por defecto), token de usuario del sistema.
   Redirect URI: `https://bots.knjpro.site/channels/instagram/callback`.
   Copiar el `config_id` de la configuración.
3. Webhooks → objeto **Instagram**: callback
   `https://bots.knjpro.site/channels/instagram/webhook`, verify token propio,
   campos `messages`, `messaging_postbacks`, `messaging_seen`,
   `messaging_reactions`.
4. Callbacks de la app: deauthorize
   `https://bots.knjpro.site/channels/instagram/deauthorize` y eliminación de
   datos `https://bots.knjpro.site/channels/instagram/data-deletion`.
5. Variables en Coolify (solo ahí, nunca en el repo): `META_APP_ID`,
   `META_APP_SECRET`, `META_OAUTH_CONFIG_ID`, `META_WEBHOOK_VERIFY_TOKEN`
   (el mismo del paso 3), `META_GRAPH_VERSION`. Requiere además
   `CHANNEL_PUBLIC_BASE_URL` HTTPS y `MASTER_ENCRYPTION_KEY`, como Telegram.
6. Prueba con cuenta propia profesional en acceso estándar: conectar desde
   Canales, enviar un Direct desde otra cuenta, verificar respuesta IA,
   respuesta humana desde panel/extensión y pausa al responder desde la app
   de Instagram.
7. Para cuentas de clientes: verificación de negocio + App Review (acceso
   avanzado) por permiso, con screencast de atención al cliente, y app en
   modo Live como proveedor de tecnología. Sin esto solo conectan cuentas
   propias/administradas o con rol en la app.

## Cuenta del cliente

- Instagram **profesional** (empresa o creador); personal no funciona.
- «Permitir acceso a mensajes» activado (Configuración → Mensajes →
  Herramientas conectadas).
- Conecta desde Canales → Conectar Instagram y comparte **solo** la cuenta de
  ese bot. KNJ nunca pide la contraseña. Una cuenta de Instagram sirve a un
  solo bot; para cambiarla hay que desconectar la actual.
- Desconectar borra la credencial guardada y desuscribe el webhook; el
  historial queda en la bandeja.

## Reglas del canal

- **Ventana de 24 horas**: solo se responde hasta 24 h después del último
  mensaje del cliente. No hay mensajes en frío ni prospección saliente por
  esta API. La bandeja muestra el tiempo restante; fuera de ventana el envío
  se bloquea con error claro. Tag `HUMAN_AGENT` (7 días) queda para una fase
  posterior con su revisión.
- Responder desde la app de Instagram pausa la IA de ese hilo (echo →
  atención humana), igual que responder desde el panel.
- Adjuntos entrantes quedan visibles en la bandeja como `[Adjunto de
  Instagram]` para atención humana; la IA no los procesa todavía.
- Token cifrado por bot (vault, etiqueta `channel:instagram:token`), nunca al
  frontend ni a logs. Unified Login no tiene refresh OAuth: si la
  configuración emite token con vencimiento, el canal se pausa solo al vencer
  y el panel pide reconectar.
- Webhook único para todos los clientes: firma `X-Hub-Signature-256`
  obligatoria, ruteo por cuenta receptora, dedupe por `mid`.

## Pendiente fuera de este PR

- Trámites Meta del paso 1/7 (datos básicos, páginas legales, verificación de
  negocio, App Review) y carga de variables en Coolify.
- CRM Zarko: `channel='instagram'` en conversaciones y envío desde el CRM
  (fase 2 del plan); BuilderBot/Evolution/WhatsApp no se tocan.
- Adjuntos salientes, quick replies/ice breakers, comment-to-DM y tag
  `HUMAN_AGENT`.
