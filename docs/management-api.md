# API REST administrativa de KNJ BOT CLOUD (v1)

Integra la plataforma central con tu CRM, ERP, automatizaciones o panel externo.
No sustituye la API histórica de lectura `/api/v1/contacts` ni el protocolo de bots externos `/control/v1/*`.
Todas las rutas administrativas usan la misma base de datos, cuotas y runtime multi-bot que el panel.

## Gestionar desde el panel (recomendado)

Entra como administrador central y abre **Configuración central → API e Integraciones**, en `/management-api`.
No necesitas crear variables adicionales en Coolify para las claves gestionadas desde el panel: la base de datos se inicializa automáticamente al arrancar la versión actual.

1. En **Claves API → Nueva clave API**, escribe un nombre, selecciona ámbito global o una empresa, vencimiento y permisos. La creación y cambios de claves requieren confirmar la contraseña del administrador central.
2. Genera la clave y copia el token una sola vez a un gestor de secretos. En el listado no se vuelve a mostrar ni el token ni el hash.
3. Edita, rota o revoca una clave del panel. Los cambios afectan nuevas solicitudes sin reiniciar; las solicitudes ya autorizadas pueden finalizar. Si rotas, el token anterior deja de funcionar. Las claves vencidas no se reactivan: genera una nueva. Una empresa borrada no puede autenticar su clave de ámbito empresarial mientras esté borrada.
4. Las claves creadas anteriormente con `SAAS_MANAGEMENT_API_KEYS` aparecen como origen Coolify. El panel puede revocarlas de forma persistente sin cambiar la variable; no puede editar ni rotar el secreto de una variable de entorno. Si sustituyes su hash en Coolify, será una clave nueva. Usa el panel para futuras claves y retira las variables obsoletas.
5. **Endpoints** permite copiar ejemplos cURL, abrir el explorador y descargar OpenAPI. **Probar API** usa un token original que introduces manualmente y llama solo a la API en el mismo dominio. POST/PATCH afectan datos reales y solicitan confirmación. **Actividad** muestra las últimas 100 solicitudes autenticadas admitidas por el limitador (con la empresa destino de cada solicitud; «Toda la plataforma» en listados globales) y los últimos 100 eventos de auditoría de cambios/QR. Las solicitudes guardan únicamente identificador de clave, origen, empresa destino, método, plantilla de ruta, HTTP, duración, ID de solicitud y fecha. No se guardan tokens, valores del QR, correos de rutas, query ni cuerpos. La tabla de solicitudes se limpia periódicamente (30 días y unas 10.000 entradas); los eventos de auditoría de cambios se mantienen en la auditoría central.

Hay hasta 32 claves del panel activas más hasta 32 claves heredadas de Coolify. No existe un endpoint de gestión de claves API para otras claves API: el control pertenece únicamente al propietario central autenticado en el panel.

## Clave global (Toda la plataforma)

> **Advertencia de seguridad:** una clave con ámbito **Toda la plataforma (administración central)** equivale a un administrador central para los permisos que tenga: puede listar, crear y editar empresas, bots y ajustes de **cualquier** empresa, y según sus scopes obtener QR, crear usuarios, enviar mensajes o configurar webhooks de cualquier instancia. Quien obtenga el token obtiene ese acceso completo hasta que la clave venza o sea revocada.

Es el ámbito correcto para un sistema central de confianza que gestiona varias empresas, por ejemplo un CRM multi-empresa que toma la configuración de bots de distintas empresas (listar empresas/bots/instancias, leer y editar ajustes de cada bot). Para una integración de un solo cliente, crea en cambio una clave limitada a esa empresa.

Reglas mínimas para una clave global:

- Concede solo los scopes necesarios (p. ej. un CRM que solo lee configuración y mensajería no necesita `accounts:write` ni `instances:qr`).
- Ponle vencimiento y rótala periódicamente; revócala de inmediato ante cualquier sospecha.
- Guárdala solo en un gestor de secretos del servidor que la usa: nunca en frontend, apps móviles, repositorios ni chats. No la compartas entre sistemas: una clave por integración, para poder revocarla y auditarla por separado.
- Toda acción queda auditada (ver «Auditoría»): revisa la actividad en **API e Integraciones → Actividad**.

