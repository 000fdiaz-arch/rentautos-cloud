# Crecimiento de la cartera sin cambiar límites

El tamaño de una página limita la cantidad transferida en cada consulta; no limita el número total de clientes. La carga de los últimos abonos usa el cursor `client_id` y continúa hasta recibir una página vacía. No compara el total con 1.012, 2.000 ni otra capacidad fija. Incluso si el servicio entrega páginas más pequeñas, la consulta continúa.

El cobro en Ruta consulta directamente el punto de control del cliente que se va a cobrar. Ese paso no necesita recorrer la cartera completa. La validación del servidor también comprueba únicamente ese cliente y bloquea el guardado si se omitió un abono anterior.

`node tests/other-charges-retention-growth-test.cjs` verifica carteras vacías, fronteras de página y más de 100.000 clientes sintéticos. Alterna los tamaños de respuesta y añade un cliente durante la consulta para comprobar que el cursor continúa correctamente. Esta es una prueba funcional de paginación, no una medición de rendimiento de producción.

La carga de prueba puede aumentarse sin editar código:

```powershell
$env:RENTAUTOS_RETENTION_STRESS_CLIENTS = '250000'
node tests/other-charges-retention-growth-test.cjs
```

No es necesario aumentar un límite de clientes al crecer la cartera. El consumo total de memoria y el tiempo de una carga global siguen dependiendo del volumen; las consultas individuales al cobrar evitan que cada pago dependa de ese recorrido.
