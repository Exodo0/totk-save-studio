"""Exercise the real release binary through tauri-driver in an isolated Xvfb.

Run inside the Fedora build container. Needs WebKitWebDriver, Xvfb, and the
official tauri-driver (TAURI_DRIVER may point to a temporary installation).
All writable save files and app data live under a temporary directory.
"""
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import URLError
import base64
import hashlib
from http.client import RemoteDisconnected
import json
import os
import signal
import shutil
import subprocess
import tempfile
import time

repo=Path(__file__).resolve().parent.parent
driver=os.environ.get('TAURI_DRIVER','tauri-driver')
binary=os.environ.get('TOTK_APP_BINARY',str(repo/'target/release/totk-save-studio'))
base='http://127.0.0.1:4444'
session=None

def request(method,path,body=None):
    data=None if body is None else json.dumps(body).encode()
    with urlopen(Request(base+path,data=data,method=method,headers={'Content-Type':'application/json'}),timeout=50) as response:
        result=json.load(response)
    value=result.get('value')
    if isinstance(value,dict) and value.get('error'): raise RuntimeError(value)
    return value

def script(code): return request('POST',f'/session/{session}/execute/sync',{'script':code,'args':[]})
def wait(code,seconds=40):
    deadline=time.monotonic()+seconds
    last=None
    while time.monotonic()<deadline:
        try:
            result=script(code)
            if result:return result
        except Exception as error: last=error
        time.sleep(.15)
    raise RuntimeError(f'Timed out: {code}; {last}; DOM: {script("return document.body.innerText")}')