## Activación mediante Coolify (opcional, configuración heredada)

1. Configura `SAAS_ADMIN_ENABLED=true` y `MASTER_ENCRYPTION_KEY` según el README.
2. Genera un token aleatorio de 32 bytes y su SHA-256 en una terminal privada:

   ```bash
   TOKEN=$(openssl rand -hex 32)
   TOKEN_HASH=$(printf '%s' "$TOKEN" | openssl dgst -sha256 -r | cut -d' ' -f1)
   printf 'Token del cliente (guardar en gestor de secretos): %s\n' "$TOKEN"
   printf 'Hash para Coolify: %s\n' "$TOKEN_HASH"
   ```

3. En las variables de entorno del servicio central, crea `SAAS_MANAGEMENT_API_KEYS` como valor secreto. Pega un arreglo JSON; reemplaza `HASH_SHA256_DE_64_HEX` por el hash real. El ejemplo concede todos los permisos a una clave de administración central. Para una integración normal, concede solo los permisos necesarios.

   ```json
   [
     {
       "id": "integracion-admin",
       "token_hash": "HASH_SHA256_DE_64_HEX",
       "scopes": [
         "companies:read", "companies:write",
         "bots:read", "bots:write",
         "settings:read", "settings:write",
         "instances:read", "instances:write", "instances:qr",
         "accounts:read", "accounts:write",
         "messages:read", "messages:write",
         "webhooks:read", "webhooks:write"
       ]
     }
   ]
   ```

4. Redespliega. Sin claves válidas no se autoriza ninguna solicitud. El token original se conserva en el sistema cliente. Usa el panel para revocar esta clave sin redespliegue; modificar la entrada del entorno requiere redesplegar.
5. Usa el dominio HTTPS del **servicio de KNJ BOT CLOUD**, no el puerto 8000 del panel Coolify. El puerto interno de la aplicación debe permanecer privado, detrás del proxy de Coolify, que establece la cabecera `X-Forwarded-Proto`. Se permiten solicitudes directas HTTP únicamente desde loopback para pruebas locales. No publiques el puerto interno ni confíes en cabeceras de proxy de clientes externos.

### Permisos e aislamiento

Cada clave admite un `id` único, un hash único y una lista explícita de permisos. Añade `"company_id":"123"` para limitarla a una empresa existente. Una clave limitada no puede crear empresas ni ver o modificar registros de otras empresas; sí puede crear bots dentro de la suya si tiene el permiso. No reutilices `API_TOKEN` ni los tokens de vinculación de bots externos.

Una clave global puede usar los endpoints de creación/edición (`POST/PATCH /companies`, `POST/PATCH /bots`, `PATCH /bots/{id}/settings`, etc.) sobre cualquier empresa; una clave limitada solo dentro de la suya: fuera de su ámbito los recursos responden 404 (no se confirma su existencia) y las listas solo devuelven su empresa. Solo una clave global puede crear empresas (`POST /companies` con clave limitada responde 403).

Los permisos de QR y de usuarios son independientes de lectura/escritura general. Un QR permite vincular una cuenta de WhatsApp: solo dale acceso a operadores autorizados, no lo guardes ni lo publiques. Las contraseñas de cuentas se reciben exclusivamente por HTTPS y se guardan con hash scrypt; nunca aparecen en respuestas. Las escrituras en base de datos y sus registros de auditoría comparten una transacción. Las solicitudes de acciones de instancia y las lecturas de QR disponible se auditan antes de ejecutarlas.

## Endpoints

Base: `https://TU-DOMINIO/api/v1/admin`. Cabecera: `Authorization: Bearer <TOKEN>` y, para POST/PATCH, `Content-Type: application/json`.

