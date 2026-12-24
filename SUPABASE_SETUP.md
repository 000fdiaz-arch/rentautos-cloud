# Rentautos + Supabase (pasos rapidos)

1. Crea un proyecto en Supabase.
2. Ve a `Project Settings > API` y copia:
   - `Project URL`
   - `anon public key`
3. Crea un archivo `.env` en la raiz del proyecto con:

```env
VITE_SUPABASE_URL=https://TU-PROYECTO.supabase.co
VITE_SUPABASE_ANON_KEY=TU_SUPABASE_ANON_KEY
```

4. En Supabase SQL Editor, ejecuta estos scripts:
   - `supabase/01-auth-roles.sql`
   - `supabase/02-cloud-data.sql`
   - `supabase/03-street-management-cloud.sql`
   - `supabase/03-cloud-extended.sql`
   - `supabase/05-payment-promises-cloud.sql`
   - `supabase/06-collection-closures-cloud.sql`
   - `supabase/07-shared-data-owner-rls.sql`
   - `supabase/08-daily-cash-ledger.sql`
   - `supabase/09-cash-day-counts.sql`
   - `supabase/11-daily-collection-cloud.sql`
   - `supabase/10-assign-ambar-operator.sql` (si aplica)
   - `supabase/12-performance-optimization.sql`
   - `supabase/13-multiuser-hardening.sql`
   - `supabase/14-receipt-sequence-rpc.sql`
   - `supabase/15-receipt-sequence-resync.sql`

Para instalaciones existentes que ya ejecutaron las migraciones de cuentas por cobrar, ejecuta tambien:

