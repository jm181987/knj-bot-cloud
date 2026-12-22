# API de mensajería WhatsApp (v1)

Enviar y leer mensajes de WhatsApp de una instancia y recibir eventos por
webhook, usando la misma API administrativa, claves y aislamiento por empresa
que el resto de `/api/v1/admin` (ver [management-api.md](management-api.md)).
Pensada para que un CRM externo converse por la instancia sin entrar al panel.

Base: `https://TU-DOMINIO/api/v1/admin`. Cabecera
`Authorization: Bearer <TOKEN>` (token de 64 hex de una clave creada en el
panel o por `SAAS_MANAGEMENT_API_KEYS`; nunca pegues un token real en código
ni en ejemplos versionados). En los ejemplos, `TOKEN` es un valor ficticio que
debe venir de tu gestor de secretos y `456` es el ID de la instancia
(bot local), visible en `GET /instances`.

Permisos (scopes) nuevos, independientes del resto:

| Scope | Permite |
|---|---|
| `messages:write` | Enviar mensajes; pausar/activar IA por conversación |
| `messages:read` | Leer mensaje, conversaciones e historial; estado de IA por conversación |
| `settings:write` / `settings:read` | Alternativa a messages:* para pausar/consultar IA por conversación; `ai_enabled` global del bot; sincronizar agenda (citas CRM) |
| `webhooks:write` | Crear/reemplazar/borrar el webhook de la instancia |
| `webhooks:read` | Consultar el webhook (nunca devuelve el secreto) |

Una clave limitada a una empresa solo accede a instancias de esa empresa;
fuera de ámbito la respuesta es `404`, igual que si no existiera. Una clave
global (Toda la plataforma) accede a instancias de cualquier empresa: es
administración central, trátala como un secreto de servidor (ver la
advertencia en [management-api.md](management-api.md)). Errores:
`{"error":{"code":"...","message":"..."},"request_id":"..."}` con 400
validación, 401 autenticación, 403 permiso, 404 no existe/fuera de ámbito,
409 instancia no conectada o no permitida, 429 límite. Una clave con
`messages:read` o `messages:write` admite 600 solicitudes/minuto y 8
simultáneas (pensado para sincronizar historial, estado/ajustes y envíos de
un CRM); las claves sin scopes de mensajería quedan en 120/minuto y 2
simultáneas, con un máximo de 16 simultáneas y 2400 solicitudes/minuto por
proceso (contadas antes de autenticar: los 401 y los reintentos de un 429
también consumen, reintentar en bucle no es gratis). Las cuotas por minuto
son de ventana deslizante de 60 s: no se puede duplicar la cuota en el
borde del minuto. Las claves de una misma empresa comparten la cuota por minuto de su nivel y un tope de 8 simultáneas entre todas: más claves no multiplican el throughput de una empresa ni bloquean a las demás. Una clave global se carga además contra la cuota de la empresa destino de cada solicitud (la misma cubeta compartida), así el tráfico hacia una empresa no deja sin cuota a otra. Las respuestas
autenticadas incluyen `X-RateLimit-Limit`, `X-RateLimit-Remaining` y
`X-RateLimit-Reset`; ante un 429 respeta `Retry-After` (segundos reales hasta que la solicitud
más vieja sale de la ventana deslizante, o 1–3 con jitter si fue por
simultaneidad: no reintentes todos en el mismo segundo). Reintenta solo
operaciones idempotentes (GET, PUT webhook, PATCH ai/resume); ante un
timeout de un POST de envío o creación no reintentes a ciegas: verifica
primero por GET, porque el mensaje puede haberse enviado.

## Enviar un mensaje

`POST /instances/{id}/messages` (`messages:write`) → `201`

Los envíos por instancia están ritmados a **1 mensaje/segundo por número de
WhatsApp** (cola con prioridad: respuestas del bot primero, followups al
final; máximo 20 en cola por instancia), compartido entre bot, panel y API,
para no disparar los límites de WhatsApp. Una ráfaga de envíos tarda en
salir en orden; si la cola está llena responde `429` con `Retry-After` y el
mensaje **no** se envió (reintentar tras la espera es seguro). La cuota API
de 600/minuto es para sincronizar, no para enviar 600 WhatsApp/minuto por
un mismo número.

El texto plano sin cita (API y panel manual) además pasa por una **cola
persistente** en Postgres (`knj_outbound_queue`): la intención se registra
antes del primer intento con una clave idempotente interna y un id de
WhatsApp pre-generado, que es el `id` devuelto en el `201`. Si el proceso
cae o WhatsApp se desconecta tras aceptar el envío, el tick/reconexión
reintenta solo lo no confirmado (máximo 5 intentos con backoff; un
pendiente nunca intentado expira a las 24 h); un confirmado nunca se
reenvía. Si un intento tuvo éxito pero se perdió su confirmación, el
reintento reusa el **mismo** id de WhatsApp: WhatsApp/clientes normalmente
deduplican por ese id, pero no es una garantía exactly-once documentada,
así que un duplicado sigue siendo posible en esa ventana estrecha. Tras 5
intentos inciertos la fila queda `unknown` para revisión manual. Quedan
fuera de la cola: respuestas de IA/voz, adjuntos, followups, avisos,
reenvíos, ediciones, borrados, reacciones, citas y payloads API no-texto.
La clave es interna por envío aceptado: un reintento HTTP antes de recibir
el `201` todavía puede crear otro envío, así que ante un timeout verifica
por GET antes de reintentar.