| Método / ruta relativa | Permiso | Descripción |
|---|---|---|
| GET / | Cualquier clave | Identificador, ámbito, permisos |
| GET /openapi.json | Cualquier clave | OpenAPI 3.1 importable en Postman |
| GET /companies | companies:read | Listar empresas |
| POST /companies | companies:write (global) | Crear empresa |
| GET /companies/{id} | companies:read | Consultar empresa |
| PATCH /companies/{id} | companies:write | Editar plan, estado, nombre, slug, correo, cuota |
| GET /bots | bots:read | Listar bots, opcional `company_id` |
| POST /bots | bots:write | Crear bot local, sin iniciar la sesión |
| GET /bots/{id} | bots:read | Consultar bot y límites |
| PATCH /bots/{id} | bots:write | Editar bot, límites, vencimiento y habilitación |
| GET/PATCH /bots/{id}/settings | settings:read / settings:write | Prompt, IA y ajustes de conversación |
| GET/POST /bots/{id}/accounts | accounts:read / accounts:write | Listar/crear usuarios de acceso |
| GET/PATCH /bots/{id}/accounts/{email} | accounts:read / accounts:write | Consultar/editar cuenta, contraseña y habilitación |
| GET /instances | instances:read | Listar instancias locales |
| GET /instances/{id} | instances:read | Estado observado y disponibilidad de QR |
| POST /instances/{id}/actions | instances:write | Iniciar, detener, reiniciar, revincular |
| GET /instances/{id}/qr | instances:qr | QR actual, JSON o PNG |
| POST /instances/{id}/messages | messages:write | Enviar mensaje WhatsApp (ver messaging-api.md) |
| POST /instances/{id}/messages/{message_id}/actions | messages:write | Editar/eliminar/reenviar/marcar leído/escribiendo (ver messaging-api.md) |
| GET /instances/{id}/messages/{message_id} | messages:read | Mensaje y estado |
| GET /instances/{id}/conversations | messages:read | Conversaciones recientes |
| GET /instances/{id}/conversations/{phone}/messages | messages:read | Historial de una conversación |
| GET /instances/{id}/conversations/{phone}/profile-photo | messages:read | Foto de perfil de WhatsApp (preview, bytes jpeg/png/webp; 404 sin foto/privacidad). `phone` también acepta JID LID URL-encoded (`123456%40lid`). Cache interna 5 min/90 s negativo: el consumidor debe cachear y no pedirla en cada render/polling |
| GET/HEAD /instances/{id}/conversations/{phone}/messages/{message_id}/attachment | messages:read | Adjunto archivado de un mensaje por su id externo de WhatsApp (bytes inline audio/video/imagen/documento, MIME seguro, `Range` 206/416 para adelantar, `Cache-Control: private, no-store`; 404 `attachment_not_found`/`attachment_expired`/`attachment_unavailable`, genérico fuera de ámbito). `phone` también acepta JID LID URL-encoded. Ver messaging-api.md |
| GET/PATCH /instances/{id}/conversations/{phone}/ai | messages:read/write o settings:read/write | Estado y pausa de IA por conversación (atención humana); reactivar atiende el mensaje pendiente |
| POST /instances/{id}/conversations/{phone}/ai/resume | messages:write o settings:write | Reactivar IA + atender pendiente, idempotente (timer 10 min del CRM) |
| GET/PUT/DELETE /instances/{id}/webhook | webhooks:read / webhooks:write | Webhook de mensajería firmado |
| GET /instances/{id}/whatsapp-channel | instances:read o settings:read | Estado del canal WhatsApp (provider, connected, número/nombre verificado, webhook_url, verify_token, has_credentials; nunca token ni app secret) |
| POST /instances/{id}/whatsapp-channel/official | instances:write o settings:write | Configurar API oficial desde el CRM: prueba contra Meta antes de persistir, WABA autodetectada, `paste_all`; 422 `whatsapp_*` si Meta/credenciales rechazan |
| POST /instances/{id}/whatsapp-channel/test | instances:write o settings:write | Probar credenciales oficiales guardadas; 409 `whatsapp_not_configured` sin credenciales |
| POST /instances/{id}/whatsapp-channel/disconnect | instances:write o settings:write | Borrar credencial oficial y volver a Baileys (idempotente) |

