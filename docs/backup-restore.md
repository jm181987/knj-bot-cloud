# Backup y restore probado (base + sesiones de WhatsApp)

## Qué hay que guardar (y por qué)

Las sesiones de WhatsApp **no son archivos**: las credenciales y claves de
Baileys de cada bot viven cifradas con AES-256-GCM en la tabla
`public.knj_runtime_secrets` de PostgreSQL, con una clave derivada de
`MASTER_ENCRYPTION_KEY` + `bot_id`. Consecuencia práctica:

| Pieza | Dónde | Sin esto… |
|---|---|---|
| Dump de PostgreSQL (`pg_dump -Fc`) | Fuera del servidor (S3/otro host) | Se pierden bots, chats, CRM y sesiones |
| `MASTER_ENCRYPTION_KEY` | Gestor de contraseñas, **aparte del dump** | El dump restaura pero ninguna sesión descifra: hay que re-escanear QR de todos los bots |
| `AI_SETTINGS_KEY` | Gestor de contraseñas, aparte | No descifra la configuración de AI Studio ni el binding |
| Variables de entorno de Coolify | Export/gestor de contraseñas | Hay que reconstruir la configuración a mano |
| Volumen `bot_data` (`/app/runtime`) | Copia junto al dump | Se pierde el runtime heredado local, si se usa |

Nunca guardar las claves dentro del mismo archivo/carpeta que el dump, y
nunca commitear dumps ni exports de sesiones al repo.

## Frecuencia sugerida

- **Diario** automático (Coolify: backup programado del recurso PostgreSQL
  hacia S3 si está disponible en tu instalación), retención 7 diarios +
  4 semanales, con al menos una copia **fuera del servidor**.
- **Manual antes de cada deploy/merge importante** y antes de tocar
  configuración de bots o claves.
- **Prueba de restore mensual** (abajo): un backup no probado no es un backup.

## Backup manual con el script

Requiere `pg_dump`/`pg_restore` de versión **igual o mayor** que el servidor
PostgreSQL. La imagen de la app no trae cliente PostgreSQL (a propósito: el
de Debian puede quedar viejo frente al servidor y `pg_dump` se niega a
dumpear). Ejecutar el script donde sí haya cliente compatible: el contenedor
de PostgreSQL en Coolify, o un host con las herramientas instaladas y acceso
de red a la base.

```bash
export DATABASE_URL='postgres://usuario:clave@host:5432/base'   # no pegarlo en chats/logs
node scripts/backup.mjs backup --out knj-$(date +%F).dump
# genera knj-YYYY-MM-DD.dump + knj-YYYY-MM-DD.dump.manifest.json (sha256, permisos 600)
```

Complemento opcional, solo sesiones cifradas (siguen cifradas, pero el
archivo + `MASTER_ENCRYPTION_KEY` equivalen a las sesiones: tratarlo como
secreto):

```bash
node scripts/backup.mjs export-secrets --out sesiones-$(date +%F).json
```

## Probar el restore SIN pisar producción

1. Crear una base nueva y vacía, p. ej. `knj_restore_test`, en el mismo
   PostgreSQL o en otro contenedor. **Nunca** usar la base de producción.
2. Restaurar apuntando explícitamente a esa base. El script se niega si el
   destino es la misma base que `DATABASE_URL`, salvo `--allow-same-target`
   (no usarlo en pruebas):

   ```bash
   node scripts/backup.mjs restore --in knj-YYYY-MM-DD.dump \
     --target-url 'postgres://usuario:clave@host:5432/knj_restore_test'
   ```

   Si existe el `.manifest.json`, verifica el sha256 antes de restaurar y
   aborta si el archivo está corrupto/truncado.
3. Verificar que las credenciales cifradas restauradas descifran con la
   clave actual (no imprime ningún valor, solo conteos por bot):

   ```bash
   MASTER_ENCRYPTION_KEY='…' node scripts/backup.mjs verify-secrets \
     --target-url 'postgres://usuario:clave@host:5432/knj_restore_test'
   # Esperado: "Credenciales cifradas que descifran…: N/N" y exit 0.
   ```

4. **No arrancar una segunda instancia de la app contra la base restaurada
   con los bots en `desired_running`** mientras producción sigue viva: dos
   sockets con las mismas credenciales se pisan (cierre 440) y pueden
   invalidar la sesión. La verificación de arriba no conecta a WhatsApp.
   Si se quiere probar la app completa, hacerlo con la copia aislada y los
   bots detenidos, o en una ventana donde producción esté parada.
5. Borrar la base de prueba al terminar (contiene datos reales de clientes).

La prueba automatizada equivalente, con fixture y sin tocar producción, es
`test/backup.test.js`: cifra credenciales de un bot ficticio, las exporta,
las restaura en una base de test vacía, las lee con el mismo
`createAuthStore` que usa el runtime y comprueba que con otra clave no
descifran.

## Restore real (desastre)

1. Parar la app en Coolify (que ningún bot intente conectar).
2. Restaurar el dump en la base destino (nueva o la misma, esta vez sí con
   `--allow-same-target` si el destino coincide con `DATABASE_URL`).
3. Confirmar en Coolify que `MASTER_ENCRYPTION_KEY` y `AI_SETTINGS_KEY` son
   **las mismas** de cuando se hizo el backup.
4. `verify-secrets` contra la base restaurada: debe dar N/N.
5. Arrancar la app, comprobar `/health`, `/ready` y `/version`, y en el
   panel que los bots vuelven a `connected` sin pedir QR. Una reconexión
   temporal es normal; si un bot pide QR, su credencial no descifró o
   WhatsApp cerró la sesión (401): revisar antes de re-vincular.

Importar solo sesiones (p. ej. sobre una base ya restaurada donde se
perdieron filas de `knj_runtime_secrets`; los `bot_id` deben existir en
`knj_managed_bots` por la FK):

```bash
node scripts/backup.mjs import-secrets --in sesiones-YYYY-MM-DD.json \
  --target-url 'postgres://usuario:clave@host:5432/base_destino'
```
