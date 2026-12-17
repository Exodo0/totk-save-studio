# Vendored editor

Source: https://github.com/marcrobledo/savegame-editors
Revision: `2afd6b7cd1189395f044748510571d0fbefbbbbb`
Editor version: `20250613`

The TOTK subtree, shared `savegame-editor.js`, and associated assets retain their
original notices. See LICENSE, editor/assets/octicons/LICENSE, and source headers.
fflate 0.8.3 is bundled locally under its MIT license (fflate-LICENSE).

`scripts/prepare-editor.py` applies these desktop-specific changes:

- Move HTML event handlers into desktop-events.js for the content security policy.
- Add the local bridge/theme and a hook before editor tab changes.
- Replace remote compression and font dependencies with local files/system fonts.
- Exclude the example save and service worker from the application assets.

The unmodified public example save is used only as a test fixture. Personal saves
are never included in the source tree or application bundle.

