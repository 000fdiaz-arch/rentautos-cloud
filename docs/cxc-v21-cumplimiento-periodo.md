# Gestión según cumplimiento del período — Cuentas por cobrar 2.1

Solicitud del 9 de diciembre de 2026. Mantener en local, sin publicar ni cambiar
saldos, recibos o gestiones operativas guardadas.

- Si no hay renta pendiente ni otros cobros exigibles y el compromiso de otros
  cargos del período está cubierto, la unidad sale de los contactos Pendientes,
  Tarde y Noche. En Mañana permanece hasta guardar GPS revisado del día en Panamá.
  No se inventa un Contactado ni se marca un check de contacto para lograrlo.
- Se conserva y muestra el saldo acumulado de otros cargos. Para A40, $725 no
  equivale a exigir $725 ahora: un compromiso semanal de $20 cubierto con $20
  aplicados a otros cargos se muestra como cumplido.
- Se usan fechas aplicadas y asignaciones reales a otros cargos; nunca el bruto
  recibido, la renta, ahorros, descuentos, pagos de otro cliente ni alquileres
  provisionales. Los parciales del mismo período se suman y los IDs se deduplican.
  La comprobación usa centavos y no descuenta dos veces el abono del saldo actual.
- Diario: días de lunes a sábado; el último ciclo de sábado comprende domingo.
  Semanal: día propio del compromiso, o día semanal del contrato, con lunes por
  defecto. Quincenal: 15 y 30, o último día de febrero. Mensual: día del contrato,
  ajustado al fin de mes y al lunes si cae domingo. Se consideran cargos nuevos
  que aún no alcanzan su primer vencimiento. Cuando paga no impone una cuota
  independiente entre pagos.
- No se declara cumplido un compromiso sin configuración, con renta pendiente,
  con multas/boletas/mora exigibles sin cubrir o si faltan datos para verificarlo.
  Los errores de lectura y asignaciones incompletas se muestran como verificación,
  no como saldo cero ni como un cobro confirmado.
- Se reutiliza la lectura semanal paginada y, solo cuando hace falta, se consulta
  por cliente la parte anterior de su período. No se descarga un mes de pagos de
  toda la flota. Cambios/anulaciones se revalidan con los mismos permisos de lectura.
- Ver todas y el historial siguen disponibles. El panel de gestión queda como
  contacto opcional cuando está al día; la información no se borra. Las revisiones
  GPS/facturación de unidades no activas mantienen sus reglas.
- En activas al día (sin saldo, compromiso cubierto o aún no exigible), GPS revisado
  se muestra fuera del contacto opcional. El avance espera el guardado confirmado;
  un error permite reintentar. Se exige una nueva revisión el día siguiente. ADMIN
  mantiene su navegación libre. La revisión no cambia saldos ni marca Contactado.

Las instrucciones pendientes de despliegue y la copia local de checks mantienen
su alcance; esta mejora no autoriza commit, push, deploy ni escrituras remotas.
