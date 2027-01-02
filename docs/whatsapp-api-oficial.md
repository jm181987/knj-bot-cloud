# WhatsApp API oficial de Meta en KNJ BOT CLOUD

Proveedor alternativo **por bot**: cada bot elige `baileys` (QR, el de siempre,
valor por defecto) o `official` (WhatsApp Business Platform / Cloud API de
Meta). Si un bot no elige el oficial, nada cambia para él: Baileys e
Instagram Direct siguen con sus caminos de código intactos.

El canal oficial vive en la **bandeja multicanal** (como Instagram y
Telegram), con el mismo prompt, conocimiento, reglas, flujos, cuota,
pausa humana y asignación por áreas del bot. La IA se nombra por la
empresa, nunca «KNJ IA».

## Conectar en 4 pasos (lo que se ve en el panel)

En **Canales → WhatsApp** la tarjeta oficial es ancha y va en pasos
numerados. Solo hacen falta **2 datos**: el token y el ID del número.

1. **En Meta**: el botón abre directo «Configuración de la API» de la
   app 2494650774402155. De ahí se copian el token y el ID del número.
2. **Pegá acá**: o se pega el texto completo de la pantalla de Meta en
   «Pegá todo junto» (KNJ reconoce token e IDs solo) o se pegan los 2
   datos. La cuenta WABA se detecta sola desde el token
   (`debug_token`); el app secret es opcional pero recomendado y vive
   en «Opciones avanzadas» junto a la plantilla. **Conectar y probar**
   es un solo toque: prueba contra Meta y guarda solo si Meta acepta.
3. **Copiá esto en Meta**: URL de webhook y verify token con botón
   **Copiar** (confirma «Copiado ✓» solo tras verificar el
   portapapeles; si no puede, selecciona el campo para Ctrl+C) y enlace
   directo a la configuración de WhatsApp en Meta. Suscribir `messages`.
4. **Probá**: escribir al número desde otro celular y ver la respuesta
   en la bandeja.

Sin app secret el webhook funciona igual (la URL por bot es secreta) y
el panel avisa que conviene agregarlo; con app secret la firma
`X-Hub-Signature-256` se verifica siempre.

## Checklist de paridad (estado por línea)

Estados: ✅ verificado por test (suite completa en verde) · 🧪 falta la
prueba viva con un número real de Meta para darlo por funcionando en
producción · ⏳ pendiente · ❌ no lo permite la API oficial.

> Todo lo marcado ✅ está implementado y cubierto por tests con payloads
> de Meta simulados; **nada** está verificado todavía contra un número
> real. La prueba viva con el número de prueba de Meta es el paso que
> sigue tras el merge.

### Conexión y configuración
- [x] ✅ Selector de proveedor WhatsApp por bot (Baileys QR / API oficial), default Baileys.
- [x] ✅ Al elegir oficial, el runtime Baileys de ese bot no arranca (no hay doble respuesta).
- [x] ✅ Credenciales por bot cifradas en reposo (phone_number_id, WABA, access token, verify token, app secret); nunca en claro al panel ni en logs.
- [x] ✅ Panel solo propietario/admin: agente y consulta reciben 403 en `/channels`, también por URL directa.
- [x] ✅ Formulario completo visible aunque falte configurar, mostrando exactamente qué falta.
- [x] ✅ Flujo en 4 pasos numerados; solo token + ID del número obligatorios.
- [x] ✅ «Pegá todo junto»: extrae token, phone_number_id, WABA y app secret del texto pegado.
- [x] ✅ WABA autodetectada desde el token (`debug_token` granular_scopes); app secret opcional con aviso claro y firma verificada cuando está.
- [x] ✅ URL de webhook + verify token con Copiar en un toque verificado contra el portapapeles y fallback de selección.
- [x] ✅ Enlaces directos a las pantallas exactas de Meta (app 2494650774402155) en pestaña nueva.
- [x] ✅ Tarjeta ancha responsive verificada a 1280 px y 375 px: sin cortes ni encimados, botones ≥48 px.
- [x] ✅ Botón «Probar conexión»: valida token + phone_number_id contra Graph API y muestra número y nombre verificado que devuelve Meta.
- [x] ✅ Estado honesto derivado de la última operación real: sin configurar / configurado sin probar / OK con hora / error con código y hora.
- [x] ✅ Errores accionables por capa: token inválido (190), phone_number_id incorrecto (100), permisos (10/200), ventana vencida (131047), plantilla inexistente (132001), parámetros de plantilla (132000), destinatario no alcanzable (131026), límite de velocidad (130429/131056).
- [x] ✅ Desconectar borra la credencial y vuelve el bot a Baileys; el historial queda.
- [x] ✅ La misma configuración (guardar/probar/desconectar) está disponible desde Zarko por API, sin entrar al panel (ver «Configuración desde Zarko»).