```bash
BASE='https://TU-DOMINIO/api/v1/admin'
# TOKEN ficticio de ejemplo: usa el real desde tu gestor de secretos.
curl -sS -X POST "$BASE/instances/456/messages" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"to":"59894920949","type":"text","text":"Hola, ¿en qué te ayudo?"}'
```

```json
{"data":{"id":"3EB0A1B2C3D4","instance_id":"456","to":"59894920949","phone":"59894920949","type":"text","direction":"out","origin":"human","from_me":true,"sender_type":"human","sender_name":null,"status":"sent","created_at":"2026-12-18T13:04:00.000Z"}}
```

- `to`: teléfono con código de país, 8 a 15 dígitos; acepta `+`, espacios y
  guiones (`+598 94 920 949`). No hace falta que el contacto exista: se puede
  escribir a un número nuevo. Por defecto el envío **no** pone la conversación
  en modo manual: el bot sigue respondiendo según su configuración.
- Toma humana en una llamada: agrega `"pause_ai":true` (y opcional
  `"paused_until":"2026-12-19T13:00:00.000Z"`) para pausar la IA de esa
  conversación **antes** de enviar; la respuesta incluye
  `ai_enabled:false` y `paused_until`. Sin `pause_ai`, enviar no pausa ni
  reactiva nada. Todo envío por API es `origin:"human"`.
- `type`: `text` | `image` | `document` | `audio` | `video` | `sticker` |
  `location` | `contact` | `reaction` (paridad con el inbox KNJ; ver
  «Paridad inbox» abajo).
  - `text`: campo `text` (1 a 8000 caracteres), sin campos de media.
  - Media (`image`/`video`/`document`/`audio`/`sticker`): `media_url`
    **HTTPS pública obligatoria** (sin localhost ni IP privadas). La
    descarga la hace Baileys al enviar, así que la URL debe seguir
    accesible hasta que WhatsApp acepte el mensaje; no se suben archivos
    por esta API. `caption` opcional en imagen/video/documento (máx. 1024,
    no en audio/sticker), `filename` solo en documento, `mimetype`
    opcional. `sticker` debe ser `image/webp`. `audio` con `"ptt":true`
    (o `"voice":true`) se envía como nota de voz: el archivo debe ser
    OGG/Opus, como las notas de voz de WhatsApp.
- Límites de tamaño de WhatsApp (orientativos, los impone WhatsApp): imagen
  ~16 MB, audio ~16 MB, documento ~100 MB. Si el archivo supera el límite o la
  URL no responde, el envío falla con `503`.
- `409` si la instancia no está conectada a WhatsApp o el bot/empresa no está
  permitido (suspendido, vencido). Consulta el estado en
  `GET /instances/{id}` antes de enviar.
- El `201` confirma que WhatsApp aceptó el mensaje (`status:"sent"`), no que
  el destinatario lo recibió: sigue el estado con el GET de abajo o con el
  webhook `message.status`. Los POST no son idempotentes: un reintento tras
  timeout puede duplicar el mensaje.

Media:

```bash
curl -sS -X POST "$BASE/instances/456/messages" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"to":"59894920949","type":"document","media_url":"https://cdn.example.com/factura.pdf","filename":"factura.pdf","mimetype":"application/pdf","caption":"Tu factura"}'
```

## Paridad inbox: citar, reaccionar, ubicación, contacto, sticker, video, voz

Todo lo que el inbox KNJ ya hacía (responder citando, reaccionar, adjuntar
imagen/video/audio/documento, nota de voz) está expuesto por esta API, más
ubicación, tarjeta de contacto y sticker. Mismo endpoint, mismo scope
`messages:write`, mismo ritmo de 1 mensaje/segundo por instancia y misma
cuota de 600/minuto; una clave de empresa solo opera su empresa (404 fuera
de ámbito). Los payloads históricos (texto/media/`pause_ai`) no cambian.

**Responder citando** — agrega `quoted_message_id` (el `id` externo del
mensaje citado) a cualquier tipo salvo `reaction`:

```bash
curl -sS -X POST "$BASE/instances/456/messages" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"to":"59894920949","type":"text","text":"Sí, ese modelo","quoted_message_id":"3EB0A1B2C3D4"}'
```

El citado debe existir **en esa instancia y esa conversación** (se acepta
el hilo LID del mismo contacto): si no, `404 quoted_message_not_found` y
no se envía nada. Citar texto siempre funciona (se reconstruye); citar
media/ubicación/contacto/sticker funciona mientras el original siga en la
caché del runtime (mensajes recientes desde el último reinicio): si ya no
está, `409 quote_unavailable` — reintenta sin `quoted_message_id`. La
respuesta `201` y el webhook/historial traen `quoted_message_id` (y
`quoted_preview` cuando se conoce).

**Reaccionar** — `type:"reaction"` con `target_message_id` y `reaction`
(un emoji; `""` quita nuestra reacción). No crea un mensaje nuevo: la
respuesta trae `id` = `target_message_id` y
`reaction:{emoji,target_message_id,from_me:true}`. Destino inexistente en
esa conversación: `404 target_message_not_found`.

```bash
-d '{"to":"59894920949","type":"reaction","target_message_id":"3EB0A1B2C3D4","reaction":"👍"}'
```

**Ubicación** — `type:"location"`, `location:{latitude,longitude,name?,address?}`
(latitud -90..90, longitud -180..180):

```bash
-d '{"to":"59894920949","type":"location","location":{"latitude":-30.9,"longitude":-55.5,"name":"Local"}}'
```

**Contacto** — `type:"contact"` con `contact:{name,phone}` o una vCard
(`contact:{vcard:"BEGIN:VCARD…"}` o `vcard` en la raíz):

