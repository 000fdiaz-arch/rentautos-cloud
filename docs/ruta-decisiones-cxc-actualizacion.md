# Actualización de Ruta al decidir en Cuentas por cobrar

Las decisiones confirmadas de Cuentas por cobrar actualizan tanto Ruta en calle
como la vista de Ruta dentro de Cuentas por cobrar. Mantener vuelve a Trabajo,
editar actualiza el faltante y retirar elimina la unidad de las listas activas.

La vista escucha los cambios de ruta y las decisiones compartidas de Supabase.
El guardado confirmado también avisa a las pestañas del mismo navegador, sin
trasladar datos de pagos ni asumir que una petición fallida se guardó.

Cada 15 segundos, mientras la pestaña está visible y tiene conexión, se vuelven a
comprobar la ruta y sus reportes. Al volver a la pestaña o recuperar conexión se
comprueban de inmediato. Las consultas se agrupan y se repiten después de una
lectura en curso si llegó una decisión mientras esa lectura estaba pendiente.
Salir de la vista cancela los temporizadores y las escuchas.

No cambia la decisión del cobrador, los recibos, la deuda ni los permisos.
Cuando un pago bancario ya revisado se liquida después en un recibo, la
clasificación conserva el importe visual que se conocía al decidir sobre ese
mismo pago. El faltante sigue usando la aplicación real del recibo. Por ejemplo,
C34 conserva su decisión al pasar de $36 estimados de renta a $34 reales de
renta, $2 de colisión y $0.34 de ahorro; queda en Trabajo con $19 pendientes.
La comprobación exige la identidad del recibo vinculado, el mismo importe
recibido y que la confirmación visual preceda a la decisión y la liquidación sea
posterior. Un pago adicional sigue abriendo una nueva revisión.

El contador lateral incluye los reportes confirmados visualmente hoy, aunque ya
tengan recibo, para reconocer la misma decisión. Conserva los reportes pendientes
y las confirmaciones sin liquidar, y no descarga todo el historial de reportes
liquidados. Usa las mismas reglas de pagos y custodias que Ruta; escucha cambios
y decisiones, comprueba al conectar y se reconcilia cada 15 segundos mientras
está visible. La prueba de interfaz compara el contador real de navegación con
las dos vistas de Ruta, antes y después de emitir el recibo de C34.

Una pestaña que conserva una versión anterior de la aplicación debe cargar la
nueva versión una vez; después las decisiones se actualizan automáticamente.

Validación: `node tests/route-cxc-decision-sync-ui.mjs` comprueba las dos vistas,
confirmación del servidor, errores, pestañas distintas, eventos remotos, lectura
concurrente, recuperación de avisos perdidos, pausa sin visibilidad/conexión y
limpieza al salir. Usa exclusivamente registros y transporte de prueba.

`node tests/c34-payment-decision-cycle.mjs` reproduce C34 con las funciones SQL
reales en PGlite y el formulario real de Ámbar en otra sesión de navegador.
Después del recibo original de $36.34 ($34 de renta), un abono de $2 debe reabrir
la revisión aunque la renta acumulada vuelva a $36. Al mantener, editar o retirar,
las dos vistas y sus contadores pasan de 1 a 0 sin recargar. Incluye fallo de
guardado y pérdida del aviso en tiempo real, recuperada por la comprobación de
15 segundos. No registra pagos en producción. El informe queda en
`artifacts/c34-payment-decision-cycle.json`.

La detección también considera pagos nuevos que no aumentan la renta porque se
aplican a otros cargos o ahorro. Compara sus fechas de creación/confirmación con
la última decisión de esa publicación. La emisión posterior del recibo vinculado
a una transferencia ya revisada conserva su identidad y no abre otra revisión.
Los descuentos y los pagos de otra unidad no cuentan como dinero nuevo de C34.