with tempfile.TemporaryDirectory(prefix='totk-native-') as temporary:
    temp=Path(temporary)
    root=temp/'save'
    source=os.environ.get('TOTK_FIXTURE_ROOT')
    if source:
        scan=json.loads(subprocess.check_output([str(repo/'target/debug/examples/inspect'),source]))
        for slot in scan['slots']:
            target=root/'test-profile'/slot['name'];target.mkdir(parents=True)
            for name in ('progress.sav','caption.sav'):
                p=Path(slot['path'])/name
                if p.exists():shutil.copy2(p,target/name)
    else:
        target=root/'test-profile/slot_00';target.mkdir(parents=True)
        shutil.copy2(repo/'tests/fixtures/upstream-progress.sav',target/'progress.sav')
    appdata=temp/'data/io.github.totk-save-studio';appdata.mkdir(parents=True)
    (appdata/'settings.json').write_text(json.dumps({'last_root':str(root)}))
    env=dict(os.environ,XDG_DATA_HOME=str(temp/'data'),GDK_BACKEND='x11',LIBGL_ALWAYS_SOFTWARE='1',WEBKIT_DISABLE_DMABUF_RENDERER='1')
    env.pop('WAYLAND_DISPLAY',None)
    log=open(repo/'test-results/native.log','w')
    process=subprocess.Popen(['xvfb-run','-a','-s','-screen 0 1365x1000x24',driver,'--port','4444','--native-driver','/usr/bin/WebKitWebDriver'],env=env,stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
    try:
        for _ in range(100):
            try:request('GET','/status');break
            except (URLError,TimeoutError,RemoteDisconnected):time.sleep(.1)
        result=request('POST','/session',{'capabilities':{'alwaysMatch':{'tauri:options':{'application':binary}}}})
        session=result['sessionId']
        wait('return document.querySelector("#preferences-dialog")?.open')
        screenshot=request('GET',f'/session/{session}/screenshot')
        (repo/'test-results/native-setup.png').write_bytes(base64.b64decode(screenshot))
        script('document.querySelector("#settings-next").click();return true')
        script('document.querySelector("#settings-next").click();return true')
        backup_destination=str(temp/'custom-backups')
        script('document.querySelector("#settings-backups").value='+json.dumps(backup_destination)+';document.querySelector("#settings-next").click();return true')
        wait('return !document.querySelector("#preferences-dialog").open')
        persisted=json.loads((appdata/'settings.json').read_text())
        assert persisted['setup_complete'] and persisted['language']=='es_alt'
        assert persisted['backup_root']==backup_destination
        print('Native setup: language and custom backup folder persisted',flush=True)
        count=wait('return document.querySelectorAll(".slot-card").length')
        print(f'Native gallery: {count} slots',flush=True)
        screenshot=request('GET',f'/session/{session}/screenshot')
        (repo/'test-results/native-gallery.png').write_bytes(base64.b64decode(screenshot))
        name=script('return document.querySelector(".slot-card h2").textContent.replace("Slot ","slot_")')
        original=(root/'test-profile'/name/'progress.sav').read_bytes()
        original_hash=hashlib.sha256(original).hexdigest()
        script('window.__smokeMessages=[];window.addEventListener("message",e=>window.__smokeMessages.push({origin:e.origin,type:e.data?.type,channel:e.data?.channel,sameSource:e.source===document.querySelector("iframe")?.contentWindow}));document.querySelector(".slot-card").click();return true')
        wait('return document.querySelector("#editor-loading").hidden')
        error=script('return document.querySelector("#editor-message").hidden ? null : document.querySelector("#editor-message").textContent')
        if error:
            print('Parent diagnostics:',script('return {origin:location.origin,messages:window.__smokeMessages,frame:document.querySelector("iframe").src}'),flush=True)
            iframe=request('POST',f'/session/{session}/element',{'using':'css selector','value':'iframe'})
            request('POST',f'/session/{session}/frame',{'id':iframe})
            print('Frame diagnostics:',script('return {url:location.href,origin:location.origin,ready:document.readyState,bridge:typeof window.LocalBridge,editor:typeof SavegameEditor,bytes:typeof tempFile,spanish:!!window.__desktopSpanishLoaded,scripts:Array.from(document.scripts).map(s=>s.src),text:document.body.innerText.slice(0,500)}'),flush=True)
            raise RuntimeError(error)
        iframe=request('POST',f'/session/{session}/element',{'using':'css selector','value':'iframe'})
        request('POST',f'/session/{session}/frame',{'id':iframe})
        wait('return !!document.querySelector("#number-rupees")')
        script('const field=document.querySelector("#number-rupees");field.value="54321";field.dispatchEvent(new Event("input",{bubbles:true}));field.dispatchEvent(new Event("change",{bubbles:true}));return true')
        request('POST',f'/session/{session}/frame',{'id':None})
        wait('return !document.querySelector("#save-button").disabled')
        script('document.querySelector("#save-button").click();return true')
        wait('return !document.querySelector("#toast").hidden && document.querySelector("#toast").textContent.includes("Partida guardada")')
        scan=json.loads(subprocess.check_output([str(repo/'target/debug/examples/inspect'),str(root)]))
        edited=next(s for s in scan['slots'] if s['name']==name)
        assert edited['info']['rupees']==54321
        assert list(Path(backup_destination).rglob('manifest.json'))
        print('Native IPC save: rupees updated, custom backup created',flush=True)
        next_destination=str(temp/'relocated-backups')
        script('document.querySelector("#editor-settings").click();return true')
        wait('return document.querySelector("#preferences-dialog").open')
        script('document.querySelector("#settings-backups").value='+json.dumps(next_destination)+';document.querySelector("#settings-next").click();return true')
        wait('return !document.querySelector("#preferences-dialog").open')
        assert list(Path(backup_destination).rglob('manifest.json'))
        assert list(Path(next_destination).rglob('manifest.json'))
        assert json.loads((appdata/'settings.json').read_text())['backup_root']==next_destination
        print('Native relocation: verified copy activated, originals preserved',flush=True)
        script('document.querySelector("#backup-button").click();return true')
        wait('return !!document.querySelector(".backup-row button")')
        script('document.querySelector(".backup-row button").click();return true')
        wait('return document.querySelector("#action-dialog").open')
        script('Array.from(document.querySelectorAll("#dialog-actions button")).find(b=>b.textContent==="Restaurar").click();return true')
        wait('return !document.querySelector("#toast").hidden && document.querySelector("#toast").textContent.includes("restaurado")')
        assert hashlib.sha256((root/'test-profile'/name/'progress.sav').read_bytes()).hexdigest()==original_hash
        print('Native IPC restore: original bytes restored',flush=True)
        screenshot=request('GET',f'/session/{session}/screenshot')
        (repo/'test-results/native-editor.png').write_bytes(base64.b64decode(screenshot))
        iframe=request('POST',f'/session/{session}/element',{'using':'css selector','value':'iframe'})
        request('POST',f'/session/{session}/frame',{'id':iframe})
        script('document.querySelector("[data-target=materials]").click();return true')
        wait('return !!document.querySelector("#container-materials .row-item .studio-field")')
        layout=script('return {columns:getComputedStyle(document.querySelector("#container-materials")).gridTemplateColumns,headerWidth:document.querySelector("#header").getBoundingClientRect().width,search:!!document.querySelector("#studio-search-materials")}')
        assert layout['search'] and layout['headerWidth']<=210
        print(f'Native inventory layout: {layout}',flush=True)
        request('POST',f'/session/{session}/frame',{'id':None})
        screenshot=request('GET',f'/session/{session}/screenshot')
        (repo/'test-results/native-materials.png').write_bytes(base64.b64decode(screenshot))
        iframe=request('POST',f'/session/{session}/element',{'using':'css selector','value':'iframe'})
        request('POST',f'/session/{session}/frame',{'id':iframe})
        script('document.querySelector("[data-studio-add=materials]").click();return true')
        wait('return !!document.querySelector(".studio-object-picker[open]")')
        script('const input=document.querySelector(".studio-object-search");input.value="Item_Fruit_A";input.dispatchEvent(new Event("input",{bubbles:true}));return true')
        wait('return !!document.querySelector(".studio-object-option")')
        script('document.querySelector(".studio-object-option").click();document.querySelector(".studio-object-quantity input").value="2";document.querySelector(".studio-object-quantity input").dispatchEvent(new Event("input",{bubbles:true}));return true')
        request('POST',f'/session/{session}/frame',{'id':None})
        screenshot=request('GET',f'/session/{session}/screenshot')
        (repo/'test-results/native-picker.png').write_bytes(base64.b64decode(screenshot))
        assert script('return document.querySelector("#save-button").disabled')
        print('Native picker: search and quantity remain staged before confirmation',flush=True)
        request('POST',f'/session/{session}/frame',{'id':iframe})
        script('Array.from(document.querySelectorAll(".studio-edit-dialog button")).find(b=>b.textContent==="Cancelar").click();const input=document.querySelector("#container-materials input[data-studio-property=quantity]");input.value=String(Number(input.value)+1);input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));return true')
        request('POST',f'/session/{session}/frame',{'id':None})
        wait('return !document.querySelector("#save-button").disabled')
        unavailable=temp/'unavailable-backups'
        Path(next_destination).rename(unavailable)
        script('document.querySelector("#save-button").click();return true')
        wait('return !document.querySelector("#editor-message").hidden && document.querySelector("#editor-message").textContent.includes("respaldos no está disponible")')
        assert hashlib.sha256((root/'test-profile'/name/'progress.sav').read_bytes()).hexdigest()==original_hash
        unavailable.rename(next_destination)
        print('Native unavailable destination: save blocked, original bytes preserved',flush=True)
    finally:
        if session:
            try:request('DELETE',f'/session/{session}')
            except Exception:pass
        try:os.killpg(process.pid,signal.SIGTERM)
        except ProcessLookupError:pass
        try:process.wait(timeout=5)
        except subprocess.TimeoutExpired:os.killpg(process.pid,signal.SIGKILL)
        log.close()
