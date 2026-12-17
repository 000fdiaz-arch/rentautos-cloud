# Recorrido de cobranza por turno

Regla solicitada y publicación autorizada el 17 de diciembre de 2026.

- Mañana es la vista inicial. Recorre toda la cartera asignada en orden numérico,
  desde su primera unidad: A01, A02, …, A99, A100, A101, cuando estén registradas.
  Incluye unidades Contactado, al día y en revisión operativa. Pulsar Mañana
  limpia búsquedas y filtros y vuelve a la primera unidad de la cartera.
- Tarde y Noche recorren únicamente los pendientes del turno seleccionado.
  Una unidad Contactado ya está atendida, aunque conserve deuda o no haya pagado
  (confirmación expresa del usuario). Las unidades sin cobro exigible, con el
  compromiso cubierto o con el check guardado de ese turno quedan fuera.
  Un abono parcial no elimina por sí solo el cobro restante.
- Los contadores mantienen las cifras de contactos pendientes; la cifra de
  Mañana no representa el total de unidades de su recorrido completo.
- Se conserva el orden, la cartera y la confirmación del guardado. Un borrador,
  un error o un check pendiente de confirmación conservan visible la unidad.
  La reclasificación confirmada continúa al siguiente pendiente sin doble salto.
- Al terminar Tarde o Noche aparece «No hay pendientes» para ese turno. No se
  vuelve a empezar ni se rellena la lista con unidades atendidas. Mañana y
  Ver todas permiten revisar la cartera completa.
- Se conservan los bloqueos entre turnos y la revisión operativa: Libre requiere
  GPS y ausencia de grupo de facturación; los demás estados distintos de Activo
  requieren solo GPS.

Prueba: `tests/receivables-v21-shift-traversal.mjs`, incluida en la suite de CxC.
Comprueba A01 a A101, estados operativos, Contactado con deuda, abono parcial,
pago completo, guardados diferidos, error/reintento, reclasificación, fin de
turno vacío, recarga, carteras y móvil. Usa memoria y no realiza escrituras reales.

Esta regla sustituye el recorrido completo de Tarde y Noche documentado en
`cxc-v21-recorrido-completo.md`. No requiere migraciones ni cambios de datos.
