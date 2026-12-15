# KNJ BOT CLOUD

**Plataforma multiempresa autohospedada de asistentes de inteligencia artificial para WhatsApp, CRM y gestión de conversaciones.**

[![Versión](https://img.shields.io/badge/versión-0.1.0-blue)](package.json)
[![Regression checks](https://github.com/jm181987/knj-bot-cloud/actions/workflows/check.yml/badge.svg)](https://github.com/jm181987/knj-bot-cloud/actions/workflows/check.yml)
![Node.js](https://img.shields.io/badge/Node.js-22+-339933)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-externo-4169E1)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED)

KNJ BOT CLOUD reúne conexiones de WhatsApp, asistentes IA, atención humana, CRM, automatizaciones y administración de suscripciones en una interfaz web adaptable. El operador administra la plataforma desde un panel central; cada cliente accede a los bots y datos que tiene autorizados.

**Instancia prevista:** [bots.knjpro.site](https://bots.knjpro.site) · **Estado:** desarrollo activo (0.1.0).

> La aplicación incorpora un runtime multiempresa con bots locales y mantiene la compatibilidad con instalaciones independientes anteriores. La capacidad, el aislamiento y las integraciones deben validarse en el entorno de producción antes de ofrecer garantías de servicio.

## Contenido

- [Funcionalidades](#funcionalidades)
- [Arquitectura](#arquitectura)
- [Despliegue con Coolify](#despliegue-con-coolify)
- [Variables de entorno](#variables-de-entorno)
- [Primeros pasos](#primeros-pasos)
- [Paneles y rutas](#paneles-y-rutas)
- [IA, voz y multimedia](#ia-voz-y-multimedia)
- [Planes e integraciones](#planes-e-integraciones)
- [Seguridad y operación](#seguridad-y-operación)
- [Desarrollo y pruebas](#desarrollo-y-pruebas)
- [Limitaciones](#limitaciones)

## Funcionalidades

| Módulo | Capacidades actuales |
| --- | --- |
| WhatsApp | Vinculación mediante QR, estado de sesión, reconexión y revinculación controlada mediante Baileys. |
| Asistente IA | Gateway compatible con Chat Completions, prompt maestro, instrucciones por bot, contexto conversacional, conocimiento y simulador. |
| Bandeja de entrada | Conversaciones, respuestas manuales, modo humano/IA, identificación de contactos y avisos de actividad. |
| CRM | Contactos, etiquetas, notas, etapas comerciales, seguimiento y tareas. |
| Automatización | Reglas de texto y agrupación configurable de mensajes antes de responder; presencia de escritura. |
| Audio y multimedia | Transcripción de notas de voz, respuestas de voz locales, imágenes, documentos y vídeo muestreado. |
| Multiempresa | Empresas, bots, cuentas por bot, roles, portal común y sesiones de WhatsApp separadas por instancia lógica. |
| Suscripciones | Activación, vencimientos, renovaciones, suspensión, cupos mensuales, usuarios y solicitudes de ampliación. |
| Rentabilidad | Consumo de IA por bot y empresa, tarifas de modelos, costes estimados e ingresos configurables. |
| Interfaz | Diseño responsive, tema claro/oscuro, PWA instalable e identidad visual configurable. |

## Arquitectura

```mermaid
flowchart LR
    U[Operador y clientes] -->|HTTPS| P[Proxy Coolify]
    P --> B[Node.js · Panel y runtime]
    B --> D[(PostgreSQL externo)]
    B --> W[WhatsApp · Baileys]
    B --> G[Gateway IA · Chat Completions]
    B --> S[Servicio speech · Whisper]
    B --> V[Piper TTS y Whisper de respaldo]
    B -->|Opcional| T[Telegram]
```

- **Aplicación:** Node.js 22, módulos ES, servidor HTTP, HTML/CSS/JavaScript sin framework de frontend.
- **Mensajería:** Baileys y BuilderBot (modo independiente heredado).
- **Datos:** PostgreSQL externo con inicialización de tablas e índices al arrancar.
- **Voz:** faster-whisper, Piper, FFmpeg y Python; extracción de PDF mediante Poppler.
- **Infraestructura:** Docker Compose, servicio `bot` (puerto interno 3000) y servicio privado `speech`.

### Modalidades de despliegue

| | Plataforma central (recomendada para nuevos clientes) | Instalación independiente (compatibilidad) |
| --- | --- | --- |
| Activación | `SAAS_ADMIN_ENABLED=true` | `SAAS_ADMIN_ENABLED=false` |
| WhatsApp | Bots locales con claves y datos asociados al ID del bot | Una sesión por despliegue |
| Acceso | Portal central de clientes | Dominio y cuentas propios |
| IA | Gateway y modelo centralizados; prompt por bot | Configuración propia |
| Persistencia | PostgreSQL compartido con datos de runtime separados por bot | Base de datos y volumen propios |

En la plataforma central, `LEGACY_WHATSAPP_ENABLED=false` evita iniciar el motor independiente. El runtime local conserva **10 sesiones en ejecución por proceso por defecto**, configurable mediante `MULTIBOT_MAX_SESSIONS` (1–100). Los bots externos ya inscritos pueden seguir funcionando. Este rango es un límite de configuración, no una capacidad de carga certificada. No ejecutar réplicas concurrentes sobre las mismas sesiones.

## Despliegue con Coolify

### Requisitos

- Servidor con Docker y Coolify, red externa `coolify` y un dominio HTTPS.
- PostgreSQL accesible desde el contenedor, base de datos dedicada y permisos de creación/actualización de tablas e índices propios.
- Espacio de disco y acceso saliente para descargar dependencias y modelos de voz durante la construcción; el servicio de transcripción puede descargar su modelo en el primer uso.
- Un gateway HTTPS compatible con Chat Completions si se desea utilizar IA.

### Instalación

1. Crear un recurso Docker Compose en Coolify apuntando a este repositorio y a la rama `main`, con [`compose.yaml`](compose.yaml).
2. Configurar las variables de runtime como secretos donde corresponda, tomando [`.env.example`](.env.example) y el Compose como referencia.
3. Para la plataforma central, configurar `SAAS_ADMIN_ENABLED=true`, `LEGACY_WHATSAPP_ENABLED=false`, las credenciales del propietario y las dos claves de cifrado. Generar **cada clave por separado**:

   ```bash
   openssl rand -hex 32
   openssl rand -hex 32
   ```

4. Asignar al servicio `bot` un dominio HTTPS dirigido al puerto interno 3000, por ejemplo `https://bots.knjpro.site:3000` en la configuración de Coolify (el navegador utiliza HTTPS sin ese sufijo). Ajustar `SERVICE_URL_BOT_3000` y `SAAS_PUBLIC_URL` al dominio real.
5. Desplegar, revisar logs privados, verificar `/health` y `/ready` y abrir el login.

No publicar directamente los puertos de `bot`, PostgreSQL ni `speech`. Compose no crea un contenedor PostgreSQL. Conserva los volúmenes persistentes `bot_data` y `speech_cache`.

## Variables de entorno

El archivo `.env.example` contiene la configuración básica; [`compose.yaml`](compose.yaml) enumera las variables que se transmiten a los contenedores. No introducir claves reales en el repositorio ni en argumentos de construcción.

### Base de datos y administración

| Variable | Descripción |
| --- | --- |
| `DATABASE_URL` | Conexión PostgreSQL, obligatoria para la funcionalidad persistente. |
| `DATABASE_TLS_MODE` | `verify-full` por defecto; verifica el certificado y la identidad del host. |
| `DATABASE_CA_BASE64` | CA privada PEM codificada en base64, si corresponde. |
| `ADMIN_EMAIL` | Correo del propietario de la instalación. |
| `ADMIN_PASSWORD` | Contraseña del propietario, mínimo 16 caracteres. |
| `MASTER_ENCRYPTION_KEY` | Clave de 64 caracteres hexadecimales para el runtime local multi-bot. |
| `MULTIBOT_MAX_SESSIONS` | Máximo de sesiones locales por proceso (1–100; por defecto 10). Un valor incorrecto conserva 10. |
| `COMPANY_NAME` | Nombre de la instalación. |
| `SERVICE_URL_BOT_3000` | Dominio del servicio y puerto interno para Coolify. |

### Inteligencia artificial y multimedia

| Variable | Descripción |
| --- | --- |
| `AI_SETTINGS_KEY` | Clave independiente de 64 caracteres hexadecimales para persistir las credenciales de AI Studio; necesaria también para el vínculo externo cifrado. |
| `AI_ALLOWED_GATEWAY_ORIGINS` | Lista separada por comas de orígenes HTTPS autorizados por el operador, sin rutas. |
| `AI_GATEWAY_URL` | URL base HTTPS del gateway de IA. |
| `AI_GATEWAY_KEY` | Credencial del gateway. |
| `AI_MODEL` | Modelo inicial; valor predeterminado `claude`. Debe existir en el gateway elegido. |
| `AI_SYSTEM_PROMPT` | Instrucciones iniciales del asistente. |
| `BOT_FALLBACK_MESSAGE` | Respuesta de respaldo del modo independiente. |
| `AI_MEDIA_ENABLED` | `true` para habilitar interpretación de contenido multimedia por IA; por defecto `false`. |
| `AI_VISION_MODEL` | Modelo de visión opcional, compatible con entrada de imágenes. |
| `AI_TRANSCRIPTION_PROVIDER` | `local` por defecto en Compose; `remote` para un proveedor compatible. |
| `WHISPER_MODEL` | Modelo del servicio speech, `base` por defecto. |
| `AI_TRANSCRIPTION_URL` | URL HTTPS opcional de un transcriptor remoto separado. |
| `AI_TRANSCRIPTION_KEY` | Clave del transcriptor separado; no hereda la credencial del gateway. |
| `AI_TRANSCRIPTION_MODEL` | Modelo de transcripción remoto. |

### Plataforma, suscripciones e integraciones

| Variable | Descripción |
| --- | --- |
| `SAAS_ADMIN_ENABLED` | Activa la administración central y el runtime multi-bot. |
| `LEGACY_WHATSAPP_ENABLED` | Inicia también el motor WhatsApp independiente en la instalación central, si es `true`. |
| `SAAS_PUBLIC_URL` | Origen HTTPS de la instancia central. |
| `SAAS_PUBLIC_SIGNUP` | Habilita solicitudes públicas desde `/plans` en la central. |
| `PLAN_TELEGRAM_TOKEN`, `PLAN_TELEGRAM_CHAT_ID` | Bot y chat privado de Telegram para avisos de solicitudes de ampliación y conexión de WhatsApp. |
| `RUNTIME_TELEGRAM_ALERTS` | Activo por defecto cuando Telegram está configurado; `false` desactiva solo los avisos de conexión de WhatsApp. |
| `SAAS_CONTROL_URL`, `SAAS_BOT_TOKEN` | Inscripción heredada de bots externos; no son necesarios para bots locales nuevos. |
| `BOT_PLAN`, `BOT_SUBSCRIPTION_STATUS` | Plan y estado local del despliegue independiente. |
| `BOT_SUBSCRIPTION_EXPIRES` | Vencimiento local (YYYY-MM-DD). |
| `BOT_MONTHLY_REPLIES`, `BOT_MAX_USERS` | Límites locales opcionales del modo independiente. |
| `ENABLE_COMMERCE` | Habilita catálogo y cotizaciones del CRM heredado. |
| `API_TOKEN` | Activa la API REST de consulta (mínimo 32 caracteres). |
| `WEBHOOK_URL`, `WEBHOOK_SECRET` | Webhook HTTPS opcional y secreto HMAC (mínimo 32 caracteres). |

## Primeros pasos

### Operador de la plataforma central

1. Iniciar sesión con el propietario definido en las variables de entorno.
2. Abrir **Superadministración** y crear una empresa y su bot, asignando plan, vigencia y cupos.
3. En **Cuentas de clientes**, registrar una cuenta administradora asociada al bot.
4. En **AI Studio**, seleccionar gateway, modelo, credencial y prompt maestro; guardar y probar la conexión.
5. El cliente inicia sesión en el mismo dominio y abre su bot desde **Mis bots**. Vincula WhatsApp escaneando el QR desde Dispositivos vinculados del teléfono.
6. Personalizar el prompt, conocimiento y automatizaciones del bot. Probar con el simulador y una conversación autorizada antes de habilitar respuestas automáticas.

No se necesita un dominio o contenedor por cada bot local nuevo. La facturación automática y la creación de infraestructura externa no forman parte de este flujo.

### Cliente y equipo

El propietario del bot configura el asistente y gestiona los usuarios. Los agentes pueden atender conversaciones y editar contactos/tareas; los usuarios de consulta tienen acceso de lectura a los módulos permitidos. La autorización se valida en el servidor, no únicamente en el menú.

## Paneles y rutas

| Ruta | Acceso y propósito |
| --- | --- |
| `/`, `/login` | Inicio de sesión del operador o cliente. |
| `/superadmin` | Empresas, activaciones, renovaciones, suscripciones y pagos manuales. |
| `/companies`, `/managed-bots` | Registro y administración de empresas y bots. |
| `/client-accounts` | Cuentas del portal asociadas a bots. |
| `/runtime-admin`, `/runtime-conversations` | Configuración y consulta de conversaciones de bots locales por el operador. |
| `/ai-studio` | IA central: gateway, modelo, prompt maestro y prueba. |
| `/profitability` | Consumo por modelo, bot y empresa; estimaciones económicas. |
| `/telegram-settings`, `/applications` | Avisos de ampliación y solicitudes de contratación. |
| `/branding-settings`, `/trash` | Identidad visual y restauración de empresas/bots eliminados lógicamente. |
| `/customer-portal`, `/customer-bot` | Mis bots, QR y configuración del cliente. |
| `/customer-inbox` | Bandeja de entrada del bot local. |
| `/customer-workspace` | Panel, CRM, tareas, conocimiento, reglas, simulador, equipo, suscripción y auditoría. |

Las instalaciones independientes conservan rutas como `/my-bot`, `/connections`, `/inbox`, `/crm`, `/team`, `/knowledge-docs`, `/automation`, `/flows`, `/crm-tools`, `/crm-advanced` y `/sales`. Las funciones avanzadas heredadas (importación/exportación, cotizaciones PDF, biblioteca documental y flujos condicionales) no equivalen a módulos multiempresa disponibles en todos los bots locales.

## IA, voz y multimedia

- **IA compartida:** las credenciales y el modelo son centrales; cada bot local combina su prompt con las instrucciones maestras. Las reglas de texto y el modo humano condicionan la respuesta automática. El simulador no envía mensajes a WhatsApp y en el runtime local consume cupo.
- **Continuidad:** se aprovecha contexto reciente y recuperación textual de conocimiento. No se requiere una base vectorial.
- **Notas de voz:** transcripción mediante faster-whisper en el servicio privado o proveedor remoto; Whisper small incorporado en la imagen como respaldo. El código permite audio por separado de la interpretación general de multimedia (la variable `AI_AUDIO_ENABLED` existe en AI Studio, pero Compose no la pasa actualmente al contenedor).
- **Respuestas de voz:** Piper local, con muestras de voces de español (incluida Daniela de Argentina) y portugués de Brasil, velocidad de 0,65x a 1,25x y opción de responder con voz solo a mensajes de audio. Configuración por bot.
- **Multimedia entrante:** imágenes JPEG/PNG/WebP, audio, PDF de texto, DOCX, XLSX, TXT/CSV/JSON y vídeos compatibles. Los límites dependen del formato; hasta 10 MiB por adjunto, PDF de hasta 20 páginas para extracción, primeros 300 s de audio y muestreo de los primeros 60 s de vídeo.
- **Privacidad:** no se procesan archivos de visualización única. El runtime local guarda interpretación/transcripción y estado asociados al bot, no los archivos binarios originales. El historial no recupera necesariamente archivos o mensajes que WhatsApp no entregue.

No hay OCR ni interpretación continua de vídeo. Los modelos de voz se descargan de sus repositorios durante la construcción; revisar sus respectivas licencias y las de las dependencias.

## Planes e integraciones

- Los planes permiten cuotas mensuales de respuestas automáticas y límites de usuarios. Los intentos pueden consumir cupo aunque fallen; las respuestas humanas no equivalen a llamadas de IA.
- El operador puede suspender, activar, renovar y consultar uso. El cálculo de rentabilidad es una estimación a partir de tarifas y costes configurados; las llamadas sin precio conocido no se deben interpretar como coste cero.
- Las solicitudes de ampliación pueden notificarse por Telegram y revisarse desde el panel. No modifican automáticamente el plan ni cobran al cliente.
- El runtime local envía avisos de desconexión inesperada, desvinculación (nuevo QR) y reconexión de Baileys al mismo destino central de Telegram. Evita repetir avisos durante un mismo corte; no informa paradas manuales ni el reinicio normal del emparejamiento. Comprueba la configuración y envía una prueba desde Superadministración → Avisos. Los avisos son de mejor esfuerzo y la deduplicación vive en memoria: no detectan una caída completa del proceso o servidor, y no sustituyen un monitor externo.
- Los pagos se registran manualmente; no hay pasarela de cobro recurrente ni facturación fiscal.

### Integraciones del despliegue independiente

API de solo lectura con autorización `Bearer` mediante `API_TOKEN`: `/api/v1/contacts`, `/api/v1/pipeline`, `/api/v1/products` y `/api/v1/stats`. El webhook firmado con HMAC-SHA256 permite eventos `message.received` y `reply.sent` de metadatos. La entrega es best effort, sin reintentos duraderos. No se presentan como una API pública de administración de todos los bots locales.

Los bots externos preexistentes pueden seguir sincronizando su estado con el control central. Consultar [el documento de despliegue independiente](docs/tenant-deployment.md) para el patrón anterior de aislamiento por recursos. Para inscribir un bot externo, el operador puede ejecutar `node /app/src/enroll-bot.js` dentro de su contenedor y proporcionar por stdin el JSON con URL y token emitidos por la central. Conservar la clave de cifrado y usar una base de datos separada.

## Seguridad y operación

- HTTPS obligatorio para las cookies de sesión y conexiones externas. Las contraseñas de cuentas almacenadas utilizan scrypt; las credenciales de AI Studio y las claves de WhatsApp del runtime local se cifran con AES-256-GCM.
- Mantener `AI_SETTINGS_KEY` y `MASTER_ENCRYPTION_KEY` estables, diferentes y respaldadas fuera de la base de datos. No rotarlas sin un procedimiento de migración de los datos cifrados.
- Utilizar roles, secretos de runtime, permisos mínimos de base de datos y copias de seguridad de PostgreSQL y volúmenes. Definir retención de conversaciones y auditar los accesos.
- Solo conectar cuentas de WhatsApp autorizadas. Respetar las condiciones de WhatsApp, del gateway y el consentimiento de los clientes. Baileys no es la API oficial de WhatsApp Business.
- En Conversaciones, propietarios y agentes pueden adjuntar fotos JPEG/PNG, videos MP4 y documentos de hasta 16 MiB por envío, con descripción opcional de hasta 1000 caracteres. Las notas de voz se graban hasta 2 minutos, se envían inicialmente como audio MP3 mono compatible; puede elegirse una nota de voz Ogg/Opus nativa o un archivo MP3 alternativo si el destinatario no puede descargar el audio. Los audios adjuntos compatibles (MP3, WAV, Ogg, WebM, M4A) admiten los mismos formatos hasta 10 minutos. La conversión elimina metadatos y capítulos, y el servidor intenta verificar la descarga real del audio enviado, comparando los bytes; si no puede confirmarla, avisa sin reenviar automáticamente. Los adjuntos enviados desde el panel y los nuevos recibidos (excepto mensajes efímeros/de visualización única) tienen una copia descargable privada por 30 días, con un máximo de 512 MiB activos por bot. Las imágenes, audios y videos compatibles se muestran o reproducen dentro de la conversación; los PDF y textos tienen vista previa, y los demás documentos se pueden descargar. Al vencer, el archivo deja de estar disponible inmediatamente y un proceso de limpieza elimina los bytes en lotes cada 15 minutos; se conserva la referencia y el texto del historial. No se recuperan retroactivamente los archivos anteriores.
- En WhatsApp e IA → Experiencia de conversación, el propietario puede activar la autorización previa por defecto únicamente si todos los contactos del bot ya autorizaron el seguimiento comercial. La opción está desactivada inicialmente; las bajas individuales y la palabra BAJA prevalecen siempre. No cambia los límites ni la frecuencia de seguimiento.
- No utilizar el servicio para campañas masivas no solicitadas. Limitar acceso a credenciales, QR, logs y datos de clientes.
- Mantener `DATABASE_TLS_MODE=verify-full`. Si se usa una CA privada, cargarla en `DATABASE_CA_BASE64`; `require` cifra pero no verifica la identidad del servidor, por lo que no es adecuado para producción.

### Diagnóstico

| Comprobación | Interpretación |
| --- | --- |
| `GET /health` | El proceso HTTP responde. No comprueba PostgreSQL ni WhatsApp. |
| `GET /ready` | Comprueba PostgreSQL; devuelve 200 o 503. No certifica el estado de todo el runtime. |
| Estado del bot y QR | Estado de la conexión real de WhatsApp; verificar en el panel del bot. |
| AI Studio → Probar | Comprueba la configuración de IA; puede generar consumo. |

Desde el contenedor:

```bash
node -e "fetch('http://127.0.0.1:3000/health').then(async r=>console.log(r.status,await r.text()))"
node -e "fetch('http://127.0.0.1:3000/ready').then(async r=>console.log(r.status,await r.text()))"
```

Si el HTTP funciona dentro del contenedor pero no en el dominio, revisar DNS, asignación al servicio `bot` y proxy HTTPS de Coolify. Si falla `/ready`, revisar hostname, red, permisos y certificados de PostgreSQL. Si falla el QR, verificar estado y logs privados; no borrar credenciales válidas ni el volumen para forzar sincronización.

## Desarrollo y pruebas

```bash
git clone https://github.com/jm181987/knj-bot-cloud.git
cd knj-bot-cloud
npm install
npm test
```

Para arrancar la aplicación fuera de Compose, exportar las variables de runtime requeridas y ejecutar `npm start` (Node.js 22 o superior). Para ejecutar todas las funciones de voz y multimedia se requieren las dependencias y modelos instalados por el Dockerfile.

GitHub Actions ejecuta comprobaciones de sintaxis JavaScript, importación de módulos, pruebas unitarias mediante `node --test` y compilación sintáctica de Python en cada push y pull request. Este pipeline no sustituye las pruebas de vinculación real con WhatsApp, gateway, voz y cargas concurrentes.

### Estructura del repositorio

```text
knj-bot-cloud/
├── src/                         # Aplicación, UI, persistencia, IA y runtime
│   ├── app.js                   # Servidor e inicialización
│   ├── admin.js                 # Rutas y panel web
│   ├── db.js                    # PostgreSQL e inicialización de tablas
│   ├── multibot.js              # Sesiones locales por bot
│   ├── studio.js                # Configuración central de IA
│   ├── tenant-workspace.js      # CRM, tareas y operaciones por bot
│   ├── customer-inbox.js        # Bandeja del cliente
│   ├── profitability.js         # Costes y consumo
│   └── speech.js                # Síntesis local
├── speech/                      # Servicio privado de transcripción
├── test/                        # Pruebas automatizadas
├── docs/                        # Documentación histórica y operativa
├── licenses/                    # Licencia del motor incluido
├── .github/workflows/check.yml  # CI
├── .env.example                 # Variables básicas
├── Dockerfile
├── compose.yaml
└── package.json
```

## Limitaciones

- Capacidad multi-bot configurable por proceso; todavía sin escalado horizontal coordinado. Validar CPU, memoria y latencia antes de aumentar el valor predeterminado de 10.
- No hay cobro recurrente automático, emisión de facturas fiscales ni aprovisionamiento automático de infraestructura externa.
- El CRM avanzado heredado y algunas integraciones no están migrados por completo al espacio multiempresa local.
- La recuperación del historial depende de WhatsApp; no se garantiza la importación retroactiva completa.
- Se requieren pruebas de integración, carga, aislamiento y recuperación antes de una operación crítica.

## Documentación y licencias

- [Configuración Docker Compose](compose.yaml)
- [Guía de capacidad y escalado gradual](docs/runtime-scaling.md)
- [Variables de ejemplo](.env.example)
- [Comprobaciones de CI](.github/workflows/check.yml)
- [Patrón histórico de despliegues independientes](docs/tenant-deployment.md)
- [Roadmap inicial (referencia histórica)](docs/roadmap.md)
- [Licencia MIT del motor incluido](licenses/engine-MIT.txt)

El repositorio no contiene una licencia general explícita para toda la plataforma; la licencia del motor y las licencias de cada dependencia/modelo deben respetarse por separado.

---

**KNJ BOT CLOUD** · Automatización conversacional, inteligencia artificial y atención al cliente.
