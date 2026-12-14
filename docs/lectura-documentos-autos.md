# Lectura y revisión de documentos de autos

La carga y la lectura de adjuntos guardados recorren todas las páginas de cada PDF. Las páginas se renderizan de forma secuencial; se conservan vistas previas y recortes para la revisión, y se liberan los recursos del PDF al terminar. El contenido identifica la categoría del archivo; su nombre solo se utiliza para comprobar la unidad.

El lector utiliza la capa de texto del PDF, OCR y relecturas ampliadas de los campos difíciles. Compara placa, motor, chasis, año y transmisión entre las páginas y los documentos. Las discrepancias no se aplican automáticamente. Dos páginas del mismo archivo no equivalen a dos documentos independientes.

La revisión muestra las distintas lecturas, el archivo, el número de página y el recorte del campo, con opción de ver la página completa. El usuario puede confirmar un valor, corregirlo, dejarlo pendiente o cancelar. Cancelar la revisión del lote detiene la carga antes de subir adjuntos. Los campos existentes de la ficha y las comprobaciones de identidad del auto siguen teniendo prioridad.

## Rendimiento y progreso

Las pólizas pueden identificarse por los títulos de automóvil o accidentes personales seguidos de «Condiciones particulares de la póliza», incluso con el error de OCR «Péliza». El nombre de la aseguradora por sí solo no identifica un seguro. La inspección y el registro conservan prioridad cuando mencionan su póliza.

El motor se verifica aislando el valor de su etiqueta y comparando dos lecturas ampliadas: original y con contraste. Se requieren dos resultados coincidentes con confianza mínima de 75. No se sustituyen caracteres ambiguos (A/4, O/0) por reglas del modelo del vehículo. Si las lecturas discrepan, el resultado original queda pendiente de revisión aunque el OCR inicial le asignara confianza alta. También se reconoce el rótulo abreviado «No. Motor» de las pólizas.

El número de cuenta de Panapass se ingresa manualmente en Datos del auto o en el formulario de datos pendientes. Se conservan los valores ya guardados y los ceros iniciales. El documento se sigue identificando y adjuntando en su categoría. Su número no se extrae del texto, OCR, manuscrito ni IA; tampoco genera una revisión de lecturas. Las cargas y las lecturas de adjuntos guardados excluyen ese campo de sus actualizaciones automáticas, incluso si reciben un resultado antiguo que lo incluye.

Las imágenes se leen a su resolución original. La primera lectura completa se reutiliza para identificar el encabezado y extraer los datos; si el encabezado no se reconoce, se conservan las dos lecturas de respaldo con tratamiento de tinta. Las verificaciones ampliadas de motor, chasis y transmisión siguen activas. Los recortes y las pruebas visuales comparten la imagen decodificada de cada página. Cada PDF se abre una sola vez y se libera al terminar, incluso si falla la lectura.

El lector de texto se conserva hasta 30 segundos después de una lectura correcta para acelerar cargas seguidas. Solo se conserva uno inactivo; las lecturas simultáneas utilizan lectores separados y reinician sus parámetros. Un error descarta el lector afectado.

La barra indica el avance de la **etapa nombrada**, no un porcentaje estimado de tiempo total. En reconocimiento de texto utiliza los eventos reales del motor. Preparación, consultas de segunda lectura y revisión humana muestran una barra indeterminada; nunca se simula un avance hasta el 90 %. Al guardar o descargar, el contador usa los archivos terminados de esa etapa. La lectura solo se marca completa después de resolver la revisión requerida.

`tests/fleet-document-performance-ui-test.cjs` comprueba reutilización, aislamiento, recuperación de errores y progreso con un lector simulado. `tests/fleet-document-image-ocr-ui-test.cjs` comprueba una imagen de 2200 × 3000 píxeles con OCR real; opcionalmente compara tiempos y todos los campos con `FLEET_BASELINE_URL`. La comparación usa la mediana de tres lecturas posteriores a una inicial. Los tiempos de esa imagen de prueba no predicen la duración de otros documentos.

## Segunda lectura con visión

