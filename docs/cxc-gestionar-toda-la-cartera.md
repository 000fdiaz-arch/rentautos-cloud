# Gestionar toda la cartera

El comportamiento de reservas descrito abajo es histórico. El comportamiento vigente se documenta en [Gestión desde varias pestañas](cxc-gestion-varias-pestanas.md): las fichas no se reservan y los conflictos se comprueban al guardar.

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

La ficha queda habilitada automáticamente al abrirla, tanto en la cartera
habitual de cada cobrador como en la completa. No aparecen los botones
**Reservar y trabajar** y **Liberar auto**, ni el aviso de disponibilidad.
La reserva interna se toma y renueva en segundo plano para evitar cambios
simultáneos desde otra vista o equipo; se libera al cambiar de auto o salir.
Los usuarios de solo lectura no toman reservas. Las carteras y sus permisos
conservan su separación.

Solo se muestra un aviso si otra persona ya está gestionando el auto o si no
se puede comprobar la conexión. La ficha se habilita automáticamente cuando
queda disponible o se recupera la conexión, conservando los borradores.
El avance al siguiente disponible espera la confirmación del guardado y
no vuelve a tomar el auto terminado al llegar al final o perder una respuesta.
Los nombres internos de RPC y tabla mantienen `sunday` por compatibilidad.

Al recargar, la sesión de gestión se recupera desde el almacenamiento de la
pestaña para reconocer su reserva anterior. Un bloqueo del navegador que dura
hasta cerrar el documento evita compartir esa sesión si se duplica la pestaña.
Si el navegador no admite ese bloqueo, se mantiene una sesión nueva y exclusiva.
Una pestaña o equipo distinto conserva su propia sesión y espera a que la otra
libere la unidad; una pestaña abierta sigue renovando su reserva.

La migración `20261226000100_cxc_reload_session_recovery.sql` prepara la sesión
antes de habilitar la edición. Al recargar, libera la reserva del ciclo anterior
y limpia su actividad, sin esperar el vencimiento de cinco minutos. La nueva
reserva usa otro token y un número de recarga creciente rechaza respuestas viejas.
Reintentar una preparación ya confirmada no vuelve a liberar la reserva nueva.

Las sesiones del mismo usuario que pertenecen a versiones anteriores se retiran
una sola vez: se liberan sus reservas y no pueden renovar, volver a reservar ni
reactivar actividad. Esas pantallas deben recargarse y conservan sus borradores.
Las sesiones ya registradas de otras pestañas o equipos y las reservas de otros
cobradores se mantienen. Los usuarios de solo lectura no ejecutan la preparación.

Liberar la reserva no elimina checks ni notas. Los cambios confirmados se vuelven
a leer desde la nube; los pendientes se conservan como borradores del usuario y
de su cartera, aun si el respaldo en la cuenta está sin conexión. Al recargar,
los checks y notas pendientes de esa pestaña se recuperan automáticamente,
sin entrar en **Ver gestiones guardadas**. La pantalla espera la carga de los
datos y la nueva reserva antes de aplicarlos; no mezcla borradores de otros
usuarios ni aplica una respuesta atrasada encima de trabajo nuevo.
La recuperación usa la reserva nueva y mantiene la fecha y el turno originales
de los contactos pendientes. Las notas escritas mientras había otro guardado en
curso conservan su versión más reciente. Los conflictos con cambios de otro
equipo requieren revisión antes de reemplazar lo confirmado.
Si la cartera se limpió o cambió la unidad o su estado, el borrador se conserva para revisión
manual. Los formularios que solo contienen una ruta pendiente siguen siendo
opcionales y nunca se publican automáticamente. Si otra sesión tiene la unidad
ocupada, la recuperación automática se pospone y se explica quién la gestiona,
sin bloquear la navegación. El borrador sigue disponible en **Ver gestiones guardadas**.
La espera automática tiene un límite de veinte segundos, también si faltan datos
o una respuesta de conexión. Al vencer, la pantalla permite continuar y conserva
el borrador para revisión manual. Una respuesta tardía o la liberación de la unidad
no aplica el borrador encima del trabajo nuevo.

Aplicar la migración y publicar el frontend como una misma entrega. Los clientes
anteriores que intenten guardar sin reserva recibirán un rechazo del servidor y
deberán actualizar la aplicación.

Validación local: `receivables-v21-full-portfolio-db.mjs`,
`receivables-v21-sunday-access.mjs`, `receivables-v21-sunday-reservations-ui.mjs`
y `receivables-v21-sunday-next.mjs`. Los ensayos usan bases y transportes aislados.
`receivables-v21-reservation-recovery.mjs` reproduce la recarga de Ambar y verifica
la recuperación, el guardado de saldos, el avance automático y la exclusión de
una pestaña que haya copiado el almacenamiento de la original.
`receivables-v21-collector-session-recovery.mjs` mantiene abiertos los tres
cobradores con sus grupos A/T, C/E y B/D. Verifica recarga, checks, guardados
confirmados y avance en los seis grupos, aislamiento de pestañas duplicadas y
reintento de guardado fallido con Yomira en formato móvil.
`receivables-v21-automatic-draft-recovery-safety.mjs` comprueba que una unidad
ocupada y una carga detenida no bloquean la pantalla, que el borrador se puede
retomar después y que las respuestas tardías no reemplazan una búsqueda nueva.
