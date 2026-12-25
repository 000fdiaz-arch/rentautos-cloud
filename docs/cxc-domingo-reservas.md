# Reservas de autos para la gestión de domingo

> Documento histórico. Las reservas ahora se aplican todos los días; véase
> [Gestionar toda la cartera](cxc-gestionar-toda-la-cartera.md).

Ambar, José y Yomira pueden consultar todos los autos. Para editar una ficha
el domingo deben pulsar **Reservar y trabajar**. Los otros dos ven el nombre
del cobrador y los campos bloqueados; pueden consultar o pasar a otro auto.
La reserva protege la unidad física, incluso con clientes anteriores, cambios
de identificación o alquiler provisional.

La reserva se libera al cambiar de auto, salir de este espacio o pulsar
**Liberar auto**. No se permite liberarla con un guardado pendiente o fallido.
Una ventana cerrada o desconectada deja de renovar su reserva y el servidor la
deja vencer en cinco minutos. Una respuesta atrasada no puede recrear una reserva
liberada ni guardar con la reserva que ya tomó otro cobrador.

Los domingos se requiere una reserva también en la cartera habitual, para que
esa vista no permita trabajar al mismo tiempo un auto reservado en Domingo.
Los demás días se conserva el flujo habitual. La fecha se verifica en el servidor
con la zona America/Panama.

Los cambios se guardan usando la reserva vigente de esa sesión. Si no puede
comprobarse o renovarse, la edición se bloquea y los borradores se conservan.
Las reservas se actualizan en vivo y se vuelven a consultar cada cinco segundos.
Los equipos renuevan su reserva cada veinte segundos mientras el espacio sigue
abierto. Cada sesión puede reservar un solo auto a la vez.

La migración es `20261219000200_cxc_sunday_unit_reservations.sql`. Agrega una
tabla con RLS y RPC de consulta, toma, renovación y liberación. Las escrituras
protegidas de gestión y contactos comprueban actor, sesión, auto, vencimiento e
identificador de reserva; las escrituras directas a la tabla no están permitidas.
No cambia saldos, cuotas, clientes, cuentas ni permisos de las otras pantallas.

Pruebas: exclusión de tres cobradores y dos equipos de una misma cuenta,
alias físicos, alquiler provisional, guardados con reserva ajena o vencida,
liberación, renovación atrasada, toma tras desconexión, corrida por seis grupos,
fecha de Panamá, permisos, interfaz con tres contextos separados y formato móvil.
La publicación y su comprobación se registran en
`artifacts/cxc-domingo-reservas-deploy-20261219.json`.