Los identificadores se devuelven como cadenas decimales para evitar pérdida de precisión. `PATCH` modifica únicamente los campos enviados; se rechazan campos desconocidos. Las listas usan `?limit=50&after=ID`, hasta 100 registros; cuentas usan correo como cursor. Responden con `pagination.next_after` (null al final). Los recursos borrados desde el panel se excluyen. No hay DELETE o borrado permanente mediante esta API. Para suspender, usa cambios de estado/habilitación y para finalizar una sesión usa stop. No se gestionan contenedores Docker por API: cada instancia es una sesión lógica de WhatsApp existente en la plataforma.

## Ejemplo de alta y vinculación

En una terminal segura exporta el token original y la URL de tu plataforma; el hash no funciona como token de cliente. Los IDs de los ejemplos son ilustrativos: utiliza los IDs reales de las respuestas.

```bash
BASE='https://TU-DOMINIO/api/v1/admin'
# TOKEN debe venir de tu gestor de secretos. No pegarlo en scripts versionados.
curl -sS "$BASE" -H "Authorization: Bearer $TOKEN"
curl -sS -X POST "$BASE/companies" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Mi empresa","slug":"mi-empresa","plan":"pro","status":"active","currency":"USD","fee_cents":3000,"email":"admin@example.com"}'

curl -sS -X POST "$BASE/bots" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"company_id":"123","name":"Asistente principal","reply_limit":1000,"user_limit":2,"expires":null}'

curl -sS -X PATCH "$BASE/bots/456/settings" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"prompt":"Eres el asistente de mi empresa.","ai_enabled":true,"conversation_settings":{"memoryEnabled":true,"documentAnalysisEnabled":true}}'

curl -sS -X POST "$BASE/instances/456/actions" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"action":"start"}'

curl -sS "$BASE/instances/456" -H "Authorization: Bearer $TOKEN"
curl -sS "$BASE/instances/456/qr" -H "Authorization: Bearer $TOKEN"
```

Las acciones responden HTTP 202: la operación fue solicitada, **no confirma la conexión**. Consulta el estado cada 3 segundos y muestra el QR si existe. En JSON `data.qr` es el contenido efímero para generar el código en tu interfaz, o null si todavía no está disponible. Para mostrar la imagen directamente, solicita `/instances/456/qr?format=png` con el mismo encabezado; devuelve PNG o 409 si el QR no está disponible. No guardes el QR en disco, logs o cachés. El usuario debe escanearlo en WhatsApp → Dispositivos vinculados. No es posible saltarse este paso. Para revincular, usa `{"action":"relink","confirm":true}` únicamente con la sesión desconectada del teléfono; el motor limpia sus credenciales anteriores. El plan, el vencimiento y la capacidad del runtime siguen aplicándose.

### Campos y reglas

- Empresa: `name`, `slug` requeridos al crear. `plan` (starter, pro, enterprise; starter por defecto), `status` (trial, active, past_due, suspended, cancelled; trial por defecto), `currency` (USD/UYU; USD por defecto), `fee_cents` entero en centavos, `email` opcional.
- Bot: `company_id` y `name` requeridos al crear. `reply_limit` (0 a 999999999, valor inicial 1000), `user_limit` (0 a 99999, inicial 2), `expires` fecha YYYY-MM-DD o null, `enabled` booleano. No se puede cambiar el propietario empresarial de un bot mediante PATCH. Instancias externas antiguas se pueden consultar, pero sus QR/ajustes locales no están disponibles.
- Ajustes: `prompt` hasta 20000 caracteres, `ai_enabled` booleano (requiere una clave central para activar), `conversation_settings` admite `batchSeconds` (0–10), `voiceEnabled`, `voiceOnlyAudio`, `voice`, `voiceSpeed` (0.65–1.25), `memoryEnabled`, `documentAnalysisEnabled`, `followupEnabled`, `followupConsentDefault` y `followupHours` (24–168), `routing_agents` (responsable por área informado por el CRM: `[{area,agent_name,agent_id?,keywords?}]`) y `routing_areas` (áreas activas creadas por el usuario en esa empresa, únicas a las que el bot puede derivar: `["Bazar",{area,active?,keywords?}]`; re-sincronizar sin un área o `[]` la remueve; la señal webhook `routing` incluye el pedido explícito del cliente y `{"human":true,"confidence":0.95}` sin área cuando pide una persona; ver messaging-api.md). El análisis sigue sujeto a configuración global de documentos. No actives el consentimiento por defecto sin autorización previa de todos los contactos; las bajas individuales prevalecen.
- Usuario: `email`, `role` (owner/agent/viewer), `password` (16–256 caracteres) al crear; PATCH acepta estos campos y `enabled`. Escapa el correo en la URL (por ejemplo `admin%40example.com`). El titular no puede ser degradado de rol. Solo un titular activo, más los usuarios incluidos en el plan. Una actualización invalida sesiones y tickets anteriores. Usa una conexión privada para enviar las contraseñas sin incluirlas en historial/comandos registrados.

