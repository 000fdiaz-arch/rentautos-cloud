# Envío a ruta al primer intento

El guardado protegido comparaba el registro normalizado de la pantalla con el
JSON original de la base de datos. Al leer una gestión antigua sin
`isRouteTagged`, la pantalla añade `isRouteTagged: false`. Al intentar cambiarlo
a `true`, el guardado consideraba que `undefined` y `false` eran versiones
distintas y emitía `CXC_WRITE_CONFLICT` sin enviar la escritura.

La recuperación de conflictos conservaba los datos de ruta como borrador para
revisarlos y retiraba la marca optimista. Por eso se cerraba el formulario y
volvía a aparecer «Enviar a ruta». El siguiente intento partía del registro
actualizado y podía guardarse.

La comparación ahora usa la misma normalización de lectura para ambas
versiones. La escritura mantiene el JSON original como condición de
compare-and-set y conserva los campos no modificados. Los cambios reales de
otro equipo siguen produciendo un conflicto.

Se reprodujo el rechazo antes de la corrección con el adaptador real y con la
página completa. Las pruebas anteriores sustituían ese adaptador o comenzaban
sin registro previo, por lo que no ejercitaban esta diferencia.

Validación: `receivables-v21-management-activity-data.mjs` comprueba valores por
defecto, la condición original de guardado y conflictos reales;
`receivables-v21-route-single-attempt.mjs` usa la página, los borradores y el
adaptador de guardado reales con transporte simulado, en escritorio y móvil.
Una sola confirmación guarda y publica una vez. No se modifican datos remotos.
