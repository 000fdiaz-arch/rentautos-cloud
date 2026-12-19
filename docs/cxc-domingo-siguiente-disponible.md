# Avance de domingo al siguiente auto disponible

Después de confirmar el guardado que completa un auto, el recorrido de domingo
libera su reserva y busca hacia adelante en la lista actual. Salta los autos
reservados por otro cobrador y abre el primero que el servidor logra reservar
para la misma sesión. El siguiente auto queda listo para trabajar, sin pulsar
otra vez Reservar y trabajar.

El avance espera tanto el guardado de la gestión como la confirmación de la
nueva reserva. Los errores, los cambios todavía pendientes y las revisiones
parciales mantienen la unidad actual. Se aplica a los checks de contacto,
Contactado cuando cumple los requisitos, las revisiones operativas completas
y la confirmación del envío a ruta. Los días habituales conservan su recorrido.

Si todos los siguientes están ocupados, se libera el auto terminado y se avisa
que no hay otro disponible. Buscar siguiente disponible permite reintentar
cuando se libere uno. Al llegar al final no se vuelve automáticamente al inicio.
Los filtros y el orden de la lista se conservan.

La migración `20261219000300_cxc_sunday_available_advance.sql` agrega una RPC
que libera y toma la siguiente reserva en una sola transacción, usando las
comprobaciones de permisos, fecha, sesión y reservas existentes. Una petición
repetida tras perder la respuesta devuelve la misma reserva vigente, renovada,
sin saltar dos autos. No modifica clientes, saldos ni pagos.

Las pruebas cubren tres cobradores, dos sucesores reservados, cambios de
disponibilidad, confirmaciones pendientes o fallidas, respuesta perdida,
reintento, lista sin disponibles, último auto, revisión operativa y móvil.
La verificación de producción se registra en
`artifacts/cxc-domingo-siguiente-deploy-20261219.json`.

La prueba anterior `receivables-v21-contacted-advance.mjs` sigue esperando una
unidad inicial que ya no corresponde a los controles publicados del primer
recorrido. Se reprodujo el mismo fallo sobre la versión publicada antes de este
cambio. Las pruebas actuales de mañana, turnos y revisión operativa se verifican
como regresión junto con el nuevo recorrido de domingo.
