# Avisos de reuniones por bot

En **Agenda y tareas → Configuración de la agenda**, el propietario puede activar las reservas y configurar los avisos. El bot necesita una sesión de WhatsApp vinculada y activa para enviar mensajes a esos números. No se requieren nuevas variables de entorno.

- En **WhatsApp del propietario** escribe el número con prefijo internacional. El campo vacío desactiva esos avisos.
- En **WhatsApp de profesionales** escribe una línea por persona, por ejemplo `Maiko|+59899123456`. Usa el mismo nombre que en la lista de profesionales. Comprueba los números antes de guardar, ya que se enviarán el nombre y teléfono del cliente.
- Activa **Enviar recordatorios** y elige uno o más horarios. Puedes elegir 24 horas, 1 hora y 15 minutos. Las agendas anteriores mantienen sus opciones de 24 horas y 1 hora.
- Activa la opción de ofrecer WhatsApp en chat web y Telegram si quieres permitir esa copia adicional.

La solicitud, confirmación, reprogramación o cancelación se notifica al propietario y al profesional asignado. Si comparten número se envía un solo mensaje por cita y evento. Cuando cambia el profesional, el anterior recibe el aviso de cancelación al liberarse su horario. El sistema procesa los avisos cada minuto y agrupa los cambios de la misma cita que ocurran antes del siguiente ciclo.

El cliente recibe la respuesta en la conversación de origen. Si reservó por WhatsApp se usa ese chat. En chat web y Telegram, **SÍ** confirma sin autorizar WhatsApp. **CONFIRMAR WHATSAPP** confirma y autoriza avisos al teléfono ingresado para esa cita. **BAJA WHATSAPP** en el chat original retira el permiso para las citas futuras de esa conversación. En una cita creada desde el panel, marca la autorización solo si el cliente la dio. El sistema registra el consentimiento declarado, sin verificar por código la titularidad del número.

Los recordatorios se envían solo para citas confirmadas. Si la confirmación o el cambio ya se comunica dentro de un intervalo, no se repite el recordatorio de ese intervalo. Un fallo previo al envío por desconexión de WhatsApp se vuelve a intentar durante un máximo de diez minutos y antes de la cita. Si el resultado del envío es incierto, se muestra un aviso de error en la agenda para revisión manual.