```bash
-d '{"to":"59894920949","type":"contact","contact":{"name":"Ana","phone":"59899123456"}}'
```

**Video / sticker / nota de voz** — media por URL como imagen:
`{"type":"video","media_url":"https://…/v.mp4","caption":"…"}`,
`{"type":"sticker","media_url":"https://…/s.webp"}`,
`{"type":"audio","media_url":"https://…/a.ogg","ptt":true}`.
La cámara del inbox es captura del navegador del operador: por API el CRM
sube el archivo a su CDN y manda la URL, el resultado en WhatsApp es el
mismo.

### Acciones sobre un mensaje: editar, eliminar, reenviar, leído, escribiendo

`POST /instances/{id}/messages/{message_id}/actions` (`messages:write`),
donde `message_id` es el `id` externo. Responde `200`
`{id,instance_id,action,status:"ok",…}`:

| `action` | Campos | Reglas (las del inbox/WhatsApp) |
|---|---|---|
| `edit` | `text` | Solo texto **propio**, dentro de los 15 min; si no, `409 edit_expired`. Respuesta con `body` y `edited:true`. |
| `delete` | — | Eliminar para todos: solo propio, dentro de las 48 h; si no, `409 revoke_expired`. Idempotente si ya estaba eliminado. |
| `forward` | `to`, `pause_ai?`, `paused_until?` | Reenvía texto/imagen/video/audio/documento a otra conversación **existente** de la instancia (si no existe, `409 invalid_destination`; tipo no reenviable o media no disponible, `409 forward_unavailable`). Respuesta con `forwarded_message_id`. Sin `pause_ai` no toma la conversación destino; con `pause_ai:true` la pausa antes de reenviar. |
| `read` | — | Marca leído un mensaje **entrante** (tildes azules para el cliente). Sobre un saliente: `409 invalid_action_target`. |
| `typing` | `state?` | Presencia en el chat de ese mensaje: `composing` (defecto), `recording` o `paused`. Es efímera: WhatsApp la apaga sola a los pocos segundos; repite cada ~4 s mientras el agente escribe y manda `paused` al terminar. |

Mensaje inexistente en la instancia: `404 message_not_found`. Editar y
eliminar también viajan por webhook (`message.edited`/`message.deleted`,
abajo) y quedan reflejados en el historial (`edited:true`/`deleted:true`,
`body:"[Mensaje eliminado]"`).

No expuesto (no existe en KNJ hoy, no es solo falta de API): grupos y
estados de WhatsApp (el runtime solo atiende chats directos 1:1,
`@s.whatsapp.net`/`@lid`; los mensajes de grupo/estado se filtran),
presencia entrante del cliente (escribiendo/en línea), fijar/destacar en
WhatsApp (en KNJ son marcas internas del equipo), encuestas y mensajes
temporales/ver-una-vez.


## Identidad del contacto: teléfono, LID y nombre

WhatsApp puede direccionar un chat por identidad oculta (`123456@lid`) en vez
del teléfono. La API resuelve el número real cuando Baileys lo entrega
(`remoteJidAlt`/`senderPn`/`participantAlt`, sincronización de contactos o
`lid-mapping.update`) y lo persiste como alias por instancia. Mensajes,
conversaciones y webhooks traen siempre:

| Campo | Significado |
|---|---|
| `phone` | Teléfono real normalizado (código de país + número) o `null` si el LID aún no se resolvió |
| `jid` | `<phone>@s.whatsapp.net` o `null` |
| `lid` | `<id>@lid` si se conoce, o `null` |
| `contact` | Teléfono si está resuelto; si no, dígitos internos del LID (**no marcables**, no usar como teléfono) |
| `contact_name` | Nombre del **cliente** (guardado/verificado/`pushName`), o `null`. Es siempre el cliente, también en mensajes salientes del bot/humano: **no** es el remitente |
| `direction` | `in` (entrante, lo escribió el cliente) u `out` (saliente). Valores canónicos: nunca `inbound`/`outbound` |
| `from_me` | `true` si es saliente (`direction:"out"`), `false` si lo escribió el cliente |
| `origin` | `bot` (IA/regla/flow/followup), `human` (API o panel), `contact` (entrante), `unknown` (saliente histórico o enviado desde el teléfono/otro dispositivo) |
| `sender_type` | Quién escribió: `customer` (= `origin:"contact"`), `bot`, `human` o `unknown` |
| `sender_name` | Nombre de quien escribió: el del cliente en entrantes; `null` en `bot`/`human`/`unknown` (no se conoce un operador individual) |
| `media` | `{kind,mimetype,filename}` o `null` en texto/ubicación/contacto; sin URL descargable en v1 |
| `quoted_message_id` / `quoted_preview` | Solo si el mensaje cita a otro: id externo del citado y su vista previa |
| `location` | Solo `type:"location"`: `{latitude,longitude,name,address}` (+`live:true` si es ubicación en vivo entrante) |
| `contact_card` | Solo `type:"contact"`: `{name,phone}` de la tarjeta compartida |
| `reaction` | En `message.reaction` y en el historial si el mensaje tiene reacción: `{emoji,target_message_id,from_me}` (`emoji:""` = reacción retirada) |
| `ptt` | `true` si es nota de voz |
| `edited` / `deleted` / `forwarded` | `true` cuando aplica |

El historial por teléfono incluye también los mensajes guardados bajo el LID
del mismo contacto, y la lista de conversaciones fusiona ambos hilos. Para
responder/pausar usa siempre `phone`; nunca los dígitos de un `@lid`.

## Pausar la IA por conversación (atención humana)

`GET /instances/{id}/conversations/{phone}/ai` (`messages:read` o
`settings:read`) y `PATCH` mismo path (`messages:write` o `settings:write`):