### Recepción (webhook)
- [x] ✅ GET de verificación `hub.mode`/`hub.verify_token`/`hub.challenge` por bot.
- [x] ✅ POST con firma `X-Hub-Signature-256` validada con el app secret del bot, ruteado antes de la auth de sesión.
- [x] ✅ Firma inválida o phone_number_id que no coincide: rechazo sin procesar.
- [x] ✅ Texto, imagen, audio, documento, video, sticker, ubicación, contactos, interactivos (botón/lista), reacción.
- [x] ✅ Nombre de perfil que manda Meta en el contacto; número normalizado sin duplicar por formato (+598 / 598 / 00598).
- [x] ✅ Idempotencia por `wamid`: reintentos de webhook de Meta no duplican mensajes ni respuestas.
- [x] ✅ Statuses `sent`/`delivered`/`read`/`failed` con código de error, reflejados en la bandeja sin retroceder estados.
- [x] ✅ Media entrante descargada con el token del bot (tope de tamaño) y guardada como adjunto del canal.
- [x] ✅ Audio entrante transcripto y respondido por el flujo de IA existente; imagen/documento interpretados si la IA de medios está activa; si no, quedan para atención humana sin fallar en silencio.

### Envío
- [x] ✅ Respuesta IA por Graph API dentro de la ventana de 24 h.
- [x] ✅ Respuesta humana desde la bandeja (pausa la IA, como en los demás canales).
- [x] ✅ Envío programado (#88) ruteado por el proveedor del bot.
- [x] ✅ Aviso al dueño (#89) ruteado por el proveedor del bot (vía la cola programada).
- [x] ✅ Aviso de agenda ruteado por el proveedor del bot.
- [x] ✅ Texto, imagen, audio y documento por link o por media_id (con subida previa).
- [x] ✅ Plantilla con parámetros (nombre, idioma, variables del cuerpo).
- [x] ✅ Marcar como leído + indicador de escritura al responder.
- [x] ✅ Reacción e interactivos básicos (botones/lista) en el cliente Graph.
- [x] ✅ Sin reintentos de envío ante fallo de red (entrega incierta = no duplicar); 429 de Meta se reporta con su código.

### Ventana de 24 horas
- [x] ✅ Dentro de ventana: mensajes libres.
- [x] ✅ Fuera de ventana: la IA y el humano no pueden mandar texto libre; la bandeja avisa que hace falta plantilla (no falla en silencio).
- [x] ✅ Programado/aviso al dueño fuera de ventana: usa la plantilla por defecto configurada (el texto va como `{{1}}`) o queda registrado el bloqueo `WA_OFFICIAL_WINDOW` visible en «Envíos programados».
- [x] ✅ La bandeja muestra cuánto queda de ventana, como en Instagram.

### Reglas del bot (iguales que en Baileys)
- [x] ✅ Humano pausa la IA; reactivación automática tras >10 min sin respuesta.
- [x] ✅ Asignación por áreas ≥65% y aviso al dueño por interesado.
- [x] ✅ Cuota de respuestas y suscripción aplican igual.
- [x] ✅ Cliente / bot / humano visibles en cada mensaje de la bandeja.

### API de envío CRM (Zarko)
- [x] ✅ La API de gestión (`POST /api/v1/admin/instances/{id}/messages`) rutea por el proveedor del bot: Baileys sin cambios, oficial por Graph API con las credenciales cifradas del bot. Mismo payload y misma respuesta, con `provider: "official"` agregado.
- [x] ✅ Tipos por oficial: texto, imagen, video, documento, audio, sticker, ubicación, contacto y reacción, con citado (`quoted_message_id`) como contexto de Meta. `pause_ai` pausa la IA en el hilo oficial.
- [x] ✅ Fuera de la ventana de 24 h: el texto usa la plantilla por defecto (texto como `{{1}}`, respuesta con `template`) o devuelve error 409 `WA_OFFICIAL_WINDOW`; media/ubicación/contacto fuera de ventana devuelven ese mismo error explícito. Nunca se finge enviado.
- [x] ✅ Errores de Meta con código estable para el CRM (`whatsapp_token`, `whatsapp_template`, `whatsapp_undeliverable`, 429 si Meta limita), sin credenciales en la respuesta.
- [x] ✅ El envío queda en la bandeja multicanal como saliente y los statuses del webhook lo actualizan.

### Configuración desde Zarko (CRM) por API

El oficial también se configura **desde Zarko**, sin entrar al panel
KNJ, con la misma clave Bearer de la API de gestión que ya usa el CRM
para enviar (sin credencial nueva) y el mismo aislamiento por empresa:
una clave limitada a una empresa solo configura los bots de su empresa
(otra empresa = `404`, igual que si no existiera; sin clave válida =
`401`). Como la respuesta incluye el verify token, los scopes son de
configuración, no de mensajería: lectura `instances:read` o
`settings:read`, escritura `instances:write` o `settings:write` (una
clave solo `messages:*` recibe `403`; si la clave de Zarko no los
tiene, se agregan en el panel, sin emitir una clave nueva).

| Ruta | Qué hace |
|---|---|
| `GET /api/v1/admin/instances/{id}/whatsapp-channel` | Estado del canal |
| `POST /api/v1/admin/instances/{id}/whatsapp-channel/official` | Guardar oficial: prueba contra Meta **antes** de persistir |
| `POST /api/v1/admin/instances/{id}/whatsapp-channel/test` | Probar las credenciales guardadas |
| `POST /api/v1/admin/instances/{id}/whatsapp-channel/disconnect` | Borrar la credencial oficial y volver a Baileys (idempotente) |

Las cuatro responden el mismo shape (dentro de `data`):

```json
{"provider":"baileys|official","connected":true,"verified_number":"+598 94 000 000",
 "verified_name":"Negocio","last_test_at":"2027-01-01T12:00:00.000Z","last_error":null,
 "webhook_url":"https://…/channels/whatsapp/…/webhook","verify_token":"knj-…",
 "has_credentials":true}
```

`connected` es estado honesto: proveedor oficial + credenciales
guardadas + última operación real (prueba o envío) OK; guardado pero
sin probar o con error da `false` y `last_error` trae el código
(`CHANNEL_WA_*`). Sin credenciales, `webhook_url`/`verify_token` van
`null`. El `access_token` y el `app_secret` **nunca** se devuelven ni
se loguean; quedan cifrados con el vault existente, igual que desde
el panel.

`POST …/official` acepta `{access_token, phone_number_id, waba_id?,
app_secret?, paste_all?}` con las mismas reglas del panel: solo token
+ ID del número obligatorios, WABA autodetectada desde el token si
falta, `paste_all` es el «pegá todo junto» (los campos explícitos
ganan), campos secretos en blanco conservan los guardados, cambiar de
`phone_number_id` exige desconectar primero, y un token inválido **no
persiste nada** (si ya había credenciales buenas, quedan esas).
Errores accionables con código estable: `422` `whatsapp_token` /
`whatsapp_phone_id` / `whatsapp_waba_id` / `whatsapp_app_secret` /
`whatsapp_permission` / `whatsapp_template` / `whatsapp_registration`
/ `whatsapp_blocked`, `409` `whatsapp_not_configured` (probar sin
credenciales), `429` si Meta limita, `502` `whatsapp_official_error`.
Tras guardar desde Zarko falta el paso 3 de siempre: copiar
`webhook_url` + `verify_token` en Meta y suscribir `messages`.

- [x] ✅ Configuración oficial desde Zarko por API (estado, guardar con prueba previa, probar, desconectar) reusando la lógica del panel, con aislamiento por empresa y scopes de configuración.

### Pendientes declarados (no simulados)
- ⏳ Acciones sobre mensajes por API (editar/borrar/reenviar/typing) en bot oficial: la API oficial de Meta no permite editar ni borrar; siguen siendo Baileys.
- ⏳ Alta asistida (Embedded Signup): hoy las credenciales se pegan a mano en el panel; el flujo OAuth para que el cliente conecte su WABA solo depende del acceso avanzado.
- ⏳ Coexistencia (mismo número en app + API): requiere el flujo de alta de Meta para coexistencia, no incluido.
- ⏳ Adjuntos salientes desde la bandeja: por enlace HTTPS público o media_id en el cliente; subir un archivo desde el panel todavía no.
- 🧪 Prueba viva completa con número de prueba de Meta (webhook real, IA, humano, ventana, plantilla `hello_world`).

### Lo que la API oficial NO permite (diferencias honestas vs Baileys)
- ❌ Grupos de WhatsApp.
- ❌ Iniciar conversación en frío con texto libre: fuera de las 24 h solo plantillas aprobadas (y Meta cobra por conversación).
- ❌ Usar el mismo número a la vez en la app de WhatsApp y en la API: el número queda dedicado a la API (salvo coexistencia, que requiere otro flujo de alta).
- ❌ Editar/borrar mensajes enviados, estados, canales, llamadas.
- ❌ Ver el historial previo del número: solo llega lo que entra desde la conexión.

## Alta de un cliente en Meta (guía para Jorge)

La app de Meta ya existe: **2494650774402155**, publicada y con proveedor
de tecnología confirmado por el trabajo de Instagram Direct. Para WhatsApp
hay que agregarle el producto **WhatsApp** en developers.facebook.com.

1. **En la app de Meta** (una sola vez): agregar el producto WhatsApp,
   cargar la URL de webhook y el verify token de un bot de prueba, y
   suscribir el campo `messages`.
2. **Por cliente**: el cliente necesita su propio **WABA** (cuenta de
   WhatsApp Business) y un **número dedicado** que no esté activo en la
   app de WhatsApp. El número se registra en el WABA y Meta lo verifica
   por SMS/llamada.
3. **Token permanente**: crear un *system user* en el Business Manager del
   cliente (o en el de KNJ si KNJ administra el WABA), asignarle el WABA
   con permisos `whatsapp_business_messaging` y
   `whatsapp_business_management`, y generar el token sin vencimiento.
   Ese token se pega **solo en el panel** de KNJ (Canales → WhatsApp API
   oficial), nunca por chat ni captura.
4. **Datos a pegar en el panel**: solo el token del system user y el ID
   del número (o el texto completo de la pantalla en «Pegá todo
   junto»). La WABA se detecta sola; el *app secret* es opcional
   recomendado. El verify token lo genera KNJ y se copia a Meta con el
   botón Copiar.
5. **Conectar y probar** en el panel (un solo toque): debe mostrar el
   número y el nombre verificado que devuelve Meta.
6. **Plantillas**: crear en Meta al menos una plantilla de utilidad (por
   ejemplo `aviso_knj` con una variable `{{1}}`) y cargarla como plantilla
   por defecto en el panel; sin eso, fuera de ventana no sale nada.
7. **Prueba viva**: escribir al número desde otro WhatsApp, ver el mensaje
   en la bandeja multicanal, la respuesta de la IA, responder como humano
   y confirmar que la IA se pausa.

### Acceso avanzado / App Review (el bloqueo conocido)

Igual que con Instagram Direct: mientras la app no tenga **acceso
avanzado** a `whatsapp_business_messaging`, solo pueden conectar WABAs
donde la app tenga un rol (cuentas propias, evaluadores, clientes que
agreguen la app a su Business Manager). Un cliente externo sin rol va a
chocar con «Función no disponible» o permisos insuficientes hasta que
Meta apruebe la revisión. No prometer a un cliente que conecta solo sin
ese paso. El piloto viable hoy: WABA administrado por KNJ o cliente que
comparte su WABA con el Business Manager de KNJ.

### Costos

Meta cobra **por conversación** (ventana de 24 h por categoría:
marketing, utilidad, autenticación, servicio) a la cuenta del WABA del
cliente, con tarifas por país que cambian; las conversaciones de servicio
iniciadas por el cliente suelen tener un tramo gratuito mensual según la
política vigente de Meta. KNJ no paga ese costo salvo que administre el
WABA: hay que decirlo antes de vender el plan oficial y revisar la tarifa
vigente en la página de precios de WhatsApp Business de Meta al cotizar.

### Primera prueba sin cliente

Meta da un **número de prueba** gratis en WhatsApp → Configuración de la
API, con su `phone_number_id`, un WABA de prueba y un token temporal de
24 h. Alcanza para la prueba viva completa (webhook, IA, humano, ventana,
plantilla de ejemplo `hello_world`) escribiendo a los números de destino
que se autoricen en esa misma pantalla. Para producción hace falta el
token permanente de system user.
