# CxC 2.1: pagos confirmados que requieren decisión de ruta

## Entrega de producción

La entrega se integra sobre la fuente verificada de la publicación vigente del
10 de diciembre, conservando la corrección del check de Mañana. La migración se
ensaya contra el esquema real y los cuatro perfiles en una transacción que se
revierte antes de aplicarla. La aplicación definitiva comprueba que pagos,
clientes, checks, gestión y rutas no cambien durante la instalación.

Las pruebas incluyen el transporte RPC real de Supabase con red interceptada:
las tres decisiones usan propietario, publicación, versión y origen correctos;
el guardado requiere confirmación completa y rechaza conflictos. Incluso en
localhost una compilación de producción usa RPC y no guarda decisiones de prueba.
Después de instalar se verifican las lecturas autenticadas por cartera y los
permisos de las funciones. No se decide sobre pagos reales para probar el despliegue.

La integración base está publicada. El ajuste del 10 de diciembre que permite
decidir sin escribir una nota se incluye en esta entrega autorizada.
En DEV/localhost las decisiones son una copia local. En producción, esta entrega
requiere aplicar la migración nueva antes de publicar la interfaz actualizada.

## Flujo

El modal utiliza la tarjeta, los estilos y los botones de Cobro en ruta, con
unidad, ruta, zona, pago, faltante y comentario. Las acciones «Debe pagar más»,
«Editar instrucciones y monto» y «Sacar de ruta» comparten el componente
`RouteCollectionDecisionActions` con la pantalla de ruta. La decisión y el botón
de guardado conservan la revisión obligatoria; ADMIN mantiene la excepción.

Al abrir Cuentas por cobrar 2.1 se comprueban los pagos confirmados de las unidades
que continúan activas en Ruta en calle. La cartera actual de Supabase determina
el responsable: Ambar A/C, José B/D y Yomira E/T, o cualquier distribución que el
ADMIN guarde posteriormente. La validación de pertenencia también está en SQL.

Para un cobrador con edición, una revisión pendiente abre un diálogo modal
obligatorio. La navegación y el resto de la aplicación quedan inertes. Escape,
clic fuera y recargar no completan una revisión. Los errores de lectura ofrecen
reintento y no se convierten en una lista vacía. ADMIN puede abrir las revisiones
desde el contador y cerrar el diálogo sin decidir. Lectura no obliga a guardar.

Al regresar al navegador, un fallo temporal de red o de tiempo de espera conserva
la última comprobación válida de la misma cuenta e identidad. Si esa comprobación
no tenía pendientes en la cartera, la gestión sigue montada y conserva el texto;
se muestra un aviso sin modal y se reintenta automáticamente, con espera creciente
de 2 a 20 segundos. Si hay pagos pendientes conocidos, el diálogo sigue siendo
obligatorio y conserva el borrador. Un pago detectado durante una consulta con
cambios simultáneos también se conserva hasta comprobar la cola actualizada.
La primera entrada, los cambios de cuenta/identidad y los errores de acceso o de
datos siguen exigiendo una lectura válida. No se utiliza una lista vacía como
respuesta de error ni se comparte el resultado entre cuentas.

Foco, visibilidad, regreso desde caché y reconexión comprueban los pagos sin
invalidar una consulta que ya está en curso. Los cambios reales de pagos/ruta
mantienen la comprobación posterior antes de aceptar una respuesta vacía. Los
sondeos y reintentos automáticos esperan a que la pantalla esté visible y en
línea. Esta corrección de interfaz no requiere migraciones SQL.

Cada unidad ofrece tres acciones, con nota/instrucciones opcionales:

- Mantener en ruta: conservar el monto y continuar cobrando el faltante.
- Editar instrucciones y monto: el importe introducido es lo que falta cobrar,
  después de lo aplicado a renta hoy; no es el total original de ruta.
- Retirar: cerrar la ruta y quitar su preparación de gestión, conservar notas y
  guardar el motivo si se escribió. No puede volver a publicarse por una preparación antigua.

No escribir conserva el comentario de ruta y las notas anteriores. Las tres
decisiones permiten continuar sin texto, después de confirmar el guardado. El
monto continúa siendo obligatorio y válido cuando se elige editarlo. El límite
de una nota escrita sigue siendo 2.000 caracteres.

La decisión, la ruta y la nota se guardan en una sola transacción. El diálogo
espera confirmación y una nueva lectura antes de continuar. El retiro conserva
el historial de decisiones y no cambia recibos, pagos ni deuda del cliente.

## Casos considerados

- Solo importes confirmados. En mixtos se considera la parte confirmada; no se
  permite editar el monto mientras falte confirmar otra parte del reporte.
- Si entran $30 y $28 se aplican a renta, editar el faltante a $45 establece el
  objetivo de ruta en $73; los $2 aplicados a otros cargos no se cuentan en renta.
- La confirmación visual de banca y su posterior recibo son el mismo evento: la
  liquidación no crea otra obligación por los mismos $30.
- Otro pago, un importe corregido, otra publicación o una modificación concurrente
  actualizan la revisión. Se conserva el texto del borrador y se exige comprobar
  los nuevos importes. El servidor rechaza una decisión sobre una versión vieja.
- Los abonos sin revisar no se olvidan al cambiar el día. El faltante actual de
  ruta usa la fecha de Panamá y lo aplicado a renta en esa fecha, igual que Ruta.
- Un cambio de cobrador mueve los pendientes a la cartera nueva; una sesión vieja
  no puede guardar para una unidad que ya no le corresponde.
- Custodia, rutas retiradas, nuevas publicaciones sin pagos y perfiles sin cartera
  no producen decisiones de una ruta anterior. Se conserva el cierre automático
  existente cuando la confirmación ya retiró la unidad por cubrir lo exigido.
- Las decisiones previas de Ruta se respetan mediante su marca de atención.

## Base de datos y publicación futura

`20261210000100_cxc_v21_confirmed_route_payment_reviews.sql` crea la tabla de
decisiones, la consulta restringida a cartera y el guardado atómico. Depende de las
carteras de 2.1 y de las tablas operativas existentes. Se debe aplicar únicamente
esta migración antes de desplegar la nueva interfaz, cuando se autorice publicar;
sin sus funciones la interfaz de producción bloquea al cobrador con reintento.
El preflight de 2.1 comprueba estas dependencias sin ejecutar escrituras.

Para activar las notas opcionales en una instalación que ya tiene la integración,
se debe aplicar `20261210000200_cxc_v21_optional_route_review_note.sql` y publicar
la interfaz actualizada. La migración reemplaza la función de decisión y conserva
autorización por cartera, comprobación de versión, auditoría y atomicidad. No se
reescribe la migración base ya aplicada ni se cambia el historial financiero.

No se agregan permisos generales de edición de ruta al cobrador: la operación
permite decidir solo sobre un pago confirmado de una unidad de su cartera, con
permiso de edición de cobranza. No se modifican cuentas ni permisos de Delta.

Pruebas: `receivables-v21-route-payment-review-db.mjs` usa PGlite y verifica
carteras, autorización, rollback, conservación financiera, nuevos abonos,
conflictos, edición/retiro y liquidación bancaria sin duplicados.
`receivables-v21-route-payment-review-ui.mjs` usa el diálogo real con transporte
interceptado, comprueba bloqueo, ADMIN, fallos, borradores y tres tamaños de
pantalla. Ambas forman parte de `npm run test:cxc-v21`.

La prueba aislada de regreso en móvil es `receivables-v21-route-payment-resume.mjs`.
