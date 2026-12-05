# Supervisor Chaco 1.0 — Materia Gris Consultora

Servicio autónomo de supervisión, sin interfaz visual, sin IA paga y sin escritura en OPGC, MOP, SIO o BEPP. Cada 30 minutos consulta los catálogos públicos y sus estados. Almacena solo resultados de supervisión (90 días), no documentos ni catálogos. La fecha `source_checked_at` representa el control informado por el sistema, no la fecha de actualización efectiva de todos sus datos.

## Instalación

1. El código ya se encuentra en la raíz de `supervisor-chaco`, con `src/` y `test/`.
2. En Cloudflare > Workers & Pages > D1, crear una base nueva llamada `supervisor-chaco-db`. No reutilizar las bases existentes. Copiar su Database ID.
3. Abrir la consola SQL de la base nueva y ejecutar el contenido de `schema.sql` (tabla e índices). Si la consola no admite múltiples instrucciones, ejecutarlas una por una.
4. En GitHub, editar `wrangler.toml` y sustituir `REEMPLAZAR_CON_ID_D1` por el ID de la base nueva. El binding debe conservar el nombre `DB`.
5. Crear un Worker conectado al repositorio (no un proyecto Pages). Directorio raíz: raíz del repositorio; comando de despliegue `npx wrangler deploy`. Si el asistente pide comando de construcción, dejar vacío o usar `npm install`. No activar facturación ni contratar servicios adicionales. Revisar que el binding DB y el cron `*/30 * * * *` estén presentes después del despliegue.
6. Abrir la URL del Worker con `/health` y comprobar `storage_configured: true`. `/api/status` devolverá una lista vacía antes de la primera ejecución exitosa. La ejecución programada es cada media hora; su activación y resultado deben verificarse en Cloudflare.
7. Opcional para ejecutar manualmente: configurar un secret `RUN_TOKEN` largo y aleatorio en el Worker (no en GitHub ni en código). Desde un equipo propio: `curl -X POST -H "Authorization: Bearer $RUN_TOKEN" https://TU-WORKER.workers.dev/api/run`. No publicar el token. Esta ruta queda deshabilitada sin secret.

## API del Coordinador

- `GET /health`: disponibilidad del servicio y presencia del binding (no certifica la tabla ni los sistemas).
- `GET /api/status`: último resultado de cada sistema. `monitor_stale` indica ausencia de comprobaciones o más de 75 minutos desde la última guardada. Contiene `schema_version: 1`, `checked_at`, y `systems` con estado, cantidad, fecha, conectores, incidencias y URLs.
- `GET /api/history?system=MOP&limit=30`: últimos controles, máximo 100. Omitir `system` para todos.
- `POST /api/run`: disparo protegido por `RUN_TOKEN`.

Las rutas GET son públicas por diseño: solo devuelven datos derivados de fuentes públicas, sin credenciales ni contenidos documentales. Si se requiere acceso restringido, configurar autenticación antes de ponerlas a disposición del Coordinador. No se incluye interfaz ni envío de notificaciones.

## Interpretación

- `ok`: contratos comprobados sin alertas.
- `partial`: catálogo disponible pero con alertas, datos no observables o conectores deteriorados.
- `error`: catálogo no disponible/incompatible o, para OPGC, D1 no confirmada.
- `null`: dato no expuesto, no significa cero.
- `STALE_HOURS=48`: umbral inicial de antigüedad del control reportado; ajustable. Una caída superior al 20% respecto al último recuento de al menos diez registros genera aviso, no prueba de pérdida.
- OPGC: consulta una muestra de un documento y la API de salud; el total y la última actualización se reportan solo si están expuestos en campos reconocidos. No se confunde muestra con total.
- MOP, SIO y BEPP: se consulta el catálogo público y `data/status.json`. Los conectores no se ejecutan nuevamente.

## Pruebas y límites

`npm test` o `node --test` (Node 22): nueve pruebas unitarias con respuestas HTTP simuladas. El esquema SQL se verifica por separado con SQLite local. No equivale a una prueba D1/Cloudflare en producción. Las rutas se derivaron del código existente y los estados de MOP/SIO/BEPP fueron cotejados con sus JSON en GitHub. No se pudo confirmar la respuesta de OPGC desde la red de desarrollo. Esta versión no certifica el contenido, vigencia jurídica ni actualización efectiva de los datos; señala lo observable y las limitaciones. Las revisiones programadas deben verificarse tras desplegar.