- `supabase/159-client-unit-change-release.sql` (al cambiar un cliente de unidad, libera el auto anterior aunque estuviera en Taller, Chapistería o Custodia; conserva asignaciones vigentes y autos dados de baja; equivalente a `20261224000300_client_unit_change_release.sql`). Aplicar antes de publicar la actualización de Clientes.
- `supabase/146-incident-agenda.sql` (agenda compartida de citas y recordatorios de siniestros, con permisos de lectura/edición de `incidents`, historial creado en el servidor y control de versiones para evitar sobrescrituras; equivalente a `20261205000100_incident_agenda.sql`). Ejecutar antes de publicar la nueva agenda. Los juicios se consultan desde sus expedientes y no se duplican en esta tabla. Los avisos se muestran dentro del sistema, con fechas y horas de Panamá.
- `supabase/141-route-publication-attribution.sql` (registra en el servidor el usuario y la fecha de cada envío a ruta, conserva el historial en `route_publication_events` y protege la autoría frente a ediciones y reintentos; equivalente a la migración `20261125000400_route_publication_attribution.sql`). Las publicaciones anteriores permanecen sin autor cuando no existe evidencia.
- `supabase/migrations/20261221000100_cxc_v21_publish_route_with_management.sql` (guarda la preparación protegida y publica el carro en la misma transacción para quitar una ida y vuelta al servidor; aplicar antes de publicar esta mejora de Cuentas por cobrar 2.1).
- `supabase/54-cash-closing-client-sync-timeout.sql` (evita recalcular el ultimo pago durante actualizaciones financieras masivas del cierre de caja)
- `supabase/57-active-route-zones.sql` (habilita las zonas temporales editables en Ruta en calle)
- `supabase/62-route-operator-actions.sql` (habilita comentarios y decisiones para usuarios con permiso de editar Ruta en calle)
- `supabase/63-provisional-rental-workflow.sql` (habilita la asignacion atomica de autos provisionales desde Clientes)
- `supabase/64-provisional-rental-payment-balance.sql` (valida los pagos provisionales contra el saldo del alquiler sin tocar el saldo regular pausado)
- `supabase/87-fleet-status-timeout-fast-path.sql` (evita el timeout 57014 al cambiar el estado operativo desde Autos)
- `supabase/88-payment-insert-latest-fast-path.sql` (evita recorrer el historial completo al registrar pagos nuevos)
- `supabase/90-payment-metadata-update-fast-path.sql` (evita recorrer el historial al marcar recibos como enviados)
- `supabase/91-dynamic-route-assignment.sql` (habilita rutas personalizadas en Ruta en calle)
- `supabase/92-notified-route-review-sync.sql` (comparte Pago notificado entre Pagos y Ruta en calle)
- `supabase/93-notified-route-review-backfill.sql` (vincula avisos existentes con unidades activas de Ruta y mantiene la relación automáticamente)
- `supabase/94-route-cash-receipt-delete-cancels-report.sql` (al eliminar en Pagos un recibo de efectivo creado desde Ruta, cancela también la notificación y devuelve la unidad a Trabajo)
- `supabase/98-notified-payment-atomic-consumption.sql` (consume Pago notificado junto con el pago bancario e impide que una sesión desactualizada lo restaure)
- `supabase/100-guarded-client-delta-sync.sql` (evita que una sesión desactualizada sobrescriba saldos o datos recientes de clientes)
- `supabase/101-admin-route-bank-confirmation.sql` (base histórica de la confirmación bancaria administrativa; queda reemplazada por el script 107)
- `supabase/105-route-bank-receipt-upsert.sql` (permite copiar y marcar como enviado un recibo bancario de Ruta ya existente sin confundirlo con una confirmación nueva)
- `supabase/106-route-cash-report-link.sql` (vincula cada recibo de efectivo con su aviso de Ruta por identificador, sin depender del reloj del navegador)
- `supabase/107-visual-route-bank-confirmation.sql` (convierte la confirmación bancaria de Ruta en una validación visual sin pago ni recibo y resuelve la salida o decisión pendiente)
- `supabase/108-route-visual-bank-payment-settlement.sql` (mantiene la confirmación visual en Pago notificado hasta que una factura bancaria coincidente la liquide)
- `supabase/109-route-capture-control.sql` (registra cada captación por Delta y ruta, conserva su historial y permite confirmación administrativa)
- `supabase/110-route-bank-confirmation-timeout-fast-path.sql` (evita timeouts al confirmar banca limitando la conciliación a pagos candidatos del cliente)
- `supabase/111-route-bank-savings-settlement.sql` (concilia confirmaciones visuales descontando los centavos de ahorro)
- `supabase/115-atomic-payment-deletion.sql` (elimina facturas y revierte el saldo del cliente una sola vez, incluso ante doble clic o reintentos)
- `supabase/116-payment-deletion-fast-paths.sql` (evita reconstrucciones de historial y retencion cuando la factura eliminada no puede afectar esos caches)
- `supabase/117-client-portal.sql` (habilita acceso por cedula y PIN, sesiones privadas, multiples unidades y comprobantes de pago del portal del cliente)
- `supabase/119-active-route-delta-availability.sql` (evita asignar carros a cuentas Delta inactivas y reasigna sus rutas pendientes al desactivarlas)
- `supabase/127-route-delta-removal-guard.sql` (impide que las cuentas Delta saquen autos de Ruta y registra al editor responsable de cada retiro manual)
- `supabase/128-route-delta-by-route.sql` (sincroniza WC con Delta 2 y PTY con Delta 1 al cambiar la ruta, conservando la reasignacion manual posterior)
- `supabase/129-receivables-collector-workday.sql` (configura los PIN de Cobrador 1 y 2 para separar las carteras ACE y BDT durante la jornada)
- `supabase/130-remove-receivables-daily-fleet-review.sql` (solo si aplicaste una versión anterior de la 129; elimina la tabla de revisión diaria que ya no utiliza la aplicación)
- `supabase/120-seller-consultation-attribution.sql` (identifica al vendedor, conserva al responsable original y registra los seguimientos de cada cedula consultada)
- `supabase/132-allow-fleet-retirement-with-open-incidents.sql` (permite dar de baja autos con reclamos de seguro o expedientes de colision abiertos; conserva los datos y estados de siniestros y mantiene los bloqueos por clientes, alquileres, rutas y promesas pendientes)

Despues de aplicar la 117, despliega la funcion que atiende el portal sin exponer la
clave de servicio en el navegador:

```bash
supabase functions deploy client-portal
```

El acceso se configura por cliente desde **Clientes → Editar → Portal** y la URL para
el cliente es `/portal-cliente`. Los registros que comparten la misma cedula usan un
solo PIN y el portal separa saldos, pagos y comprobantes por unidad.

En Vercel, produccion debe usar `VITE_PERSISTENCE_MODE=SUPABASE_ONLY`. `LOCAL_ONLY` queda limitado a desarrollo, salvo que se habilite deliberadamente `VITE_ALLOW_PRODUCTION_LOCAL_ONLY=1`.
5. Crea una cuenta desde la pantalla de registro de la app.
6. En SQL Editor, promueve tu usuario principal a admin:

```sql
update public.user_profiles
set role = 'admin'
where email = 'tu-correo@empresa.com';
```

Roles disponibles:
- `admin`: acceso total
- `operador`: operativo
- `lectura`: solo consulta