```bash
curl -sS -X PATCH "$BASE/instances/456/conversations/59894920949/ai" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"ai_enabled":false}'
# pausa con vencimiento (máx. 30 días; null/ausente = indefinida):
#   -d '{"ai_enabled":false,"paused_until":"2026-12-19T13:00:00.000Z"}'
# reactivar:
#   -d '{"ai_enabled":true}'
```

```json
{"data":{"instance_id":"456","contact":"59894920949","phone":"59894920949","jid":"59894920949@s.whatsapp.net","lid":"123456@lid","contact_name":"María","ai_enabled":false,"manual":true,"paused_until":null,"global_ai_enabled":true,"effective_ai_enabled":false,"updated_at":"2026-12-18T13:05:00.000Z"}}
```

- Es el **mismo estado manual del panel** (una sola fuente de verdad),
  persistido por instancia+contacto y consciente del alias LID↔teléfono:
  pausar por teléfono frena el chat direccionado por LID y viceversa.
- Pausada: el entrante se guarda igual y llega por `message.received`, pero
  la IA **no responde** y los **followups no se disparan** (ni consumen su
  envío único). El humano responde por `POST /messages`.
- **Reactivación (regla global)**: al reactivar —agente desde el CRM con
  este PATCH, el panel del operador, o el timer de 10 minutos de abajo— la
  IA **responde el mensaje pendiente del cliente**, no solo el próximo, con
  el historial completo (incluido lo conversado en pausa) como memoria.
  Pendiente = los entrantes posteriores al último saliente (bot, humano o
  teléfono) cuya respuesta fue frenada por la pausa; si el humano ya
  respondió o no hay nada esperando, no se envía nada. Tras atender puede
  transferir a la misma u otra **área activa creada en esa empresa**
  (`routing_areas`, confianza >=65%), nombrando al agente informado
  (`routing_agents`) y su área; un área no creada/inactiva nunca se nombra
  ni genera `routing`. La respuesta del PATCH trae `pending_reply` con el
  resultado del reclamo: `queued` (respuesta encolada; llega por webhook
  `message.sent` con `origin:"bot"` y su `routing`), `no_pending`,
  `disconnected`/`bot_disabled`/`inactive`/`unavailable` (la reactivación
  quedó guardada igual y el motor atiende el pendiente al reconectar o por
  la regla de 10 minutos) o `error`. El reclamo del pendiente es atómico e
  idempotente: reintentar la reactivación, o que coincidan agente + timer
  del CRM + motor, nunca responde dos veces. Con
  `"answer_pending":false` el PATCH solo cambia el flag (la IA vuelve en el
  próximo entrante). `reason` opcional registra quién reactivó:
  `manual` (agente), `timeout_10min` (timer del CRM), `pause_expired` o
  `settings`.
- **10 minutos sin respuesta**: si el cliente espera más de 10 minutos sin
  ningún saliente, la IA se reactiva automáticamente y atiende el
  pendiente (luego puede transferir como arriba). Lo hace el motor KNJ en
  su ciclo de reconciliación (pendientes de hasta 24 h, acotado por
  instancia) y también puede dispararlo el CRM con su propio timer
  llamando la acción idempotente de abajo; ambas vías reclaman el mismo
  pendiente una sola vez. Una pausa con `paused_until` vencido también
  atiende el pendiente al vencer, sin esperar los 10 minutos.
- Reactivar el `ai_enabled` global del bot en settings
  (`PATCH /bots/{id}/settings`) también atiende los pendientes recientes
  (escaneo acotado, respuesta aditiva `pending_replies:{status,scanned,queued}`).
- Para evitar doble respuesta, pausa **antes** de responder como humano (o
  usa `pause_ai:true` al enviar): una respuesta IA en curso se aborta en su
  chequeo previo al envío si la pausa ya está guardada.
- `ai_enabled` es por conversación; `global_ai_enabled` es el interruptor del
  bot (`PATCH /bots/{id}/settings` con `ai_enabled`, ver management-api.md) y
  `effective_ai_enabled` es la combinación. Con el global apagado nadie
  responde automáticamente, aunque la conversación esté activa.
- Sin pausa previa, el GET devuelve `ai_enabled:true` aunque la conversación
  todavía no exista: se puede pausar antes del primer mensaje.

Acción de reactivación para el timer del CRM (mismos permisos que el PATCH,
idempotente, segura de reintentar tras timeout):

```bash
curl -sS -X POST "$BASE/instances/456/conversations/59894920949/ai/resume" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"reason":"timeout_10min"}'
# cuerpo vacío o {} = reactivación manual; {"answer_pending":false} = solo flag
```

Devuelve el mismo estado que el PATCH con `ai_enabled:true`, más
`pending_reply` (ver arriba). El CRM debe llamarla cuando detecte un cliente
con más de 10 minutos sin respuesta en una conversación pausada (o dejar que
el motor KNJ lo haga solo); si ya se atendió, responde
`pending_reply.status:"no_pending"` sin enviar nada.

## Leer mensajes y conversaciones

`GET /instances/{id}/messages/{message_id}` (`messages:read`): un mensaje por
su `id` externo (el devuelto al enviar o recibido por webhook).

```json
{"data":{"id":"3EB0A1B2C3D4","instance_id":"456","contact":"59894920949","phone":"59894920949","jid":"59894920949@s.whatsapp.net","lid":"123456@lid","contact_name":"María","direction":"out","from_me":true,"origin":"bot","sender_type":"bot","sender_name":null,"body":"Hola","type":"text","media":null,"status":"delivered","created_at":"2026-12-18T13:04:00.000Z"}}
```

