import { call } from './api.js';
import { escapeHtml as h } from './utils.js';
const i18n=window.StudioI18n;
const t=(...args)=>i18n.t(...args);
export class Preferences {
  constructor({beforeApply,onSaved,setBusy}) {
    this.beforeApply=beforeApply; this.onSaved=onSaved; this.setBusy=setBusy;
    this.dialog=document.createElement('dialog'); this.dialog.id='preferences-dialog'; this.dialog.className='preferences-dialog';
    document.body.append(this.dialog);
    this.dialog.addEventListener('cancel',event=>{if(this.saving || this.wizard)event.preventDefault();});
  }
  open(settings,wizard=false) {
    this.settings=settings; this.draft={...settings}; this.wizard=wizard; this.step=0; this.saving=false;
    this.render(); this.dialog.showModal();
  }
  render() {
    const d=this.dialog;
    d.innerHTML=`<header class="preferences-heading"><div><span class="eyebrow">TOTK SAVE STUDIO</span><h2>${t(this.wizard?'Make yourself at home.':'Settings')}</h2><p>${t('Choose your language and folders.')}</p></div>${this.wizard?'':'<button type="button" class="icon-button prefs-close" aria-label="'+t('Close')+'">×</button>'}</header>
      ${this.wizard?`<ol class="setup-steps">${['Language','Saves','Backups'].map((key,index)=>`<li class="${index===this.step?'active':''}"><span>${index+1}</span>${t(key)}</li>`).join('')}</ol>`:''}
      <div class="preferences-fields">
      <section ${this.wizard&&this.step!==0?'hidden':''}><label for="settings-language">${t('Language')}</label><select id="settings-language">${Object.entries(i18n.languages).map(([value,label])=>`<option value="${value}" ${this.draft.language===value?'selected':''}>${h(label)}</option>`).join('')}</select></section>
      <section ${this.wizard&&this.step!==1?'hidden':''}><label for="settings-root">${t('Save folder')}</label><p>${t('Choose profile, save, or an individual slot.')}</p><div class="settings-folder"><input id="settings-root" value="${h(this.draft.last_root||'')}" spellcheck="false" placeholder="profile / save / slot_00"><button type="button" id="settings-choose-root" class="button subtle">${t('Choose folder')}</button></div><small>${t('You can choose a save folder later.')}</small></section>
      <section ${this.wizard&&this.step!==2?'hidden':''}><label for="settings-backups">${t('Backup folder')}</label><p>${t('Existing backups will be copied and verified. Originals are kept.')}</p><div class="settings-folder"><input id="settings-backups" value="${h(this.draft.backup_root||'')}" spellcheck="false" placeholder="${h(this.settings.default_backup_root||this.settings.resolved_backup_root||'')}" aria-label="${t('Backup folder')}"><button type="button" id="settings-choose-backups" class="button subtle">${t('Choose folder')}</button></div><button type="button" class="text-button" id="settings-default">${t('Use default folder')}</button><code class="effective-backups">${h(this.draft.backup_root||this.settings.default_backup_root||this.settings.resolved_backup_root||'')}</code></section>
      </div><div id="settings-error" class="message error" hidden role="alert"></div><footer class="dialog-actions">${this.wizard?`<button class="button subtle" id="settings-prev" ${this.step===0?'disabled':''}>${t('Back')}</button><button class="button primary" id="settings-next">${t(this.step===2?'Finish setup':'Continue')}</button>`:`<button class="button subtle prefs-close">${t('Cancel')}</button><button class="button primary" id="settings-next">${t('Apply settings')}</button>`}</footer>`;
    d.querySelectorAll('.prefs-close').forEach(button=>button.onclick=()=>d.close());
    d.querySelector('#settings-language').onchange=async event=>{
      this.capture();this.draft.language=event.target.value;
      if(this.wizard){event.target.disabled=true;try{await i18n.set(this.draft.language);this.render();}catch(error){event.target.disabled=false;this.showError(error);}}
    };
    d.querySelector('#settings-choose-root').onclick=()=>this.choose(false);
    d.querySelector('#settings-choose-backups').onclick=()=>this.choose(true);
    d.querySelector('#settings-default').onclick=()=>{this.capture();this.draft.backup_root=null;this.render();};
    d.querySelector('#settings-prev')?.addEventListener('click',()=>{this.capture();this.step--;this.render();});
    d.querySelector('#settings-next').onclick=()=>{this.capture();if(this.wizard&&this.step<2){this.step++;this.render();}else this.apply();};
  }
  capture(){
    this.draft.language=this.dialog.querySelector('#settings-language').value;
    this.draft.last_root=this.dialog.querySelector('#settings-root').value.trim()||null;
    this.draft.backup_root=this.dialog.querySelector('#settings-backups').value.trim()||null;
  }
  async choose(backups){
    this.capture();
    try {const path=await call(backups?'choose_backup_root':'choose_root');if(path){this.draft[backups?'backup_root':'last_root']=path;this.render();}}
    catch(error){this.showError(error);}
  }
  showError(error){const el=this.dialog.querySelector('#settings-error');el.hidden=false;el.textContent=i18n.error(error);if(error?.details){const details=document.createElement('details');const summary=document.createElement('summary');summary.textContent=t('Details');details.append(summary,document.createTextNode(error.details));el.append(details);}}
  async apply(){
    if(this.saving)return;
    if(!await this.beforeApply(this.draft))return;
    this.saving=true;this.setBusy(true);this.dialog.setAttribute('aria-busy','true');
    for(const control of this.dialog.querySelectorAll('button,input,select'))control.disabled=true;
    this.dialog.querySelector('#settings-next').textContent=t('Applying settings…');
    try{
      const {resolved_backup_root,...settings}=this.draft;
      const saved=await call('update_settings',{settings:{...settings,version:2,setup_complete:true}});
      await this.onSaved(saved);this.dialog.close();
    }catch(error){this.render();this.showError(error);}
    finally{this.saving=false;this.dialog.removeAttribute('aria-busy');this.setBusy(false);}
  }
}
