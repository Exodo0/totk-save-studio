# TOTK Save Studio

[Read in English](README.md)

Editor de escritorio local para partidas de The Legend of Zelda: Tears of the Kingdom, desarrollado con Rust y Tauri 2. Permite explorar partidas por captura, editar un slot y conservar respaldos verificados.

## Inicio

En Windows instala el paquete x64 generado con NSIS. En Linux abre la AppImage de `target/release/bundle/appimage/` o ejecuta `./scripts/run-linux.sh`.

1. Elige la carpeta de partidas, un perfil o un slot individual.
2. Selecciona una tarjeta para abrir la partida.
3. Realiza los cambios y pulsa **Guardar** o Ctrl+S.
4. Usa **Respaldos** para restaurar una versión anterior.

Cierra el juego antes de editar y vuelve a cargar el slot después de guardar. El emulador puede conservar una copia anterior en memoria. Si el archivo cambia externamente, la aplicación bloquea el guardado y ofrece recargar o exportar. Las capturas se extraen de `caption.sav` y no se regeneran.

## Configuración y respaldos

El asistente inicial permite elegir idioma y carpetas. El idioma predeterminado es inglés. Español y los demás idiomas siguen disponibles en **Ajustes**.

En Windows, la ubicación predeterminada es **Documentos/TOTK Save Studio/backups**. La configuración se guarda junto a los respaldos. En Linux se conserva la ubicación bajo `$XDG_DATA_HOME/io.github.totk-save-studio`.

Al actualizar en Windows, se copian y verifican los respaldos predeterminados anteriores si todavía no existe la nueva configuración. Los originales se conservan. Las rutas personalizadas se mantienen. Al cambiar la carpeta desde Ajustes, la aplicación verifica las copias antes de activar el destino. Mantén los respaldos fuera de la carpeta de partidas.

Guardar crea un respaldo antes de sustituir el archivo. Si falla el respaldo, se cancela el guardado. Restaurar también respalda el archivo actual. Los registros incluyen ruta, fecha, tamaño y SHA-256.

## Desarrollo y pruebas

Se necesitan Rust estable, Node.js 22 o posterior y npm. Windows requiere las herramientas de compilación C++ de MSVC y WebView2. Linux requiere GTK 3 y WebKitGTK 4.1.

```sh
npm ci
node scripts/bundle-libraries.mjs
npm run app:dev
npm run app:build -- --bundles nsis
cargo test -p totk-core --locked
npm test
cargo build -p totk-core --examples
npm run test:ui
```

Las pruebas de interfaz usan copias temporales. Consulta el README en inglés para opciones adicionales de compilación y pruebas. La validación automática no sustituye una prueba de carga en el juego.

## Créditos

La aplicación integra y adapta el editor web de TOTK de [Marc Robledo](https://github.com/marcrobledo/savegame-editors/tree/master/zelda-totk). La revisión original y los cambios de integración están documentados en [UPSTREAM.md](public/vendor/UPSTREAM.md). Se conservan los avisos de licencia originales. El proyecto usa MIT y las dependencias incluidas mantienen sus respectivas licencias.