`status` se mapea del acuse de WhatsApp (`wa_status`), best-effort:
`pending` → `sent` → `delivered` → `read` → `played`, o `error`. Un entrante
sin acuse es `received`; un saliente sin acuse todavía es `sent`. WhatsApp no
siempre emite todos los acuses: no asumas que `read` llegará.

`GET /instances/{id}/conversations?limit=50&after=CURSOR` (`messages:read`):
conversaciones 1:1 ordenadas por actividad más reciente primero.

```json
{"data":[{"contact":"59894920949","phone":"59894920949","jid":"59894920949@s.whatsapp.net","lid":"123456@lid","contact_name":"María","last_body":"gracias","last_direction":"out","last_origin":"bot","last_from_me":true,"last_sender_type":"bot","last_sender_name":null,"last_at":"2026-12-18T13:03:00.000Z","ai_enabled":true,"manual":false,"paused_until":null,"global_ai_enabled":true,"effective_ai_enabled":true}],"pagination":{"next_after":"12345"}}
```

`GET /instances/{id}/conversations/{phone}/messages?limit=50&after=CURSOR`:
mensajes de esa conversación, más reciente primero, mismo shape que el GET de
mensaje. `phone` son los dígitos con código de país.

Paginación: `limit` 1 a 100 (50 por defecto). `after` es un **cursor opaco**:
pasa tal cual el `pagination.next_after` de la página anterior (`null` =
última página). No lo construyas ni lo interpretes.

```bash
curl -sS "$BASE/instances/456/conversations?limit=20" -H "Authorization: Bearer $TOKEN"
curl -sS "$BASE/instances/456/conversations/59894920949/messages?limit=20" -H "Authorization: Bearer $TOKEN"
curl -sS "$BASE/instances/456/messages/3EB0A1B2C3D4" -H "Authorization: Bearer $TOKEN"
```

### Adjunto archivado de un mensaje (reproducir audio/video, ver imagen)

El webhook y el historial informan `media:{kind,mimetype,filename}` **sin
URL**: los bytes quedan archivados en KNJ (retención 30 días, máx. 16 MiB;
no se archivan mensajes efímeros ni de una sola vista). Para reproducirlos,
el CRM pide el adjunto por el id externo de WhatsApp que ya conoce:

`GET /instances/{id}/conversations/{phone}/messages/{message_id}/attachment`
(`messages:read`; `HEAD` igual sin cuerpo). `phone` son los dígitos con
código de país o el JID LID URL-encoded (`123456%40lid`); la conversación
se resuelve también por alias LID/teléfono.

```bash
curl -sS "$BASE/instances/456/conversations/59894920949/messages/3EB0A1B2C3D4/attachment" \
  -H "Authorization: Bearer $TOKEN" -o adjunto.ogg
# Adelantar en audio/video: un solo rango por solicitud
curl -sS "$BASE/instances/456/conversations/59894920949/messages/3EB0A1B2C3D4/attachment" \
  -H "Authorization: Bearer $TOKEN" -H "Range: bytes=1048576-" -o parte.bin
```

Respuesta `200` (o `206` con `Range`): bytes inline con `Content-Type`
revalidado contra el contenido real (audio/ogg, audio/mpeg, video/mp4,
image/jpeg, etc.; lo no reconocido va como `application/octet-stream`),
`Content-Length`, `Content-Disposition: inline; filename=archivo;
filename*=UTF-8''<nombre-seguro>`, `Accept-Ranges: bytes`,
`Cache-Control: private, no-store` y `X-Content-Type-Options: nosniff`.
`Range` acepta `bytes=inicio-fin`, `bytes=inicio-` y `bytes=-sufijo`;
responde `206` con `Content-Range: bytes inicio-fin/total`, o `416` JSON
`range_not_satisfiable` con `Content-Range: bytes */total` (rangos
múltiples no se soportan).

Errores `404` JSON con código claro: `attachment_not_found` (el mensaje no
existe en esa conversación o no tiene adjunto archivado),
`attachment_expired` (el archivo superó la retención) y
`attachment_unavailable` (no quedó archivado, p. ej. por cuota de
almacenamiento al recibirlo). Fuera del ámbito de la clave (otra empresa)
es el `404 not_found` genérico, sin filtrar existencia; sin
`messages:read`, `403 forbidden`.

Consumilo **server-side**: el CRM hace de proxy con su token Bearer y sirve
al navegador desde su propio origen (con su cache); nunca expongas el token
en un `<audio>`/`<video>`/`<img>` del navegador. Cada `Range` cuenta como
una solicitud del límite de la clave (600/min con `messages:*`), así que
cachear/proxear evita gastar cuota en cada seek.

## Webhook saliente

Un webhook por instancia. `GET /instances/{id}/webhook` (`webhooks:read`),
`PUT` (`webhooks:write`) crea o reemplaza, `DELETE` (`webhooks:write`) lo
borra. La respuesta nunca incluye el secreto, solo `secret_set`:

```bash
curl -sS -X PUT "$BASE/instances/456/webhook" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"url":"https://crm.example.com/knj-webhook","secret":"UN-SECRETO-LARGO-DE-EJEMPLO","events":["message.received","message.sent","message.status"],"enabled":true}'
```

```json
{"data":{"instance_id":"456","url":"https://crm.example.com/knj-webhook","events":["message.received","message.sent","message.status"],"enabled":true,"secret_set":true}}
```

