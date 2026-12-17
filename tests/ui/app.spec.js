import { test, expect } from '@playwright/test';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const driver = resolve('target/debug/examples/fixture-driver' + (process.platform === 'win32' ? '.exe' : ''));
const source = process.env.TOTK_FIXTURE_ROOT;
let fixture;
let slots;
let current;
let counter;
let settings;
const errors = [];
function native(command, extra) {
  try { return JSON.parse(execFileSync(driver, [], { input: JSON.stringify({ command, ...extra }), maxBuffer: 32 * 1024 * 1024, encoding: 'utf8' })); }
  catch (error) { const details=error.stderr?.toString().trim() || error.message;throw {code:/changed outside|cambió fuera/.test(details)?'save_conflict':'operation_failed',details}; }
}
function root() { return join(fixture, 'save'); }
function createFixtures() {
  const profile = join(root(), 'test-profile'); mkdirSync(profile, { recursive: true });
  if (source) {
    const found = native('scan', { path: source });
    for (const slot of found.slots) {
      const path = join(profile, slot.name); mkdirSync(path);
      for (const name of ['progress.sav', 'caption.sav']) if (existsSync(join(slot.path, name))) copyFileSync(join(slot.path, name), join(path, name));
    }
  } else {
    for (let i = 0; i < 6; i++) {
      const path = join(profile, `slot_0${i}`); mkdirSync(path);
      copyFileSync('tests/fixtures/upstream-progress.sav', join(path, 'progress.sav'));
      // Synthetic caption metadata + the upstream public JPEG, never personal data.
      const jpeg = readFileSync('public/vendor/editor/thumb.jpg');
      const bytes = Buffer.alloc(452 + jpeg.length);
      bytes.writeUInt32LE(0x01020304, 0); bytes.writeUInt32LE(0x47e0f4, 4); bytes.writeUInt32LE(448, 8);
      const fields = [[0x9811a3f7,2026],[0xdfd840d3,11],[0xbd46f485,30],[0x23f3d75e,22],[0x27853bf7,24-i],[0x25f03caa,i===1?0:1],[0x63696a32,448]];
      fields.forEach(([hash,value],j)=>{bytes.writeUInt32LE(hash,40+j*8);bytes.writeUInt32LE(value,44+j*8)});
      bytes.writeUInt32LE(jpeg.length,448);jpeg.copy(bytes,452);writeFileSync(join(path,'caption.sav'),bytes);
    }
  }
}

