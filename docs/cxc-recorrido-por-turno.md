# Recorrido de cobranza por turno

Regla actualizada el 18 de diciembre de 2026: el contador de Mañana muestra
únicamente los pendientes del turno, por solicitud del usuario.

- Mañana es la vista inicial. Mañana, Tarde y Noche recorren únicamente los
  pendientes del turno seleccionado, en orden numérico. Pulsar Mañana limpia
  búsquedas y filtros y recupera la posición dentro de sus pendientes.
  Una unidad Contactado ya está atendida, aunque conserve deuda o no haya pagado
  (confirmación expresa del usuario). Las unidades sin cobro exigible, con el
  compromiso cubierto o con el check guardado de ese turno quedan fuera.
  Un abono parcial no elimina por sí solo el cobro restante.
- Los contadores mantienen las cifras de contactos pendientes y cada turno
  muestra esas mismas unidades. Ver todas conserva la cartera completa.
- Se conserva el orden, la cartera y la confirmación del guardado. Un borrador,
  un error o un check pendiente de confirmación conservan visible la unidad.
  La reclasificación confirmada continúa al siguiente pendiente sin doble salto.
- Al terminar cualquier turno aparece «No hay pendientes» para ese turno. No se
  vuelve a empezar ni se rellena la lista con unidades atendidas. Ver todas
  permite revisar la cartera completa.
- Se conservan los bloqueos entre turnos y la revisión operativa: Libre requiere
  GPS y ausencia de grupo de facturación; los demás estados distintos de Activo
  requieren solo GPS.

Pruebas: `tests/receivables-v21-morning-pending.mjs` y
`tests/receivables-v21-shift-traversal.mjs`, incluidas en la suite de CxC.
Comprueba A01 a A101, estados operativos, Contactado con deuda, abono parcial,
pago completo, guardados diferidos, error/reintento, reclasificación, fin de
turno vacío, recarga, carteras y móvil. Usa memoria y no realiza escrituras reales.

Esta regla sustituye el recorrido completo de Tarde y Noche documentado en
`cxc-v21-recorrido-completo.md`. No requiere migraciones ni cambios de datos.