- `url`: HTTPS pública; se rechazan localhost, IP privadas e intranet.
- `secret`: 16 a 200 caracteres, **obligatorio la primera vez**; en PUT
  posteriores puedes omitirlo para conservar el actual, o enviar uno nuevo
  para rotarlo. Se guarda en la base de datos (hace falta para firmar): quien
  tenga acceso a la BD puede leerlo, trátalo como credencial.
- `events`: subconjunto de `message.received` (entrante en vivo, no historial
  sincronizado), `message.sent` (saliente generado por el bot/IA, followup,
  panel, API o enviado desde el teléfono/otro dispositivo con
  `origin:"unknown"`: así el CRM ve en vivo todo lo saliente),
  `message.status` (cambio de acuse de un saliente, incluido `read`),
  `message.reaction` (reacción puesta/retirada, del cliente o propia, con
  `reaction:{emoji,target_message_id,from_me}` y `id` = mensaje destino),
  `message.edited` (texto editado, con el `body` nuevo y `edited:true`) y
  `message.deleted` (eliminado para todos, `deleted:true`) y
  `appointment.created`/`appointment.updated`/`appointment.cancelled`
  (cambios de agenda hechos en KNJ, ver «Agenda»). Es opt-in: un
  webhook existente no recibe un evento nuevo hasta agregarlo con PUT —
  **para paridad completa el CRM debe suscribir los seis de mensajes**. Los entrantes
  de ubicación/contacto/sticker/nota de voz y las respuestas citadas viajan
  en `message.received`/`message.sent` con su `type` y los campos de la
  tabla de identidad (`location`, `contact_card`, `ptt`,
  `quoted_message_id`).
- `enabled`: `false` pausa la entrega sin borrar la configuración.

Entrega: `POST` JSON con timeout de 10 s, **sin seguir redirects** (un 3xx se
considera fallo) y **sin reintentos en v1**: si tu endpoint está caído o
responde error, el evento se pierde. Reconcilia con los GET de conversaciones
/mensajes. La entrega es fire-and-forget: nunca bloquea al bot. Para que un
endpoint lento no acumule trabajo en el proceso, las entregas corren con
concurrencia y cola acotadas: ante una ráfaga que supere la cola se descartan
primero los `message.status` (el estado vigente se reconcilia por GET), y los
acuses repetidos o en retroceso de un mismo mensaje se coalescen (solo se
envía cada estado una vez, en orden creciente). Si tu endpoint responde
429/5xx o agota el timeout, esa instancia entra en enfriamiento con backoff
exponencial y jitter (1 s, 2 s, 4 s… hasta 60 s; un `Retry-After` tuyo se
respeta como piso): los eventos siguientes esperan en la cola acotada en
vez de seguir golpeando tu endpoint, y un éxito reinicia el backoff. Si
respondes 429, manda `Retry-After` con tu espera real. Un cambio de configuración
del webhook (URL/secreto/`enabled`/`events`) aplica a los eventos dentro de
los ~2 s siguientes. La entrega es equitativa por instancia: cada una usa solo parte de los slots/cola globales, así el webhook lento o ruidoso de una empresa no demora ni descarta los eventos de otra.

```json
{"event":"message.received","instance_id":"456","company_id":"123","message":{"id":"3EB0A1B2C3D4","contact":"59894920949","phone":"59894920949","jid":"59894920949@s.whatsapp.net","lid":"123456@lid","contact_name":"María","direction":"in","from_me":false,"origin":"contact","sender_type":"customer","sender_name":"María","body":"hola","type":"text","media":null,"status":"received","created_at":"2026-12-18T13:02:00.000Z"}}
{"event":"message.sent","instance_id":"456","company_id":"123","message":{"id":"3EB0F00D1234","contact":"59894920949","phone":"59894920949","jid":"59894920949@s.whatsapp.net","lid":"123456@lid","contact_name":"María","direction":"out","from_me":true,"origin":"bot","sender_type":"bot","sender_name":null,"body":"Hola María, ¿en qué te ayudo?","type":"text","media":null,"status":"sent","created_at":"2026-12-18T13:02:05.000Z"}}
```

Guarda cada mensaje de forma **idempotente por `message.id`** (único por
instancia): `message.sent` con `origin:"bot"`/`sender_type:"bot"` es la
respuesta de la IA, `origin:"human"` lo enviado por API/panel y
`origin:"unknown"` lo enviado desde la app de WhatsApp del teléfono u otro
dispositivo vinculado (se emite en vivo; en el historial también es
`unknown`). El mismo `id` puede reaparecer en `message.status` y en el
historial GET sin duplicar: al actualizar por `id`, un `origin` conocido
(`bot`/`human`/`contact`) nunca debe degradarse a `unknown` (el eco de un
envío del bot puede llegar como `unknown` justo antes que su
`message.sent` definitivo con el mismo `id`). Una respuesta de voz de la IA
llega como `type:"audio"` con el texto en `body`. Todo payload webhook trae
siempre `direction` (`in`/`out`), `from_me`, `origin`, `sender_type` y, cuando se detecta un sector o un pedido de humano, `routing` para que Zarko asigne con confianza >=65% (ver «Señal `routing`» abajo); también
`sender_name`; en un `message.status` cuya fila aún no está guardada,
`body`/`type`/`created_at`/`contact_name` pueden ser `null` y el origen
`unknown`, nunca campos ausentes.


### Señal `routing`: área, pedido explícito y humano

`message.received` y el `message.sent` del bot traen `routing` (o `null`)
con una de estas formas exactas:

