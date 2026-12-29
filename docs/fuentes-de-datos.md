# Fuentes de datos por empresa

El superadministrador puede vincular **una o varias conexiones de solo lectura**
(PostgreSQL/Supabase, MySQL o API REST del sitio web de cada empresa) en
**Configuración central → Fuentes de datos** y asignarlas a sus bots. Las
empresas no ven esta sección ni pueden acceder por URL directa. Cuando un cliente pregunta
por un producto, precio o stock, la IA consulta la fuente en vivo y
responde con datos reales. Si la fuente no responde o no encuentra el
producto, la IA **no inventa**: dice que lo verifica con el equipo y el
admin recibe una alerta por Telegram (con anti-spam).

- Un bot solo usa conexiones de **su propia empresa**, asignadas y activas.
- Las credenciales se guardan **cifradas** y nunca se muestran en el panel.
- KNJ solo hace `SELECT` con límite de filas y timeout de 5 segundos.
- **Del lado KNJ no hay SQL manual**: las tablas se crean solas al desplegar.
- El único SQL manual es en la **base del cliente**, para crear su usuario
  de solo lectura (abajo). Lo corre el cliente o quien administre su base,
  una sola vez, antes de cargar la conexión en el panel.

## Paso 1 · Conexión

### PostgreSQL / Supabase

Crear un usuario que solo pueda leer la vista de productos. En la base
**del cliente** (manual, una vez):

```sql
-- Vista recomendada: expone solo lo que la IA necesita ver.
CREATE OR REPLACE VIEW public.knj_productos AS
SELECT
  p.nombre        AS producto,
  p.sku           AS sku,
  p.precio        AS precio,
  p.stock         AS stock,
  'UYU'           AS moneda,
  'https://tienda.ejemplo.com/producto/' || p.sku AS url,
  p.imagen_url    AS imagen
FROM public.productos p
WHERE p.activo;

CREATE USER knj_lectura WITH PASSWORD 'una-clave-larga-y-unica';
GRANT CONNECT ON DATABASE nombre_de_la_base TO knj_lectura;
GRANT USAGE ON SCHEMA public TO knj_lectura;
GRANT SELECT ON public.knj_productos TO knj_lectura;
```

En Supabase: usar el host/pooler que indica el proyecto, puerto 5432
(o 6543 en modo transaction) y SSL «Requerido» o «Verificar certificado».
La base debe ser alcanzable desde el servidor de KNJ: si está en una red
privada, hace falta exponerla con TLS y permitir la IP de KNJ, o usar la
API REST del sitio.

### MySQL

En la base **del cliente** (manual, una vez):

```sql
CREATE OR REPLACE VIEW knj_productos AS
SELECT nombre AS producto, sku, precio, stock,
       'UYU' AS moneda, url, imagen_url AS imagen
FROM productos
WHERE activo = 1;

CREATE USER 'knj_lectura'@'%' IDENTIFIED BY 'una-clave-larga-y-unica';
GRANT SELECT ON nombre_de_la_base.knj_productos TO 'knj_lectura'@'%';
FLUSH PRIVILEGES;
```

### API REST del sitio web

KNJ hace `GET {URL base}{ruta}` reemplazando `{q}` por el texto buscado
(ej. `/productos?q={q}`). La respuesta debe ser JSON con una lista de
productos, directamente o bajo una ruta (ej. `data`):

```json
{
  "data": [
    {"producto": "Remera básica", "sku": "REM-001", "precio": 499,
     "stock": 12, "moneda": "UYU",
     "url": "https://tienda.ejemplo.com/rem-001",
     "imagen": "https://tienda.ejemplo.com/rem-001.jpg"}
  ]
}
```

Autenticación opcional: `Authorization: Bearer <token>` o un header con
clave (ej. `X-Api-Key`). Por seguridad, los destinos en red privada o
metadata cloud están bloqueados; solo el admin global puede habilitar
red interna para una conexión puntual (sitio en la misma red que KNJ).

#### Conectar Zarko en un paso

Arriba de todo en **Fuentes de datos** está la tarjeta **Conectar
Zarko**: un único campo, «Pegá la clave de Zarko», y el botón
**Conectar Zarko**. Todo lo demás es automático: empresa Zarko, API
REST del CRM (`https://www.grupozarko.com.br`,
`/api/knj/inventory?q={q}`, header `X-Api-Key`, ruta JSON `data`,
mapeo `producto`/`sku`/`precio`/`stock`/`moneda`/`imagen`), prueba de
conexión al conectar con vista previa de productos y asignación al bot
Mathias si existe en esa empresa. Si la clave falla, el error se
muestra exacto con la huella de lo pegado, sin volver a mostrar la clave completa. Si Zarko ya está conectado, la
tarjeta muestra el semáforo y permite **Probar conexión** o
**Reconectar Zarko** pegando una clave nueva, sin duplicar la conexión.
La clave se genera en el CRM Zarko → Stock → Conexión KNJ y se guarda
cifrada, nunca se muestra de vuelta: la tarjeta y todo mensaje de
error muestran siempre la **huella** (6 hex de sha256) y los
**últimos 4** de la clave guardada o pegada, para compararla con la
huella que muestra el CRM sin exponer la clave completa. Si Mathias
tiene otra conexión de stock Zarko activa (ej. una PostgreSQL
anterior con error), la tarjeta lo avisa con un botón para
desactivarla ahí mismo y, al conectar Zarko, la desactiva en el mismo
paso sin borrar su configuración: el bot queda solo con la conexión
Zarko REST. El preset «Zarko (CRM)» del formulario completo sigue
disponible para editar todo a mano.

## Paso 2 · Mapeo de campos

Indicar qué columna/campo es **producto** (obligatorio), SKU, precio,
stock, moneda, link e imagen. Los opcionales pueden quedar vacíos.
Con la vista `knj_productos` de arriba, el mapeo por defecto ya coincide.
Guardar y tocar **Probar conexión**: muestra una vista previa de 5 filas
reales y deja el semáforo en verde, o el código de error si algo falla.

## Paso 3 · Bots asignados

Marcar los bots de esa empresa que pueden consultar la fuente. Aplica a
todos los canales del bot: WhatsApp, Instagram, Telegram y webchat.
Sin bots asignados, la conexión queda cargada pero la IA no la usa.

## Qué responde la IA

- Con datos: producto, SKU, precio con moneda, stock y link, solo de la
  lista devuelta por la fuente.
- Sin resultados o con la fuente caída: dice que lo verifica con el
  equipo, sin inventar precio ni disponibilidad, y avisa al admin por
  Telegram (primera falla y recordatorio máximo cada 60 minutos;
  aviso de recuperación cuando vuelve). Se apaga con
  `DATA_SOURCE_TELEGRAM_ALERTS=false`.

## Requisitos del servidor KNJ

- `MASTER_ENCRYPTION_KEY` configurada (la misma que ya usan los bots):
  sin ella no se pueden guardar ni leer credenciales de fuentes.
- Salida de red desde KNJ hacia la base/API del cliente.
