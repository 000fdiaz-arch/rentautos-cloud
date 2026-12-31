# Inicio diario de Cuentas por cobrar

Preparado en local el 30 de diciembre de 2026. El usuario pidió exigir la limpieza antes de empezar a trabajar en la mañana y confirmó que se aplica solo a los cobradores; ADMIN queda exento. Se mantiene su instrucción de no ejecutar ninguna limpieza real hoy.

## Comportamiento

- Al entrar a Cuentas por cobrar, un cobrador debe tener una limpieza confirmada de su cartera para el día de Panamá antes de acceder al buscador, las fichas, los checks, la revisión de pagos de ruta o cualquier otra acción de esa pantalla.
- La persona escribe `LIMPIAR GESTION` y pulsa «Limpiar gestión e iniciar el día». Entrar, recargar, reconectar o cambiar de fecha solo consultan el estado; nunca ejecutan una limpieza automáticamente.
- El registro se comparte entre los equipos de la cuenta y corresponde a la cartera. No se exige otra limpieza al recargar o cambiar de equipo durante el mismo día. Los reintentos y clics simultáneos no vuelven a borrar trabajo nuevo.
- ADMIN y los usuarios de consulta quedan exentos. Un cobrador sin cartera asignada debe resolver su asignación antes de comenzar.
- El servidor decide la fecha y valida la cartera, la distribución, la confirmación, los permisos y los bloqueos de otras sesiones. Un fallo de lectura inicial o de limpieza mantiene el acceso bloqueado y permite reintentar. Si se pierde la respuesta después del guardado, una nueva consulta puede confirmar el éxito sin repetir la limpieza.
- Se conserva la operación de limpieza existente: estados y checks del día de la cartera; notas, rutas, otras carteras y contactos históricos conservados. Una limpieza manual válida del día también satisface el requisito.
- Al cambiar el día se exige un inicio nuevo. El reloj del dispositivo no puede acreditar una limpieza de otra fecha. Los borradores pendientes conservan su respaldo y la protección de generaciones impide reponer automáticamente checks anteriores a una limpieza.
- El requisito pertenece a Cuentas por cobrar. No bloquea la navegación general hacia otros módulos.

## Persistencia y activación

La migración `supabase/migrations/20261230000600_cxc_daily_management_start.sql` crea una política de inicio y el registro de última limpieza por cartera. Su instalación no limpia ni marca ninguna gestión existente.

La política se establece para el día siguiente de Panamá al instalarse, para no obligar a reiniciar una jornada ya comenzada. La migración se debe aplicar junto con el frontend antes de ese día. No se debe habilitar el frontend sin su RPC de lectura: ante una función ausente se bloquea la entrada con un mensaje y reintento.

La aplicación conecta `DailyManagementStartGate` desde `AppShell` a la entrada de Cuentas por cobrar, antes de las ventanas de pagos de ruta, navegación y edición. Los usos aislados del componente de cartera conservan su configuración previa y las pruebas específicas habilitan explícitamente este control.

El inicio diario es una transacción: obtiene el bloqueo del propietario, lee la gestión vigente, ejecuta la limpieza protegida existente y acredita el día únicamente si todo finaliza correctamente. La marca y los estados se revierten juntos ante un fallo, incluso si cambia la fecha durante la operación. Las escrituras protegidas de gestión/contacto también comprueban el inicio diario en el servidor.

La instalación conserva la función de protección de sesión vigente, incluida su traducción de conflictos HTTP que evita reintentos indefinidos de PostgREST. Añade la comprobación diaria sin reemplazar esa protección por una copia antigua. Los conflictos del inicio nuevo también devuelven HTTP 409 sin usar el SQLSTATE de reintento del motor.

## Comprobaciones

- `tests/receivables-v21-daily-start-db.mjs`: activación al día siguiente, confirmación obligatoria, permisos, ADMIN/consulta, separación C/E, bloqueos entre equipos, reintentos idempotentes, trabajo nuevo después de limpiar, limpieza manual, cambio de día y reversión completa ante errores o cruce de medianoche. Usa únicamente PostgreSQL aislado mediante PGlite.
- `tests/receivables-v21-daily-start-ui.mjs`: página real en 390 y 1366 píxeles, bloqueo inicial y error de consulta, ausencia de acciones antes de limpiar, guardado pendiente, error y reintento, recarga, otro equipo, fecha del servidor, copia de nota pendiente al cambiar de día, respuesta perdida y exenciones de ADMIN/consulta. Todas las solicitudes terminan en el entorno simulado.
- Regresiones de avisos de limpieza, sesiones y actividad, y recuperación de borradores ante limpieza, conflicto y consulta.
- La prueba antigua de recuperación automática, escenario `occupied`, falla también al ejecutarla sobre la fuente exacta que estaba publicada antes de este cambio. Se registra aparte; no se modifica ese comportamiento ni se presenta como una validación aprobada. Los casos de recuperación relacionados con este control se ejecutan por separado.

La validación se registra en `artifacts/cxc-daily-start-validation-20261230.json`. Las pruebas visuales están en `artifacts/cxc-daily-start-error-390.png` y `artifacts/cxc-daily-start-error-1366.png`.

## Estado

Implementación local. Sin commit, push, publicación ni migración remota de este control nuevo. No se ejecutó ninguna limpieza real ni se modificaron registros operativos en producción.
