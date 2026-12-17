# Capacidad del runtime multi-bot

## Fase 1: capacidad configurable, compatible con la instalación actual

El valor de `MULTIBOT_MAX_SESSIONS` por defecto es 10. Se permite configurar un entero de 1 a 100; los valores inválidos conservan 10. El límite superior corresponde al máximo actual de candidatos que consulta la reconciliación en PostgreSQL, no a una garantía de capacidad de producción.

Cuando se alcanza el límite, los nuevos candidatos permanecen en estado `capacity_wait`. Al liberar una plaza, el siguiente ciclo de reconciliación puede iniciar otro bot. No se cambian las credenciales, el cifrado, las reglas de negocio, la elegibilidad, los cupos de cada cliente ni las tablas de la base de datos.

### Despliegue prudente

1. Ejecutar la CI y comprobar la versión en un entorno de pruebas con una base de datos y sesiones diferentes de producción.
2. Respaldar PostgreSQL y las claves de cifrado; conservar los volúmenes. No copiar una sesión activa a una segunda instancia.
3. Desplegar durante una ventana de mantenimiento manteniendo `MULTIBOT_MAX_SESSIONS=10`. Un redespliegue puede provocar una reconexión temporal de WhatsApp; no requiere volver a vincular deliberadamente los bots.
4. Verificar `/health`, `/ready`, WhatsApp, QR, respuestas de texto y voz, envío humano y persistencia con cuentas de prueba autorizadas.
5. Si se necesita aumentar la capacidad, hacerlo gradualmente y medir CPU, RAM, latencia de base de datos, reconexiones y tiempos de respuesta. Revisar también el consumo del gateway y de la transcripción.
6. Si aumentan los fallos, restaurar el valor de 10 (o el último valor estable) y redesplegar. Una reducción puede dejar bots excedentes esperando; no elimina sus credenciales ni conversaciones. Si fuera necesario, revertir también la versión de la aplicación.

No levantar réplicas concurrentes con las mismas sesiones usando esta configuración.

### Prueba de integración aislada

El workflow `Runtime PostgreSQL integration` crea una base PostgreSQL 16 desechable, habilita TLS verificado y ejecuta `integration/runtime-db.test.js`. Comprueba 12 sockets simulados, persistencia cifrada y reconexión, espera de capacidad, separación de conversaciones y cupos entre dos empresas, deduplicación y recuperación de una plaza. No utiliza cuentas reales, gateway de IA ni secretos de producción. Se ejecuta adicionalmente a las pruebas unitarias. Las pruebas reales con WhatsApp y de carga siguen siendo necesarias.

## Fase 2A: coordinación de propiedad de bots

`src/runtime-leases.js` incorpora una capa PostgreSQL de concesiones temporales de propiedad (*leases*) con identificador de trabajador, vencimiento determinado por el reloj de PostgreSQL y generación monotónica por bot. Una asignación activa impide otra simultánea; al vencer, otro trabajador puede adquirirla. Las renovaciones/liberaciones requieren el mismo trabajador y generación. `withLease` permite transacciones cortas de base de datos sujetas a validación inicial y final, y revierte escrituras si vence la concesión.

El módulo **no se inicializa ni se utiliza por el runtime productivo todavía**. No añade migraciones al arranque actual. Las pruebas inicializan su tabla únicamente en la base PostgreSQL desechable de CI y verifican dos trabajadores concurrentes, retirada de elegibilidad, caducidad, recuperación y rechazo de una generación anterior.

Este mecanismo protege las escrituras que pasen específicamente por `withLease`; no protege de forma automática las escrituras existentes ni garantiza que WhatsApp no acepte un mensaje iniciado antes de un fallo. No permite todavía desplegar réplicas concurrentes con las mismas sesiones.

## Fase 2B: conexión de los trabajadores y enrutamiento (pendiente)

Antes de distribuir el runtime entre procesos, deben diseñarse y probarse:

- Integrar la concesión de propiedad al ciclo de vida del socket y detenerlo al perderla, con recuperación segura tras la pérdida de un trabajador.
- Protección de escrituras de autenticación y envíos frente a un propietario anterior.
- Enrutamiento de mensajes manuales, acciones y estado/QR al trabajador propietario, con control de acceso y deduplicación.
- Coordinación de cupos, tareas de seguimiento y reconexiones sin duplicar mensajes.
- Terminación ordenada, supervisión, métricas y ensayos de reinicio, partición de red y pérdida de PostgreSQL.
- Posibilidad de volver al runtime de un solo proceso durante la transición.

Las funciones independientes y multiempresa existentes deben pasar pruebas de regresión en cada fase. No activar escalado horizontal hasta verificar estos requisitos.

## Cierres repetidos de WhatsApp con código 428

Cada sesión usa un intervalo de keepalive de 20 segundos. El primer cierre 428 conserva las credenciales y permite reconectar en el próximo ciclo de reconciliación. Si el mismo bot vuelve a cerrar con 428 antes de completar cinco minutos conectado, las esperas mínimas son de 15, 30, 60 y 120 segundos. El límite se mantiene en 120 segundos. El ciclo periódico puede añadir hasta unos 10 segundos en condiciones normales.

El contador reside en memoria por bot y proceso. Se reinicia tras cinco minutos de conexión estable, ante otro código de cierre, al retirar la instancia del conjunto deseado o al ejecutar una acción manual de conexión. Un cierre 401 sigue requiriendo vinculación y el reinicio 515 tras el emparejamiento conserva su comportamiento habitual.

En los registros de `Multibot connection closed`, revisar `phase`, `connectedSeconds`, `consecutive428`, `cooldownMs` y `authFailed`. Si los cierres persisten, comparar los tiempos con reinicios del contenedor, cortes de red y posibles procesos simultáneos sobre la misma sesión. El código de cierre por sí solo no identifica la causa.
