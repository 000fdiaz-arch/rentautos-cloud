# Cuentas por cobrar 2.1: control de atención para el despliegue

Solicitud original del 4 de diciembre de 2026, inicialmente diferida al despliegue.
El 9 de diciembre el usuario autorizó preparar todo en local y confirmó las reglas
de atención y de ruta. Implementado y comprobado localmente. Posteriormente el
usuario autorizó commit, push y deploy el mismo 9 de diciembre.

## Impedir avanzar sin atender la unidad

- En Cuentas por cobrar 2.1, un usuario que no sea ADMIN no debe poder pasar a
  la siguiente unidad hasta terminar de rellenar o atender la unidad actual.
- ADMIN queda exento de este bloqueo.
- En unidades no activas, deben estar completados los dos checks independientes:
  GPS revisado y confirmación de que no tenga un grupo de facturación creado.
- En unidades activas, renta y compromiso del período cumplidos permiten avanzar
  sin inventar una gestión. Si requieren gestión, debe existir una nota y un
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
- Unidades no activas: un solo check no basta; ambos checks guardados sí.
- Un fallo de guardado mantiene la unidad actual y muestra cómo resolverlo.
- Mantener la separación de carteras de Ambar y José y comprobar móvil, tablet
  y laptop.

Implementación: `unitAttention.ts`, `ReceivablesV21Page.tsx` y
`ReceivablesLedgerTable.tsx`. Pruebas: `receivables-v21-unit-attention.mjs` y
`receivables-v21-unit-attention-ui.mjs`. La preparación de la entrega se documenta
en `cxc-v21-preparacion-produccion.md`.
