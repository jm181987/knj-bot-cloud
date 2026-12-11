# KNJ BOT CLOUD

Plataforma de automatización conversacional autohospedada.

## Estado
Base inicial de integración WhatsApp e IA. No es todavía un SaaS multiempresa listo para producción.

## Despliegue
Configurar las variables de `.env.example` en Coolify y utilizar Docker Compose. El servicio escucha en el puerto 3000. El gateway de IA debe ser compatible con Chat Completions. La sesión de WhatsApp se guarda en un volumen persistente. El QR se consulta en los logs privados del servicio cuando el proveedor lo emite.

No publicar los puertos del motor de mensajería. Utilizar únicamente cuentas autorizadas y respetar las condiciones del proveedor de WhatsApp y de IA.