test.beforeEach(async ({ page }) => {
  fixture = mkdtempSync(join(tmpdir(), 'totk-ui-')); counter = 0; current = null; errors.length = 0;
  createFixtures(); slots = native('scan', { path: root() }).slots;
  settings=native('settings-update',{data:join(fixture,'config'),settings:{version:2,last_root:root(),language:'es_alt',setup_complete:true,backup_root:join(fixture,'app-data')}});
  await page.exposeBinding('__testInvoke', async (_event, command, args = {}) => {
    const data = settings.resolved_backup_root;
    if (command === 'get_settings') return settings;
    if (command === 'update_settings') {settings=native('settings-update',{data:join(fixture,'config'),settings:args.settings});return settings;}
    if (command === 'choose_backup_root') return join(fixture,'custom-backups');
    if (command === 'choose_root') return root();
    if (command === 'scan_saves') { const result = native('scan', { path: root() }); slots = result.slots; return result; }
    if (command === 'open_slot') {
      const slot = slots.find((s) => s.id === args.slotId); current = slot;
      return { ...native('open', { path: slot.path }), session_id: `test-${++counter}` };
    }
    if (command === 'save_slot') return native('save', { path: current.path, data, expected: args.expectedFingerprint, bytes: args.bytes });
    if (command === 'list_backups') return native('list', { path: slots.find((s) => s.id === args.slotId).path, data });
    if (command === 'restore_backup') return native('restore', { path: current.path, data, expected: args.expectedFingerprint, id: args.backupId });
    if (command === 'close_slot') { current = null; return null; }
    if (command === 'plugin:event|listen') return ++counter;
    if (command === 'plugin:event|unlisten' || command === 'open_external') return null;
    if (command === 'export_file') { writeFileSync(join(fixture, args.name), Buffer.from(args.bytes)); return true; }
    return null;
  });
  await page.addInitScript(() => {
    if (window !== window.top) return;
    window.isTauri = true;
    let next = 0;
    window.__TAURI_INTERNALS__ = {
      invoke: (command, args) => window.__testInvoke(command, args),
      transformCallback: () => ++next,
      unregisterCallback: () => {},
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    };
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/'); await expect(page.locator('.slot-card')).toHaveCount(6);
});
test.afterEach(async () => { if (fixture) rmSync(fixture, { recursive: true, force: true }); });

test('gallery shows six real thumbnails and filters save types', async ({ page }) => {
  await expect(page.locator('.slot-card img')).toHaveCount(6);
  await page.getByRole('button', { name: 'Manuales', exact: true }).click();
  await expect(page.locator('.slot-card')).toHaveCount(1); await expect(page.locator('.slot-card')).toContainText('Slot 01');
  await page.getByRole('button', { name: 'Automáticas', exact: true }).click(); await expect(page.locator('.slot-card')).toHaveCount(5);
  await page.getByRole('button', { name: /^Todas/ }).click();
  await page.screenshot({ path: 'test-results/gallery.png', fullPage: true });
  expect(errors).toEqual([]);
});

async function openFirst(page) {
  await page.locator('.slot-card').first().click();
  await expect(page.locator('#editor-loading')).toBeHidden();
  await expect(page.locator('#editor-message')).toBeHidden();
  return page.frameLocator('iframe');
}

test('edits rupees directly, creates a backup and restores it', async ({ page }) => {
  const frame = await openFirst(page); const initial = native('open', { path: current.path });
  const initialRupees = await frame.locator('#number-rupees').inputValue();
  await frame.locator('#number-rupees').fill('54321');
  await page.getByRole('button', { name: /^Guardar/ }).click();
  await expect(page.locator('#toast')).toContainText('Partida guardada');
  expect(native('scan', { path: current.path }).slots[0].info.rupees).toBe(54321);
  expect(native('list', { path: current.path, data: join(fixture,'app-data') })).toHaveLength(1);
  await page.locator('#backup-button').click();await page.getByRole('button', { name:'Restaurar',exact:true }).click();
  await page.locator('#action-dialog').getByRole('button',{name:'Restaurar',exact:true}).click();
  await expect(page.locator('#toast')).toContainText('Respaldo restaurado');
  expect(native('open', { path: current.path }).bytes).toEqual(initial.bytes);
  await expect(frame.locator('#number-rupees')).toHaveValue(initialRupees);
  expect(errors).toEqual([]);
});

test('keeps normal and master edits when switching tabs', async ({ page }) => {
  const frame = await openFirst(page);
  await frame.locator('#number-rupees').fill('45678');
  await frame.locator('[data-target="master"]').click();
  await frame.locator('#input-custom-filter').fill('PlayerStatus.CurrentRupee');
  await frame.locator('#input-custom-filter').press('Tab');
  const rawInput = frame.locator('#table input[type="text"]');
  await expect(rawInput).toHaveCount(1); await expect(rawInput).toHaveValue('45678');
  await rawInput.fill('56789');await rawInput.press('Tab');
  await frame.locator('[data-target="home"]').click();
  await expect(frame.locator('#number-rupees')).toHaveValue('56789');
  await page.getByRole('button',{name:/^Guardar/}).click();await expect(page.locator('#toast')).toContainText('Partida guardada');
  expect(native('scan',{path:current.path}).slots[0].info.rupees).toBe(56789);
  expect(errors).toEqual([]);
});

test('opens every editor section offline and preserves the file on no-op', async ({ page }) => {
  const frame=await openFirst(page);const original=native('open',{path:current.path});
  await page.context().setOffline(true);
  // Local loaded pages remain available, but browser offline also blocks lazy
  // local CSV/assets, so use request routing to deny only external hosts instead.
  await page.context().setOffline(false);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:1420)/,route=>route.abort());
  for(const tab of ['weapons','bows','shields','armors','materials','food','devices','key','horses','master','home']) {
    await frame.locator(`[data-target="${tab}"]`).click();await expect(frame.locator(`#tab-${tab}`)).toBeVisible();
  }
  await expect(page.locator('#save-button')).toBeDisabled();
  await frame.locator('#number-rupees').press('Control+s');
  expect(native('open',{path:current.path}).bytes).toEqual(original.bytes);
  expect(native('list',{path:current.path,data:settings.resolved_backup_root})).toHaveLength(0);
  await page.screenshot({path:'test-results/editor.png',fullPage:true});
  expect(errors).toEqual([]);
});

