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
- [Bandeja de entrada y atención humana](#bandeja-de-entrada-y-atención-humana)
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
| Bandeja de entrada | Historial con actualización periódica, respuestas citadas, reacciones, edición, eliminación, reenvío, búsqueda, destacados y mensaje fijado; modo humano/IA. |
| CRM | Directorio adaptable de contactos con búsqueda por nombre, número o etiqueta, filtros por etapa y orden alfabético o reciente; ficha individual con foto de perfil de WhatsApp (cuando esté disponible), chat, etiquetas, notas, actividad y edición según permisos. Seguimiento y tareas. |
| Automatización | Reglas de texto y agrupación configurable de mensajes antes de responder; presencia de escritura. |
| Audio y multimedia | Captura de fotos y videos desde la cámara, adjuntos, grabación de notas de voz, reproducción en el chat, transcripción y voz local. |
| Multiempresa | Empresas, bots, cuentas por bot, roles, portal común y sesiones de WhatsApp separadas por instancia lógica. |
| Suscripciones | Activación, vencimientos, renovaciones, suspensión, cupos mensuales, usuarios y solicitudes de ampliación. |
| Rentabilidad | Consumo de IA por bot y empresa, tarifas de modelos, costes estimados e ingresos configurables. |
| Interfaz | Diseño responsive, menú contextual por mensaje, navegación lateral colapsable, tema claro/oscuro, PWA instalable e identidad visual configurable. |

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

- Servidor con Docker y Coolify, red externa `coolify` y un dominio HTTPS. La cámara y el micrófono del navegador requieren un contexto seguro y permisos del usuario.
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

### Actualizar una instalación existente

1. Respaldar PostgreSQL, los volúmenes y las claves de cifrado antes de actualizar.
2. Redesplegar la rama `main` en Coolify. Las nuevas columnas, tablas e índices se inicializan al arrancar; no es necesario crear manualmente las tablas del chat.
3. Comprobar `/health`, `/ready`, `/version` (el commit debe coincidir con el desplegado), el estado de los bots y los logs de inicialización. Puede ocurrir una reconexión temporal de WhatsApp.
4. Recargar la interfaz (por ejemplo, `Ctrl+F5` en escritorio) o actualizar la PWA instalada si ofrece una actualización.
5. Probar con un contacto autorizado el envío de texto, cita, reacción, archivo, foto y video, además de la búsqueda y las marcas internas. Confirmar la recepción desde el teléfono.

No borrar el volumen ni revincular una sesión válida para aplicar cambios de interfaz.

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
| `AI_DOCUMENT_ENABLED` | Permite análisis documental por bot (`true` por defecto); `false` bloquea la función en la plataforma. En WhatsApp e IA se puede activar por bot; los bots sin ajuste explícito conservan el valor de multimedia. |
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
| `META_APP_ID`, `META_APP_SECRET`, `META_OAUTH_CONFIG_ID`, `META_WEBHOOK_VERIFY_TOKEN`, `META_GRAPH_VERSION` | Instagram Direct (Unified Login): app de Meta, configuración de login con `instagram_basic` + `instagram_manage_messages`, verify token del webhook y versión Graph. Solo en Coolify. Ver `docs/instagram-direct.md`. |
| `SAAS_CONTROL_URL`, `SAAS_BOT_TOKEN` | Inscripción heredada de bots externos; no son necesarios para bots locales nuevos. |
| `BOT_PLAN`, `BOT_SUBSCRIPTION_STATUS` | Plan y estado local del despliegue independiente. |
| `BOT_SUBSCRIPTION_EXPIRES` | Vencimiento local (YYYY-MM-DD). |
| `BOT_MONTHLY_REPLIES`, `BOT_MAX_USERS` | Límites locales opcionales del modo independiente. |
| `ENABLE_COMMERCE` | Habilita catálogo y cotizaciones del CRM heredado. |
| `API_TOKEN` | Activa la API REST histórica de consulta (mínimo 32 caracteres). |
| `SAAS_MANAGEMENT_API_KEYS` | Claves administrativas heredadas de Coolify (JSON de hashes y permisos). Opcional: las claves nuevas se gestionan en el módulo API e Integraciones. |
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

### Duplicar un bot

En **Superadministración → Bots e instancias**, en la ficha de cliente o en la configuración central de una instancia local, abre **Duplicar bot**, escribe el nombre de la copia y confirma. Se crea un bot con nuevo ID y credenciales independientes dentro de la misma empresa, detenido hasta que se inicie.

La duplicación copia prompt y activación de IA, ajustes de voz, memoria, análisis de documentos, experiencia de conversación, conocimiento, reglas (incluida prioridad y estado), borrador y versión publicada del constructor visual, límites, habilitación y vencimiento. Hereda la configuración central compartida. No transfiere QR, claves de WhatsApp, secretos de IA, chats, adjuntos, contactos, tareas, usuarios, cuotas consumidas, costos/ingresos ni historial. No se transfiere consentimiento de seguimiento y se desactiva el consentimiento predeterminado en la copia. Crea las cuentas que necesites y vincula WhatsApp con su propio QR; luego podrás modificar la configuración de forma independiente. La operación es transaccional, auditable y no modifica el bot original. Las instancias externas antiguas no se pueden duplicar desde este panel.

### Constructor visual de flujos

Disponible para el operador central en **Constructor de flujos** (también desde **Bots e instancias**) y para los propietarios autorizados de cada bot local en su propio panel.

1. Selecciona una instancia. El ejemplo inicial es solo un borrador; no se activa automáticamente.
2. Añade nodos de condición, respuesta o continuación con reglas e IA. Arrastra los nodos en el lienzo. Selecciona una salida y después el nodo de destino, o utiliza los selectores del panel lateral.
3. Las condiciones pueden evaluar si el texto contiene, coincide exactamente o comienza con una frase (sin distinguir mayúsculas), o comprobar la etapa comercial del contacto.
4. Usa **Probar ruta** con un mensaje y etapa de ejemplo: muestra los nodos recorridos y la respuesta, sin enviar WhatsApp, consultar el gateway ni consumir cuota.
5. Guarda el borrador tantas veces como quieras. Solo **Publicar** sustituye la versión activa; **Pausar** desactiva la versión publicada sin borrar el borrador. Los cambios se aplican sin reiniciar la instancia.
   
El flujo publicado se ejecuta antes de las reglas y la IA para mensajes de texto entrantes (si se agrupan mensajes, usa el texto combinado); un nodo de respuesta termina el recorrido, mientras que un nodo **Reglas e IA** continúa con el comportamiento habitual. Respeta la habilitación de respuestas automáticas, atención manual, suscripción y cuota. Cada bot conserva sus flujos en PostgreSQL; las publicaciones y pausas quedan auditadas. Se rechazan versiones obsoletas, ciclos, rutas incompletas y nodos inaccesibles al publicar. Máximo 30 nodos y 12 KB por grafo. No se necesitan nuevas variables de entorno. 

Esta primera versión procesa cada mensaje de forma independiente: no mantiene un cursor conversacional de varios turnos, no ejecuta webhooks ni modifica etapas automáticamente. Los audios y documentos conservan su motor de análisis existente. La API de gestión REST mantiene sus endpoints actuales; la edición de flujos se realiza en el panel web.

#### Diseñar y mejorar flujos con IA

Abre **Diseñar con IA** en el constructor visual. Describe la automatización en lenguaje natural y elige **Crear un flujo nuevo** o **Mejorar el borrador actual**. Opcionalmente, utiliza hasta 20000 caracteres del prompt y hasta 4000 de la base de conocimiento de ese bot como referencia; no se consultan conversaciones, contactos ni credenciales. Utiliza el proveedor central configurado en AI Studio, sin variables nuevas.

El asistente devuelve un grafo con conexiones y posiciones calculadas; el servidor valida todos los nodos y conexiones. La propuesta **no modifica el borrador guardado ni la publicación**. Puedes revisar todas las respuestas y conexiones, aplicar al editor, editar manualmente, probar, descartar o restaurar el flujo anterior. Solo se guarda o publica mediante las acciones explícitas del editor. La propuesta conserva los tipos de nodo y límites del motor actual; revisa cualquier texto comercial antes de publicarlo.

La generación usa tokens del proveedor y registra su consumo como `flow_design` en costos de IA del bot, sin descontar la cuota mensual de respuestas WhatsApp. Se limita a cinco solicitudes por bot en cinco minutos y dos generaciones simultáneas por proceso. Los propietarios autorizados de bots con suscripción activa pueden usarla, y el operador central también puede preparar bots antes de vincular WhatsApp.

### Canales de comunicación: Telegram, Instagram y chat web

En **Canales de comunicación**, selecciona un bot local. Cada tarjeta incluye el botón **Cómo conectar**, que abre una guía paso a paso con requisitos, instrucciones y un acceso directo a la configuración correspondiente. WhatsApp conserva su conexión y bandeja actual; la nueva **Bandeja multicanal** muestra Telegram, Instagram y chat web, permite filtrar por canal, responder como agente, activar/pausar la atención automática por contacto y ajustar su etapa comercial. Los chats no se combinan entre canales ni entre empresas.

- **Chat web:** pulsa **Activar chat web** y copia el enlace HTTPS público `/chat-web/<clave>`. El sitio abre un chat directo para el visitante y no requiere iniciar sesión. Cada navegador conserva su sesión privada mediante una cookie HttpOnly; no se comparten conversaciones. Los mensajes y las respuestas humanas/automáticas aparecen mediante actualización periódica.
- **Telegram:** crea un bot dedicado con [BotFather](https://t.me/BotFather). En Coolify configura `CHANNEL_PUBLIC_BASE_URL=https://tu-dominio-publico` (también se acepta `SAAS_PUBLIC_URL` como alternativa). Debe ser un dominio HTTPS con certificado válido, sin ruta ni puerto personalizado. Conserva el `MASTER_ENCRYPTION_KEY` actual. En **Canales de comunicación → Telegram**, introduce el token de BotFather. El sistema verifica la identidad con `getMe`, cifra el token, registra un webhook autenticado automáticamente y muestra el nombre del bot. Abre su enlace `t.me` para enviar un mensaje privado. No se sustituye un webhook que pertenezca a otra aplicación.
- **Instagram:** cuenta profesional con «Permitir acceso a mensajes» activado. Con las variables `META_*` cargadas, en **Canales de comunicación → Instagram** el propietario autoriza la cuenta en Meta (Unified Login, sin compartir contraseña); el token se cifra por bot y se suscribe el webhook firmado. Solo se responde dentro de las 24 horas posteriores al mensaje del cliente, sin mensajes en frío; responder desde la app de Instagram pausa la IA de ese hilo. Detalle y trámites de App Review en `docs/instagram-direct.md`.
- Estos canales funcionan aunque WhatsApp esté detenido. Utilizan el prompt, el conocimiento, las reglas y el flujo visual publicados del mismo bot; las respuestas automáticas consumen la misma cuota mensual y registran el costo de IA por canal. Se aplican controles de suscripción, deduplicación y límites de entrada. El operador puede pausar el canal desde el panel; los mensajes durante la pausa no se incorporan. La conexión Telegram permanece registrada para facilitar su reactivación; reconecta con el mismo bot de Telegram.
- Los propietarios autorizados configuran canales, los agentes pueden atender conversaciones y los usuarios Consulta solo pueden leer. Las credenciales de Telegram e Instagram, claves públicas del chat y conversaciones **no se copian** al duplicar bots.
- Alcance inicial: conversaciones de texto, chats privados de Telegram, Direct de Instagram y chat web mediante enlace directo o widget. No incluye archivos/voz (en Instagram quedan visibles para atención humana), grupos de Telegram, unificación de identidades del CRM de WhatsApp o gestión de canales desde la API REST. La bandeja incluye acceso a la bandeja WhatsApp existente en lugar de mezclar su historial.

### Instalar el widget en un sitio externo

1. Usa el dominio HTTPS público del panel en `CHANNEL_PUBLIC_BASE_URL` o `SAAS_PUBLIC_URL`. En **Canales de comunicación → Chat web**, activa el chat y abre **Personalizar e instalar widget**.
2. Marca **Mostrar en sitios autorizados** y registra hasta diez dominios HTTPS exactos, sin rutas ni comodines. Incluye por separado `ejemplo.com` y `www.ejemplo.com` si usas ambos. Elige una paleta o ajusta el color de cabecera, botones, fondo y burbujas mediante selector o código hexadecimal. La vista previa muestra también la tipografía, tamaño de texto, esquinas, posición, ancho, estilo y tamaño del botón flotante. Personaliza el nombre, subtítulo, bienvenida, texto del campo y logo opcional (PNG, JPEG o WebP de hasta 4 MB, reducido en el navegador a 64 × 64).
3. Guarda y copia el script generado. Pégalo una vez antes de `</body>` en la plantilla del sitio. Si usas CSP, permite el origen del panel en `script-src` y `frame-src`. Comprueba que el proxy no añada una prohibición global de iframes a `/chat-widget/`. El enlace directo y la administración conservan sus restricciones.
4. Prueba desde el sitio publicado y revisa **Bandeja multicanal → Chat web**. El código no cambia al editar el diseño. Recarga la página para ver los cambios.

El widget empieza desactivado. Desmarcarlo y guardar mantiene disponible el enlace directo. Pausar Chat web detiene ambas modalidades. El script usa una clave pública distinta de la del enlace directo. Cada sitio y navegador tiene una conversación independiente dentro de la misma bandeja, con la misma IA, cuota y atención manual. El iframe conserva el identificador local durante 30 días desde la última apertura. Si el navegador bloquea el almacenamiento del iframe, la sesión solo dura mientras siga cargado. La lista de dominios restringe la inserción en navegadores, no autentica a los visitantes.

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
| `/channels?bot=ID`, `/channel-inbox?bot=ID` | Configuración y bandeja de Telegram/Instagram/chat web por bot. |
| `/chat-web/:clave`, `/channels/telegram/:clave` | Chat público con sesión privada y webhook autenticado de Telegram. |
| `/channels/instagram/callback`, `/channels/instagram/webhook` | Callback OAuth y webhook firmado de Instagram Direct (Unified Login). |
| `/visual-flows?bot=ID` | Constructor visual, borrador, publicación, pausa y simulación sin envío. Operador o propietario autorizado del bot local. |
| `/ai-studio` | IA central: gateway, modelo, prompt maestro y prueba. |
| `/profitability` | Consumo por modelo, bot y empresa; estimaciones económicas. |
| `/telegram-settings`, `/applications` | Avisos de ampliación y solicitudes de contratación. |
| `/branding-settings`, `/trash` | Identidad visual y restauración de empresas/bots eliminados lógicamente. |
| `/customer-portal`, `/customer-bot` | Mis bots, QR y configuración del cliente. |
| `/customer-inbox` | Bandeja de entrada del bot local, acciones de mensajes, búsqueda y organización del historial. |
| `/customer-attachment` | Descarga y vista previa autorizada de adjuntos del bot local. |
| `/customer-workspace` | Panel general con actividad y tareas; directorio CRM; agenda con buscador y filtros; editor de conocimientos con contador; reglas de automatización, simulador con vista de conversación, gestión de equipo, consumo del plan e historial de auditoría filtrable. |

Las instalaciones independientes conservan rutas como `/my-bot`, `/connections`, `/inbox`, `/crm`, `/team`, `/knowledge-docs`, `/automation`, `/flows`, `/crm-tools`, `/crm-advanced` y `/sales`. Las funciones avanzadas heredadas (importación/exportación, cotizaciones PDF, biblioteca documental y flujos condicionales) no equivalen a módulos multiempresa disponibles en todos los bots locales.

## Bandeja de entrada y atención humana

Las funciones de esta sección corresponden a la bandeja de los bots locales de la plataforma central (`/customer-inbox`). Los administradores y agentes autorizados pueden responder, adjuntar archivos y ejecutar acciones de WhatsApp cuando el bot está conectado y habilitado. El rol Consulta conserva el acceso de lectura; la vista de superadministración es de supervisión.

### Mensajería y organización

| Función | Comportamiento y alcance |
| --- | --- |
| Estado de envío | Indicadores de pendiente, enviado, entregado, leído o reproducido cuando WhatsApp comunica el estado; no se inventan confirmaciones faltantes. |
| Responder y citar | Seleccionar un mensaje, previsualizar la cita, responder con texto o multimedia y cancelar la selección. Se muestran las referencias de respuestas recibidas y se puede saltar al original si está cargado. Las citas multimedia dependen de la disponibilidad del mensaje original. |
| Reacciones | Acceso a seis emojis rápidos desde el menú contextual, cambio o eliminación de la reacción propia y sincronización de las reacciones recibidas. |
| Editar | Texto propio enviado en los últimos 15 minutos, con hora de envío verificada. La edición recibida actualiza la burbuja original. |
| Eliminar para todos | Mensajes propios enviados en las últimas 48 horas con hora verificada. Se envía una solicitud de revocación a WhatsApp; las revocaciones recibidas retiran el contenido, adjuntos y marcas locales del historial visible. |
| Reenviar | Texto y multimedia disponible a otra conversación existente del mismo bot. No se reenvían mensajes revocados, efímeros o de visualización única; el contenido protegido o caducado puede no estar disponible. |
| Buscar mensajes | Búsqueda literal sin distinción de mayúsculas/minúsculas en texto y nombres de adjuntos del historial guardado de un contacto (hasta 160 caracteres; páginas de 50 resultados). Resalta las coincidencias cargadas y muestra una vista previa de las más antiguas. |
| Destacados | Destacar, quitar destacado y consultar desde la cabecera del chat. Las marcas persistentes se comparten entre los agentes del mismo bot, limitadas a la conversación. |
| Mensaje fijado | Una fijación por conversación, visible en la cabecera; puede reemplazarse o quitarse. Pulsar el mensaje salta a la burbuja si está cargada o permite ampliar su vista previa. |
| Acceso a acciones | Menú contextual compacto por mensaje, adaptable a escritorio y móvil. Las acciones disponibles dependen del contenido, los permisos y el estado del bot. |

La vista habitual carga los últimos 200 mensajes de la conversación. Buscar y consultar destacados recupera coincidencias anteriores del historial local, pero no descarga mensajes nuevos desde WhatsApp ni reconstruye automáticamente todo el contexto antiguo.

**Destacados y fijados son funciones internas de KNJ**, guardadas en PostgreSQL y compartidas por el equipo. No modifican las estrellas o fijaciones del teléfono. Se pueden consultar sin una conexión activa de WhatsApp; los propietarios y agentes pueden administrar estas marcas locales aun sin conexión a WhatsApp. El rol Consulta no puede cambiarlas.

### Adjuntos, cámara y notas de voz

En el área de escritura se encuentran el clip de adjuntos, la cámara y el micrófono. También se pueden arrastrar y soltar archivos. El archivo seleccionado se revisa en una vista previa y puede quitarse antes de pulsar **Enviar**. El borrador de texto se conserva al grabar o capturar contenido.

| Entrada | Límites y formatos |
| --- | --- |
| Foto | Cámara del navegador, selección de cámara delantera/trasera y captura JPEG; también se pueden adjuntar imágenes JPEG/PNG. |
| Video | Grabación directa de hasta 60 s con micrófono y vista previa; opción de usar la cámara nativa del dispositivo según el navegador. Los videos capturados y los formatos WebM, MOV y 3GP compatibles se convierten con FFmpeg a MP4 (H.264/AAC si hay audio), con hasta 120 s de duración para la conversión. |
| Archivo o multimedia | Hasta 16 MiB por envío y descripción opcional de hasta 1000 caracteres, cuando el tipo de archivo admite descripción. |
| Nota de voz | Grabación de hasta 2 minutos y 8 MiB. Escuchar antes del envío; MP3 mono compatible, Ogg/Opus PTT nativo o archivo MP3 alternativo. |
| Audio adjunto | MP3, WAV, Ogg, WebM y M4A compatibles, hasta 16 MiB y 10 minutos de conversión. El texto del borrador no se envía como descripción de audio. |

El acceso a la cámara/micrófono requiere HTTPS y permisos explícitos. El navegador no envía las capturas automáticamente: la cámara se cierra antes de adjuntar la foto o video y las pistas se detienen al cancelar, salir del chat, detectar que el bot deja de estar disponible o finalizar la captura. Si la captura en directo no está disponible, se ofrece la cámara/selector nativo del dispositivo. La compatibilidad concreta depende del navegador, sistema operativo, permisos y hardware.

El visor de imágenes permite ampliar las fotos, los audios tienen controles de velocidad (1x, 1.5x, 2x) y los videos compatibles se reproducen en el chat. Los PDF/textos disponibles cuentan con vista previa y los demás archivos se pueden descargar.

### Historial y retención de multimedia

- Los adjuntos enviados desde el panel y los nuevos recibidos que pueden archivarse tienen una copia privada en PostgreSQL por hasta **30 días**, con un máximo de **512 MiB activos por bot**.
- Esta retención es independiente de los límites de análisis de IA. No se archivan los binarios de mensajes efímeros o de visualización única.
- Al vencer, el adjunto deja de estar disponible y la limpieza elimina los bytes en lotes cada 15 minutos; se conserva la referencia y el texto del historial. Alcanzar el cupo puede impedir conservar una copia.
- Los adjuntos se sirven mediante rutas autenticadas con verificación de bot, contacto y mensaje. La vista central de supervisión muestra referencias, no habilita la descarga de archivos de clientes desde ese panel.
- El servidor intenta verificar la descarga del audio enviado comparando los bytes; si no logra confirmarla, informa al operador sin reenviar automáticamente. Las capacidades de WhatsApp dependen de la sesión y los eventos de Baileys.

## IA, voz y multimedia

- **IA compartida:** las credenciales y el modelo son centrales; cada bot local combina su prompt con las instrucciones maestras. Las reglas de texto y el modo humano condicionan la respuesta automática. El simulador no envía mensajes a WhatsApp y en el runtime local consume cupo.
- **Continuidad:** se aprovecha contexto reciente y recuperación textual de conocimiento. No se requiere una base vectorial.
- **Notas de voz:** transcripción mediante faster-whisper en el servicio privado o proveedor remoto; Whisper small incorporado en la imagen como respaldo. El código permite audio por separado de la interpretación general de multimedia (la variable `AI_AUDIO_ENABLED` existe en AI Studio, pero Compose no la pasa actualmente al contenedor).
- **Respuestas de voz:** Piper local, con muestras de voces de español (incluida Daniela de Argentina) y portugués de Brasil, velocidad de 0,65x a 1,25x y opción de responder con voz solo a mensajes de audio. Configuración por bot.
- **Multimedia entrante:** imágenes JPEG/PNG/WebP, audio y vídeos compatibles; hasta 10 MiB por adjunto, primeros 300 s de audio y primeros 60 s de vídeo.
- **Análisis documental:** activa «Analizar documentos recibidos con IA» en WhatsApp e IA → Experiencia de conversación. Lee PDF (primeras 20 páginas; OCR de hasta 4 páginas con poco texto, español/portugués/inglés), DOCX, XLSX, PPTX, TXT, CSV, JSON y Markdown de hasta 10 MiB. Excel lee valores guardados (hasta 10 hojas, 200 filas y 30 celdas por fila), PowerPoint hasta 20 diapositivas; no recalcula fórmulas ni interpreta imágenes incrustadas de Office. Se conservan hasta 24.000 caracteres extraídos por documento durante 30 días para preguntas posteriores del mismo contacto y bot; se recuperan extractos de hasta 3 documentos con contexto total acotado. No se conserva extracción nueva de documentos efímeros ni se procesan los de visualización única. La revocación elimina el contexto documental. La IA recibe texto seleccionado, no el archivo completo; cada respuesta automática consume cuota y puede indicar límites de lectura.
- **Privacidad:** no se procesan archivos de visualización única. La interpretación/transcripción y el estado se asocian al bot; las copias de adjuntos ordinarios se conservan según la [retención de multimedia](#historial-y-retención-de-multimedia). El historial no recupera necesariamente archivos o mensajes que WhatsApp no entregue.

No hay OCR ni interpretación continua de vídeo. Los modelos de voz se descargan de sus repositorios durante la construcción; revisar sus respectivas licencias y las de las dependencias.

## Planes e integraciones

- Los planes permiten cuotas mensuales de respuestas automáticas y límites de usuarios. Los intentos pueden consumir cupo aunque fallen; las respuestas humanas no equivalen a llamadas de IA.
- El operador puede suspender, activar, renovar y consultar uso. El cálculo de rentabilidad es una estimación a partir de tarifas y costes configurados; las llamadas sin precio conocido no se deben interpretar como coste cero.
- Las solicitudes de ampliación pueden notificarse por Telegram y revisarse desde el panel. No modifican automáticamente el plan ni cobran al cliente.
- El runtime local envía avisos de desconexión inesperada, desvinculación (nuevo QR) y reconexión de Baileys al mismo destino central de Telegram. Evita repetir avisos durante un mismo corte; no informa paradas manuales ni el reinicio normal del emparejamiento. Comprueba la configuración y envía una prueba desde Superadministración → Avisos. Los avisos son de mejor esfuerzo y la deduplicación vive en memoria: no detectan una caída completa del proceso o servidor, y no sustituyen un monitor externo.
- Los pagos se registran manualmente; no hay pasarela de cobro recurrente ni facturación fiscal.

### API REST administrativa de la plataforma central

Gestiona empresas, bots, planes/límites, ajustes de IA, cuentas de clientes e instancias de WhatsApp mediante `GET`, `POST` y `PATCH` en `/api/v1/admin`. Incluye estado, inicio/detención/reinicio/revinculación y QR actual (JSON o PNG). Usa claves dedicadas con ámbitos y permisos independientes, auditoría y HTTPS. Sin claves válidas no se permite acceso. No devuelve tokens internos ni credenciales de WhatsApp.

Desde **Superadministración → Configuración central → API e Integraciones** (`/management-api`), el propietario central puede crear, editar, rotar y revocar claves sin redeploy, consultar endpoints, copiar cURL, descargar OpenAPI, probar solicitudes reales con un token y revisar actividad. Las claves se guardan con SHA-256; el token original se muestra una única vez. Las claves antiguas de Coolify se pueden revocar desde este panel.

Consulta la [guía de activación, permisos y ejemplos](docs/management-api.md) y el [contrato OpenAPI](src/management-openapi.json). La API histórica de lectura no cambia.

### Integraciones del despliegue independiente

API de solo lectura con autorización `Bearer` mediante `API_TOKEN`: `/api/v1/contacts`, `/api/v1/pipeline`, `/api/v1/products` y `/api/v1/stats`. El webhook firmado con HMAC-SHA256 permite eventos `message.received` y `reply.sent` de metadatos. La entrega es best effort, sin reintentos duraderos. No se presentan como una API pública de administración de todos los bots locales.

Los bots externos preexistentes pueden seguir sincronizando su estado con el control central. Consultar [el documento de despliegue independiente](docs/tenant-deployment.md) para el patrón anterior de aislamiento por recursos. Para inscribir un bot externo, el operador puede ejecutar `node /app/src/enroll-bot.js` dentro de su contenedor y proporcionar por stdin el JSON con URL y token emitidos por la central. Conservar la clave de cifrado y usar una base de datos separada.

## Seguridad y operación

- HTTPS obligatorio para las cookies de sesión y conexiones externas. Las contraseñas de cuentas almacenadas utilizan scrypt; las credenciales de AI Studio y las claves de WhatsApp del runtime local se cifran con AES-256-GCM.
- Mantener `AI_SETTINGS_KEY` y `MASTER_ENCRYPTION_KEY` estables, diferentes y respaldadas fuera de la base de datos. No rotarlas sin un procedimiento de migración de los datos cifrados.
- Backup y restore probado de la base y de las sesiones cifradas: ver [docs/backup-restore.md](docs/backup-restore.md) (`scripts/backup.mjs`: `backup`, `restore`, `export-secrets`, `import-secrets`, `verify-secrets`). Las sesiones de WhatsApp viven cifradas en PostgreSQL (`knj_runtime_secrets`): dump sin `MASTER_ENCRYPTION_KEY` no restaura sesiones.
- Utilizar roles, secretos de runtime, permisos mínimos de base de datos y copias de seguridad de PostgreSQL y volúmenes. Definir retención de conversaciones y auditar los accesos.
- Solo conectar cuentas de WhatsApp autorizadas. Respetar las condiciones de WhatsApp, del gateway y el consentimiento de los clientes. Baileys no es la API oficial de WhatsApp Business.
- Los archivos de conversaciones se almacenan temporalmente y su acceso está restringido al bot y contacto autorizados. Revisar la [retención de multimedia](#historial-y-retención-de-multimedia) y respaldar PostgreSQL conforme a la política de protección de datos de la empresa.
- En WhatsApp e IA → Experiencia de conversación, el propietario puede activar la autorización previa por defecto únicamente si todos los contactos del bot ya autorizaron el seguimiento comercial. La opción está desactivada inicialmente; las bajas individuales y la palabra BAJA prevalecen siempre. No cambia los límites ni la frecuencia de seguimiento.
- No utilizar el servicio para campañas masivas no solicitadas. Limitar acceso a credenciales, QR, logs y datos de clientes.
- Mantener `DATABASE_TLS_MODE=verify-full`. Si se usa una CA privada, cargarla en `DATABASE_CA_BASE64`; `require` cifra pero no verifica la identidad del servidor, por lo que no es adecuado para producción.

### Diagnóstico

| Comprobación | Interpretación |
| --- | --- |
| `GET /health` | El proceso HTTP responde. No comprueba PostgreSQL ni WhatsApp. |
| `GET /ready` | Comprueba PostgreSQL; devuelve 200 o 503. No certifica el estado de todo el runtime. |
| `GET /version` | Commit desplegado (`commit`/`commitShort`), leído de `SOURCE_COMMIT` (variable predefinida de Coolify, mapeada en `compose.yaml` como build arg y variable de runtime; también acepta `GIT_COMMIT`/`GIT_SHA`). Si no hay un SHA válido responde `unknown`: no se inventa. No expone secretos. Si tras desplegar muestra `unknown`, en Coolify hay que asegurarse de que la variable predefinida `SOURCE_COMMIT` esté disponible para el recurso (en algunos casos hay que agregarla en Environment Variables con valor `$SOURCE_COMMIT` o activar «Include Source Commit in Build») y redesplegar. |
| Estado del bot y QR | Estado de la conexión real de WhatsApp; verificar en el panel del bot. |
| AI Studio → Probar | Comprueba la configuración de IA; puede generar consumo. |
| Conversaciones → Cámara | Comprueba permisos del navegador, uso de HTTPS y cámara/micrófono disponibles. La opción de cámara del dispositivo permite intentar una captura alternativa. |
| Adjuntos y video | Si el envío falla, comprobar el límite de 16 MiB, duración y logs privados de conversión FFmpeg; si el envío no se confirmó, revisar WhatsApp antes de reintentar. |

Desde el contenedor:

```bash
node -e "fetch('http://127.0.0.1:3000/health').then(async r=>console.log(r.status,await r.text()))"
node -e "fetch('http://127.0.0.1:3000/ready').then(async r=>console.log(r.status,await r.text()))"
node -e "fetch('http://127.0.0.1:3000/version').then(async r=>console.log(r.status,await r.text()))"
```

Si el HTTP funciona dentro del contenedor pero no en el dominio, revisar DNS, asignación al servicio `bot` y proxy HTTPS de Coolify. Si falla `/ready`, revisar hostname, red, permisos y certificados de PostgreSQL. Si falla el QR, verificar estado y logs privados; no borrar credenciales válidas ni el volumen para forzar sincronización.

## Desarrollo y pruebas

```bash
git clone https://github.com/jm181987/knj-bot-cloud.git
cd knj-bot-cloud
npm ci
npm test
```

Para arrancar la aplicación fuera de Compose, exportar las variables de runtime requeridas y ejecutar `npm start` (Node.js 22 o superior). Para ejecutar todas las funciones de voz y multimedia se requieren las dependencias y modelos instalados por el Dockerfile.

GitHub Actions ejecuta comprobaciones de sintaxis JavaScript, importación de módulos, pruebas unitarias mediante `node --test` y compilación sintáctica de Python en cada push y pull request. El workflow [Runtime PostgreSQL integration](.github/workflows/runtime-integration.yml) usa PostgreSQL 16 desechable con TLS verificado y sockets simulados para probar persistencia, aislamiento y reglas del runtime. No utilizar una base de datos de producción para estas pruebas.

Las pruebas de la bandeja cubren citas, reacciones, edición, revocación, reenvío, búsqueda, destacados, fijados, permisos, adjuntos y el ciclo de captura de cámara simulado. Si FFmpeg y sus códecs están disponibles, también se comprueban conversiones reales de audio y video. El Dockerfile instala FFmpeg/FFprobe y las dependencias de voz.

Para una actualización de la bandeja, con Node.js y FFmpeg instalados:

```bash
node --test test/customer-inbox.test.js test/message-menu.test.js test/wa-quotes.test.js test/wa-reactions.test.js test/wa-edits.test.js test/wa-revocations.test.js test/wa-forward.test.js test/chat-search.test.js test/message-marks.test.js test/chat-attachments.test.js test/camera-capture.test.js
```

Estos pipelines no sustituyen las pruebas de vinculación real con WhatsApp, recepción en el teléfono, cámara/micrófono físicos, gateway, voz y cargas concurrentes en el entorno de despliegue.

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
│   ├── customer-inbox.js        # Bandeja del cliente, menú y compositor
│   ├── customer-inbox-ui.js     # Interacción del chat, cámara, búsqueda y acciones
│   ├── chat-attachments.js      # Adjuntos, conversión de audio y video
│   ├── chat-search.js           # Búsqueda de historial por bot y contacto
│   ├── message-marks.js         # Destacados y mensaje fijado de equipo
│   ├── wa-*.js                  # Citas, reacciones, edición, revocación y reenvío
│   ├── profitability.js         # Costes y consumo
│   └── speech.js                # Síntesis local
├── speech/                      # Servicio privado de transcripción
├── test/                        # Pruebas automatizadas
├── integration/                 # Integración PostgreSQL desechable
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
- La recuperación del historial depende de WhatsApp; no se garantiza la importación retroactiva completa ni el acceso a adjuntos caducados o protegidos.
- Las acciones de protocolo (reacciones, respuestas citadas, edición, revocación y reenvío) dependen de la sesión, la disponibilidad del mensaje y las restricciones de WhatsApp; la prueba local no certifica el éxito en el teléfono.
- La captura de cámara/micrófono y reproducción de archivos dependen del navegador y del hardware. Las marcas de destacados/fijados no se sincronizan con WhatsApp.
- Se requieren pruebas de integración, carga, aislamiento y recuperación antes de una operación crítica.

## Documentación y licencias

- [Configuración Docker Compose](compose.yaml)
- [Guía de capacidad y escalado gradual](docs/runtime-scaling.md)
- [Variables de ejemplo](.env.example)
- [Comprobaciones de CI](.github/workflows/check.yml)
- [Pruebas de integración PostgreSQL](.github/workflows/runtime-integration.yml)
- [Patrón histórico de despliegues independientes](docs/tenant-deployment.md)
- [Roadmap inicial (referencia histórica)](docs/roadmap.md)
- [Licencia MIT del motor incluido](licenses/engine-MIT.txt)

El repositorio no contiene una licencia general explícita para toda la plataforma; la licencia del motor y las licencias de cada dependencia/modelo deben respetarse por separado.

---

**KNJ BOT CLOUD** · Automatización conversacional, inteligencia artificial y atención al cliente.
