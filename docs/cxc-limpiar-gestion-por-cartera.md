# Limpiar gestión por cartera

Cada cobrador con edición de cobranza puede usar **Limpiar gestión** sobre su
cartera asignada. La confirmación muestra el nombre y las letras de esa cartera.
ADMIN conserva la limpieza general en Todos y puede limpiar una cartera concreta.
Las cuentas de lectura y las cuentas sin cartera no reciben el botón.

La operación por cartera es una RPC atómica nueva. El servidor obtiene la
asignación por el usuario autenticado y la revisión guardada de la distribución.
No acepta reemplazos de registros propuestos por el navegador. Deriva las
identidades desde clientes, alquileres provisionales y autos sin cliente activo;
no utiliza una letra o una unidad suministrada por la solicitud para autorizar.

Se limpian los estados vivos y los checks de hoy de esa cartera. Se conservan
notas, topes de deuda prioritarios, checks históricos y rutas. La gestión y los
checks de otras carteras o propietarios no cambian. Si falla una escritura, la
transacción completa se revierte; la interfaz espera la confirmación y conserva
la pantalla ante fallos. Una gestión o distribución desactualizada se rechaza.

La copia local de desarrollo limpia solo los checks de prueba de las unidades
de la cartera actual. Nunca utiliza la limpieza general remota como sustituto.

La migración `20261210000400_cxc_v21_clear_own_portfolio.sql` instala la operación
y su función interna de identidad. No modifica datos al instalarse. La limpieza
general anterior continúa restringida a ADMIN. La verificación de producción
instala y comprueba las funciones sin ejecutar una limpieza sobre datos reales.

Pruebas: `receivables-v21-clear-portfolio-db.mjs` cubre las tres carteras,
identidades canónicas y provisionales, aislamiento, permisos, conflictos,
conservación de rutas/notas/historial y rollback. La prueba UI del mismo nombre
verifica el botón, la confirmación específica, el guardado confirmado, los
fallos y los formatos de escritorio/móvil con datos y transporte de prueba.