test('blocks external changes and offers reload or export',async({page})=>{
  const frame=await openFirst(page);await frame.locator('#number-rupees').fill('33333');
  const path=join(current.path,'progress.sav');const external=readFileSync(path);external[external.length-16]^=1;writeFileSync(path,external);
  await page.getByRole('button',{name:/^Guardar/}).click();
  await expect(page.locator('#editor-message')).toContainText('cambió fuera');
  expect(readFileSync(path)).toEqual(external);
  await page.getByRole('button',{name:'Exportar mi edición'}).click();await expect(page.locator('#toast')).toContainText('exportado');
  expect(existsSync(join(fixture,`${current.name}-editada.sav`))).toBe(true);
  expect(errors).toEqual([]);
});

test('asks before discarding and resets the editor between slots',async({page})=>{
  const frame=await openFirst(page);const firstName=current.name;await frame.locator('#number-rupees').fill('11111');
  await page.locator('#back-button').click();await expect(page.locator('#action-dialog')).toBeVisible();
  await page.getByRole('button',{name:'Cancelar',exact:true}).click();await expect(page.locator('#editor-view')).toBeVisible();
  await page.locator('#back-button').click();await page.locator('#action-dialog').getByRole('button',{name:'Descartar',exact:true}).click();
  await expect(page.locator('#library-view')).toBeVisible();
  await page.locator('.slot-card').filter({hasNotText:firstName.replace('slot_','Slot ')}).first().click();
  await expect(page.locator('#editor-loading')).toBeHidden();
  await expect(page.frameLocator('iframe').locator('#number-rupees')).not.toHaveValue('11111');
  await expect(page.locator('#save-button')).toBeDisabled();expect(errors).toEqual([]);
});

test('matches the original editor byte for byte for stats and inventory edits',async({page,context})=>{
  test.skip(!process.env.TOTK_UPSTREAM_ROOT,'Set TOTK_UPSTREAM_ROOT to the pinned upstream checkout.');
  test.setTimeout(120000);
  const frame=await openFirst(page);const before=native('open',{path:current.path});
  const reference=await context.newPage();
  const upstream=resolve(process.env.TOTK_UPSTREAM_ROOT);
  await reference.route('**/reference/**',async route=>{
    const pathname=new URL(route.request().url()).pathname;
    const file=resolve(upstream,pathname.slice('/reference/'.length));
    if(!file.startsWith(`${upstream}/`))return route.abort();
    const extension=file.split('.').at(-1);
    const types={html:'text/html',js:'application/javascript',css:'text/css',png:'image/png',jpg:'image/jpeg',svg:'image/svg+xml',csv:'text/csv'};
    try{await route.fulfill({body:readFileSync(file),contentType:types[extension]||'application/octet-stream'});}catch{await route.abort()}
  });
  await reference.route('https://unpkg.com/**',route=>route.fulfill({body:readFileSync('public/vendor/fflate.js'),contentType:'application/javascript'}));
  await reference.route('https://fonts.googleapis.com/**',route=>route.abort());
  await reference.goto('/reference/zelda-totk/index.html');
  await reference.locator('#select-language').selectOption('es_alt');
  await expect(reference.locator('#select-language')).toBeEnabled();
  await reference.locator('#file-load').setInputFiles({name:'progress.sav',mimeType:'application/octet-stream',buffer:Buffer.from(before.bytes)});
  await expect(reference.locator('#the-editor')).toBeVisible();
  for(const editor of [frame,reference]){
    await editor.locator('#number-rupees').fill('54321');
    await editor.locator('[data-target="materials"]').click();
    await editor.locator('#container-materials input').last().fill('777');
    await editor.locator('#container-materials input').last().press('Tab');
  }
  const expected=await reference.evaluate(()=>{SavegameEditor.save();return Array.from(tempFile._u8array)});
  await page.getByRole('button',{name:/^Guardar/}).click();await expect(page.locator('#toast')).toContainText('Partida guardada');
  expect(native('open',{path:current.path}).bytes).toEqual(expected);
  await reference.close();expect(errors).toEqual([]);
});

