# Pérdida de revisiones de Yomira: investigación del 28 de diciembre

Se encontró y reprodujo un defecto del frontend que puede sobrescribir las gestiones de una cartera después de un error de lectura. La limpieza de las 10:00 existe en los registros, pero por sí sola no explica que reaparezcan C01 y C02: sus guardados de gestión ocurrieron después de esa limpieza. La escritura masiva posterior es compatible con el defecto reproducido.

## Hechos comprobados en producción

Todas las horas siguientes son de Panamá (UTC−5). Se verificó la conversión contra el reloj de PostgreSQL. Las consultas operativas fueron de lectura; no se restauraron, marcaron ni desmarcaron unidades reales.

| Hora | Evidencia |
| --- | --- |
| 10:00:06 | `POST clear_cxc_v21_portfolio_management_protected`, respuesta 200, cuenta asignada a Yomira, Android SM-A175F. La petición tardó 261 ms. Coincide con el reinicio de registros a las 10:00:06.690871. |
| 10:03:26 | Lectura de comparación de C01 y guardado protegido inmediatamente posterior, respuesta 204. |
| 10:03:31 y 10:04:05 | Lecturas de comparación de C02 y guardados protegidos inmediatamente posteriores, respuestas 204. |
| 11:26:46 | Lectura completa de gestiones, respuesta 200. |
| 11:26:49 | El adaptador consulta 87 identificadores para preparar un guardado; incluye C01 y C02. |
| 11:26:52 | Guardado protegido de 39.554 bytes desde la cuenta de Yomira y el mismo modelo de Android, respuesta 204. No es una llamada de limpieza. |
| 11:33:12 y 11:33:17 | C01 y C02, respectivamente, vuelven a tener revisiones operativas completas guardadas. |

En la lectura tomada a las 11:40, 75 registros de la cartera todavía conservaban fechas de actualización entre 11:26:52 y 11:26:58; 59 no tenían `status` y solo 7 conservaban un objeto de revisión operativa. Los demás registros pudieron ser modificados de nuevo antes de esa lectura: esas cifras no son un conteo exacto de las filas originales del POST.

C01 figura en Taller y C02 en Custodia. Sus pendientes corresponden a revisión operativa, con GPS y confirmación del auto; no se deben diagnosticar únicamente consultando la tabla de contactos por turno. Las revisiones completas estaban conservadas al consultar ambas unidades a las 11:50.

La función SQL publicada de limpieza sí elimina los contactos de hoy de la cartera y retira sus revisiones operativas. No se encontró una tabla `cron.job`. El frontend inspeccionado solicita la limpieza desde la confirmación de «LIMPIAR GESTION»; existe además un manejador antiguo de cierre de corte sin referencia en la interfaz actual. No se encontró una programación horaria o reintento persistente de esa limpieza.

La identidad autenticada demuestra qué cuenta realizó la petición, no quién tenía el teléfono ni cuándo pulsó un botón. La discrepancia entre la hora que recuerda Yomira y la del servidor no queda resuelta por esos datos. No se debe atribuirle la escritura masiva como una acción intencional.

## Defecto reproducido

En `loadStreetManagementFromCloud`, al fallar la consulta se ejecutaba:

```ts
applyStreetManagementData(streetManagementDataRef.current, false);
```

Ese respaldo podía ser antiguo o estar vacío. Reemplazaba los registros visibles, pero conservaba la base de comparación confirmada. Al volver a consultar correctamente, `mergeRemoteManagement` interpretaba las diferencias del respaldo como ediciones locales pendientes y las preservaba. El autoguardado terminaba enviando eliminaciones de campos, incluidas revisiones ya confirmadas, para muchas unidades. La comparación CAS del servidor no lo impedía: el cliente acababa de leer la versión vigente antes de proponer esas eliminaciones.

Se reprodujo el problema con la fuente archivada del despliegue `dpl_BcFyEX3zWahCMPDi7tWVQGhYHwYj`, verificada como publicada a las 11:13. Sin edición del usuario ni llamada de limpieza, un fallo de lectura seguido de reintento generó un guardado de 18 unidades en la cartera simulada de Yomira y retiró las revisiones de C01 y C02. La reproducción es aislada y no hizo peticiones a producción.

## Corrección

Se retiró la aplicación del respaldo en el bloque de error. Una lectura fallida conserva la última información confirmada y las ediciones pendientes, muestra el error y espera una consulta correcta. No se cambia la operación de limpieza solicitada expresamente.

La regresión comprueba el fallo de lectura y la reconexión para Ámbar, José y Yomira, en 390 y 1366 píxeles: cero escrituras de gestión y conservación íntegra de estados, notas y revisiones. Otra prueba verifica que entrar, pasar por las 10:00, reconectar, recargar y cancelar el diálogo de limpieza no invoquen su RPC.

La corrección no recupera automáticamente revisiones que ya fueron sobrescritas. No se deben inventar marcas a partir del número de peticiones exitosas. La publicación y la evaluación de recuperación se registran en informes separados de la investigación.

## Límites y pruebas

Los logs HTTP consultados no incluyen el cuerpo del guardado masivo ni un historial completo de antes y después. No prueban por sí solos un fallo de red del teléfono: un error local puede no alcanzar el servidor. Por tanto, el mecanismo está demostrado en reproducción y coincide con el patrón observado, pero no permite reconstruir todos los valores anteriores ni certificar el número exacto de pendientes mostrado en el instante del salto.

Evidencia:

- `artifacts/yomira-limpieza-servidor-20261228.json`: petición de limpieza, identidad, tiempos y límites.
- `artifacts/yomira-c01-c02-incidente-20261228.json`: secuencia de los dos autos y escritura masiva.
- `artifacts/yomira-published-read-failure-reproduction-before-20261228.json`: eliminaciones producidas por la fuente publicada en el ensayo aislado.
- `artifacts/yomira-read-failure-fix-validation-20261228.json`: resultados de validación local.

Pruebas añadidas a las suites general y de gestión optimista:

```powershell
node tests/receivables-v21-management-read-failure-preserves-checks.mjs
node tests/receivables-v21-clear-trigger-investigation.mjs
```
