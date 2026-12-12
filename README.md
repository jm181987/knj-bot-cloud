# KNJ BOT CLOUD

Plataforma de automatización conversacional autohospedada.

## Estado
Base inicial de integración WhatsApp e IA. No es todavía un SaaS multiempresa listo para producción.

## Despliegue
Configurar las variables de `.env.example` en Coolify y utilizar Docker Compose. El servicio escucha en el puerto 3000. El gateway de IA debe ser compatible con Chat Completions. La sesión de WhatsApp se guarda en un volumen persistente. El QR se consulta en los logs privados del servicio cuando el proveedor lo emite.

No publicar los puertos del motor de mensajería. Utilizar únicamente cuentas autorizadas y respetar las condiciones del proveedor de WhatsApp y de IA.

## PostgreSQL externo
Configurar `DATABASE_URL` exclusivamente como secreto de Coolify. No se incluye un contenedor PostgreSQL. El servicio requiere TLS con certificado válido y permisos de creación de tabla e índice en el esquema public. Al iniciar crea `public.knj_bot_messages` si no existe; registra mensajes de entrada y respuestas de IA enviadas. No modifica tablas existentes ajenas. El endpoint `/health` comprueba también la conectividad con la base de datos, no la sesión WhatsApp. El estado del flujo continúa en memoria; esta versión aún no implementa aislamiento por empresa ni recuperación de contexto desde el historial. Configurar retención y acceso restringido antes de producción.

## IA opcional
Solo `DATABASE_URL` es obligatoria al ejecutar el contenedor. Las variables del gateway pueden quedar vacías: el bot utiliza `BOT_FALLBACK_MESSAGE` sin llamar a servicios de IA. Para habilitar IA, configurar `AI_GATEWAY_URL`, `AI_GATEWAY_KEY` y `AI_MODEL` en Coolify y redesplegar. Marcar las credenciales como disponibles únicamente en runtime. La validación de la base de datos se realiza al arrancar, no al construir la imagen. El panel de administración permite consultar estadísticas y conversaciones.

La ruta `/` dirige al login. Asignar un dominio HTTPS al servicio bot dirigido al puerto interno 3000. Configurar `ADMIN_EMAIL` y `ADMIN_PASSWORD` (mínimo 16 caracteres) como variables de runtime. Sin ellas el acceso administrativo queda deshabilitado. Las sesiones en memoria caducan a las 8 horas o al reiniciar. El panel muestra estadísticas y conversaciones reales; todavía no permite gestionar empresas, sesiones de WhatsApp o editar gateways. Usar HTTPS: la cookie de sesión es Secure.

## Diagnóstico web
El servidor HTTP arranca antes de PostgreSQL y del motor de mensajería. `/health` verifica solo HTTP; `/ready` comprueba PostgreSQL. El dashboard muestra un aviso cuando no puede consultar la base de datos. El dominio debe estar asignado al servicio bot en Coolify con destino interno 3000. La conexión de WhatsApp no se deduce del estado HTTP.

## Dominio en Coolify
En Configuration > Domains, asignar al servicio `bot` el dominio `https://bots.knjpro.site:3000`. La variable especial `SERVICE_URL_BOT_3000` indica a Coolify el puerto interno y permite generar un dominio si no hay uno configurado. Si genera otro dominio, sustituirlo por el dominio deseado desde Coolify. El navegador usa HTTPS estándar, sin `:3000`. No publicar el puerto directamente. Comprobar DNS hacia el servidor de aplicaciones (no necesariamente el servidor PostgreSQL), proxy y estado del contenedor. En la terminal del contenedor ejecutar `node -e "fetch('http://127.0.0.1:3000/health').then(async r=>console.log(r.status,await r.text())).catch(console.error)"` para separar fallos internos de fallos del proxy.