test('compact inventory uses the window, filters without edits, and adapts to smaller screens', async ({page})=>{
  await page.setViewportSize({width:1366,height:686});
  const frame=await openFirst(page);
  await page.screenshot({path:'artifacts/editor-resumen.png'});
  await frame.locator('[data-target="materials"]').click();
  const rows=frame.locator('#container-materials .row-item');
  const total=await rows.count();
  expect(total).toBeGreaterThan(12);
  const visible=await rows.evaluateAll(elements=>elements.filter(e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight}).length);
  expect(visible).toBeGreaterThanOrEqual(8);
  expect((await page.locator('iframe').boundingBox()).width).toBeGreaterThanOrEqual(1360);
  expect((await page.locator('.editor-top').boundingBox()).height).toBeLessThanOrEqual(82);
  await page.screenshot({path:'artifacts/editor-materiales.png'});
  const original=native('open',{path:current.path}).fingerprint;
  const firstName=await rows.first().locator('.item-name').innerText();
  const search=frame.locator('#studio-search-materials');
  await search.fill(firstName);
  expect(await frame.locator('#container-materials .row-item:visible').count()).toBeGreaterThanOrEqual(1);
  expect(await frame.locator('#container-materials .row-item:visible').count()).toBeLessThan(total);
  await expect(page.locator('#save-button')).toBeDisabled();
  await search.fill('objeto-que-no-existe-zzzzz');
  await expect(frame.locator('#tab-materials .studio-no-results')).toBeVisible();
  await frame.locator('#tab-materials .studio-search-clear').click();
  await expect(frame.locator('#container-materials .row-item:visible')).toHaveCount(total);
  expect(native('open',{path:current.path}).fingerprint).toBe(original);
  await rows.first().locator('.btn-menu-floating').click();
  await expect(frame.locator('#dropdown-item')).toBeVisible();
  const menu=await frame.locator('#dropdown-item').boundingBox();
  expect(menu.x).toBeGreaterThanOrEqual(0);expect(menu.x+menu.width).toBeLessThanOrEqual(1366);
  await search.click();
  const quantity=rows.first().locator('input[data-studio-property="quantity"]');
  const next=String(Number(await quantity.inputValue())+1);
  await quantity.fill(next);await quantity.press('Tab');
  await page.getByRole('button',{name:/^Guardar/}).click();await expect(page.locator('#toast')).toContainText('Partida guardada');
  await page.locator('#back-button').click();await expect(page.locator('#library-view')).toBeVisible();
  await openFirst(page);await frame.locator('[data-target="materials"]').click();
  await expect(rows.first().locator('input[data-studio-property="quantity"]')).toHaveValue(next);
  await page.setViewportSize({width:860,height:620});
  await expect(frame.locator('[data-target="master"]')).toBeVisible();
  const overflow=await frame.locator('body').evaluate(e=>e.scrollWidth>innerWidth);
  expect(overflow).toBe(false);
  await page.screenshot({path:'artifacts/editor-compacto.png'});
  await page.emulateMedia({reducedMotion:'reduce'});
  const duration=await rows.first().evaluate(e=>getComputedStyle(e).transitionDuration);
  expect(duration).toBe('0s');
  expect(errors).toEqual([]);
});

test('guided editors stage changes and batch commands only change selected objects',async({page})=>{
  const frame=await openFirst(page);
  await frame.locator('[data-target=weapons]').click();
  const before=await frame.locator('#container-weapons input[data-studio-property=durability]').first().inputValue();
  await frame.locator('#container-weapons .studio-edit-object').first().click();
  await frame.locator('.studio-edit-dialog input[data-studio-property=durability]').fill('2');
  await frame.locator('.studio-edit-dialog button').filter({hasText:'Cancelar'}).click();
  await expect(page.locator('#save-button')).toBeDisabled();
  await expect(frame.locator('#container-weapons input[data-studio-property=durability]').first()).toHaveValue(before);
  await frame.locator('[data-target=materials]').click();
  const quantities=frame.locator('#container-materials input[data-studio-property=quantity]');
  const original=await quantities.evaluateAll(inputs=>inputs.map(i=>i.value));
  await frame.locator('#tab-materials .studio-page-controls').getByRole('button',{name:'Seleccionar',exact:true}).click();
  await frame.locator('#container-materials .studio-object-check').nth(0).check();
  await frame.locator('#container-materials .studio-object-check').nth(1).check();
  await expect(page.locator('#save-button')).toBeDisabled();
  await frame.locator('#tab-materials .studio-selection-bar').getByRole('button',{name:'Fijar cantidad'}).click();
  await frame.locator('.studio-edit-dialog input[type=number]').fill('77');
  await frame.locator('.studio-confirm').click();
  await expect(quantities.nth(0)).toHaveValue('77');await expect(quantities.nth(1)).toHaveValue('77');
  expect((await quantities.evaluateAll(inputs=>inputs.map(i=>i.value))).slice(2)).toEqual(original.slice(2));
  await expect(page.locator('#save-button')).toBeEnabled();
  await page.screenshot({path:'artifacts/v3-inventory.png'});
  await frame.locator('[data-target=bows]').click();
  await frame.locator('#tab-bows .studio-page-controls').getByRole('button',{name:'Seleccionar',exact:true}).click();
  await frame.locator('#container-arrows .studio-object-check').first().check();
  await expect(frame.locator('#tab-bows .studio-selection-bar').getByRole('button',{name:'Reparar',exact:true})).toBeDisabled();
  expect(errors).toEqual([]);
});

