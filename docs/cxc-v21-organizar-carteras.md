# Organizar carteras de Cuentas por cobrar 2.1

Revisión local solicitada por el usuario. No se aplicó ninguna migración remota.

- ADMIN puede crear o renombrar cobradores, vincular cuentas existentes y mover
  letras. La cuenta puede quedar pendiente; eso no crea usuarios ni concede acceso.
- Distribución inicial: Ambar A/C, José B/D, Nuevo cobrador E/T. El tercer nombre
  y su cuenta se eligen desde el panel, sin modificar código.
- Una letra y una cuenta solo pueden pertenecer a un cobrador. No se permite
  quitar un cobrador mientras tenga letras; primero deben reasignarse.
- El panel consulta el inventario canónico de Autos con `loadControlUnits` y
  muestra únicamente las letras de sus unidades. No deriva letras de clientes,
  textos como «Libre» ni asignaciones antiguas. No existe una cartera L en el
  inventario actual. Si falla la consulta, conserva el borrador y permite reintentar;
  no exige asignar letras inventadas. Al guardar elimina de la distribución las
  letras sin unidades, conservando los nombres, las cuentas y las letras vigentes.
- Durante Vite DEV en localhost se guarda siempre en el navegador, con una clave
  por propietario, incluso si la tabla ya está disponible. No escribe la
  distribución remota ni se sincroniza con otros equipos mientras se prueba.
- Fuera de localhost, una tabla ausente, un error de lectura o una configuración
  inválida bloquean la vista; no se abre automáticamente toda la cartera.
- La nube usa revisiones para rechazar cambios simultáneos. Un fallo al guardar
  conserva el borrador y no anuncia éxito.
- En producción, si todavía no existe una distribución compartida, los operadores
  esperan a que ADMIN la guarde: no se asignan las carteras predeterminadas.
- Descargar distribución y Cargar distribución trasladan un borrador JSON entre
  entornos de la misma cuenta, sin checks de prueba. Cargar no escribe en la nube;
  ADMIN debe revisar y guardar. Rechaza archivos de otro propietario y conserva
  el borrador si el archivo es inválido.

## Antes del futuro commit, push y deploy

1. Mantener la regla de navegación ya preparada localmente indicada en
   `cuentas-por-cobrar-2-1-pendientes.md`.
2. Verificar la base `20261207000100_cxc_v21_portfolios.sql` y aplicar la validación
   incremental `20261209000400_cxc_v21_portfolio_accounts.sql` únicamente durante
   un despliegue autorizado. SQL rechaza cuentas inactivas, de otro propietario,
   ADMIN o sin permiso de edición de cobranza, incluso si se evita la interfaz.
3. En la futura versión de producción, ADMIN debe cargar el archivo descargado
   de localhost y guardar la distribución. No confundir el borrador local con
   datos ya compartidos. Verificar después desde otra sesión de operador.
4. Comprobar que la cuenta elegida pertenezca al propietario y tenga acceso a
   Cuentas por cobrar. El panel no altera los permisos del perfil.

La distribución controla la interfaz de 2.1. No sustituye las políticas RLS de
datos compartidos existentes ni modifica Cuentas por cobrar original/2.0.