`fleet-document-vision` utiliza OpenAI Responses con una salida JSON restringida. Recibe únicamente imágenes preparadas y los campos pendientes: no recibe nombres de archivo ni sugerencias del OCR que puedan sesgar la lectura. Puede recibir hasta tres recortes además de la página completa. Los documentos se tratan como datos, no como instrucciones. Cada valor requiere una cita visible; los datos ausentes o ilegibles se devuelven como nulos.

La clave permanece en los secretos de Supabase. El navegador no la conoce. El servicio valida el JWT con `auth.getUser`, verifica `can_edit_owner_screen(owner, 'control_units')` y consume un presupuesto atómico de 12 solicitudes por minuto y 120 por día por usuario. Cada análisis intenta como máximo seis páginas con IA. Los fallos o la falta de configuración conservan el resultado del OCR y permiten revisar las excepciones. Una lectura de IA de un solo documento necesita confirmación; dos documentos independientes coincidentes pueden completarla automáticamente.

Panapass no solicita una segunda lectura de IA y los archivos desconocidos tampoco solicitan su número de cuenta. La IA sigue disponible para los demás campos difíciles. No se infiere transmisión por modelo ni color por la foto del vehículo. Las lecturas siguen siendo falibles; ni la coincidencia de dos métodos ni un porcentaje de confianza son garantías de exactitud.

## Activación

1. Aplicar únicamente `20261212000400_fleet_document_vision_quota.sql` al proyecto correcto, registrar su versión y verificar permisos. No ejecutar otras migraciones pendientes como parte de esta activación.
2. Desplegar la función con:

```powershell
supabase functions deploy fleet-document-vision --project-ref jysswspexennlyvqenvn --no-verify-jwt --use-api
```

La verificación del JWT se realiza dentro de la función antes de comprobar configuración o llamar al proveedor; esto admite las claves de firma del proyecto sin depender del verificador antiguo del gateway.

3. Configurar `OPENAI_API_KEY` como secreto de la función. Configurar la clave desde la cuenta de OpenAI mediante un canal seguro; no añadirla a variables `VITE_*`, archivos versionados ni mensajes de chat. El consumo de API requiere facturación en OpenAI, independiente del plan de ChatGPT.
4. Opcionalmente configurar `FLEET_DOCUMENT_VISION_MODEL` (por defecto `gpt-6.3-astra`) y `FLEET_DOCUMENT_VISION_ALLOWED_ORIGINS` (orígenes separados por comas; por defecto `https://rentautos-cloud.vercel.app`). El modelo elegido debe admitir imágenes con detalle original y Structured Outputs.
5. Publicar el frontend y comprobar una lectura autenticada. Sin `OPENAI_API_KEY`, el estado devuelve `configured: false` y el OCR sigue operativo. Las pruebas con proveedor simulado no sustituyen esta verificación autenticada con la API real.

## Validación

Para probar originales privados, `tests/fleet-private-documents-ui-test.cjs` acepta `FLEET_PRIVATE_MANIFEST` con `{ "documents": [{ "path": "ruta-al-pdf", "kind": "seguro" }], "expected": { "engine_serial": "valor-verificado" } }`. Usa OCR real sin visión y reemplaza todos los nombres por nombres opacos antes de leerlos. Los archivos y el manifiesto permanecen fuera del repositorio y del despliegue. `FLEET_TEST_URL` indica el servidor de prueba.

`npm run test:fleet-reading` valida la conciliación, la confirmación de campos, la función, los presupuestos y los formatos existentes. `npm run test:fleet-reading:ui` utiliza `FLEET_TEST_URL` (por defecto `http://127.0.0.1:5282`) con Vite iniciado y conexión de prueba:

```powershell
$env:VITE_SUPABASE_URL='https://fleet-tests.invalid'
$env:VITE_SUPABASE_ANON_KEY='test-public-key'
npm run dev -- --host 127.0.0.1 --port 5282 --strictPort
```

La prueba de interfaz recorre PDF multipágina, datos de una segunda página, identidades contradictorias, la revisión antes de cualquier escritura, cancelación, recortes y uso desde móvil. El proveedor y la persistencia se simulan. Los PDF privados usados para diagnosticar D94 no se incluyen en el repositorio ni en el despliegue.

Documentación del proveedor: [visión](https://developers.openai.com/api/docs/guides/images-vision), [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) e [integración y facturación](https://developers.openai.com/api/docs/quickstart).
