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

## Fase 2: escalado horizontal (pendiente de implementación)

Antes de distribuir el runtime entre procesos, deben diseñarse y probarse:

- Propiedad exclusiva de cada socket y recuperación segura tras la pérdida de un trabajador.
- Protección de escrituras de autenticación y envíos frente a un propietario anterior.
- Enrutamiento de mensajes manuales, acciones y estado/QR al trabajador propietario, con control de acceso y deduplicación.
- Coordinación de cupos, tareas de seguimiento y reconexiones sin duplicar mensajes.
- Terminación ordenada, supervisión, métricas y ensayos de reinicio, partición de red y pérdida de PostgreSQL.
- Posibilidad de volver al runtime de un solo proceso durante la transición.

Las funciones independientes y multiempresa existentes deben pasar pruebas de regresión en cada fase. No activar escalado horizontal hasta verificar estos requisitos.
