# TOTK Save Studio

[Leer en español](README.es.md)

[![CI](https://github.com/Exodo0/totk-save-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/Exodo0/totk-save-studio/actions/workflows/ci.yml)
[![Release](https://github.com/Exodo0/totk-save-studio/actions/workflows/release.yml/badge.svg)](https://github.com/Exodo0/totk-save-studio/actions/workflows/release.yml)

A local desktop editor for The Legend of Zelda: Tears of the Kingdom save files, built with Rust and Tauri 2. Browse saves by thumbnail, edit a selected slot, and keep verified backups.

## Getting started

On Windows, install the x64 NSIS setup package built with Tauri. On Linux, open the AppImage from `target/release/bundle/appimage/` or run `./scripts/run-linux.sh`.

1. Choose a save folder. You can select a profile, the `save` folder, or an individual slot.
2. Select a card to open the slot. Thumbnails, dates, hearts, rupees, and playtime help identify it.
3. Make your changes and select **Save** or press Ctrl+S. This writes to the selected slot's `progress.sav`.
4. Use **Backups** to restore an earlier version.

Close the game before editing and reload the slot after saving. An emulator may retain an older copy in memory and overwrite the file later. If the file changes externally, the app blocks the save and offers reload or export. Thumbnails come from `caption.sav` and are not regenerated when editing.

## Settings and backups

The first-run wizard lets you choose a language, save folder, and backup folder. English is the default. Spanish and other languages remain available in **Settings**.

On Windows, the default location is **Documents/TOTK Save Studio/backups**. Settings are stored alongside the backups. On Linux, application data remains under `$XDG_DATA_HOME/io.github.totk-save-studio`, normally `~/.local/share/io.github.totk-save-studio`.

When upgrading on Windows, legacy settings and default backups are copied from the previous application-data location if the new settings do not exist. Backups are verified and the originals are retained. Custom backup locations remain unchanged. Changing the backup folder in Settings also copies and verifies existing records before activating the new location. Keep backups outside the save folder.

Saving creates a backup before replacing the file. A failed backup cancels the save. Restoring also backs up the current file. Unchanged saves do not write to disk. Backup records include the source path, timestamp, size, and SHA-256.

## Development

Install stable Rust, Node.js 22 or newer, and npm. Windows builds require the MSVC C++ build tools and WebView2. Linux builds require GTK 3 and WebKitGTK 4.1.

```sh
npm ci
node scripts/bundle-libraries.mjs
npm run app:dev
```

Build a Windows installer with:

```sh
npm run app:build -- --bundles nsis
```

The installer is written to `target/release/bundle/nsis/`. For Linux, run `./scripts/build-linux.sh fedora` inside the configured Fedora/Distrobox environment. The AppImage is written to `target/release/bundle/appimage/`.

## Tests

```sh
cargo test -p totk-core --locked
npm test
cargo build -p totk-core --examples
npm run test:ui
```

The UI tests use temporary copies of the public upstream fixture. Set `TOTK_FIXTURE_ROOT` to test with copies of another save folder. The source folder is read-only. Set `CHROME_PATH` if needed. Linux native smoke tests are available through `scripts/native-smoke.py` with WebKitWebDriver, Xvfb, and tauri-driver installed.

To inspect save metadata without writing files:

```sh
cargo run -p totk-core --example inspect -- /path/to/save
```

Binary validation and automated tests do not replace loading a modified save in the game.

## Project layout

- `crates/totk-core`: save discovery, bounded parsing, backups, and transactional writes.
- `src-tauri`: native commands, sessions, and file dialogs.
- `src`: desktop interface and editor communication.
- `public/vendor`: locally bundled upstream editor and license notices.
- `public/editor-bridge.js`: integration with the editor.

## Releases

Download the Windows x64 NSIS installer or Linux x64 AppImage from [GitHub Releases](https://github.com/Exodo0/totk-save-studio/releases). Windows installers are currently unsigned. On Linux, mark the AppImage executable before running it.

GitHub Actions runs tests on Windows and Linux for pushes to main and pull requests. Pushing a version tag matching `package.json`, such as `v0.3.0`, builds both bundles and publishes a release after both builds succeed. The release workflow can also be run manually to produce build artifacts. A manual run on a branch does not publish a release.

## Credits and licenses

The desktop app integrates and adapts the TOTK editor by [Marc Robledo](https://github.com/marcrobledo/savegame-editors/tree/master/zelda-totk). The pinned revision and integration changes are documented in [UPSTREAM.md](public/vendor/UPSTREAM.md). Original notices are retained in `public/vendor/LICENSE` and source headers. The project is MIT licensed. Vendored dependencies retain their respective licenses.
