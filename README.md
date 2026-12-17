# TOTK Save Studio

Aplicación local para Linux, construida con Rust y Tauri 2. Selecciona tu carpeta
de partidas de **The Legend of Zelda: Tears of the Kingdom**, identifica cada slot
por su captura y edítalo con todas las funciones del editor de Marc Robledo.

## Usar la aplicación

Abre la AppImage en `target/release/bundle/appimage/`, o ejecuta:

```bash
./scripts/run-linux.sh
```

1. Pulsa **Elegir carpeta**. Puedes seleccionar `profile`, `save`, la carpeta del
   perfil o un `slot_XX` individual. También puedes pegar la ruta y actualizar.
2. Elige una tarjeta. La captura, fecha, tipo de guardado, corazones, rupias y
   tiempo jugado permiten identificarla.
3. Modifica lo que necesites. Pulsa **Guardar** o `Ctrl+S` para escribir directamente
   en el `progress.sav` de ese slot.
4. Para recuperar un estado anterior, abre **Respaldos** y pulsa **Restaurar**.

Cierra el juego antes de editar y vuelve a cargar el slot después de guardar.
La app edita archivos; el emulador puede conservar otra versión en memoria y
sobrescribirlos al guardar. Si detecta un cambio externo, la app impide sustituir
esa versión y ofrece recargar o exportar la edición a otro destino.

Las capturas se extraen de `caption.sav` y se conservan tal como las tomó el juego.
Editar posición o equipo no genera una captura nueva. Los demás archivos del slot
no se modifican.

La versión 0.2 usa una barra de partida compacta y navegación lateral por
categorías. Los inventarios tienen búsqueda sin acentos (`Ctrl+F`), cantidades
junto a cada objeto y campos etiquetados para el equipo. `Escape` limpia la
búsqueda; filtrar no modifica la partida. **Añadir material** abre un selector
centrado con miniaturas, búsqueda y cantidad antes de confirmar. El resumen
agrupa lo esencial y deja las herramientas de progreso, mapa y autoconstrucción
en paneles desplegables. Los rótulos secundarios tienen mayor contraste. Las
transiciones son breves y respetan la preferencia de movimiento reducido del
sistema. El lanzador elige la AppImage compilada más reciente.

## Respaldos y configuración

Los datos se guardan en `$XDG_DATA_HOME/io.github.totk-save-studio`, o, normalmente,
en `~/.local/share/io.github.totk-save-studio`:

- `settings.json`: última carpeta utilizada.
- `backups/<identificador-del-slot>/<respaldo>/progress.sav`: copia original.
- `manifest.json`: ruta de origen, fecha, tamaño y SHA-256 de cada respaldo.

Guardar sin cambios no escribe archivos. Los respaldos no se borran
automáticamente. Restaurar también respalda el archivo que se va a sustituir.
Si falla el respaldo, se cancela el guardado. La sustitución usa un archivo
temporal en la misma carpeta, sincronización y renombrado atómico.

## Desarrollo

Se necesitan Rust estable, Node.js 22 o posterior, npm, GTK 3 y WebKitGTK 4.1.
El frontend funciona sin servidores externos, fuentes remotas ni descargas de
datos del editor. Los enlaces externos solo se abren si los pulsas.

```bash
npm ci
node scripts/bundle-libraries.mjs
npm run app:dev
```

En Bazzite se recomienda compilar dentro de Distrobox. El contenedor Fedora
necesita `webkit2gtk4.1-devel gtk3-devel openssl-devel librsvg2-devel
libxdo-devel patchelf file desktop-file-utils`. Después:

```bash
./scripts/build-linux.sh fedora
```

La AppImage se genera en `target/release/bundle/appimage/`. Esta primera versión
se orienta a Bazzite/Fedora x86_64; la estructura permite ampliar plataformas.

## Pruebas

```bash
cargo test -p totk-core
npm test
cargo build -p totk-core --examples
npm run test:ui
```

Las pruebas de interfaz crean sus propias partidas en carpetas temporales y usan
el motor Rust real para explorar, abrir, guardar y restaurar. Para probar con
copias temporales de una carpeta existente y un Chrome instalado:

```bash
CHROME_PATH=/opt/google/chrome/chrome \
TOTK_FIXTURE_ROOT=/ruta/al/profile/save npm run test:ui
```

`TOTK_FIXTURE_ROOT` es de solo lectura: se copian `progress.sav` y `caption.sav`
a un directorio temporal distinto en cada prueba. Ningún save personal se incluye
en el repositorio ni en la AppImage. Sin esa variable se usa el ejemplo público
del editor original y miniaturas públicas con metadatos sintéticos.

La comparación opcional byte a byte contra el código original se activa con
`TOTK_UPSTREAM_ROOT=/ruta/al/checkout-original`. La prueba nativa adicional se
ejecuta con `python3 scripts/native-smoke.py` dentro del contenedor, con
WebKitWebDriver, Xvfb y tauri-driver disponibles. También acepta
`TOTK_APP_BINARY=/ruta/a/la/AppImage` y `APPIMAGE_EXTRACT_AND_RUN=1` para verificar
el paquete distribuible. Sus escrituras también se limitan a archivos temporales.

