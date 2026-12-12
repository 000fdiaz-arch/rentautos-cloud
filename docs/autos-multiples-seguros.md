# Varios documentos de seguro por auto

Seguro permite agregar varios PDF o imágenes de hasta 15 MB por archivo, al crear el auto o desde su ficha. Cada adjunto puede abrirse, descargarse con su nombre original y reemplazarse individualmente. Un fallo conserva los adjuntos anteriores y permite reintentar los pendientes sin duplicar los que ya se guardaron.

Aplicar la migración 20261212000300_fleet_multiple_insurance_documents antes de promover el frontend. Conserva las referencias existentes, añade document_id y mantiene un archivo para Registro único, Revisado y Panapass. Los clientes anteriores deben recargar después de publicar, porque cambia la clave de conflicto.

Validación: npm run build; node tests/fleet-documents-db-test.mjs; node tests/fleet-attachments-save-reopen-ui-test.cjs; node tests/fleet-existing-batch-documents-ui-test.cjs; node tests/fleet-document-content-intake-ui-test.cjs. Las pruebas UI usan FLEET_TEST_URL y servicios simulados. La prueba de descarga compara los bytes originales.
