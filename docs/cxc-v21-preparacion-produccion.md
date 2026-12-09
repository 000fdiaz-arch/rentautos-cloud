# Cuentas por cobrar 2.1 — preparación y entrega

Preparación local completada el 9 de diciembre de 2026. Posteriormente el usuario
autorizó commit, push y deploy. Las pruebas de guardado usan fixtures o PGlite;
las migraciones de esta entrega se aplican explícitamente y por separado.

## Reglas confirmadas e implementadas

- No ADMIN no cambia de unidad ni de contador hasta terminar la actual. Las
  unidades con renta y compromiso cumplidos permiten continuar. Las que requieren
  gestión necesitan una nota y un resultado guardados; ruta confirmada con nota
  también sirve. No se exige hora. ADMIN conserva navegación libre.
- Unidades no activas: ambos checks guardados y correspondientes al estado actual
  (GPS y ausencia de grupo de facturación). Un estado anterior no completa uno
  nuevo. Un borrador o un error no habilitan el avance.
- La selección sigue la unidad física cuando cambia su cliente o su identificador
  canónico; archivar el cliente o cambiar el estado no salta la revisión del carro.
- Se distingue el estado optimista de la confirmación del servidor. Los errores
  conservan la unidad y ofrecen reintento. Una unidad incompleta no desaparece
  solo por salir de la lista de checks pendientes.
- Los contadores sin pago de hoy distinguen únicamente saldo de renta, no cargos,
  multas ni boletas. Los grupos y turnos siguen limitados a la cartera.
- En DEV local, checks y distribución de carteras son copias de prueba. El
  guardado de notas, estado del auto, pagos y rutas conserva los adaptadores
  operativos: no usar estas acciones en la flota real para probar la versión.

## Carteras y usuarios

Se comprobaron mediante lectura las cuentas activas de Ambar, José y Yomira con
acceso de edición a cobranza. La distribución A/C, B/D y E/T está preparada en
`.tmp/cxc-v21/carteras-para-importar.json`, dentro del área local ignorada por Git.
Ese archivo contiene los identificadores de las cuentas; no se incluye en Git.
La entrega guarda esa distribución en Supabase después de validar las cuentas.

Organizar carteras permite descargar/importar el JSON, valida propietario y
estructura y conserva el borrador ante errores. En producción sin configuración
compartida los operadores esperan al ADMIN. La comprobación directa anterior al
deploy confirmó que faltaba crear la tabla: el preflight ahora usa GET y valida
el estado HTTP, porque HEAD podía ocultar el error de una tabla inexistente.

## Dependencias de base de datos de esta entrega

1. `20261207000100_cxc_v21_portfolios.sql`: base de carteras, revisiones y permisos.
   Comprobar historial antes de repetir.
2. `20261209000300_cxc_v21_atomic_clear.sql`: limpieza de checks/gestión en una
   operación, solo ADMIN con edición, fecha actual de Panamá, rechaza pantallas
   desactualizadas y conserva notas y rutas. También elimina el fallback legacy
   de los checks de hoy para que no reaparezcan. Un fallo revierte la operación.
3. `20261209000400_cxc_v21_portfolio_accounts.sql`: validación incremental de
   cuentas activas vinculadas al propietario y con edición de cobranza, aplicable
   aunque la tabla ya existiera. La interfaz excluye cuentas de solo lectura.

No ejecutar un push global de migraciones desde el workspace principal: contiene
preparaciones de otros módulos. Aplicar solo las dependencias enumeradas cuando
el usuario autorice el despliegue. La consulta paginada de pagos y el cambio
canónico de estado del auto ya están disponibles; el preflight no invoca RPC de
escritura para comprobar su existencia.

La interfaz de carteras organiza la pantalla; no sustituye las políticas de
acceso compartido existentes de las pantallas original y 2.0.

## Copias aisladas y verificación

Ensayo inicial: `C:/Users/Gedler3000/.codex/worktrees/cxc-v21-preproduccion/rentautos-cloud-master`.
Parte del mismo commit base y contiene solo 2.1, los cambios enumerados en
`release/cxc-v21-manifest.json` y dependencias compartidas. AppShell se reconstruye
desde la base incorporando solo la ruta nueva. No incluye los cambios de OCR,
documentos, agenda de siniestros, facturación ni IndexedDB de otros trabajos.

Entrega final: `C:/Users/Gedler3000/.codex/worktrees/cxc-v21-produccion/rentautos-cloud-master`.
Se detectó que producción ya incluía cambios locales además de su commit Git.
Por eso la entrega final parte de los 945 archivos de esa versión, verificados
contra sus hashes de Vercel. `release/production-baseline.json` registra esa base.
El primer commit la conserva; el siguiente agrega exclusivamente la mejora 2.1.
Se volvió a ejecutar la suite completa sobre esta integración con producción.
FleetStatusModal se incluye como dependencia de la edición de estado de 2.1,
con cierre bloqueado mientras se guarda y accesibilidad del diálogo.

- `node scripts/prepare-cxc-v21-release.mjs --build` actualiza la copia aislada y
  compila; no instala dependencias, no copia .env ni publica. Para esta revisión
  node_modules está enlazado al instalado en el workspace original.
- `npm run test:cxc-v21` ejecuta la suite aislada. Resultados detallados en
  `artifacts/cxc-v21-test-report.json` de la copia revisada.
- `node scripts/check-cxc-v21-readiness.mjs --owner <propietario>` revisa tablas,
  funciones y distribución con consultas de lectura, sin ejecutar las funciones
  de cambio de estado o limpieza. Su informe queda en artifacts; un pendiente
  devuelve código distinto de cero. No imprimir ni incluir las credenciales.

## Activación autorizada

El usuario autorizó aplicar/verificar los SQL indicados, guardar la distribución,
hacer commit, push y deploy. La comprobación de permisos de las cuentas usa
lecturas autenticadas; no registra contactos ni pagos de prueba en producción.
El ensayo local en modo producción verifica que no se importe
automáticamente una copia de checks de prueba ni se recurra a carteras locales.

Antes de activar, conservar el identificador de la versión anterior para poder
restaurar el frontend si hiciera falta. No borrar tablas de carteras ni gestiones
como mecanismo de vuelta atrás; la limpieza global es una acción ADMIN separada.
