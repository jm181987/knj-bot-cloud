# Privacidad: los 9 puntos en KNJ BOT CLOUD

Auditoría y corrección del 2027-01-01. Lo declarado en las páginas legales
(`/privacidad`, `/terminos`, `/eliminacion-de-datos` y versiones PT) es lo
que el código hace.

| # | Punto | Estado |
|---|---|---|
| 1 | Política de privacidad | Cumple: ES/PT, responsable Jorge Marquez persona física, enlazada desde panel y baja. |
| 2 | Finalidad de los datos | Cumple: sección Finalidades + onboarding; no venta ni publicidad de terceros. |
| 3 | Decir que se usa IA | Cumple: cada respuesta automática sale etiquetada «Asistente virtual:» y la humana «Asesor humano:» (`src/reply-label.js`), declarado en privacidad y términos. |
| 4 | Proveedores que reciben datos | Corregido: nombrados Meta (WhatsApp/Instagram), Telegram, gateway IA LunaxCore y respaldo, Contabo (servidor/PostgreSQL), fuentes de datos y webhooks que conecta cada empresa. Transcripción/voz locales. |
| 5 | Borrado veraz | Corregido en código: adjuntos binarios vencen a 30 días (runtime y canales); papelera con borrado permanente automático a los 30 días y botón manual «Borrar permanentemente ahora» (`src/retention.js`, `trashPurge`/`trashPurgeExpired` en `src/db.js`, job cada 15 min en `src/app.js`). Backups: texto veraz, copias manuales del operador con objetivo de rotación máximo 90 días. |
| 6 | Datos no abiertos | Cumple + refuerzo: aislamiento por empresa/bot y rol; adjuntos solo con sesión y grant de ese bot, suscripción activa, sin caché pública y con `X-Robots-Tag: noindex`. El acceso del operador de la plataforma queda declarado en privacidad. |
| 7 | Sin reseñas inventadas | Cumple: no hay testimonios en home, onboarding ni panel. |
| 8 | Baja fácil | Corregido: pantalla «Datos y baja» solo titular, con exportación JSON previa y baja autogestionada con confirmación tipeada, también con suscripción vencida. |
| 9 | Aviso de renovación | Cumple por diseño: cobro manual, sin tarjetas ni renovación automática; texto explícito en términos, suscripción y Datos y baja. Al vencimiento sin renovación acordada, el servicio se pausa. |

## Decisiones que quedan para Jorge

- Confirmar que LunaxCore (y respaldo hoy el mismo) y Contabo son los
  proveedores a nombrar públicamente; si cambia el gateway IA, actualizar
  la lista en `src/legal-pages.js`.
- Plazo de papelera: quedó en 30 días (antes la política prometía 12 meses
  sin job que lo cumpliera). Si se quiere otro plazo, cambiar
  `TRASH_RETENTION_DAYS` y los textos juntos.
- Backups: la rotación de copias manuales (objetivo máximo 90 días) es
  operativa, no automática en código; definir dónde viven las copias y
  borrar las viejas.
- La baja autogestionada es por bot (titular de ese bot); una empresa con
  varios bots se da de baja bot a bot o por contacto.
