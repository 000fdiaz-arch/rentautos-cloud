# Último abono de Otros cargos

La carga global consulta todos los puntos de control mediante páginas ordenadas por `client_id`. Una página corta no se interpreta como el final: se continúa hasta recibir una página vacía, incluso si PostgREST configura un límite menor que 1.000 filas. Un error en cualquier página impide marcar la carga como completa.

Al cobrar efectivo en Ruta se consultan en paralelo el cliente, la configuración y su punto de control individual actualizado. El cálculo automático conserva el identificador del abono anterior en `otherChargesRetentionEvent.checkpointPaymentId`, también después de guardar y recuperar la copia local. JSON `null` indica que se comprobó que no existe un abono anterior.

La migración `20261225000200_other_charges_retention_checkpoint_guard.sql` añade una validación antes de insertar pagos automáticos que acumulan días. Bajo el bloqueo del cliente, compara ese identificador con el punto de control del servidor. Un historial incompleto, una pantalla antigua sin el identificador o un pago simultáneo que cambió el último abono hacen fallar toda la transacción. La pantalla pide actualizar antes de volver a registrar el pago. Los reinicios manuales y el ciclo «cuando paga» conservan sus reglas. Los reintentos del mismo recibo conservan su idempotencia. Para pagos retroactivos se busca el último abono aplicable a su fecha.

Se debe publicar la interfaz compatible antes de activar la migración. Las pestañas que ya estaban abiertas deben actualizarse si reciben el aviso del último abono.

Regresión D76: retención de $3 diarios, último abono el 22/12/2026 y pago de $38 el 25/12/2026. Debe aplicar $9 a Otros cargos y $29 a renta, incluso sin tener el historial completo cargado.

Validación:

- `node tests/other-charges-retention-complete-read-test.cjs`
- `node tests/other-charges-retention-checkpoint-guard-db-test.mjs`
- `node tests/tmp-other-charges-cycle-accumulation-test.cjs`
- `node tests/other-charges-weekly-day-test.cjs`
