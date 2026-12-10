# Revisión de ruta: pago de hoy y faltante

La tarjeta conserva la distribución, los estilos y las tres acciones de Ruta en
calle. El importe principal es el dinero confirmado recibido hoy, según la fecha
de confirmación en Panamá. El reparto a renta y otros conceptos aparece solo si
se conoce la aplicación del recibo; no se infiere un reparto ausente.

El faltante sigue siendo el máximo entre cero y el objetivo guardado de ruta
menos la renta aplicada a la fecha de hoy. Recibir un pago hoy y aplicarlo a
otra fecha son hechos diferentes. Cuando sus importes difieren, se explica esa
diferencia de fechas. Si el objetivo está cubierto, se evita mostrar una resta
con resultado negativo igual a cero.

Los aumentos de pagos de días anteriores pendientes de decisión se agrupan por
fecha en un desplegable. Lo ya revisado no reaparece como pendiente. El total
recibido hoy incluye también los recibos de hoy que ya se revisaron, para que
el rótulo represente el total del día y no solo el último incremento.

La migración `20261210000300_cxc_v21_route_payment_amounts.sql` añade información
de presentación a la consulta existente. Conserva los eventos, `sourceKey`,
objetivos, decisiones y operaciones de guardado. La función auxiliar no admite
ejecución directa por clientes autenticados o anónimos. Los recibos vinculados
a reportes se consultan por su clave primaria y no duplican el pago del reporte.

Pruebas: `receivables-v21-route-payment-amounts.mjs` cubre B13, medianoche de
Panamá, incrementos, decisiones anteriores y reparto desconocido. Las pruebas
SQL comprueban que todos los campos anteriores sean idénticos después de la
migración y conservan las comprobaciones de carteras, banco, atomicidad y
permisos. Las pruebas de interfaz verifican las tres acciones, el desglose
desplegable, los fallos y los formatos de 1366, 820 y 390 píxeles. Las capturas
quedan en `artifacts/cxc-route-review-b13-*.png` y el informe de la suite en
`artifacts/cxc-v21-test-report.json`.
