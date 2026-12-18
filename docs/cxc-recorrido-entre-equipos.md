# Recorrido de cobranza entre equipos

La posición se sincroniza con la cuenta autenticada, por propietario, cartera,
fecha de Panamá y grupo/turno. Se conserva la búsqueda activa y cada recorrido
de Mañana, Tarde y Noche. La copia del navegador permite actualizar desde la
versión anterior sin perder el punto del día.

Antes de montar la cartera se lee la posición compartida. La lectura manda
sobre una copia antigua del dispositivo. Las escrituras incluyen la revisión
leída: un equipo antiguo no puede sobrescribir una posición más reciente.
Los cambios de integrantes por pagos no reenvían un cursor que no ha cambiado.
Los errores de lectura ofrecen reintento sin publicar B01; los de guardado
indican que la posición está pendiente y reintentan al volver la conexión.

Una pantalla que ya está abierta conserva la unidad en la que se está trabajando.
Para retomar cambios hechos desde otro equipo, se vuelve a entrar o se recarga.
No se interrumpe una gestión abierta con saltos de unidad recibidos de otro equipo.

El día siguiente comienza sin los filtros ni posiciones del día anterior y muestra
toda la cartera desde su primera unidad. Los turnos posteriores mantienen las
reglas de pendientes y los bloqueos de gestión existentes.

Migración: `20261218000100_cxc_navigation_cloud.sql`. Tabla y funciones separadas
de gestiones, pagos, saldos y rutas. RLS y las RPC limitan lectura/escritura a la
cuenta autenticada con acceso al propietario; no hay acceso anónimo.

Pruebas: `receivables-v21-navigation-cloud-db.mjs` (SQL aislado) y
`receivables-v21-cross-device-navigation.mjs` (pantalla real en contextos de
escritorio y móvil separados, backend de preferencias simulado). Incluyen
aislamiento, revisiones, lecturas lentas/fallidas, reintentos y reinicio diario.
