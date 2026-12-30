# Revisión del botón Limpiar gestión de Yomira

Revisión del 30 de diciembre de 2026. No se ejecutaron limpiezas ni otras escrituras sobre datos reales.

## Resultado

No se reprodujo un fallo que impida limpiar la cartera C/E. La prueba aislada del flujo de Yomira confirma que, después de una respuesta correcta, E02 pierde el estado Contactado, conserva su nota y vuelve a requerir atención; las demás carteras y las rutas se conservan.

Sí se reprodujeron defectos en la explicación de los fallos y bloqueos. No está demostrado que estos defectos sean lo que ocurrió en el teléfono de Yomira.

## Comprobaciones reales de solo lectura

- La cuenta de Yomira está activa y tiene lectura y edición de cuentas por cobrar.
- Su cartera asignada es C/E. E02 está incluido en el alcance de limpieza.
- Los 147 registros actuales de ese alcance se leen sin descartes ni cambios de la fecha que usa la comparación del servidor. No se encontró un registro ilegible que impida limpiar por un conflicto permanente.
- Al consultar, no había sesiones activas sin vencer que bloquearan la limpieza de esa cartera.
- Se consultaron los registros de solicitudes del servidor en tres ventanas correspondientes al 28, 29 y 30 de diciembre, hasta las 17:25 de Panamá aproximadamente. La única solicitud de limpieza de la cuenta de Yomira fue el 28 a las 10:00:06, respuesta 200. No se encontraron solicitudes posteriores, exitosas o rechazadas, de esa cuenta. Los registros sí contienen limpiezas de otras cuentas los días 29 y 30.
- El contador de limpiezas de Yomira permanece en 11 desde la consulta conservada del mediodía del 28. Esto respalda la ausencia de otra limpieza completada.

La falta de una solicitud en el servidor no permite reconstruir clics, un botón desactivado ni un fallo de conexión que no llegara al servidor.

## Defectos reproducidos y corrección local

1. El adaptador arroja errores del servidor como objetos con `message`. El manejador solo reconocía instancias de `Error` y reemplazaba la explicación por un mensaje genérico.
2. Ese mensaje se mostraba detrás de la ventana de confirmación. Dentro de la ventana no se indicaba el error y el botón volvía a estar disponible, dando la impresión de que no había ocurrido nada.
3. Los cambios pendientes, formularios abiertos o la lectura en curso podían desactivar el botón sin mostrar su motivo: la cabecera solo recibía el motivo de bloqueo por actividad de otros equipos.

La corrección conserva el mensaje del servidor, lo muestra dentro de la ventana de confirmación y explica los bloqueos locales en la cabecera y en la ventana. Se mantiene la espera de confirmación antes de actualizar la pantalla; no se cambian las reglas de limpieza, permisos ni protección de cambios pendientes. Un error de conexión se presenta como una limpieza no confirmada, sin afirmar que el servidor la haya deshecho.

El JavaScript servido en producción también contiene la ventana sin el mensaje de error de limpieza. Se verificó el recurso `assets/ReceivablesV21Page-CfzBfI3R.js`, SHA-256 `5a6fdfebe13b26501e81c5ea3bc42f97e6026f3d63874b042da0294231d6e1c7`.

La corrección está en local. No se hizo commit, push, despliegue ni limpieza real.

## Validación

- `receivables-v21-clear-yomira-feedback.mjs`: reproduce el defecto anterior; con la corrección, prueba C/E y E02 en 390 y 1366 píxeles. Cubre conflicto, actividad en otro equipo, permisos, pérdida de conexión, conservación de datos y reintento correcto.
- `receivables-v21-clear-idle-session.mjs`: José, Ámbar y Yomira; guardados pendientes y fallidos bloquean ambos equipos; la confirmación libera la sesión; la sincronización de navegación pendiente no bloquea por sí sola. Se actualizaron los selectores del antiguo GPS a la revisión vigente de WhatsApp.
- `receivables-v21-clear-management-ui.mjs` y `receivables-v21-clear-portfolio-ui.mjs`: limpieza confirmada, error, reintento, carteras separadas y notas conservadas.
- `receivables-v21-clear-portfolio-db.mjs` y `receivables-v21-management-activity-db.mjs`: SQL aislado, permisos, conflictos, bloqueos, vencimiento de sesiones y atomicidad.
- Comprobación de TypeScript y compilación Vite correctas.

Evidencia: `artifacts/yomira-clear-log-summary-20261230.json`, `artifacts/yomira-clear-snapshot-check-20261230.json`, `artifacts/yomira-clear-feedback-before-20261230.json` y `artifacts/yomira-clear-feedback-validation-20261230.json`. Los ensayos de limpieza usan memoria o una base de datos local.
