# Recorrido completo por unidad

Actualización del 17 de diciembre de 2026: Mañana conserva el recorrido completo
y comienza en la primera unidad; Tarde y Noche muestran solo sus pendientes.
La regla vigente y sus comprobaciones se detallan en `cxc-recorrido-por-turno.md`.
El comportamiento descrito a continuación corresponde a la entrega anterior.

El recorrido de gestión conserva todas las unidades de la cartera, ordenadas por
unidad, incluso si ya están Contactado, pagaron hoy o tienen checks guardados.
Los filtros explícitos del panel de filtros y el buscador siguen delimitando
los resultados consultados.

Los contadores conservan sus cifras y permiten localizar el primer caso de cada
grupo dentro de los resultados actuales. No recortan la lista de Anterior y
Siguiente. Un grupo vacío conserva la unidad visible y muestra un aviso.

Guardar Contactado o un check con avance automático continúa en la unidad
inmediatamente siguiente de esa lista completa, después de la confirmación y
respetando los bloqueos de atención. Una actualización de pago o de gestión
no elimina unidades ni mueve por sí sola la selección. La última no vuelve a
la primera. Las carteras permanecen separadas.

Regresión: `tests/receivables-v21-complete-traversal.mjs` comprueba C03 → C04 → C05
con C04 Contactado, contadores, cambios en vivo, error y reintento de guardado,
móvil y cambio de cartera. Usa datos aislados, sin peticiones remotas.

Cambio del 15 de diciembre de 2026. No requiere migraciones ni cambios de datos.
El resultado de publicación se registra en
`artifacts/cxc-recorrido-completo-deploy-20261215.json`.
