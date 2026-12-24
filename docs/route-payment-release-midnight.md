# Liberación de ruta al cambiar de día

La renta que cubre el mínimo se acumula desde `routeStartedAt` (o `publishedAt`
como respaldo), hasta el día operativo consultado. El cambio de día no reinicia
lo pagado. El caso D99 del 23 de diciembre de 2026 queda cubierto por pruebas
de cálculo, PostgreSQL local y las tres pantallas de Ruta.

Solo cuentan pagos del cliente y unidad de esa publicación. Los pagos anteriores
a su inicio, descuentos, rentas provisionales y fechas futuras quedan fuera.
La confirmación visual bancaria cuenta mientras no tenga un recibo conciliado;
al conciliar, el recibo la sustituye. La renta neta, sin ahorro ni otros cargos,
es la que cubre el mínimo. Las decisiones parciales sobreviven al cambio de día;
un nuevo abono requiere una nueva decisión si el mínimo sigue sin cubrirse.

La carga inicial combina los pagos recientes, el efectivo pendiente de entrega
y los pagos de las publicaciones activas, paginados por la RPC
`read_active_route_payments`. Así un pago no deja de contar por salir de los
300 registros recientes. La RPC exige los mismos accesos de propietario y
pantalla que la lectura operativa de pagos. No modifica pagos ni saldos.

Aplicar antes del frontend, en orden:

1. `supabase/157-route-payments-since-publication.sql`
2. `supabase/158-route-review-cumulative-rent.sql`

Las migraciones fechadas contienen el mismo SQL. La revisión de CxC conserva
`rentPaidToday` como campo compatible, cuyo valor ahora es acumulado para
la publicación. El desglose de pagos recibidos hoy sigue en `amounts` y no
cambia. La interfaz identifica el acumulado como renta desde la publicación.

Validación: `route-payment-midnight-test.cjs`,
`route-payment-midnight-db-test.mjs`, `route-payment-midnight-ui-test.mjs`,
las pruebas de identidad, índice, avisos, decisiones y compatibilidad de
tarjetas existentes; TypeScript y build de producción.
