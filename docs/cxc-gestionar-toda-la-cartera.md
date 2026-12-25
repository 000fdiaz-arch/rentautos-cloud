# Gestionar toda la cartera

El botón **Gestionar toda la cartera** reemplaza **Domingo**. Está disponible
todos los días para cualquier usuario con permiso de editar Cuentas por cobrar,
incluso si no tiene cartera asignada. Los usuarios de solo lectura no pueden
activarlo. La selección se conserva al recargar y al cambiar de día, separada
por cuenta y usuario. Los usuarios asignados pueden volver a su cartera habitual.

La migración `20261225000100_cxc_full_portfolio_access.sql` elimina las
restricciones de calendario, rol y asignación para gestionar el alcance `all` y
revisar sus pagos. El servidor exige el permiso de edición de esta pantalla y
acceso a la cuenta propietaria. La organización de carteras y la limpieza global
conservan sus permisos existentes.

Las reservas de autos se aplican todos los días, tanto en la cartera habitual
como en la completa. Hay que reservar un auto antes de editarlo, para evitar que
otro usuario lo modifique desde la otra vista. Se conservan el vencimiento, la
renovación, la liberación, los borradores y el avance al siguiente disponible.
Los nombres internos de RPC y tabla mantienen `sunday` por compatibilidad.

Aplicar la migración y publicar el frontend como una misma entrega. Los clientes
anteriores que intenten guardar sin reserva recibirán un rechazo del servidor y
deberán actualizar la aplicación.

Validación local: `receivables-v21-full-portfolio-db.mjs`,
`receivables-v21-sunday-access.mjs`, `receivables-v21-sunday-reservations-ui.mjs`
y `receivables-v21-sunday-next.mjs`. Los ensayos usan bases y transportes aislados.
