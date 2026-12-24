# Mínimos diarios de ruta

Mientras una publicación diaria siga pendiente, su mínimo incorpora las nuevas
cuotas netas de renta generadas por el cierre: mínimo anterior más renta nueva,
menos pagos aplicados a renta desde la publicación. Un mínimo de $10 publicado
el martes pasa a $40 el miércoles cuando se genera una cuota de $30; si ya se
abonaron $5 a renta, quedan $35.

La fuente son las corridas completadas y sus snapshots de saldo de renta.
Las corridas pendientes o revertidas, las fechas futuras, los domingos sin
cuota y lo cubierto con adelantos no aumentan el mínimo. Los domingos que sí
se cobran por contrato se incluyen cuando tienen una cuota generada. Una
reparación duplicada del mismo día no vuelve a sumar esa cuota. Esto no genera
cargos ni modifica los saldos o recibos del cliente.

Antes de incorporar una cuota posterior, el servidor comprueba si el mínimo
ya se había cubierto con los pagos confirmados hasta el día anterior. Si se
había cumplido, la publicación queda retirada por pago y no se reactiva por
cuotas futuras. Una nueva publicación comienza su propio cálculo. Los planes
semanales, quincenales y mensuales conservan su mínimo.

Las correcciones explícitas del mínimo establecen un nuevo importe base e
incluyen las cuotas conocidas hasta ese día. El estado de cálculo se conserva
por propietario, cliente y publicación en una tabla interna sin acceso directo
desde sesiones de la aplicación. La RPC exige acceso al propietario y a Ruta,
CxC o Pagos; solo puede recalcular importes derivados de cargos ya existentes.

Se actualiza al cargar la ruta, antes de revisar pagos y confirmar banca,
antes de registrar pagos diarios y cada minuto mientras la aplicación está
visible. CxC deja al servidor el retiro automático de las publicaciones diarias
para no liberar una unidad con un importe local anterior a la nueva cuota.

Aplicar `supabase/159-route-daily-minimum-growth.sql` antes del frontend. Su
migración equivalente es `20261224000400_route_daily_minimum_growth.sql`.
Pruebas: `route-daily-minimum-db-test.mjs` y `route-daily-minimum-ui-test.mjs`,
además de las regresiones de pagos, medianoche y decisiones de ruta existentes.
