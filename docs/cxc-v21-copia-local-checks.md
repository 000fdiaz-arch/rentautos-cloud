# Copia local de contactos para desarrollar Cuentas por cobrar 2.1

El usuario confirmó el 7 de diciembre de 2026 que quiere copiar los checks
reales de la pantalla original y probar cambios sin alterar esas marcas.

- Solo en Vite DEV y localhost/127.0.0.1/IPv6 local, 2.1 copia los contactos de
  hoy desde `daily_contact_attempts_cloud` y las marcas antiguas de
  `street_management_items_cloud`. Las filas modernas, incluidos los
  desmarcados explícitos, prevalecen sobre las antiguas.
- La copia está separada por propietario y fecha en localStorage; conserva
  cambios al recargar. Desde el 9 de diciembre, incorpora los checks operativos
  al entrar, volver a la pantalla, reconectar, recibir cambios en vivo y cada
  minuto. Solo actualiza marcas que no se hayan editado en esta copia local;
  también refleja desmarcados y eliminaciones del original en esas marcas.
  Un check de mañana elimina únicamente el pendiente de mañana, sin inventar
  un resultado global Contactado ni completar tarde/noche.
- Marcar o desmarcar escribe únicamente esta copia. La pantalla original
  mantiene sus adaptadores y sus datos. No se ejecuta una migración de datos.
- Actualizar copia confirma el reemplazo de pruebas locales, vuelve a consultar
  el origen y conserva la copia anterior si la lectura falla o hay un conflicto.
- En este modo, Limpiar checks de prueba desmarca solo los checks locales;
  no ejecuta la limpieza de gestiones, notas ni rutas del original.
- La copia corresponde a los checks de contacto por mañana/tarde/noche.
  No convierte pagos, estados de Autos ni Enviar a ruta en datos de prueba.
  No usar esas acciones para probar aislamiento de contactos.

Antes de publicar, revisar con el usuario este modo de prueba: fuera de DEV
localhost, los adaptadores conservan el comportamiento operativo compartido.
Mantener también las instrucciones de despliegue pendientes en
`cuentas-por-cobrar-2-1-pendientes.md` y `cxc-v21-organizar-carteras.md`.
