# KNJ BOT CLOUD

Fase inicial: una sesión de WhatsApp, gateway IA externo, contenedor único y healthcheck. No exponer públicamente la sesión ni el QR.

Pendiente antes de producción: autenticación, separación multiempresa, persistencia de configuración, historial multiempresa y recuperación de contexto, límites por empresa, gestión de sesiones, panel de control, editor visual, auditoría, facturación, pruebas de carga, integración de API oficial y copias de seguridad.

La comprobación /health indica que el proceso HTTP responde y PostgreSQL está accesible, no que WhatsApp esté conectado.

Panel inicial disponible: login de superadministrador por variables de entorno, métricas e historial de mensajes. Pendiente gestión de usuarios y empresas, configuración visual, sesiones de mensajería y auditoría.
