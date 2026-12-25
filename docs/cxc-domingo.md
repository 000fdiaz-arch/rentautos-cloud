# Acceso Domingo en Cuentas por cobrar

> Documento histórico. El acceso vigente se describe en
> [Gestionar toda la cartera](cxc-gestionar-toda-la-cartera.md).

El botón **Domingo** permite a los cobradores asignados trabajar todos los autos
en el mismo listado, usando las gestiones, checks y pagos compartidos existentes.
La cartera habitual se recupera con **Volver a mi cartera** o automáticamente
al terminar el domingo en Panamá. La selección se conserva al recargar durante
ese mismo domingo; no se activa sola en domingos posteriores.

El botón permanece deshabilitado los demás días, también para ADMIN. El acceso
habitual de ADMIN a todas las carteras conserva su comportamiento.
Los permisos de edición, el orden de turnos y las protecciones contra cambios
simultáneos siguen aplicándose. La limpieza global continúa reservada a ADMIN.

La migración `20261219000100_cxc_sunday_access.sql` habilita en el servidor
la gestión de todas las carteras y la revisión de pagos ajenos únicamente
durante el domingo para cobradores con edición. Usa la fecha real del servidor,
por lo que alterar el reloj del navegador no permite guardar fuera de ese día.

El despliegue usa la migración indicada y una actualización aislada de la versión
publicada. El informe de publicación y verificación se conserva en
`artifacts/cxc-domingo-deploy-20261219.json`.

Validación: pruebas nuevas de pantalla y SQL, permisos de actividad, revisión
de pagos y coordinación de carteras correctas; compilación de producción correcta.
La pantalla se comprobó con Ambar, José y Yomira, la corrida completa de las
letras A/B/C/D/E/T, recarga,
salida manual, móvil y los límites del domingo en Panamá desde otra zona horaria.
Al cambiar el día también se vuelve a consultar la revisión obligatoria de pagos.

También se comprobaron en la base de producción los permisos reales de los tres
cobradores: gestiones y contactos de los seis grupos con domingo simulado y
rechazo al llegar el lunes. Estos ensayos se revierten por completo y no dejan
registros ficticios ni cambios en cuentas, pagos o clientes. La función publicada
conserva el reloj real del servidor, verificado después del ensayo.

Las pruebas anteriores `receivables-v21-portfolios.mjs` y
`receivables-v21-search-review-advance.mjs` fallan esperando la primera ficha.
Se reprodujeron los mismos fallos retirando el comportamiento de Domingo
durante la compilación del escenario, sin modificar los archivos de aplicación.