## Certificados PostgreSQL
Por defecto `DATABASE_TLS_MODE=verify-full` verifica el certificado y el nombre del servidor. Para una CA privada, configurar `DATABASE_CA_BASE64` con el certificado CA PEM codificado en base64 y usar un hostname que coincida con el certificado. Como diagnóstico temporal y únicamente en redes de confianza, `DATABASE_TLS_MODE=require` conserva el cifrado pero no verifica la identidad del servidor; no es seguro frente a intermediarios activos y no se recomienda para producción ni redes públicas. Volver a verify-full al instalar la CA correcta. No desactivar globalmente TLS de Node.js.

## Acceso web y diagnóstico
La raíz sirve el login directamente. Si faltan las credenciales de administración, muestra una pantalla de configuración sin habilitar el acceso. PostgreSQL no bloquea esta pantalla. El dominio previsto es https://bots.knjpro.site y el puerto interno 3000; confirmar la asignación en Coolify. Si el certificado PostgreSQL no es verificable, solicitar su CA al proveedor y configurar DATABASE_CA_BASE64; no deshabilitar la verificación en Internet.

## PostgreSQL en la red privada de Coolify
El servicio bot se conecta a la red de proyecto y a la red externa `coolify`, donde reside PostgreSQL. En la configuración de runtime, sustituir únicamente el host de DATABASE_URL por `d9amqu1x7hi30mzfpomc4zry` y conservar las credenciales existentes. El modo predeterminado sigue siendo verify-full; instalar la CA privada correcta para producción. Si no se dispone de la CA, el modo explícito require permite diagnosticar temporalmente la conexión cifrada en la red privada, sin autenticar el certificado del servidor. No usar ese modo sobre Internet. No modificar el contenedor PostgreSQL ni sus certificados compartidos. La red externa debe existir en el servidor.

## Conexiones WhatsApp
El panel protegido `/connections` muestra el QR temporal recibido por el motor y el estado de vinculación de la instancia principal. Actualizar la página si el QR caduca. Se requiere sesión de administrador. No se expone un endpoint público para el QR ni se borran archivos de sesión. Por ahora solo se admite una instancia y el reinicio/desvinculación se gestiona fuera del panel. La sesión existente se conserva en el volumen de Docker.