- Área: `{"area":"Bazar","confidence":0.95}` (con `agent_name`/`agent_id`
  solo si el CRM los informó, ver abajo). `area` es **solo** un área
  activa creada por el usuario para esa empresa y sincronizada en
  `routing_areas` (o informada en `routing_agents`): un área que no
  existe o no está activa (ej. «cosméticos» en Barão, que nunca la creó)
  **no viaja como hint**, no se emite `routing` por ella y el bot nunca
  la nombra al cliente como destino; si la IA dice que pasa/deriva/
  transfiere a ese sector, la frase se elimina y se reemplaza por ayuda
  general sin derivación.
- Humano: `{"human":true,"confidence":0.95}` **sin `area`**, cuando el
  cliente pide hablar con una persona/humano/asesor («quiero hablar con
  una persona») o pessoa/atendente («quero falar com um atendente»). El
  CRM debe asignar una persona y pausar la IA; la respuesta del bot
  confirma la derivación genérica a nuestro equipo sin nombrar sector ni
  agente.

Precedencia de detección (entrante y respuesta): 1) pedido explícito del
cliente es/pt — «quiero que me transfieran a Bazar», «transferime/pasame/
derivame a Bazar», «quiero hablar con Bazar», «me transfiram para o
bazar», «me passa para o bazar», «quero falar com o bazar» — o pedido de
humano; 2) sector que la respuesta del bot nombra; 3) área activa válida
nombrada directamente («precio en Bazar» gana sobre precio → Ventas);
4) `keywords` sincronizadas por área (ver `routing_areas`); 5) léxicos de
producto conocidos (una olla → Bazar, un labial → Cosméticos/Perfumería
según el área creada, una TV → `{"area":"Electrónicos","confidence":0.92}`)
y sectores genéricos (precio → Ventas) solo si nada de lo anterior
aplica. Tras reactivar la IA (manual o a los 10 min) la misma detección
corre sobre el mensaje pendiente/siguiente: puede transferir a la misma
o a otra área válida, o emitir la señal humana.

### Agente responsable en la derivación (`routing.agent_name`/`agent_id`)

Cuando la IA deriva/asigna a un sector, su respuesta al cliente nombra al
agente responsable real y su área **solo si el CRM se lo informó antes al
bot**; sin agente informado no inventa ningún nombre y confirma la
derivación al sector/responsable asignado (nunca dice que no puede
transferir). El CRM informa el responsable por área de cada instancia
(multiempresa: el directorio es por bot/empresa, una clave de otra empresa
no lo ve ni lo pisa) con el PATCH de ajustes existente (`settings:write`), y lo actualiza
cuando cambia el responsable; `[]` lo limpia:

```bash
curl -sS -X PATCH "$BASE/bots/456/settings" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"conversation_settings":{"routing_agents":[{"area":"Bazar","agent_name":"Ana","agent_id":"42"}]}}'
```

- `routing_agents`: lista de `{area, agent_name, agent_id?, keywords?}` (máx. 50,
  un responsable por área; si se repite un área vale la primera). El
  matching de área es insensible a mayúsculas y acentos
  (`electronicos` = `Electrónicos`).
- Con agente informado para el área derivada, la respuesta dice
  exactamente, por ejemplo: «Te derivo con Ana, de Bazar, que continúa tu
  atención.» y el webhook `message.sent` trae
  `routing:{"area":"Bazar","confidence":0.95,"agent_name":"Ana","agent_id":"42"}`.
- Sin agente informado para esa área, `routing` trae solo
  `{area,confidence}` (sin `agent_name`/`agent_id`) y la respuesta
  confirma el sector sin nombre. Un agente informado para otra área
  nunca se usa para una derivación distinta.

### Áreas activas (`routing_areas`): el bot no inventa sectores

El bot solo puede transferir a áreas que el usuario creó y dejó activas
en esa empresa. El CRM sincroniza la lista por bot/empresa con el mismo
PATCH de ajustes (`settings:write`), y la vuelve a sincronizar cada vez
que se crea, desactiva o borra un área:

```bash
curl -sS -X PATCH "$BASE/bots/456/settings" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"conversation_settings":{"routing_areas":["Bazar","Electrónicos","Ventas"]}}'
```

- `routing_areas`: lista (máx. 50) de nombres exactos o de
  `{area, active?, keywords?}`/`{name, enabled?, keywords?}`; las
  entradas con `active:false`/`enabled:false` se descartan.
  Re-sincronizar sin un área (desactivada/borrada en el CRM) o con `[]`
  la saca del bot. La lista es por bot/empresa: las áreas de una empresa
  nunca se mezclan con las de otra. `keywords` (máx. 30 por área, también
  admitidas en `routing_agents`) mapea productos/términos de esa empresa
  a su área: `{"area":"Bazar","keywords":["yerba mate"]}` rutea «¿tienen
  yerba mate?» a Bazar con confianza 0.9, solo si Bazar está en la lista
  activa.
- Si `routing_areas` nunca se sincronizó, las áreas informadas en
  `routing_agents` son la lista válida. Con la lista vacía/vieja no se
  emite `routing.area` (ningún hint inválido) hasta que el CRM
  re-sincronice las áreas activas reales; el bot no nombra al cliente
  ningún sector fuera de la lista sincronizada.
- Si el tema detectado no corresponde a un área activa (ej. un labial /
  cosméticos en una empresa que no creó ese área), no se inventa el
  sector: `routing` es `null` por ese tema (una señal genérica
  independiente para un área activa, ej. precio → Ventas si Ventas está
  activa, puede aplicar) y la respuesta al cliente ayuda en general sin
  confirmar ninguna derivación a ese sector. Cuando el área está en la
  lista activa se usa el nombre exacto creado (matching insensible a
  mayúsculas/acentos, incluidas variantes es/pt como
  Vendas/Eletrônicos/Perfumería si así se creó).

