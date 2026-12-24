# Recorrido de cobranza por turno

Regla actualizada el 19 de diciembre de 2026: el contador de Mañana muestra
los contactos pendientes del turno y las revisiones operativas pendientes.

- Mañana es la vista inicial. Mañana, Tarde y Noche recorren únicamente los
  pendientes del turno seleccionado, en orden numérico. Pulsar Mañana limpia
  búsquedas y filtros y recupera la posición dentro de sus pendientes.
  Una unidad Contactado ya está atendida, aunque conserve deuda o no haya pagado
  (confirmación expresa del usuario). Las unidades sin cobro exigible, con el
  compromiso cubierto o con el check guardado de ese turno quedan fuera.
  Un abono parcial no elimina por sí solo el cobro restante.
- La primera corrida incluye también unidades sin cliente activo o con estado
  operativo distinto de Activo que tengan revisión pendiente. Libre requiere
  GPS y ausencia de grupo de facturación; los demás estados requieren GPS.
  Solo se retiran cuando se confirma el guardado de todos los checks exigidos.
  No se agregan a los contactos de Tarde/Noche ni a los resultados de cobranza.
- El recorrido por turno conserva primero la unidad pendiente anterior en orden
  numérico dentro de su cartera. El buscador permite consultar cualquier unidad
  de la cartera seleccionada aunque la gestión actual esté pendiente, guardándose
  o con error. Buscar abre Ver todas, sin limitar los resultados al turno ni
  agregar unidades pendientes que no coincidan con la búsqueda. Limpiar la
  búsqueda vuelve al listado completo. Buscar no completa ni marca gestiones;
  Anterior y Siguiente conservan los controles de atención de la ficha visible.
  Cada turno exige su propio check confirmado.
  Una nota o un resultado provisional (No responde, Recordatorio o Llamar más
  tarde) no sustituyen ese check. Contactado y el envío a ruta confirmado
  conservan sus reglas de gestión completada.
- Los contadores mantienen las cifras de contactos pendientes y cada turno
  muestra esas mismas unidades. Ver todas conserva la cartera completa.
- Se conserva el orden, la cartera y la confirmación del guardado. Un borrador,
  un error o un check pendiente de confirmación conservan visible la unidad
  durante el recorrido normal; una búsqueda explícita permite consultar otra.
  La reclasificación confirmada continúa al siguiente pendiente sin doble salto.
- Al terminar cualquier turno aparece «No hay pendientes» para ese turno. No se
  vuelve a empezar ni se rellena la lista con unidades atendidas. Ver todas
  permite revisar la cartera completa.
- Se conservan los bloqueos entre turnos y la revisión operativa: Libre requiere
  GPS y ausencia de grupo de facturación; los demás estados distintos de Activo
  requieren solo GPS.

Pruebas: `tests/receivables-v21-morning-pending.mjs` y
`tests/receivables-v21-shift-traversal.mjs`, incluidas en la suite de CxC.
El buscador se comprueba con `tests/receivables-v21-search-review-advance.mjs`:
cobrador y ADMIN, unidad/nombre/cédula, cartera ajena, guardados pendientes y
fallidos, limpieza de búsqueda y tres tamaños de pantalla, sin peticiones reales.
Comprueba A01 a A101, estados operativos, Contactado con deuda, abono parcial,
pago completo, guardados diferidos, error/reintento, reclasificación, fin de
turno vacío, recarga, carteras y móvil. Usa memoria y no realiza escrituras reales.

Esta regla sustituye el recorrido completo de Tarde y Noche documentado en
`cxc-v21-recorrido-completo.md`. No requiere migraciones ni cambios de datos.
