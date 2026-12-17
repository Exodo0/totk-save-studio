import './style.css';
import './refinement.css';
import './studio.css';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { call, desktop } from './api.js';
import { EditorChannel } from './editor-channel.js';
import { Preferences } from './preferences.js';
import { escapeHtml as html, icon, formatPlaytime, formatSaveDate, slotType, matchesFilter } from './utils.js';

const $=id=>document.getElementById(id);
const i18n=window.StudioI18n;
const t=(...args)=>i18n.t(...args);
const state={slots:[],filter:'all',current:null,dirty:false,busy:false,loaded:false,root:'',frame:null,opening:null,settings:{}};
const channel=new EditorChannel(()=>state.frame);
let toastTimer,dialogResolve,scanPromise;
function toast(text){$('toast').textContent=text;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,5000);}
function message(id,text,kind='error'){
  const el=$(id);el.replaceChildren();el.className=`message ${kind}`;el.hidden=!text;if(!text)return;
  el.append(document.createTextNode(typeof text==='string'?text:i18n.error(text)));
  if(text?.details){const detail=document.createElement('details');const summary=document.createElement('summary');summary.textContent=t('Details');detail.append(summary,document.createTextNode(text.details));el.append(detail);}
}
function setBusy(busy){
  state.busy=busy;document.body.classList.toggle('is-busy',busy);if(state.frame)state.frame.inert=busy;
  for(const id of ['choose-button','scan-button','empty-choose','back-button','nav-library','nav-settings','editor-settings','quick-button','editor-quick','discard-button'])$(id).disabled=busy;
  $('save-button').disabled=busy||!state.loaded||!state.dirty;
  $('backup-button').disabled=busy||!state.loaded;$('nav-backups').disabled=busy||!state.slots.length;
}
function setDirty(dirty){
  state.dirty=dirty;$('dirty-state').textContent=t(dirty?'Unsaved changes':'No changes');$('dirty-state').classList.toggle('changed',dirty);
  $('save-button').disabled=!dirty||!state.loaded||state.busy;$('discard-button').hidden=!dirty;
  document.title=`${dirty?'● ':''}${state.current?`${state.current.name} · `:''}TOTK Save Studio`;
}
function ask(title,text,actions){
  if(dialogResolve)return Promise.resolve('cancel');
  $('dialog-content').innerHTML=`<h2>${html(t(title))}</h2><p>${html(t(text))}</p>`;$('dialog-actions').replaceChildren();
  for(const action of actions){const button=document.createElement('button');button.className=`button ${action.style||'subtle'}`;button.textContent=t(action.label);button.onclick=()=>finishDialog(action.value);$('dialog-actions').append(button);}
  $('action-dialog').showModal();return new Promise(resolve=>{dialogResolve=resolve;});
}
function finishDialog(value){const resolve=dialogResolve;dialogResolve=null;$('action-dialog').close();resolve?.(value);}
$('action-dialog').addEventListener('cancel',event=>{event.preventDefault();finishDialog('cancel');});
function renderLibrary(){
  $('sidebar-count').textContent=state.slots.length;$('all-count').textContent=state.slots.length;
  const filtered=state.slots.filter(slot=>matchesFilter(slot,state.filter));const profiles=new Map();
  for(const slot of filtered){if(!profiles.has(slot.profile))profiles.set(slot.profile,[]);profiles.get(slot.profile).push(slot);}
  $('slots-container').innerHTML=[...profiles.entries()].map(([profile,slots])=>`<section class="profile-group"><h2 class="profile-heading">${icon('folder')}${t('Profile')} <code>${html(profile)}</code></h2><div class="slots-grid">${slots.map(slot=>{
    const manual=slot.caption.autosave===false;const latest=state.slots.find(s=>s.profile===profile)?.id===slot.id;
    const thumbnail=slot.caption.thumbnail?`<img src="${slot.caption.thumbnail}" alt="${html(slot.name)}" loading="lazy">`:`<div class="missing-thumbnail">${icon('image')}<span>${t('Thumbnail unavailable')}</span></div>`;
    return `<button class="slot-card" data-slot="${html(slot.id)}" ${slot.error?'disabled':''} aria-label="${t('Open')} ${html(slot.name)}, ${html(slotType(slot))}" title="${html(slot.path)}"><div class="thumbnail">${thumbnail}<span class="slot-badge ${manual?'manual':''}">${icon(manual?'save':'refresh')}${t(manual?'Manual':slot.caption.autosave?'Automatic':'Saves')}</span>${latest?`<span class="latest-badge">${t('Most recent')}</span>`:''}</div><div class="slot-content"><div class="slot-title-row"><h2>${html(slot.name.replace('slot_','Slot '))}</h2>${icon('arrow')}</div><div class="slot-date">${icon('clock')}${html(formatSaveDate(slot.caption.date,slot.modified_ms))}</div>${slot.error?`<p class="slot-error">${t('The operation could not be completed.')}</p>`:`<div class="slot-stats"><span class="slot-stat heart">${icon('heart')}${slot.info?.hearts??'—'}</span><span class="slot-stat rupees">${icon('rupee')}${slot.info?.rupees?.toLocaleString(i18n.region)??'—'}</span><span class="slot-stat">${icon('clock')}${formatPlaytime(slot.info?.playtime_seconds)}</span></div>`}</div></button>`;
  }).join('')}</div></section>`).join('');
  for(const card of $('slots-container').querySelectorAll('[data-slot]'))card.onclick=()=>openSlot(state.slots.find(s=>s.id===card.dataset.slot));
  $('empty-state').hidden=filtered.length>0;
  $('empty-state').querySelector('h2').textContent=t('No saves found.');$('empty-state').querySelector('p').textContent=t('Choose profile, save, or an individual slot.');$('empty-choose').hidden=state.slots.length>0;
}
async function refreshLibrary(root=$('root-input').value.trim(),quiet=false){
  if(!root||scanPromise)return scanPromise;
  scanPromise=(async()=>{if(!quiet)setBusy(true);try{
    const result=await call('scan_saves',{root});
    if(state.settings.last_root!==result.root){state.settings=await call('update_settings',{settings:{...settingsPayload(),last_root:result.root}});}
    state.root=result.root;state.slots=result.slots;$('root-input').value=result.root;renderLibrary();
    message('library-message','');if(result.warnings?.length)message('library-message',{details:result.warnings.join('\n')},'info');
    $('folder-hint').textContent=t('Objects: {count}',{count:state.slots.length});
  }catch(error){message('library-message',error);}finally{scanPromise=null;if(!quiet)setBusy(false);}})();return scanPromise;
}
function settingsPayload(){const {resolved_backup_root,...settings}=state.settings;return settings;}
async function chooseRoot(){if(state.busy)return;try{const root=await call('choose_root');if(root)await refreshLibrary(root);}catch(error){message('library-message',error);}}
function selectedSummary(slot){$('selected-summary').innerHTML=`${slot.caption.thumbnail?`<img src="${slot.caption.thumbnail}" alt="">`:''}<div><h2>${html(slot.name.replace('slot_','Slot '))}</h2><p>${html(slotType(slot))} · ${html(formatSaveDate(slot.caption.date,slot.modified_ms))}</p></div>`;$('selected-path').textContent='progress.sav';$('selected-path').title=`${slot.path}/progress.sav`;}
async function openSlot(slot){
  if(!slot||slot.error||state.busy||!await confirmLeave())return;
  setBusy(true);message('editor-message','');
  try{
    const opened=await call('open_slot',{slotId:slot.id});channel.dispose();
    state.current={...slot,sessionId:opened.session_id,fingerprint:opened.fingerprint};channel.session=opened.session_id;channel.token=crypto.randomUUID();
    state.loaded=false;setDirty(false);selectedSummary(slot);document.body.classList.add('is-editing');
    $('library-view').hidden=true;$('editor-view').hidden=false;$('editor-loading').hidden=false;
    const frame=document.createElement('iframe');frame.title='TOTK';frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-forms allow-modals');frame.src=`/vendor/editor/index.html#${channel.token}`;state.frame=frame;
    await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{state.opening=null;reject(new Error('Editor timeout'));},30000);state.opening={bytes:opened.bytes,resolve:()=>{clearTimeout(timeout);state.opening=null;resolve();},reject:error=>{clearTimeout(timeout);state.opening=null;reject(error);}};$('frame-container').replaceChildren(frame);});
  }catch(error){$('editor-loading').hidden=true;message('editor-message',error);}finally{setBusy(false);}
}
async function confirmLeave(){
  if(!state.dirty)return true;
  const choice=await ask('Unsaved changes','What should happen to your edits?',[{label:'Cancel',value:'cancel'},{label:'Discard',value:'discard'},{label:'Save',value:'save',style:'primary'}]);
  if(choice==='save')return saveCurrent();return choice==='discard';
}
async function returnToLibrary(skipConfirm=false){
  if(state.busy||(!skipConfirm&&!await confirmLeave()))return false;
  channel.dispose();state.frame=null;state.current=null;state.loaded=false;$('frame-container').replaceChildren();$('editor-view').hidden=true;$('library-view').hidden=false;document.body.classList.remove('is-editing');setDirty(false);setBusy(false);
  try{await call('close_slot');}catch{/* closed */}return true;
}
async function saveCurrent(){
  if(!state.current||!state.loaded||state.busy)return false;if(!state.dirty)return true;
  $('save-button').classList.add('is-saving');$('save-button').setAttribute('aria-busy','true');$('save-button').querySelector('.save-label').textContent=t('Saving…');setBusy(true);message('editor-message','');
  try{
    const bytes=await channel.serialize();const receipt=await call('save_slot',{sessionId:state.current.sessionId,expectedFingerprint:state.current.fingerprint,bytes});state.current.fingerprint=receipt.fingerprint;channel.send('saved');setDirty(false);toast(t('Save saved. Backup created.'));return true;
  }catch(error){
    message('editor-message',error);
    if(error.code==='save_conflict'){for(const [label,action]of [['Reload',reloadCurrent],['Export my edits',()=>channel.send('export-copy',{slotName:state.current.name})]]){const button=document.createElement('button');button.className='button subtle';button.textContent=t(label);button.onclick=action;$('editor-message').append(button);}}
    if(error.code==='backup_unavailable'){const button=document.createElement('button');button.className='button subtle';button.textContent=t('Settings');button.onclick=()=>preferences.open(state.settings);$('editor-message').append(button);}
    return false;
  }finally{$('save-button').classList.remove('is-saving');$('save-button').removeAttribute('aria-busy');$('save-button').querySelector('.save-label').textContent=t('Save');setBusy(false);}
}
async function reloadCurrent(){if(state.busy||!state.current)return;const choice=await ask('Discard changes and reload','What should happen to your edits?',[{label:'Cancel',value:'cancel'},{label:'Reload',value:'reload',style:'primary'}]);if(choice!=='reload')return;const slot=state.current;setDirty(false);await openSlot(slot);}
let backupsRequest=0;
async function showBackups(){
  if(state.busy||!state.slots.length)return;
  const select=$('backup-slot');select.innerHTML=state.slots.filter(s=>!s.error).map(slot=>`<option value="${html(slot.id)}">${html(slot.profile)} · ${html(slot.name.replace('slot_','Slot '))}</option>`).join('');
  select.value=state.current?.id||select.options[0]?.value;select.onchange=loadBackups;$('backups-dialog').showModal();await loadBackups();
}
async function loadBackups(){
  const request=++backupsRequest;const slot=state.slots.find(s=>s.id===$('backup-slot').value);if(!slot)return;
  $('backups-list').textContent='…';$('backup-location').textContent=state.settings.resolved_backup_root||'';
  try{
    const backups=await call('list_backups',{slotId:slot.id});if(request!==backupsRequest)return;$('backups-list').replaceChildren();
    if(!backups.length)$('backups-list').textContent=t('No backups yet.');
    for(const backup of backups){const row=document.createElement('div');row.className='backup-row';row.innerHTML=`<div><strong>${html(new Date(backup.created_ms).toLocaleString(i18n.region,{dateStyle:'medium',timeStyle:'medium'}))}</strong><p>${(backup.size/1024/1024).toLocaleString(i18n.region,{maximumFractionDigits:2})} MB · ${html(backup.fingerprint.slice(0,12))}</p></div>`;const button=document.createElement('button');button.className='button subtle';button.textContent=t('Restore');button.onclick=()=>restoreBackup(slot,backup);row.append(button);$('backups-list').append(row);}
  }catch(error){message('backups-list',error);}
}
async function restoreBackup(slot,backup){
  $('backups-dialog').close();const choice=await ask('Restore backup','Restoring also backs up the current file.',[{label:'Cancel',value:'cancel'},{label:'Restore',value:'restore',style:'primary'}]);if(choice!=='restore')return;
  if(!await confirmLeave())return;
  setBusy(true);try{
    const opened=state.current?.id===slot.id?{session_id:state.current.sessionId,fingerprint:state.current.fingerprint}:await call('open_slot',{slotId:slot.id});
    await call('restore_backup',{sessionId:opened.session_id,backupId:backup.id,expectedFingerprint:opened.fingerprint});setDirty(false);setBusy(false);await openSlot(slot);toast(t('Backup restored.'));
  }catch(error){message(state.current?'editor-message':'library-message',error);}finally{setBusy(false);}
}
const preferences=new Preferences({setBusy,beforeApply:async draft=>{
  if(state.current&&(draft.language!==state.settings.language||draft.last_root!==state.settings.last_root)){return returnToLibrary();}return true;
},onSaved:async settings=>{
  state.settings=settings;await i18n.set(settings.language||'en');localizeShell();
  if(!state.current){state.slots=[];state.root='';$('root-input').value=settings.last_root||'';if(settings.last_root)await refreshLibrary(settings.last_root,true);else renderLibrary();}
  toast(t('Settings saved.'));
}});
function localizeShell(){i18n.localize();renderLibrary();setDirty(state.dirty);if(state.current)selectedSummary(state.current);}
function openQuick(){
  if(state.busy||document.querySelector('dialog[open]'))return;const dialog=$('quick-dialog');$('quick-search').value='';renderQuick();dialog.showModal();$('quick-search').focus();
}
function renderQuick(){
  const categories={home:'Overview',weapons:'Weapons',bows:'Bows',shields:'Shields',armors:'Armors',materials:'Materials',food:'Food',devices:'Zonai devices',key:'Key items',horses:'Horses',master:'Master editor'};
  const actions=[{label:'Settings',run:()=>preferences.open(state.settings)},{label:'Saves',run:()=>$('back-button').click()}];
  if(state.slots.length)actions.push({label:'Backups',run:showBackups});
  if(state.loaded){for(const [category,label]of Object.entries(categories))actions.push({label,run:()=>channel.send('navigate',{category})});for(const [field,label]of [['number-rupees','Rupees'],['select-max-hearts','Max. hearts']])actions.push({label,run:()=>channel.send('navigate',{category:'home',field})});}
  const query=$('quick-search').value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();$('quick-actions').replaceChildren();
  for(const action of actions.filter(a=>t(a.label).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().includes(query))){const button=document.createElement('button');button.className='quick-action';button.textContent=t(action.label);button.onclick=()=>{$('quick-dialog').close();action.run();};$('quick-actions').append(button);}
}
window.addEventListener('message',async event=>{
  const data=channel.accept(event);if(!data)return;
  if(data.type==='ready'&&state.opening)channel.send('open',{bytes:state.opening.bytes,language:state.settings.language||'es_alt'});
  else if(data.type==='opened'){state.loaded=true;$('editor-loading').hidden=true;state.opening?.resolve();setBusy(false);}
  else if(data.type==='dirty')setDirty(data.dirty);
  else if(data.type==='quick-request')openQuick();
  else if(data.type==='save-request')await saveCurrent();
  else if(data.type==='close-request')await returnToLibrary();
  else if(data.type==='export'){try{if(await call('export_file',{name:data.name,bytes:data.bytes}))toast(t('File exported.'));}catch(error){message('editor-message',error);}}
  else if(data.type==='external'){try{await call('open_external',{url:data.url});}catch(error){message('editor-message',error);}}
  else if(data.type==='error'){message('editor-message',{details:data.message});if(data.fatal){state.loaded=false;state.opening?.reject(new Error(data.message));setBusy(false);}}
});
$('folder-form').onsubmit=event=>{event.preventDefault();refreshLibrary();};
$('choose-button').onclick=chooseRoot;$('empty-choose').onclick=chooseRoot;
$('back-button').onclick=async()=>{if(await returnToLibrary())await refreshLibrary(state.root);};$('nav-library').onclick=$('back-button').onclick;
$('save-button').onclick=saveCurrent;$('backup-button').onclick=showBackups;$('nav-backups').onclick=showBackups;$('close-backups').onclick=()=>$('backups-dialog').close();
$('nav-settings').onclick=() =>preferences.open(state.settings);$('editor-settings').onclick=$('nav-settings').onclick;
$('discard-button').onclick=reloadCurrent;$('quick-button').onclick=openQuick;$('editor-quick').onclick=openQuick;
$('quick-search').oninput=renderQuick;$('quick-search').onkeydown=event=>{if(event.key==='ArrowDown'){event.preventDefault();$('quick-actions').querySelector('button')?.focus();}if(event.key==='Enter')$('quick-actions').querySelector('button')?.click();};
for(const filter of document.querySelectorAll('[data-filter]'))filter.onclick=()=>{state.filter=filter.dataset.filter;for(const item of document.querySelectorAll('[data-filter]'))item.classList.toggle('active',item===filter);renderLibrary();};
$('about-button').onclick=()=>ask(`${t('About the app')} · 0.3.0`,`${t('Local editor for Zelda: Tears of the Kingdom.')} ${t('Save editor by Marc Robledo and contributors.')}`,[{label:'Close',value:'cancel',style:'primary'}]);
document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();if(!$('preferences-dialog').open)saveCurrent();}if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openQuick();}});
window.addEventListener('focus',()=>{if(!state.current&&state.root&&!state.busy&&!$('preferences-dialog').open)refreshLibrary(state.root,true);});
window.addEventListener('beforeunload',event=>{if(state.dirty&&!desktop){event.preventDefault();event.returnValue='';}});
async function initialize(){
  setBusy(true);try{
    state.settings=await call('get_settings');state.settings.language||=state.settings.last_root?'es_alt':i18n.detect();
    await i18n.set(state.settings.language);localizeShell();$('root-input').value=state.settings.last_root||'';
    if(!state.settings.setup_complete)preferences.open(state.settings,true);
    else if(state.settings.last_root)await refreshLibrary(state.settings.last_root,true);
  }catch(error){await i18n.set('en');localizeShell();message('library-message',error);}finally{setBusy(false);}
  if(desktop){await getCurrentWindow().onCloseRequested(async event=>{if(!state.dirty&&!state.busy)return;event.preventDefault();if(!state.busy&&await confirmLeave())await getCurrentWindow().destroy();});await getCurrentWindow().onDragDropEvent(event=>{if(event.payload.type==='drop'&&!state.current&&!state.busy&&!$('preferences-dialog').open&&event.payload.paths?.[0])refreshLibrary(event.payload.paths[0]);});}
}
initialize().catch(error=>message('library-message',error));
