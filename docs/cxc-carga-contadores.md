# Carga de los contadores de cuentas por cobrar

La implementación usa `read_cxc_v21_payment_snapshot`: una consulta consistente
para los pagos de la semana y los períodos anteriores que necesitan los
compromisos. Devuelve únicamente identidad, fecha, importes y desglose, usando
los índices de fecha y cliente existentes. El historial completo sigue disponible
en su pantalla habitual.

El arranque ya no espera el temporizador de 150 ms. Los eventos de foco no
descartan una lectura en curso. Los cambios reales en pagos siguen exigiendo una
lectura posterior antes de publicar resultados. La comprobación al establecer la
suscripción se hace en segundo plano después del primer resultado completo.

Un pago con desglose incompleto queda en estado `review`, con la unidad visible
en el aviso «Pagos por revisar». No se considera deuda exigible ni compromiso
cumplido, y no deja los contadores cargando indefinidamente. La unidad conserva
el acceso a su historial para revisar el pago.

## Verificación del 12 de diciembre de 2026

- Interfaz local controlada: 470 unidades, una consulta de pagos, contadores
  disponibles en 570 ms en la ejecución de la batería. Este tiempo incluye la
  interacción del test y no representa la latencia de la web pública.
- Producción actual, lectura HTTP con service role: 1.150 pagos, 12 consultas,
  1.467 ms y 1.215 ms; 1.292.132 bytes de datos serializados sin compresión.
- Nueva consulta SQL equivalente sobre esos datos reales: 33,597 ms de ejecución
  dentro de PostgreSQL; 419.166 bytes de JSONB. Consulta ejecutada con
  `--read-only`, sin instalar la función ni modificar datos de producción.
- Pruebas con PostgreSQL aislado: permisos comparados con la política existente,
  cuenta ajena, usuario inactivo/anónimo, rangos inválidos, períodos anteriores,
  importes y desglose conservados, sin modificar pagos.
- Pruebas de lectura: 1.151 pagos en una petición, respuestas incompletas,
  duplicados, ámbito incorrecto, errores, cancelación y compatibilidad temporal
  con el historial paginado.

## Publicación

Aplicar únicamente
`supabase/migrations/20261212000200_cxc_payment_snapshot.sql` y publicar la
aplicación. No es necesario ejecutar las demás migraciones locales pendientes.
La función es de lectura, mantiene la comprobación de cuenta/perfil/pantalla del
historial y deniega el acceso anónimo. No modifica saldos, pagos ni políticas de
las tablas. Si la función aún no está instalada, la aplicación usa las lecturas
anteriores; en ese caso la mejora de red todavía no se obtiene.

El objetivo de menos de un segundo requiere medir la pantalla publicada con la
sesión real. Los 34 ms del SQL no incluyen red, autenticación, carga inicial de
clientes ni descarga de la aplicación. No se presenta una cifra local como una
garantía de latencia en producción.
