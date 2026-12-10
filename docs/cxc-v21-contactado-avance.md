# Avance al guardar Contactado

Cambio del 10 de diciembre de 2026. Publicación autorizada después de las pruebas.

En «Ver todas», cambiar Resultado del contacto a Contactado solicita pasar a la
unidad siguiente. La tabla espera el registro confirmado, sin errores, guardados
en curso ni diferencias con el borrador actual. Conserva los bloqueos de atención
del usuario no ADMIN. La navegación manual de ADMIN sigue disponible.

Cambiar a Pendiente, navegar a otra unidad o cambiar de grupo cancela la solicitud;
una confirmación tardía no salta otra unidad. La última unidad no regresa a la
primera. Cargar registros que ya estaban Contactado tampoco solicita avance.
Los grupos de pendientes conservan su avance existente por salida del grupo.

Validación: `tests/receivables-v21-contacted-advance.mjs` utiliza la página real con
guardados diferidos en memoria. Comprueba confirmación, fallo, nota obligatoria,
borradores nuevos, cancelación, ADMIN, última unidad y grupos sin doble salto.
No escribe en producción.

## Avance al marcar Tarde

En «Ver todas», marcar el check de Tarde también solicita pasar a la siguiente
unidad después de confirmar su guardado. Conserva los bloqueos de atención y
no cambia el resultado de gestión. Desmarcar, un error, cambiar de grupo o día
y navegar manualmente cancelan la solicitud. La última unidad no vuelve al inicio.
Los grupos de pendientes mantienen su avance por salida del grupo, sin doble salto.

Validación: `tests/receivables-v21-daily-contact.mjs` comprueba guardado diferido,
fallo y reintento, desmarcado, recarga, última unidad, cobrador, ADMIN y navegación
manual antes de una confirmación tardía. Usa un backend aislado sin escrituras reales.
