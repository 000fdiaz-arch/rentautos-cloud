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

Las pantallas abiertas reciben los cambios por Realtime. Al recuperar foco o
conexión se vuelve a comprobar la posición; una consulta por minuto cubre caídas
del canal. Las revisiones impiden que una respuesta antigua haga retroceder el
recorrido o que aplicar un cambio remoto vuelva a enviarlo a la nube.

Mientras se escribe, hay un formulario abierto, un guardado o error pendiente,
o la unidad exige completar una gestión, se conserva la unidad actual. Se guarda
el avance remoto más reciente y se aplica automáticamente al quedar libre la
pantalla. Esto incluye búsquedas y turnos, sin recargar ni remontar toda la cartera.

El día siguiente comienza sin los filtros ni posiciones del día anterior y muestra
toda la cartera desde su primera unidad. Los turnos posteriores mantienen las
reglas de pendientes y los bloqueos de gestión existentes.

Migraciones: `20261218000100_cxc_navigation_cloud.sql` y
`20261218000200_cxc_navigation_realtime.sql`. Tabla y funciones separadas
de gestiones, pagos, saldos y rutas. RLS y las RPC limitan lectura/escritura a la
cuenta autenticada con acceso al propietario; no hay acceso anónimo.

Pruebas: `receivables-v21-navigation-cloud-db.mjs` (SQL aislado) y
`receivables-v21-cross-device-navigation.mjs` (pantalla real en contextos de
escritorio y móvil separados, backend de preferencias simulado). Incluyen
aislamiento, revisiones, lecturas lentas/fallidas, reintentos y reinicio diario.