test('catalog picker sums existing material and canceling search stays clean',async({page})=>{
  const frame=await openFirst(page);await frame.locator('[data-target=materials]').click();
  const first=frame.locator('#container-materials input[data-studio-property=quantity]').first();
  const id=await first.evaluate(input=>input.item.id);const old=Number(await first.inputValue());
  const otherId=await frame.locator('#container-materials input[data-studio-property=quantity]').nth(1).evaluate(input=>input.item.id);
  await frame.locator('#container-materials .item-name').first().click();
  await frame.locator('.studio-object-search').fill(otherId);
  await frame.locator(`.studio-object-option[data-id="${otherId}"]`).click();
  await expect(frame.locator('.studio-confirm')).toBeDisabled();
  await frame.locator('.studio-edit-dialog').getByRole('button',{name:'Cancelar',exact:true}).click();
  await expect(page.locator('#save-button')).toBeDisabled();
  await frame.locator('[data-studio-add=materials]').click();
  await frame.locator('.studio-object-search').fill(id);
  await frame.locator(`.studio-object-option[data-id="${id}"]`).click();
  await frame.locator('.studio-object-quantity input').fill('3');
  await frame.locator('.studio-edit-dialog').getByRole('button',{name:'Cancelar',exact:true}).click();
  await expect(page.locator('#save-button')).toBeDisabled();await expect(first).toHaveValue(String(old));
  await frame.locator('[data-studio-add=materials]').click();await frame.locator('.studio-object-search').fill(id);await frame.locator(`.studio-object-option[data-id="${id}"]`).click();await frame.locator('.studio-object-quantity input').fill('3');
  await page.screenshot({path:'artifacts/v3-picker.png'});
  await frame.locator('.studio-confirm').click();await expect(first).toHaveValue(String(old+3));
  expect(errors).toEqual([]);
});

test('startup language and folders persist, backup relocation keeps originals',async({page})=>{
  settings.setup_complete=false;
  await page.reload();await expect(page.locator('#preferences-dialog')).toBeVisible();
  await page.locator('#settings-language').selectOption('en');
  await page.locator('#settings-next').click();await page.locator('#settings-next').click();
  await page.locator('#settings-next').click();await expect(page.locator('#preferences-dialog')).toBeHidden();
  await expect(page.locator('h1')).toHaveText('Your saves');
  const frame=await openFirst(page);await frame.locator('#number-rupees').fill('12345');await page.locator('#save-button').click();await expect(page.locator('#toast')).toContainText('Backup created');
  const oldPath=settings.resolved_backup_root;const slot=current.path;
  await page.locator('#editor-settings').click();await page.locator('#settings-choose-backups').click();await page.locator('#settings-next').click();await expect(page.locator('#preferences-dialog')).toBeHidden();
  const after=native('settings-load',{data:join(fixture,'config')});
  expect(after.language).toBe('en');expect(after.backup_root).toContain('custom-backups');
  expect(native('list',{path:slot,data:oldPath})).toHaveLength(1);expect(native('list',{path:slot,data:after.backup_root})).toHaveLength(1);
  await page.reload();await expect(page.locator('#preferences-dialog')).toBeHidden();await expect(page.locator('h1')).toHaveText('Your saves');
  await page.locator('#nav-backups').click();await expect(page.locator('.backup-row')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('all thirteen locales load offline and command access works at small sizes',async({page})=>{
  test.setTimeout(180000);
  for(const language of ['en','fr','fr_alt','de','it','es','es_alt','nl','ru','ja','ko','zh','zh_alt']){
    await page.locator('#nav-settings').click();await page.locator('#settings-language').selectOption(language);await page.locator('#settings-next').click();await expect(page.locator('#preferences-dialog')).toBeHidden();
    expect(await page.evaluate(()=>window.StudioI18n.language)).toBe(language);
    await expect(page.locator('.slot-card')).toHaveCount(6);
  }
  await page.setViewportSize({width:860,height:620});
  await page.locator('#quick-button').click();await expect(page.locator('#quick-dialog')).toBeVisible();await page.locator('#quick-search').press('Escape');
  const frame=await openFirst(page);await frame.locator('[data-target=weapons]').click();await frame.locator('#container-weapons .studio-edit-object').first().click();
  await expect(frame.locator('.studio-edit-dialog')).toBeVisible();
  const box=await frame.locator('.studio-edit-dialog').boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.y+box.height).toBeLessThanOrEqual(620);
  await page.screenshot({path:'artifacts/v3-compact-zh.png'});
  expect(errors).toEqual([]);
});