Modo dataset compartido (ejemplo admin + ambar):

```sql
update public.user_profiles ambar
set data_owner_user_id = admin.id
from public.user_profiles admin
where ambar.email = 'ambar@auth.rentautos.local'
  and admin.email = 'admin@auth.rentautos.local';
```

## Cuentas por cobrar 2.0 — separación (18 nov 2026)

- `/cuentas-por-cobrar`: vista del despliegue `e4541d2`, con sus tablas y claves de gestión originales. Los componentes y cálculos de esa versión se conservan por separado; el CSS de producción queda limitado a `.cxc-production`.
- `/cuentas-por-cobrar-2`: nuevo flujo individual, cobradores, PIN, GPS/estados, promesas, dos intentos, seguimiento, pagos recibidos y resumen. En navegación móvil está en **Más → Cuentas 2.0**.
- Los clientes, autos, saldos y pagos contables siguen siendo comunes. Corregir el estado real de un auto o registrar un pago real actualiza ese dato compartido. Las promesas, intentos, revisiones, cierres y rutas de gestión son independientes.
- Migración `20261118000300_cxc_v2_isolated_management.sql`: tablas/RPC de gestión con prefijo `cxc_v2_`, RLS y permisos equivalentes a los originales. No copia ni borra registros previos.
- Migración `20261118000400_cxc_v2_payment_observer_isolation.sql`: reconcilia pagos reales con las rutas 2.0 a petición de la pantalla. No deja observadores 2.0 sobre la tabla original de pagos; utiliza `cxc_v2_payment_observations`. El acceso al RPC comprueba propietario y permiso de pantalla.
- Borradores/progreso: `cxc.v2.workday.v1:*`; sesión del cobrador: `rentautos.receivables-v2.collector-session.v1:*`; almacenamiento de gestión: `cobrapp.cxc-v2.*`. El guardado 2.0 no encola el espejo de sincronización de gestión original.
- Las tablas 2.0 empiezan vacías. No se migran registros mezclados de las pruebas anteriores. La demostración sigue siendo únicamente en memoria.
- Ambas migraciones fueron aplicadas a la base conectada. No se desplegó el sitio a producción. Se comprobaron los mismos conteos y huellas de las 11 tablas originales antes/después de la separación.
- Verificaciones: `node tests/receivables-v2-isolation.mjs`, pruebas de historial/seguimiento/progreso/pagos y `npm run build`. Las pruebas con datos simulados se ejecutan fuera de la base real.
- Pendiente obligatorio antes del lanzamiento de 2.0: reactivar `ENFORCE_REQUIRED_NAVIGATION` en `src/pages/receivablesV2/ReceivablesLedgerTable.tsx`, como pidió el usuario. Continúa desactivado durante esta iteración local.

## Autoría de envíos a ruta (25 nov 2026)

- Migración `20261125000400_route_publication_attribution.sql` aplicada a la base conectada y registrada en la metadata de migraciones. No se desplegó el sitio.
- Los triggers capturan `auth.uid()`, el correo del perfil y la hora del servidor en cada nueva publicación, tanto desde CxC como desde CxC 2.0 y escrituras directas. Los reintentos, cambios de ruta y retiros conservan la autoría original.
- `route_publication_events` conserva cada envío, incluso si después se elimina la fila de ruta. Solo los administradores del propietario de los datos pueden consultar ese historial; el navegador no puede escribirlo ni borrarlo.
- La tarjeta muestra el autor y la fecha de Panamá dentro de **Datos del auto**. Esta visualización está preparada en el código y pendiente de publicación. Los registros previos muestran **Sin usuario registrado**.
- Verificación de la aplicación de la migración: mismos conteos y huellas de las 563 filas de ruta compartida y la fila de ruta 2.0 antes y después. Pruebas: `node tests/route-publication-attribution-db-test.mjs`, `node tests/route-publication-attribution-ui-test.mjs`, `node tests/route-auto-publish-db-test.mjs`, `node tests/route-elapsed-time-test.mjs` y `npm run build`.

## Autos: varios adjuntos de Seguro (12 dic 2026)