Diagnóstico de metadatos sin modificar archivos:

```bash
cargo run -p totk-core --example inspect -- /ruta/a/save
```

## Organización y procedencia

- `crates/totk-core`: lectura binaria acotada, descubrimiento, respaldos y escritura.
- `src-tauri`: comandos nativos, sesiones y diálogos de archivo.
- `src`: galería, historial y comunicación con el editor aislado.
- `public/vendor`: código y assets del editor, con licencias y atribuciones.
- `public/editor-bridge.js`: integración y sincronización del editor normal y avanzado.

Créditos: la edición de partidas integra y adapta el editor web de Marc Robledo, [marcrobledo/savegame-editors](https://github.com/marcrobledo/savegame-editors/tree/master/zelda-totk).
Revisión fijada: `2afd6b7cd1189395f044748510571d0fbefbbbbb`.
Consulta `public/vendor/UPSTREAM.md` para las modificaciones de integración.
Para actualizar de forma reproducible, prepara un checkout de la nueva revisión,
ejecuta `python3 scripts/prepare-editor.py /ruta/al/checkout`, vuelve a empaquetar
las bibliotecas y repite las pruebas. No se actualiza el editor automáticamente.

La compatibilidad del editor incluye los formatos 1.0, 1.1.x/1.2.x y 1.4.x.
Los formatos personalizados deben superar la validación estructural del motor
y la del editor. Un archivo que no pasa las comprobaciones aparece con su error.
La validación binaria y de interfaz no sustituye una prueba de carga en el juego.


## Versión 0.3: configuración y edición guiada

La primera apertura muestra un asistente de idioma, carpeta de partidas y carpeta
de respaldos. Puede terminarse sin elegir partidas. **Ajustes** permite cambiar
estas preferencias después, tanto desde la galería como desde el editor. La app
incluye las 13 variantes del editor original y todas las traducciones están en
el paquete: no requiere conexión para cambiar de idioma. Los nombres de objetos
proceden de sus catálogos originales; las etiquetas nuevas y las traducciones de
interfaz que faltaban están en `public/locales/`. Se pueden corregir esos JSON sin
modificar los identificadores técnicos. Las traducciones adicionales se generaron
con asistencia automática y pueden necesitar ajustes de terminología regional.

La carpeta de partidas es el origen que se explora; Guardar escribe directamente
en el slot abierto. El destino de respaldos se usa exactamente como se muestra en
Ajustes. Si se cambia, se copian **todos** los registros válidos del destino anterior,
se verifican tamaño y SHA-256 y solo entonces se activa la nueva ruta. Los originales
se conservan y las copias idénticas ya existentes se reutilizan. Un conflicto o fallo
conserva la configuración anterior; una copia interrumpida puede reintentarse. Los
respaldos deben estar fuera de la carpeta de partidas. Si un destino personalizado
se desconecta o desaparece, se bloquea el guardado para poder corregirlo en Ajustes.

La configuración anterior se lee sin perder `last_root`. El asistente aparece una
vez tras actualizar y mantiene español latino como idioma inicial de instalaciones
existentes. La ubicación predeterminada de los respaldos sigue siendo
`$XDG_DATA_HOME/io.github.totk-save-studio/backups`.

- **Añadir objeto** y pulsar el nombre de un objeto abren el catálogo con búsqueda,
  iconos y confirmación. Los objetos apilables existentes suman unidades; el equipo
  se añade como una entrada independiente. Se respetan los límites de cada objeto.
- **Editar** abre un borrador de atributos. Aceptar aplica el cambio a la sesión;
  Cancelar lo descarta. Los atributos menos frecuentes quedan en un desplegable.
- **Seleccionar** permite fijar cantidades, reparar equipo, quitar deterioro,
  mejorar un nivel o borrar los objetos compatibles. Seleccionar visibles respeta
  la búsqueda y la selección se limpia al cambiar el filtro o categoría. El motor
  conserva su restricción de no eliminar la última entrada de una bolsa.
- `Ctrl+K` abre accesos a categorías, rupias, corazones, Ajustes y Respaldos;
  `Ctrl+F` busca en la categoría y `Ctrl+S` guarda la sesión.
- **Respaldos** en la galería permite elegir un slot sin cargar primero el editor.
  **Descartar** ofrece recargar el archivo que está en disco.

Las pruebas nuevas comprueban migración y restauración desde la nueva ubicación,
configuración persistida, cobertura y marcadores de traducción en los 13 idiomas,
cancelación de borradores y modificaciones limitadas a la selección. La prueba
nativa también recorre el asistente, cambia el destino y bloquea el guardado si ese
destino deja de estar disponible. Todas las partidas usadas son copias temporales.

## Estado en Windows

La compilación del instalador x64 funciona. En las pruebas del motor se detectaron fallos de comparación de rutas en Windows. El guardado y la restauración requieren corregir este problema y volver a validar antes de usar partidas importantes.
