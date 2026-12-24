# Recorrido de cobranza entre equipos

La posición se sincroniza con la cuenta autenticada, por propietario, cartera y
grupo/turno. Se conserva la búsqueda activa y cada recorrido de Mañana, Tarde y
Noche, también al cerrar la aplicación, cambiar de equipo o cambiar de día.
La migración recupera la última posición guardada por la versión anterior.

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
o la unidad exige completar una gestión, se conserva la unidad actual y sus datos.
Si el equipo termina una gestión local, confirma su guardado y queda libre, publica
su posición con prioridad sobre la navegación anterior. Así, cuando ambos equipos
trabajan, prevalece el que confirma y termina de último. Cada finalización tiene
un identificador único: repetir una petición cuya respuesta se perdió no permite
recuperar la prioridad sobre otra gestión posterior. Aplicar una posición remota
no cuenta como una nueva gestión. Sin una gestión local nueva, al quedar libre se
aplica el avance remoto más reciente, incluidas búsqueda y turno.

El recorrido no se reinicia por calendario. Solamente «Limpiar gestión» reinicia
la cartera correspondiente: Mañana, sin búsqueda ni filtros y desde la primera
unidad, mostrando todas las unidades. El reinicio se confirma en la misma
transacción que la limpieza y se sincroniza con los demás equipos cuando quedan
libres. La limpieza de una cartera no reinicia las otras. Las fechas reales de
facturación, contacto y pagos conservan sus reglas habituales.

«Limpiar gestión» se deshabilita si otro equipo está editando o tiene un formulario,
un guardado o un error pendiente en la misma cartera. Las demás carteras siguen
independientes. El servidor vuelve a comprobar la actividad al confirmar y rechaza
también los intentos de versiones anteriores. La reserva se obtiene antes de activar
los controles de gestión, se renueva mientras se trabaja y se libera al terminar y
confirmar los cambios. Una pestaña cerrada deja de bloquear al vencer su reserva.
Las limpiezas y reservas usan el mismo bloqueo transaccional. Los guardados de gestión
y contacto comprueban además la generación de la cartera: una pestaña suspendida
no puede restaurar checks anteriores a una limpieza. Mientras haya edición, los
datos remotos se aplazan y los borradores permanecen en la pantalla.

Los cambios pendientes se guardan de forma síncrona en el equipo después de cada
cambio del formulario y se respaldan en la cuenta con conexión. Cada copia tiene
un identificador y una secuencia propios; un reintento antiguo no sobrescribe una
versión reciente ni vuelve a abrir una copia terminada. Los borradores están
separados por propietario, cobrador y cartera, y no caducan al cambiar de día.

Al abrir la aplicación con una sesión autorizada para editar Cuentas por cobrar,
las copias locales de ese propietario y cobrador, de todas sus carteras, entran
automáticamente en una cola compartida de respaldo. Esto funciona aunque se abra
otra pantalla, con el selector de recuperación abierto o al continuar sin retomar
la gestión. También se revisan al recuperar conexión, volver a la pantalla y en
los reintentos periódicos. Se conserva el identificador y la secuencia original;
el respaldo no abre formularios, no adquiere una reserva de gestión ni modifica
los datos confirmados. Una copia de otro equipo permanece separada. Las versiones
ya confirmadas no se reenvían en cada intervalo y las respuestas antiguas no
reemplazan una versión local más reciente. Los cierres pendientes se sincronizan
para resolver únicamente las versiones de origen que habían recuperado.

Al volver a entrar se abre directamente la cartera, sin mostrar la lista de
gestiones guardadas ni esperar su lectura. Los borradores locales y de la cuenta
se consultan en segundo plano y el trabajo nuevo queda protegido desde el inicio.
«Ver gestiones guardadas» permite abrir la lista voluntariamente, con la unidad,
fecha y los cambios guardados. Un fallo al leer borradores tampoco abre la lista;
el mismo botón permite consultar el error y reintentar. Se recuperan notas, horas incluso incompletas, checks pendientes y
formularios de ruta, importes, comentarios y estado de unidad. Primero se lee
la información confirmada actual. Si el mismo dato cambió en otro equipo se
conservan ambas versiones y el cobrador elige cuál usar. Los campos que no editó
mantienen su valor actual. Los guardados tampoco dan por confirmado un cambio
omitido por una versión más reciente del servidor.

Las preparaciones de ruta vuelven a formularios para revisión, sin publicar rutas
al recuperar. Los checks pendientes conservan su fecha original, incluso al
retomarlos otro día. Si la cartera fue limpiada mientras la app estaba cerrada,
el borrador sigue disponible y se pide revisar antes de retomarlo sobre la cartera
actual. Una copia se resuelve cuando no quedan campos, formularios ni guardados
pendientes; resolver una copia recuperada no borra trabajo posterior en el equipo
original. Cerrar la app mantiene el plazo habitual de la reserva de actividad:
el borrador guardado no bloquea indefinidamente «Limpiar gestión».

Migraciones: `20261218000100_cxc_navigation_cloud.sql` y
`20261218000200_cxc_navigation_realtime.sql` y
`20261218000300_cxc_navigation_completion_and_manual_reset.sql` y
`20261218000400_cxc_management_activity_guard.sql` y
`20261218000500_cxc_management_drafts.sql`. Preferencias separadas
de gestiones, pagos, saldos y rutas. RLS y las RPC limitan lectura/escritura a la
cuenta autenticada con acceso al propietario; no hay acceso anónimo.

Pruebas: `receivables-v21-navigation-cloud-db.mjs` (SQL aislado) y
`receivables-v21-cross-device-navigation.mjs` (pantalla real en contextos de
escritorio y móvil separados, backend de preferencias simulado). Incluyen
aislamiento, revisiones, lecturas lentas/fallidas y reintentos. Las pruebas
`receivables-v21-navigation-completion-db.mjs` y
`receivables-v21-navigation-live-state.mjs` verifican la prioridad al terminar,
la idempotencia, continuidad entre días y el reinicio manual atómico.
`receivables-v21-management-activity-db.mjs` y
`receivables-v21-management-activity-ui.mjs` verifican el bloqueo por actividad,
confirmaciones abiertas antes de la edición, guardados fallidos y recuperación,
aislamiento por cartera, caducidad y rechazo de escrituras anteriores al reinicio.
Si el cliente salió de la cartera o la unidad tiene otro cliente, la recuperación
se detiene antes de aplicar cambios. El borrador permanece guardado y consultable,
incluso al continuar sin retomarlo; no se asigna al nuevo cliente de esa unidad.

Las pruebas `receivables-v21-management-drafts-{model,db,reopen,contact,conflict,unavailable,autobackup}.mjs`
cubren cierre real del navegador antes del guardado, recuperación local sin respaldo
en línea, formularios desde un equipo independiente, aislamiento entre cobradores,
cambio de día, conflictos con nuevas teclas durante un guardado y recuperación
después de una limpieza. Los fixtures no hacen solicitudes ni escrituras financieras
reales.