Cabeceras: `X-KNJ-Event: message.received` y
`X-KNJ-Signature: sha256=<HMAC_SHA256(secret, cuerpo_crudo)>` en hex.
Verifica la firma sobre el **cuerpo crudo exacto** recibido, antes de parsear
JSON, con comparación en tiempo constante:

```js
import {createHmac,timingSafeEqual} from 'node:crypto';
function verify(secret,rawBody,header){
  const expected='sha256='+createHmac('sha256',secret).update(rawBody).digest('hex');
  const a=Buffer.from(expected),b=Buffer.from(header||'');
  return a.length===b.length&&timingSafeEqual(a,b);
}
```

Responde `2xx` rápido y procesa en segundo plano. Los eventos pueden llegar
fuera de orden o repetidos ante reconexiones: deduplica por `message.id` +
`event` + `status`.

## Agenda: sincronización de citas (sin doble reserva)

La agenda KNJ y la del CRM se comunican en los dos sentidos sobre la misma
instancia, para que un horario ocupado en un lado no se ofrezca en el otro.

**KNJ → CRM (webhook).** Suscribe `appointment.created`,
`appointment.updated` y `appointment.cancelled` en el webhook de la
instancia. Cada cambio de una cita hecha en KNJ (chat o panel: nueva,
reprogramada, confirmada, cancelada) se entrega con el mismo sobre y firma
HMAC que los mensajes, pero con `appointment` en vez de `message`:

```json
{"event":"appointment.created","instance_id":"456","company_id":"123","appointment":{"id":"…","customer":"María","phone":"+59899123456","service":"Consulta","person":"Ana","start_at":"2027-03-02T12:00:00.000Z","end_at":"2027-03-02T12:30:00.000Z","status":"pendiente","channel":"whatsapp"}}
```

`status` es `pendiente|confirmada|cancelada`; `channel` es
`whatsapp|telegram|webchat|instagram`. Guarda idempotente por
`appointment.id`. Como toda entrega webhook es sin reintentos: si pierdes
un evento, reconcilia con el GET de abajo.

**CRM → KNJ (API, scopes `settings:read`/`settings:write` existentes).**

- `PUT /instances/{id}/appointments/{external_id}` — upsert idempotente por
  `external_id` (`[A-Za-z0-9._-]{1,128}`, el id de la cita en el CRM).
  Body: `{"customer","phone","service","person","start_at","end_at","status"}`
  con `start_at`/`end_at` ISO 8601 con zona (obligatorios, `end_at`
  posterior) y `status` `scheduled|cancelled` (defecto `scheduled`); el
  resto es opcional. La cita se guarda con `source:"crm"`, bloquea la
  disponibilidad KNJ como una confirmada y **no se reemite por webhook**
  (sin loops). Si `person` no es un nombre exacto del staff configurado en
  la agenda KNJ se guarda `"*"` y bloquea a **todos** los profesionales.
  Sin `service` se nombra `Cita CRM`. Reintentar el mismo PUT actualiza la
  misma fila, nunca duplica.
- `DELETE /instances/{id}/appointments/{external_id}` — marca la cita
  `cancelada` y libera el horario (idempotente si ya estaba cancelada;
  `404` si el `external_id` no existe).
- `GET /instances/{id}/appointments` — citas futuras no canceladas
  (origen KNJ y CRM), ordenadas por `start_at`, para reconciliación. Cada
  fila trae además `source` (`knj|crm`) y `external_id` (null en las KNJ).

## Limitaciones reales

- **Baileys no es la API oficial de WhatsApp.** Es un cliente no oficial
  vinculado como dispositivo: Meta puede restringir o banear el número,
  sobre todo con envíos masivos a contactos que no escribieron primero. No
  hay ventana de 24 h ni plantillas como en la Cloud API oficial, pero
  tampoco garantías de entrega ni de permanencia del protocolo.
- La instancia debe estar conectada (sesión vinculada por QR) y permitida;
  si el teléfono se desvincula, los envíos dan `409` hasta revincular.
- Media solo por URL HTTPS pública que Baileys descarga; sin subida de
  archivos ni media entrante descargable por esta API (el `body` de un
  entrante con adjunto puede ser su caption o un marcador; `media` trae
  kind/mimetype/filename cuando se conocen).
- Estados y tipos de mensajes históricos son best-effort según lo guardado;
  `type` puede venir como `text` en mensajes antiguos sin adjunto archivado
  ni metadatos de paridad (ubicación/contacto/sticker entrantes anteriores
  a esta versión no se guardaban: no hay historial que recuperar).
- Citar media depende de la caché del runtime (ver `quote_unavailable`);
  reenviar media depende del adjunto archivado (30 días) o de la caché.
- Grupos, estados, presencia entrante, encuestas y ver-una-vez/temporales
  no están soportados en KNJ (ver «Paridad inbox»).
- Contactos `@lid` (identidad oculta de WhatsApp): si el número real aún no
  se resolvió, `phone`/`jid` vienen `null` y `contact` trae los dígitos
  internos del LID, que no son un teléfono marcable. Cuando Baileys entrega
  el alias, el mismo contacto pasa a exponer `phone` y el historial se
  fusiona; deduplica por `lid`/`phone` según disponibilidad.
- La validación de URL rechaza hosts privados literales pero no resuelve DNS:
  un dominio público que resuelva a una IP privada no se detecta. No apuntes
  el webhook ni `media_url` a infraestructura interna.
- Sin reintentos de webhook. La cola persistente cubre solo texto plano
  manual/API sin cita y su clave idempotente es interna (ver «Enviar un
  mensaje»); el resto de envíos no tiene idempotencia en v1.