- Aplicar `supabase/migrations/20261212000300_fleet_multiple_insurance_documents.sql` antes de publicar el frontend de este cambio. Aplicada al proyecto remoto `jysswspexennlyvqenvn` el 12 de diciembre de 2026, con 63 adjuntos existentes conservados. Requiere la migración inicial de documentos privados.
- La migración conserva las referencias y los archivos existentes, agrega `document_id` y permite varios adjuntos únicamente en Seguro. Registro único, Revisado y Panapass conservan un archivo por categoría. Los permisos y el bucket privado se mantienen.
- El frontend usa la nueva clave de tres columnas para las categorías de un solo archivo. Coordinar la publicación de la migración y el frontend; las versiones anteriores usan la clave de dos columnas y deben recargarse tras la actualización.
- Nuevo auto conserva todos los archivos de Seguro y reintenta únicamente los pendientes si falla un guardado. Las fichas existentes permiten agregar varios, abrir y descargar originales por archivo, y reemplazar uno sin afectar los demás. Un reemplazo compara la ruta anterior para detectar cambios concurrentes.
- Verificación local: `node tests/fleet-documents-db-test.mjs`, `node tests/fleet-attachments-save-reopen-ui-test.cjs`, `node tests/fleet-existing-batch-documents-ui-test.cjs`, `node tests/fleet-document-content-intake-ui-test.cjs` (UI con `FLEET_TEST_URL`) y `npm run build`.

## Autos: documentos privados y vistas (26 nov 2026)

- Migración `supabase/migrations/20261126000100_fleet_private_documents.sql` aplicada al proyecto conectado `rentautos-lab` (`jysswspexennlyvqenvn`) y registrada en `supabase_migrations.schema_migrations` el 26 de noviembre de 2026.
- Crea `fleet_documents_cloud` y el bucket privado `fleet-documents`: Registro único, Revisado, Seguro y Panapass; PDF, JPG, PNG, WebP o HEIC de hasta 15 MB. Los permisos siguen la pantalla `control_units`. El catálogo público no obtiene los documentos ni sus enlaces.
- Los documentos se asocian a `fleet_id`, por lo que conservan su asociación al cambiar la nomenclatura. Se verifica la existencia, el tipo y el tamaño del objeto antes de guardar su referencia. Un reemplazo fallido conserva el adjunto anterior.
- Los adjuntos de un auto existente se guardan al cargarlos. Los de un auto nuevo se guardan al pulsar **Guardar auto**. Los archivos de la implementación anterior eran temporales y no pueden recuperarse si se cerró la ficha.
- El catálogo permite abrir documentos sin editar; **Resumen** y **Tabla** son vistas independientes. La tabla agrupa los datos en cinco columnas y conserva los datos técnicos en una fila desplegable.
- Verificación: `node tests/fleet-documents-db-test.mjs`, `node tests/fleet-workspace-ui-test.cjs` (Vite local en puerto 5174 o `FLEET_TEST_URL`), pruebas existentes de catálogo/filtros/alta opcional y `npm run build`.
- Verificación en la base conectada: carga real de un PDF temporal, guardado de su referencia, lectura con una conexión nueva y descarga idéntica mediante enlace firmado; acceso público rechazado. Se retiraron únicamente el PDF y su referencia de prueba. Las 471 filas de flota conservan el mismo conteo y huella antes/después. El bucket es privado y admite hasta 15 MB.
- Publicado en producción el 26 de noviembre de 2026: `https://rentautos-cloud.vercel.app/autos`, despliegue Vercel `dpl_2vpPGvE7KxfL6cgjiZbjoNQXkxGn`. Incluye catálogo compacto, documentos privados, vistas separadas de Resumen/Tabla y lista filtrada por estado dentro de Resumen con **Editar** visible en cada fila.
- El paquete de publicación parte de la versión de producción `61bd80f0c40faa5b6f48b2dd38807e503730d958` más los archivos de Autos. Evidencia local en `.tmp/autos-production-manifest.json`, `.tmp/autos-build-verification.json` y `.tmp/autos-production-verification.json`.
- Adaptación visual comprobada en siete tamaños de navegador: 360×800, 390×844, 844×390, 768×1024, 1024×768, 1366×768 y 1920×1080; catálogo, resumen, tabla y acceso directo a edición. Son pruebas de tamaños simulados, no una certificación de cada dispositivo o navegador físico.


- `supabase/155-route-panapass-editor-permissions.sql` (permite poner y quitar la marca Panapass a los usuarios con permiso de editar Ruta en calle; equivalente a `20261222000100_route_panapass_editor_permissions.sql`). Aplicar antes de publicar la interfaz actualizada.


- `supabase/156-route-panapass-admin-operator-only.sql`: reemplaza la regla de la 155; solo admin y operadores con edición de Ruta en calle pueden cambiar Panapass. Los Deltas/buscadores solo pueden verla aunque tengan edición de ruta. Equivale a `20261222000200_route_panapass_admin_operator_only.sql`.
