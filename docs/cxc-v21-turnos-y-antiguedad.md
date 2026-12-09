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
- La cabecera Check ofrece Seleccionar todos para marcar o desmarcar solo las
  filas de los filtros actuales, también al agrupar por antigüedad. Indica una
  selección parcial y conserva las marcas de filas ocultas por otros filtros.
- La copia local de los checks reales sigue funcionando como se documentó en
  `cxc-v21-copia-local-checks.md`.
- Desde el 9 de diciembre, las unidades al día con renta y compromiso del período
  tampoco se vuelven a exigir como gestión. Véase `cxc-v21-cumplimiento-periodo.md`.
