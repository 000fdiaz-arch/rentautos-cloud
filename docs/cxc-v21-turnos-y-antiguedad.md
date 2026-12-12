# Cuentas por cobrar 2.1 — turnos y Antigüedad y saldos

Cambios locales solicitados el 8 de diciembre de 2026. Sin commit, push,
publicación ni migraciones remotas.

- Quien no sea ADMIN debe completar los checks de Mañana de las unidades
  activas pendientes de gestión de su propia cartera para acceder a Tarde. Noche exige
  Mañana y Tarde completas. El cálculo usa toda la cartera, no el filtro visible.
- Las unidades que ya figuran como Contactado se consideran atendidas y no
  vuelven a asignarse por no tener un check de turno. Corrección del 8 de
  diciembre tras comparar la lista de José con el criterio anterior. Se
  conservan intactos sus checks guardados. Las casillas se ven también en esas
  unidades para consulta. Los contadores de turno cuentan checks pendientes;
  los contadores de resultado conservan su clasificación independiente.
- El último check habilita el turno siguiente solo después de guardarse. Un
  error de carga o guardado no habilita turnos. Desmarcar un check anterior
  vuelve a bloquear los siguientes, conservando sus marcas ya guardadas.
- El bloqueo se aplica al acceso del contador, al filtro efectivo, a las
  casillas y al manejador de guardado. ADMIN queda exento de este orden. Los
  horarios de turno existentes se conservan.
- Esto no implementa el bloqueo pendiente del botón Siguiente por notas/GPS/
  atención completa: esa mejora sigue diferida al despliegue en
  `cuentas-por-cobrar-2-1-pendientes.md`.
- Antigüedad y saldos se abre desde la cabecera y reutiliza el mismo componente
  de 2.0, con saldo de renta, filtros, orden, agrupación, estado de ruta y Excel.
  Respeta la cartera y muestra consulta pendiente/error sin inventar ausencia
  de abonos. Las marcas manuales del reporte usan una clave local de 2.1 por
  propietario/cartera/día y no completan los checks de los turnos.
- Desde la revisión local del 12 de diciembre, cada grupo de antigüedad tiene
  su propio Todos: marca o desmarca únicamente las filas visibles de ese grupo.
  El estado completo o parcial se calcula por grupo y conserva las marcas de
  otros grupos y de filas ocultas por filtros. En Lista completa, Todos actúa
  sobre todas las filas visibles de esa lista.
- En la revisión local del 12 de diciembre, los filtros, el orden, Restaurar
  orden, Limpiar filtros, Limpiar checks y Excel operan por grupo. Los filtros
  se abren desde Filtros de este grupo y un grupo sin resultados conserva sus
  controles para corregirlos. Los totales superiores suman los resultados
  visibles. Cambiar a Lista completa y volver conserva los filtros y el orden
  de cada grupo durante la sesión. La pertenencia a ruta se consulta para
  mostrar exclusivamente unidades fuera de ruta, sin columna ni selector de
  estado de ruta; el Excel tampoco incluye esa columna.
- Cada cabecera permite Contraer/Expandir su grupo sin perder filtros ni
  checks. Muestra el progreso de checks de todo el grupo, incluidas las filas
  ocultas por filtros. Todos con check aparece únicamente cuando todas las
  unidades del grupo están marcadas y sigue visible al contraerlo.
- La lista contempla exclusivamente unidades activas, antes de formar los
  grupos. Los demás estados no cuentan en unidades, saldos, checks completos
  ni Excel; se retiró el selector que permitía incluirlos. Los filtros por
  grupo solo operan dentro de este conjunto de unidades activas.
- La copia local de los checks reales sigue funcionando como se documentó en
  `cxc-v21-copia-local-checks.md`.
- Desde el 9 de diciembre, las unidades al día con renta y compromiso del período
  tampoco se vuelven a exigir como gestión. Véase `cxc-v21-cumplimiento-periodo.md`.