## AI Studio
Configura AI_SETTINGS_KEY como secreto de runtime (64 caracteres hexadecimales generados con `openssl rand -hex 32`) y AI_ALLOWED_GATEWAY_ORIGINS como lista de orígenes HTTPS separados por coma, sin rutas (p. ej. https://ia.example.com). Conserva la clave de cifrado en un respaldo seguro; perderla impide recuperar las API keys. El panel /ai-studio requiere sesión administrativa y permite guardar URL base, modelo, instrucciones, clave y activar/desactivar IA sin redesplegar. La tabla knj_ai_settings se crea automáticamente si la clave está configurada; requiere permisos CREATE en public. API keys cifradas con AES-256-GCM, nunca se muestran en el formulario. La prueba utiliza la configuración guardada y puede generar consumo. Solo protocolo Chat Completions; no API nativa Anthropic. Una sola configuración global para la instancia actual. Los orígenes permitidos deben ser gateways bajo control del administrador, no destinos arbitrarios.

## WhatsApp lifecycle and contacts
The application explicitly starts the Baileys vendor and wires its event listeners without starting the provider HTTP server. `/connections` refreshes every five seconds until linked. Logs report socket startup, QR receipt and connection without exposing QR secrets. `/contacts` lists up to 200 contacts derived from persisted bot conversations. This is a read-only single-instance directory, not yet a multi-tenant CRM. No new SQL migration or environment variables required for these changes.

## Inbox
La ruta administrativa /inbox muestra conversaciones de texto registradas desde la aplicación, con envío manual a contactos existentes y modo humano/automático por contacto. Las tablas se crean automáticamente. No importa el historial anterior del teléfono. Actualización manual del panel. Una instancia solamente.

## Inbox actualizado
Actualización autenticada cada 3 segundos sin recargar el formulario; historial entrante/saliente desde eventos del socket, incluidos mensajes históricos que WhatsApp entregue. No garantiza recuperar historial anterior de una sesión ya vinculada; WhatsApp controla qué entrega. Multimedia se registra como texto/caption o marcador, no se descarga. Navegación lateral y buscador. No borrar la sesión para forzar sincronización.

## Workspace
CRM editable (nombre, etiquetas, notas, etapas), reglas de coincidencia de texto, conocimiento de referencia y contexto reciente, contadores de mensajes sin leer. Migraciones automáticas y una sola instancia administrativa. No es un constructor gráfico ni aislamiento multiempresa. No envía campañas masivas. Los conocimientos se comparten con el gateway al responder.

## Equipo y permisos
El propietario definido por ADMIN_EMAIL/ADMIN_PASSWORD puede gestionar miembros en /team. Los roles agente y consulta comparten el espacio actual, no son empresas independientes. El servidor valida el rol en cada petición y revoca sesiones al desactivar o actualizar cuentas. Las contraseñas se guardan con scrypt y sal aleatoria. /audit muestra cambios de cuentas; no es auditoría integral. Migraciones automáticas. No se exponen QR ni credenciales a miembros. Los enlaces de administración pueden aparecer en la navegación de miembros, pero el servidor los bloquea.

## Multimedia
New live direct chats: JPEG/PNG/WebP, common audio formats, PDF with selectable text, TXT/CSV/JSON, up to 10 MiB. Media stored privately in PostgreSQL; no retroactive download. AI_MEDIA_ENABLED=true explicitly opts into sending files to the configured AI gateway; AI_VISION_MODEL optional, AI_TRANSCRIPTION_MODEL required for compatible /audio/transcriptions. PDF text extraction first 20 pages, no OCR. Unsupported media or busy downloads may only show placeholders. Two concurrent media jobs. Only one shared workspace; no tenant isolation. No automatic deletion yet; configure backups and retention before production.

## Office documents and regression checks
DOCX and XLSX extraction uses bounded ZIP/XML parsing with Python standard library; no macros or formula execution, no external links. XLSX reads cached cell values (up to ten sheets, 200 rows per sheet, 30 cells per row); DOCX extracts paragraph text. Legacy DOC/XLS and OCR remain unsupported. Media initialization is isolated from the text inbox. View-once content is excluded. GitHub Actions checks syntax and runs unit tests on push; integration tests with real WhatsApp and gateway remain required.

## Identidad de contactos WhatsApp
Los alias LID y número telefónico se unifican únicamente cuando WhatsApp proporciona una relación explícita o su repositorio LID la confirma. Se conserva el historial y el identificador original de cada mensaje; los perfiles CRM previos no se eliminan. Los alias sin relación comprobada permanecen separados. Los mensajes nuevos se deduplican por ID dentro del contacto canónico.

## Diagnóstico de respuestas
Las respuestas de texto se disparan únicamente desde el evento entrante nuevo persistido del socket, no desde el flujo WELCOME. Los logs indican recepción, modo humano, regla, fallback o gateway, generación y envío. Los errores HTTP de IA se muestran por código, sin claves ni contenido del cliente. Probar gateway funciona también con configuración de entorno sin habilitar edición. No se responde automáticamente al historial importado.

## Frontend guidelines
The frontend applies GoogleChrome Modern Web Guidance (https://github.com/GoogleChrome/modern-web-guidance): semantic landmarks and native modal dialog, container queries with stacked fallback, dynamic viewport units, rem/clamp typography, keyboard focus, native validation, reduced-motion support, and visibility-aware inbox polling. The mobile navigation uses a simple native dialog rather than the optional swipe interaction. CSS and shell are separate assets, no external frontend framework. Theme follows OS by default and can be overridden locally. Authenticated pages remain no-store; only static public assets are cached. See https://github.com/GoogleChrome/modern-web-guidance/tree/main/skills/modern-web-guidance/guides for the source guidance. No experimental API opt-ins.

## Media troubleshooting
AI_MEDIA_ENABLED=true is required for sending media to the configured gateway. AI_TRANSCRIPTION_MODEL must be a supported transcription model on that gateway. Videos MP4/3GPP up to 10 MiB are sampled into up to six frames from the first 60 seconds, with optional audio transcription. Logs report download, storage and interpretation stages without content or secrets. Unknown declared file sizes are allowed but downloads remain capped at 10 MiB. Queue bounded to 12 pending and 2 active jobs, not persistent. No view-once content. Video analysis is sampled, not full continuous video understanding.

## Audio and CRM follow-up
Voice messages are converted to mono MP3 (first five minutes) using FFmpeg, then transcribed and passed to the conversation engine with context and keyword rules. Optionally set AI_TRANSCRIPTION_URL (HTTPS base URL), AI_TRANSCRIPTION_KEY (separate provider credential) and AI_TRANSCRIPTION_MODEL. If URL is omitted, the existing gateway and credential are used. A separate URL never inherits the Claude credential. AI_MEDIA_ENABLED=true is required. CRM now has a five-column pipeline, search, stage filters, due-date tasks, completion and reopening. Task metrics cover the latest queried 300 tasks and CRM displays up to 200 contacts. No calendar reminders or automatic outbound follow-ups yet.

## Local voice and commercial CRM
Compose now starts an internal CPU speech service with faster-whisper base/int8, two CPU cores and 2 GiB memory limit. AI_TRANSCRIPTION_PROVIDER=local is the default; AI_MEDIA_ENABLED=true remains necessary. First transcription downloads the model into a persistent cache (outbound internet and disk required). No speech port is published. Claude receives the resulting text. Set AI_TRANSCRIPTION_PROVIDER=remote to use the earlier HTTP provider configuration. /sales provides responsibility assignment (informational, not access isolation), estimated deal values by currency, product catalogue, single-product quotations with status, activity notes, and contact CSV export. No tax calculations, invoices, PDF quotes, contact import or multi-tenant isolation. CRM queries have bounded lists. Existing WhatsApp volume unchanged.

## Conversation continuity
Text and transcribed voice now use structured user/assistant turns (up to 16, bounded text budget) rather than a flattened transcript. A system continuity policy discourages repeated greetings and introductions. Same-contact text replies are queued in arrival order; queue is in-memory and bounded. Gateway latency is logged without message content. Inbox uses contact names, explicit human/AI mode, CRM shortcut and avoids rebuilding unchanged chat lists. Existing automation rules still take precedence over AI.

## WhatsApp contact names
Contact updates, history contacts and incoming push names populate a separate name table. Display priority in CRM/inbox: manually saved CRM name, synced phone contact name, verified business name, WhatsApp profile name, phone number. WhatsApp may not expose the full phone address book. Normalizes legacy numeric IDs, device suffixes and c.us; LID mappings require explicit WhatsApp evidence. Startup repair preserves event rows and media; prior duplicate event rows are not deleted. Existing conflicting CRM metadata is retained under its original alias for recovery, not silently overwritten.

## Bot settings workspace
WhatsApp, assistant, knowledge and automation screens share a four-step navigation. The assistant simulator uses the saved model, continuity policy and saved knowledge, without sending WhatsApp messages or executing keyword rules. Technical credentials remain in a native disclosure. Knowledge UI explicitly shows the current 2000-character text-context limit. Status labels indicate configuration, not verified media provider availability.

## Assistant workspace
The assistant page now has a draft editor and asynchronous test conversation with up to 16 turns stored only in the authenticated session. Reset starts a fresh preview. Draft prompt tests use the saved gateway/model/key without persisting the draft or sending WhatsApp messages. Saved knowledge is included; keyword automations are not executed. Preview is text-only, and the existing enabled assistant requirement still applies.

## Rules and knowledge retrieval
Rules support exact, contains and starts-with matching, priority, editing and pause/resume. Existing rules retain their previous contains behavior and default priority. Text conversation and preview select relevant excerpts from the full saved knowledge using lightweight lexical ranking, up to 3500 characters. No external vector database is required. This is not semantic search or document ingestion. Existing multimedia context remains separately bounded.

## CRM import and reporting
Import up to 500 international phone contacts through /crm-tools using semicolon-delimited text with header telefono;nombre;etiquetas. Existing profiles are not overwritten, and no WhatsApp messages are sent. Imported contacts appear in the CRM even without chat history. Reports aggregate contact stages and estimated opportunity values separately by currency; conversion is won/(won+lost). The board and current export still use the bounded 200-contact list. See docs/tenant-deployment.md for a phased isolated-company deployment pattern (not shared multi-tenancy).

## Advanced CRM and knowledge library
/ crm-advanced (without space) supports multiple-product quotes in one currency, PDF download, status updates and text/number/date custom contact fields. /knowledge-docs stores extracted text, not original binary files; the saved library is searched together with business knowledge. Existing single-product quotes are retained. PDF quotes are not fiscal invoices.

## Integrations
Optional read-only REST API enabled by API_TOKEN (minimum 32 characters), bearer authentication. Endpoints /api/v1/contacts, /pipeline, /products, /stats. Contacts currently use the 200-contact CRM list. Optional HTTPS webhook configured by WEBHOOK_URL and WEBHOOK_SECRET (minimum 32 characters), HMAC-SHA256 signed, emits metadata-only message.received and reply.sent events; best effort, no retry or durable delivery. The target is configured only by the infrastructure operator. Knowledge library can import TXT/CSV/MD text through the browser, maximum 12000 characters per document. No PDF/DOCX binary import yet.

## Conditional flows and document extraction
/flows provides exact-message trigger and CRM-stage condition with two branches, enabled manually (new flows default paused). Empty branches fall back to ordinary rules and Claude. Text messages only. This is not a general graph editor or multi-step state machine. Knowledge documents can extract PDF with selectable text, DOCX and XLSX up to 2 MiB via existing bounded extractors; max 12,000 extracted characters, PDF first 20 pages. No OCR.

## SaaS administrative registry
Set SAAS_ADMIN_ENABLED=true ONLY on the central operator instance. /companies records independent company deployments, domains, plan labels, subscription states, monthly fees and manual payments. Tenant instances must leave this disabled. It does not provision resources, enforce plan limits, suspend remote bots, charge cards or issue fiscal invoices. Each company still requires an independently configured Coolify deployment and database. Multiple WhatsApp sessions in one runtime are not supported.

## Bot subscription product
Product sales are optional: ENABLE_COMMERCE=true re-enables catalogue and quotes. CRM remains available. /subscription displays the local deployment entitlement and monthly automatic-reply reservation count. BOT_PLAN, BOT_SUBSCRIPTION_STATUS (active/trial allow automatic replies), BOT_SUBSCRIPTION_EXPIRES (YYYY-MM-DD UTC), BOT_MONTHLY_REPLIES and BOT_MAX_USERS are operator-controlled environment settings. Blank limits are unlimited. Monthly quota is atomically reserved before processing an automatic text/media response; failed attempts also count; manual replies and simulator are not included. User limit counts additional enabled team members (not owner), applies to creation/reactivation and is not a concurrent-safe DB constraint. Central company records do not yet propagate entitlement settings. Each independent deployment still has one WhatsApp session, separate database and runtime volume. No automatic charging or provisioning.

## Central bot control
On the operator deployment enable SAAS_ADMIN_ENABLED=true. Register companies then individual bots at /managed-bots. Each registration issues a unique token once; only its SHA-256 hash is stored centrally. Set SAAS_CONTROL_URL=https://your-central-domain and SAAS_BOT_TOKEN on each separate bot deployment. Polls every 30 seconds, fails closed for automatic replies after 90 seconds without a valid control response. Company status, per-bot enable/disable, expiry and reply/user quotas synchronize centrally. Local suspension still applies. Existing unmanaged deployments remain unchanged. Multiple bots per company are separate deployments, not multiple sessions within one process. No automatic infrastructure provisioning or payment gateway yet.

## Public contracting requests
Enable SAAS_PUBLIC_SIGNUP=true on the central operator deployment only. /plans accepts bounded, rate-limited requests; /applications is owner-only and records review status. No payment or account is created automatically. The central panel allows editing per-bot limits and expiry. Explicit token rejection immediately invalidates cached entitlement; local limits remain a ceiling. Rate limiting uses socket address (behind a proxy it may be shared). Automated infrastructure creation and recurring billing remain separate integrations.

## Assisted onboarding
Set SAAS_PUBLIC_URL to the exact HTTPS origin of the central instance. From /applications approve a request and atomically create a trial company plus first managed bot with explicit expiry, price and limits. Duplicate conversion is blocked by a row lock and company link. The response includes a one-time token and deployment settings. Actual Coolify resource creation and email delivery remain manual. Public request insertion now serializes daily limit checks.

## Database-backed bot binding
Managed bot credentials are now stored in the tenant's own PostgreSQL table knj_bot_binding, encrypted with AES-256-GCM using a domain-separated key derived from AI_SETTINGS_KEY. Central database stores only the token hash. Legacy SAAS_CONTROL_URL and SAAS_BOT_TOKEN are imported once when no binding exists and AI_SETTINGS_KEY is valid; database binding wins thereafter. Remove those two env variables only after a successful migration and backup. Keep AI_SETTINGS_KEY stable outside the database. For new bots, the central registration issues a token; run `node /app/src/enroll-bot.js` inside the tenant container and provide JSON containing url and token on stdin (finish EOF). The command validates the control endpoint and stores the encrypted binding. Binding is reread every 30 seconds; decryption/database failure pauses automatic replies. Do not reuse the central database as a tenant DB. This is operator-assisted enrollment, not automatic Coolify provisioning. No tenant-facing route can change the binding.

## Manual activation workspace
The owner-only /superadmin page groups client search, activation, renewals, pending links and payment ledger. New manual activation creates an active company and first bot atomically with email, price, quota and expiry. Renewal updates a single bot and activates its company; an optional manual payment is inserted in the same transaction, with duplicate references rejected. Company suspension pauses every linked bot via central control. The dashboard's linked/online label refers to entitlement heartbeat, not WhatsApp connectivity. Existing records remain available. Independent deployment and initial enrollment are still operator tasks. Dashboard counts are based on existing bounded lists (500 rows each).

## Client workspace and team management
Clients land on /my-bot after signing in to their own deployment. Owners have direct setup links to WhatsApp QR, prompt/AI, knowledge and team accounts. Agents/viewers see only daily operations. Central client detail links to those pages on the registered domain, but does not impersonate users or centrally edit remote team accounts. The initial owner is configured via ADMIN_EMAIL and ADMIN_PASSWORD in each private deployment. Additional users are stored in that deployment's PostgreSQL; quota check and user save now use one transaction with an advisory lock and a full enabled-user count. No shared credentials or central session forwarding. Deployments remain manually provisioned.

## Central customer accounts
On the central operator instance, /client-accounts manages accounts scoped to one registered bot, including password resets and disable. A linked tenant can authenticate these accounts through its existing encrypted control binding; central passwords are stored as scrypt hashes, and session revision is verified remotely on each request. Existing local accounts remain separate and still work; their seats are counted separately from central seats (not yet a combined quota). A central account cannot sign into the operator instance. This does not yet implement a common-domain login portal or automated infrastructure provisioning. Keep the control endpoint private from untrusted traffic where possible and configure HTTPS.

## Customer login portal
Central /login accepts registered customer accounts as a separate portal session with no operator permissions. /customer-portal lists only matching enabled bot accounts and checks revisions. A single-use, 60-second hashed login ticket is redeemed by the linked tenant using its control credential; the browser transfers it in a URL fragment and posts it locally. Both deployments must be updated. Currently only the first registered bot of each company has a known domain; additional bots need separate domain registration (not implemented). Unlinked bots cannot be opened. Infrastructure provisioning remains manual. No password or session is forwarded to other domains.

## Local multibot runtime (initial implementation)
Set MASTER_ENCRYPTION_KEY to a unique 64-hex secret generated on the server. On the central deployment, open a client's bot from /superadmin and select Create local instance. Only bots without an external heartbeat can be converted. Central customer login opens the local bot's QR, prompt and recent text messages without separate domains. WhatsApp auth keys and QR are encrypted in PostgreSQL, scoped by bot ID; AI keys are encrypted separately. AI gateway origins must be configured by the operator in AI_ALLOWED_GATEWAY_ORIGINS; AI credentials and prompt are per bot in the database. Supports up to 10 running local sessions in one server process. This is an initial text-only runtime, not a migration of the old CRM/media/automation tables; do not run multiple replicas against the same sessions. Existing external bots and legacy central WhatsApp are unchanged. Live pairing and reconnect have not yet been verified in production.

Existing unbound bot owners can initialize their own instance from Mis bots; new registrations default to local runtime. Externally linked bots are not automatically migrated and their old tokens cannot authenticate local runtime bots. A missing master key displays a specific configuration error rather than a generic contact-admin message.

Local bots now use the administrator's live AI Studio gateway/model/key with a per-bot prompt and enable flag; no individual AI credentials are accepted. Old encrypted per-bot AI secrets are ignored and cleared on next prompt save. QR status refreshes every five seconds without refreshing the prompt form. Runtime startup uses the latest version reported by Baileys when available and reconnects stalled sessions. Live WhatsApp pairing still requires production verification.

QR pairing recovery: persist initial credentials and serialize credential writes independently of AI; on WhatsApp restart-required (515), wait for pending auth writes before opening the next socket. Clear expired QR codes, use a white quiet zone and refresh even after a control was focused. No existing session keys are deleted by this change.

When WhatsApp reports logout (401), only that local bot's obsolete encrypted auth keys are cleared and the runtime stops. Its owner can select Volver a vincular to create fresh credentials and a new QR, preserving the prompt, users, plan and message history. A currently connected bot must first be unlinked from the phone before explicit relink. Temporary reconnects preserve credentials.

Local customers have a bot-scoped conversation inbox. Owners and agents can reply and toggle human handling; viewers read only. The sidebar exposes only customer routes. Incoming and outgoing text and supported media placeholders are captured from live notify/append events; append events never trigger AI. Old messages not previously stored are not guaranteed to be recovered from WhatsApp. Advanced CRM and media processing are still separate legacy modules.

Local bot workspace: owner dashboard, contacts/CRM fields, tasks, text knowledge, keyword automation, simulation (counts against quota and requires active running subscription), additional user management, subscription usage and workspace change audit. Agents edit contacts/tasks; viewers read only. Existing messages and bot credentials are retained. No legacy global tables are used for tenant workspace data. Audit covers successful workspace mutations, not every system event. Always-visible topbar logout uses POST + CSRF and does not unlink WhatsApp.

Visual system: dark futuristic theme by default, explicit light theme retained through the existing local preference. Responsive navigation, gradient brand/buttons, high-contrast chat surfaces, dashboard metric cards, visible sticky logout, reduced-motion support and unmodified QR contrast. No database or runtime changes are required.

Multi-bot media: incoming supported attachments are downloaded using the same Baileys library as the socket and processed by the central vision/transcription configuration with the individual bot prompt. AI_MEDIA_ENABLED must be true centrally. Max 10 MiB, PDF text first 20 pages, audio conversion first 300 seconds, video sampled first 60 seconds. Human mode and subscription limits apply. Interpretation/transcript and status stored by bot and external message ID, not raw attachment bytes. View-once files are not processed. Historic media placeholders are not automatically replayed.

Central SaaS provisioning: company domain is no longer required or entered for new customers. Existing external-domain values and compatibility routes are retained; migration only drops the NOT NULL constraint, preserving unique legacy domains. New local bots do not disclose enrollment tokens or require SAAS_PUBLIC_URL to activate. Create the customer's administrator account in the central account page, then sign in through the common portal. Superadmin navigation focuses on companies, subscriptions, instances, accounts and central AI; legacy features remain available to existing standalone installations.
