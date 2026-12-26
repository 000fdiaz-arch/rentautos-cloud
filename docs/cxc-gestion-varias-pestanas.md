# Gestión desde varias pestañas

La ficha de Cuentas por cobrar 2.1 se puede abrir y editar desde varias pestañas
del mismo cobrador, o desde otra cuenta con permisos. Abrirla no consulta,
adquiere, renueva ni espera reservas de autos. La actividad de la cartera se
mantiene para proteger una limpieza y detectar reinicios; no intercepta los
clics ni las primeras letras de un campo.

Al guardar notas se comparan tres versiones: la que se leyó, los cambios locales
y la confirmada en la nube. Se combinan campos independientes. Si dos pestañas
modificaron el mismo dato, se conservan ambas versiones para elegir
**Conservar lo guardado** o **Usar el borrador**. Las lecturas y los eventos de
sincronización no sustituyen una nota pendiente ni cambian su base de comparación.
La transacción conserva la comparación exacta en SQL y el rechazo de una
generación anterior a una limpieza. Los borrados tampoco dependen de que los
relojes de los equipos estén sincronizados.

Los contactos usan `save_cxc_v21_contact_checked`, con el resultado y la fecha
exacta del servidor que se mostraban al iniciar el cambio. Confirmar el mismo
resultado es una operación sin cambios, incluso si se perdió la respuesta.
Un desmarcado desactualizado se conserva como borrador y permite **Conservar
check guardado** o **Aplicar mi cambio al check**. La segunda opción vuelve a
leer la versión actual y la compara al guardar; un cambio concurrente posterior
vuelve a solicitar revisión. Fecha, turno y versión esperada se guardan con el
borrador y no se renuevan silenciosamente al recargar o reintentar.

**Guardar y siguiente** vacía la cola de notas y espera los contactos pendientes.
Incluye lo escrito durante otro guardado. Si falla una escritura o aparece un
conflicto, conserva la unidad y el trabajo pendiente. Se mantiene la revisión
operativa/check requerida por el recorrido. El último auto se guarda sin volver
al primero. El avance automático de un check también espera las notas pendientes.
La reconciliación de gestiones de rutas retiradas se limita a la ficha abierta,
para que abrir una pestaña no provoque guardados de otros autos.

La recuperación de notas y checks pendientes al recargar conserva los respaldos
locales y de cuenta. Durante la recuperación puede seleccionar la unidad del
borrador aunque la siguiente unidad del recorrido aún requiera revisión.

## Entrega

Aplicar `supabase/migrations/20261226000200_cxc_optimistic_management.sql` y
publicar el frontend actualizado como una entrega coordinada. El frontend nuevo
requiere esa migración: no se debe publicar por separado contra el servidor que
todavía exige reservas. No hace falta borrar tablas ni reservas antiguas.
Las pantallas anteriores deben recargarse para dejar de mostrar sus avisos de
reserva. Sus RPC de contacto permiten confirmar un resultado idéntico o crear un
check ausente, pero rechazan reemplazar un resultado sin aportar su versión.
Se conservan los permisos de edición, las carteras y los controles de limpieza.

El estado de la entrega se registra en
`artifacts/cxc-gestion-varias-pestanas-produccion.json`. La aplicación de la
migración y la publicación se verifican por separado de las pruebas locales.

## Validación

`npm run test:cxc-v21:optimistic` ejecuta pruebas SQL aisladas, el cliente real de
guardado contra transportes de prueba y navegadores de escritorio/móvil. Cubre
edición simultánea, conflictos de notas y checks, confirmaciones perdidas,
guardados rechazados y reintentos, escritura durante un guardado, última unidad,
permisos, limpieza y recuperación de notas/checks de los tres cobradores.
Informe: `artifacts/cxc-optimistic-management-tests.json`.

La suite general `npm run test:cxc-v21` no quedó aprobada: su ejecución inicial
dio 55/91, con pruebas que exigen las reservas eliminadas y diferencias en
recorridos, contadores y presentación. No se deshabilitaron esas pruebas. Los
fallos de `morning-pending` y `contact-filters` se contrastaron también contra
la copia anterior `tmp/cxc-device-sync-release-20261226/candidate`. Las pruebas
de recuperación `autosave-reload-values`, `reload-pending-work` y
`reload-pending-contact-notes` se actualizaron para comprobar sesiones y datos
recuperados sin exigir una reserva. La suite específica no sustituye la revisión
de los demás fallos de la suite general antes de una publicación.