## Auditoría

Cada cambio hecho con una clave API queda en la auditoría central (visible en **Actividad**) en la misma transacción que el cambio: actor `api:<id-de-clave>` (con sufijo `:global` si la clave es de toda la plataforma), acción (p. ej. `api.bot.settings.update`) y destino con la empresa y el bot afectados más los **nombres** de los campos cambiados, p. ej. `company:5/bot:4 fields:ai_enabled,prompt`. También se auditan la lectura de QR disponible, las acciones de instancia solicitadas y los envíos de mensaje solicitados, con su empresa destino. Nunca se guardan el token, su hash, valores de campos, prompts, contraseñas ni secretos de webhook.

## Respuestas y límites

`200` consulta o edición, `201` creación con Location, `202` acción de instancia aceptada. Errores JSON: `{"error":{"code":"not_found","message":"Recurso no encontrado."},"request_id":"..."}`. Códigos: 400 validación, 401 autenticación, 403 permisos/HTTPS, 404 no existe o está fuera del ámbito, 405 método, 409 conflicto, 413 cuerpo superior a 32 KiB, 415 tipo de contenido, 429 límite, 503 disponibilidad. Las respuestas no se cachean. Límites por clave según sus scopes: una clave con `messages:read` o `messages:write` (integración/CRM) admite 600 solicitudes por minuto y ocho simultáneas; cualquier otra clave (solo administración) admite 120 por minuto y dos simultáneas. En el proceso hay como máximo 16 simultáneas y 2400 solicitudes/minuto en
total, contadas antes de autenticar (los 401 y los reintentos de un 429
también consumen: reintentar en bucle contra un 429 agota la cuota global
en vez de ser gratis). Las cuotas por minuto son de ventana deslizante de
60 segundos, sin ráfaga doble en el borde del minuto. Una clave con `company_id` comparte además la cuota por minuto de su nivel y un tope de 8 simultáneas con el resto de claves de su empresa: crear más claves no multiplica el throughput de una empresa ni deja sin slots a las demás (con una sola clave el comportamiento no cambia). Una clave global se carga además contra la cuota de la **empresa destino** de cada solicitud (la misma cubeta compartida que usan las claves de esa empresa, con el mismo tope de 8 simultáneas por empresa): agotar la cuota destino de una empresa no deja sin cuota a las demás, y una clave global no puede empujar a una empresa más allá de su cuota aunque tenga varias claves. Los listados de toda la plataforma sin `company_id` no tienen empresa destino y solo consumen la cuota de la clave. Toda respuesta autenticada incluye `X-RateLimit-Limit`, `X-RateLimit-Remaining` y `X-RateLimit-Reset` (epoch en segundos); un `429` incluye además `Retry-After` con los segundos reales hasta que la solicitud más vieja sale de la ventana deslizante, o 1–3 segundos con jitter si el límite alcanzado es el de simultaneidad (para que los reintentos de varios clientes no caigan todos en el mismo segundo). La configuración heredada admite hasta 32 claves y el panel admite hasta 32 claves vigentes; las claves del panel se rotan o revocan en PostgreSQL sin redeploy. Los límites son por proceso, no distribuidos.
Las creaciones POST no son idempotentes (la empresa tiene slug único; bots pueden compartir nombre); verifica la respuesta y el recurso antes de reintentar una creación tras un timeout.
