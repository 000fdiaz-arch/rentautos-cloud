# Concepto de las cuotas: renta o piezas

El administrador puede cambiarlo desde **Clientes → Más acciones → Editar → Plan y Cobranza → Concepto de las cuotas** y guardar los cambios. Los demás usuarios ven el concepto sin selector y conservan la marca al editar otros datos.

`Client.installmentConcept` identifica las cuotas existentes como `rent` o `parts`; no crea cargos ni cambia importes, saldos o cuotas. Los registros sin el campo se tratan como renta. En CxC 2.1, piezas muestra «Pagando piezas» junto a la unidad y clasifica al cliente como antiguo.

Los nuevos pagos conservan `Payment.installmentConcept` como dato histórico. Cambiar el cliente después no reclasifica los recibos anteriores. El alquiler provisional conserva su concepto de alquiler.

Los recibos con snapshot `parts` eligen automáticamente el diseño vertical aprobado (formato `history`), tanto en pantalla como al copiar o descargar la imagen. Esta selección se resuelve en el componente y en el exportador compartidos, sin depender de la pantalla que emite el recibo. El resto de conceptos conserva el formato solicitado.

## Base de datos

Antes de habilitar el cambio en producción, aplicar `supabase/migrations/20261229000100_client_installment_concept_admin.sql` y después `supabase/migrations/20261229000200_client_installment_concept_trigger_privileges.sql` (también disponibles como `supabase/161-client-installment-concept-admin.sql` y `supabase/162-client-installment-concept-trigger-privileges.sql`). La segunda cierra los permisos EXECUTE que Supabase puede otorgar por defecto a los roles de la API.

La migración utiliza `has_role('admin')`, que comprueba el rol y el estado activo. Protege INSERT y UPDATE de `clients_cloud`, incluidos RPCs con `security definer` y upserts. Los editores pueden mantener la marca existente al guardar otros campos. El trigger de pagos obtiene el concepto del cliente guardado y conserva el snapshot original al editar o volver a guardar un recibo.

## Revisión local

Ejecutar `node scripts/preview-piezas.mjs` y abrir `http://127.0.0.1:5193/dev/cuotas-piezas.html`. La pestaña Clientes monta el formulario real con datos de ejemplo guardados solo en ese navegador. «Rol de prueba» simula administrador o editor únicamente en esta página de desarrollo. Supabase está deshabilitado en ese proceso.

Pruebas: `node tests/client-installment-concept.mjs`, `node tests/client-installment-concept-db.mjs` (Postgres local en memoria) y `node tests/client-installment-concept-ui.mjs` (requiere la vista local en ejecución).
