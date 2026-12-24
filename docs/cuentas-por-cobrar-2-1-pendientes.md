# Cuentas por cobrar 2.1: control de atención para el despliegue

Solicitud original del 4 de diciembre de 2026, inicialmente diferida al despliegue.
El 9 de diciembre el usuario autorizó preparar todo en local y confirmó las reglas
de atención y de ruta. Implementado y comprobado localmente. Posteriormente el
usuario autorizó commit, push y deploy el mismo 9 de diciembre.

## Impedir avanzar sin atender la unidad

- En Cuentas por cobrar 2.1, un usuario que no sea ADMIN no debe poder pasar a
  la siguiente unidad hasta terminar de rellenar o atender la unidad actual.
- ADMIN queda exento de este bloqueo.
- En unidades en estado Libre, deben estar completados los dos checks independientes:
  GPS revisado y confirmación de que no tenga un grupo de facturación creado.
  Los demás estados distintos de Activo exigen únicamente GPS revisado.
  Regla aclarada y publicación autorizada por el usuario el 17 de diciembre de 2026.
- En unidades activas, renta y compromiso del período cumplidos requieren GPS
  revisado y guardado del día en Panamá para avanzar, sin inventar una gestión.
  El check permanece visible fuera del contacto opcional y cuenta en Mañana
  hasta guardarse. Si requieren gestión, debe existir una nota y un
  resultado distinto de Pendiente guardados. No se exige hora de seguimiento.
- Enviar a ruta confirmado, con nota guardada, también permite avanzar. Un
  borrador de ruta o un envío fallido no basta. Ambas reglas fueron confirmadas
  expresamente por el usuario el 9 de diciembre.
- Al implementar, esperar la confirmación del guardado antes de permitir avanzar;
  un error de persistencia no debe dar por atendida la unidad.
- El avance manual y el automático esperan confirmación. Los cambios de contador
  no saltan una unidad incompleta; permanece visible aunque su check la retire
  del grupo. Un error conserva el borrador y permite reintentar el guardado.

## Comprobaciones antes de publicar

- No ADMIN: atención incompleta bloquea el avance; atención completa y guardada
  permite continuar con la siguiente pendiente sin regresar a la primera.
- ADMIN: conserva la navegación libre.
- Libre requiere ambos checks guardados. Los demás estados distintos de Activo
  permiten avanzar con GPS revisado y guardado.
- Un fallo de guardado mantiene la unidad actual y muestra cómo resolverlo.
- Mantener la separación de carteras de Ambar y José y comprobar móvil, tablet
  y laptop.

Implementación: `unitAttention.ts`, `ReceivablesV21Page.tsx` y
`ReceivablesLedgerTable.tsx`. Pruebas: `receivables-v21-unit-attention.mjs` y
`receivables-v21-unit-attention-ui.mjs`. La preparación de la entrega se documenta
en `cxc-v21-preparacion-produccion.md`.

## Buscador y avance de unidades inactivas

El 10 de diciembre de 2026 el usuario confirmó que «rellenar el estado» significa
completar GPS revisado y Sin grupo de facturación. Tras revisar la versión local,
autorizó commit, push y deploy ese mismo día. Comportamiento:

- Buscador por unidad, nombre o cédula para ADMIN y cobradores, dentro de la
  cartera y el grupo seleccionados. Admite nombres sin acentos y unidades o
  cédulas con o sin separadores. Se aplica con Buscar o Enter.
- El cobrador conserva el bloqueo de atención: debe completar y guardar la unidad
  actual antes de buscar otra. ADMIN conserva la navegación libre.
- Completar el último check requerido por el estado solicita avanzar a la siguiente
  unidad de los resultados. Espera el guardado confirmado, sin errores ni diferencias
  con el borrador.
  Si falla, mantiene la unidad y permite reintentar.
- Desmarcar, cambiar de estado o unidad, buscar o navegar manualmente cancela el
  avance pendiente. Cargar checks previos no avanza; la última unidad no vuelve
  al principio.
- Buscador integrado en la cabecera y espaciado compacto para laptop.

Prueba adicional: `tests/receivables-v21-search-review-advance.mjs`, incluida en
`npm run test:cxc-v21`. Usa A08 en una página real con persistencia diferida en
memoria; cubre búsqueda, carteras, filtros, ambos órdenes de checks, confirmación,
error, reintento, desmarcado, recarga, ADMIN y móvil sin escrituras remotas.

## Check de Mañana y avance automático (14 de diciembre de 2026)

Reporte de José: las unidades B no pasan automáticamente al marcar Mañana.
Reproducido con su cartera en una prueba aislada: en «Ver todas», el guardado
confirmaba el check de B01 pero la selección seguía en B01. La solicitud de avance
del checklist estaba limitada a Tarde; no había una excepción específica para B.

Corregido en `ReceivablesLedgerTable.tsx`: Mañana comparte el avance
de Tarde y espera el guardado confirmado y la atención completa de la unidad.
El contador de pendientes conserva su navegación existente, sin un segundo salto.
El usuario autorizó commit, push y despliegue el 14 de diciembre de 2026.
La entrega modifica el frontend y sus pruebas; no requiere migraciones.

Regresión: `tests/receivables-v21-morning-advance.mjs`, incluida en la suite.
Comprueba B01→B02→B03→D01 como José, error y reintento, desmarcar, recarga,
última unidad, aislamiento de carteras, navegación manual ADMIN y cambio de día.
Las pruebas existentes de contacto diario y acceso por turno reflejan el avance
automático de Mañana.
