/* Staged editing and batch commands. The upstream model remains the serializer. */
(() => {
  const t=(...args)=>window.StudioI18n.t(...args);
  const normalize=value=>String(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const keys={weapons:'Weapons',bows:'Bows',arrows:'Arrows',shields:'Shields',armors:'Armors',materials:'Materials',food:'Food',devices:'Zonai devices',key:'Key items',horses:'Horses'};
  const stackable=new Set(['materials','devices','key','arrows']);
  const selected=new Set();
  const bars=new Map();
  let mode=false,initialized=false;
  function element(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;}
  function button(label,handler,className=''){const node=element('button',className,t(label));node.type='button';node.onclick=handler;return node;}
  function makeDialog(title){
    const dialog=element('dialog','studio-edit-dialog');dialog.dataset.stagedEditor='';
    const heading=element('header','studio-dialog-heading');const h=element('h2','',title);h.id=`studio-title-${Math.random().toString(36).slice(2)}`;dialog.setAttribute('aria-labelledby',h.id);
    const close=button('Close',()=>dialog.close(),'studio-close');heading.append(h,close);
    const body=element('div','studio-dialog-body');const error=element('p','studio-dialog-error');error.hidden=true;error.setAttribute('role','alert');
    const footer=element('footer','studio-dialog-actions');footer.append(button('Cancel',()=>dialog.close()));
    dialog.append(heading,body,error,footer);document.body.append(dialog);
    const trigger=document.activeElement;
    dialog.addEventListener('close',()=>{dialog.remove();if(trigger?.isConnected)trigger.focus({preventScroll:true});});
    return{dialog,body,footer,error,open(){dialog.showModal();}};
  }
  function makeModel(category,data){
    if(['weapons','bows','shields'].includes(category))return new Equipment(category,data);
    if(category==='armors')return new Armor(data);
    if(category==='horses')return new Horse(data);
    return new Item(category,data);
  }
  function clone(item){return makeModel(item.category,item.export());}
  const json=item=>JSON.stringify(item.export());
  function commit(original,draft){
    const pouch=SavegameEditor.pouches[original.category];const index=pouch.items.indexOf(original);if(index<0)return;
    if(json(original)===json(draft))return;
    const fresh=makeModel(original.category,draft.export());pouch.items[index]=fresh;
    original._htmlRow.replaceWith(Pouch.updateItemRow(fresh));
    SavegameEditor.fixItemAvailabilityFlag(fresh);window.LocalBridge.markDirty();
  }
  function details(item){
    const draft=clone(item);Pouch.updateItemRow(draft);
    const ui=makeDialog(`${t('Edit')} · ${item.getItemTranslation()}`);ui.dialog.classList.add('studio-detail-dialog');
    const basics=element('div','studio-details-fields');const advanced=element('details','studio-details-advanced');advanced.append(element('summary','',t('Advanced attributes')));const extra=element('div','studio-details-fields');advanced.append(extra);
    const common=new Set(['quantity','durability','modifier','modifierValue','dyeColor','name','bond','statsStrength','statsSpeed','statsStamina','statsPull']);
    for(const[property,input]of Object.entries(draft._htmlInputs)){
      const label=input.closest('.studio-field');if(label)(common.has(property)?basics:extra).append(label);
    }
    ui.body.append(basics);if(extra.children.length)ui.body.append(advanced);
    const replace=button('Replace object',()=>{ui.dialog.close();picker(item.category,item);},'studio-replace');ui.footer.prepend(replace);
    const apply=button('Accept',()=>{document.activeElement?.blur();if(!validate(draft)){ui.error.textContent=t('The operation could not be completed.');ui.error.hidden=false;return;}commit(item,draft);ui.dialog.close();},'studio-confirm');ui.footer.append(apply);ui.open();
  }
  function validate(item){
    for(const input of Object.values(item._htmlInputs||{})){
      if(input.disabled||input.tagName==='SELECT')continue;
      if(input.minValue!==undefined){const value=Number(input.value);if(!Number.isFinite(value)||value<input.minValue||value>input.maxValue)return false;}
    }
    return true;
  }
  function iconFor(category,id,old){
    try{const model=old?clone(old):makeModel(category,{id,dyeColor:'None'});model.id=id;return Pouch.getItemIcon(model);}catch{return './assets/item_icons/unknown.png';}
  }
  function picker(category,current=null){
    const pouch=SavegameEditor.pouches[category];if(!pouch)return;
    const ui=makeDialog(`${t(current?'Replace object':'Add object')} · ${t(keys[category])}`);
    ui.dialog.classList.add('studio-object-picker');
    const search=element('input','studio-object-search');search.type='search';search.placeholder=t('Search by name…');search.setAttribute('aria-label',t('Search'));search.autocomplete='off';
    const count=element('p','studio-picker-count');count.setAttribute('aria-live','polite');const results=element('div','studio-object-results');
    const selection=element('div','studio-object-selection');const preview=new Image();preview.alt='';preview.hidden=true;const name=element('strong','',t('Choose an object'));selection.append(preview,name);
    const qtyLabel=element('label','studio-object-quantity');qtyLabel.append(element('span','',t('Quantity')));const qty=element('input');qty.type='number';qty.min='1';qty.value='1';qtyLabel.append(qty);qtyLabel.hidden=!!current||!stackable.has(category);
    const hint=element('p','studio-object-hint');
    ui.body.append(search,count,results,selection,qtyLabel,hint);
    let chosen='';const catalog=SavegameEditor.getAvailableItems(category)||[];
    const confirm=button('Accept',apply,'studio-confirm');confirm.disabled=true;ui.footer.append(confirm);
    function limit(){
      const existing=chosen&&stackable.has(category)?pouch.findItemById(chosen):null;
      const max=current?1:!stackable.has(category)?1:category==='key'&&!Item.KEY_COUNTABLE.includes(chosen)?(existing?0:1):Math.max(0,Item.getMaximumQuantity(chosen)-(existing?.quantity||0));
      qty.max=String(Math.max(1,max));qty.disabled=!chosen||max===0;
      const number=qtyLabel.hidden?1:Number(qty.value);
      const full=!current&&!existing&&pouch.isFull();
      const duplicate=!!current&&stackable.has(category)&&chosen!==current.id&&!!pouch.findItemById(chosen);
      confirm.disabled=!chosen||max===0||full||duplicate||!Number.isInteger(number)||number<1||number>max;
      hint.textContent=duplicate?t('Already in this bag. Choose another object.'):full?t('The bag is full.'):!chosen?'':max===0?t('Already at the maximum.'):!qtyLabel.hidden?t('Current: {count} · Available: {max}',{count:existing?.quantity||0,max}):'';
    }
    function choose(id){chosen=id;name.textContent=_(id);preview.hidden=false;preview.src=iconFor(category,id,current);qty.value='1';for(const row of results.children)row.setAttribute('aria-pressed',String(row.dataset.id===id));limit();}
    function render(){
      const query=normalize(search.value);const fragment=document.createDocumentFragment();
      for(const id of catalog.filter(id=>normalize(`${_(id)} ${id}`).includes(query))){const row=button('',()=>choose(id),'studio-object-option');row.dataset.id=id;row.setAttribute('aria-pressed',String(chosen===id));const img=new Image();img.alt='';img.loading='lazy';img.src=iconFor(category,id,current);img.onerror=()=>{img.onerror=null;img.src='./assets/item_icons/unknown.png';};row.append(img,element('span','',_(id)));fragment.append(row);}
      results.replaceChildren(fragment);for(const [index,row] of Array.from(results.children).entries())row.tabIndex=index===0?0:-1;count.textContent=t('Objects: {count}',{count:results.children.length});if(!results.children.length)results.append(element('p','',t('No matching objects.')));
    }
    function apply(){
      limit();if(confirm.disabled)return;
      if(current){const draft=clone(current);draft.id=chosen;Pouch.updateItemRow(draft);draft.lastInputChanged='id';Pouch.updateItemRow(draft);commit(current,draft);}
      else if(stackable.has(category)){
        const amount=qtyLabel.hidden?1:Number(qty.value);SavegameEditor.addItem(category,chosen,amount);
        const item=pouch.findItemById(chosen);if(category==='key'&&!Item.KEY_COUNTABLE.includes(chosen)){item.quantity=-1;Pouch.updateItemRow(item);}SavegameEditor.fixItemAvailabilityFlag(item);
        if(category==='arrows'){const equip=new Variable('Pouch.Arrow.EquipIndex','IntArray');if(equip.value[0]===-1){equip.value[0]=0;equip.save();}SavegameEditor.refreshAddArrowsButton();}
        window.LocalBridge.markDirty();
      }else{
        const draft=makeModel(category,{id:chosen,dyeColor:'None'});if(draft instanceof Equipment)draft.durability=draft.getMaximumDurability();
        const item=pouch.add(draft.export());if(item){document.getElementById(`container-${category}`).append(Pouch.updateItemRow(item));SavegameEditor.fixItemAvailabilityFlag(item);window.LocalBridge.markDirty();}
      }
      const page=category==='arrows'?'bows':category;const filter=document.getElementById(`studio-search-${page}`);if(filter?.value){filter.value='';filter.dispatchEvent(new Event('input',{bubbles:true}));}
      ui.dialog.close();
    }
    search.oninput=render;qty.oninput=limit;
    search.onkeydown=event=>{if(event.key==='ArrowDown'){event.preventDefault();results.querySelector('button')?.focus();}if(event.key==='Enter'){event.preventDefault();results.querySelector('button')?.click();}};
    results.addEventListener('keydown',event=>{const options=Array.from(results.querySelectorAll('button'));const index=options.indexOf(document.activeElement);const step={ArrowRight:1,ArrowLeft:-1,ArrowDown:2,ArrowUp:-2}[event.key];if(step){event.preventDefault();const next=options[Math.max(0,Math.min(options.length-1,index+step))];options.forEach(row=>row.tabIndex=-1);if(next){next.tabIndex=0;next.focus();}}});
    render();ui.open();search.focus();
  }
  function supports(item,action){
    if(action==='quantity')return item.quantity!==undefined&&(item.category!=='key'||Item.KEY_COUNTABLE.includes(item.id));
    if(action==='repair')return item instanceof Equipment&&item.canBeRestored();
    if(action==='pristine')return item.category==='weapons'&&(item.canBeUndecayed()||Equipment.WEAPONS_DECAYED_TO_PRISTINE[item.fuseId]);
    if(action==='upgrade')return item instanceof Armor&&item.canBeUpgraded();
    return action==='delete';
  }
  function updateSelection(){
    for(const pouch of Object.values(SavegameEditor.pouches))for(const item of pouch.items){item._htmlRow?.classList.toggle('studio-selecting',mode);if(item._studioCheck)item._studioCheck.checked=selected.has(item);}
    for(const bar of bars.values()){bar.hidden=!mode;bar.querySelector('.studio-selected-count').textContent=t('Selected: {count}',{count:selected.size});for(const action of bar.querySelectorAll('[data-batch]'))action.disabled=![...selected].some(item=>supports(item,action.dataset.batch));}
  }
  function clear(){mode=false;selected.clear();updateSelection();}
  function decorate(item){
    if(!item._htmlRow||item._studioCheck)return;
    const check=element('input','studio-object-check');check.type='checkbox';check.setAttribute('aria-label',`${t('Select')} · ${item.getItemTranslation()}`);check.onchange=()=>{if(check.checked)selected.add(item);else selected.delete(item);updateSelection();};item._studioCheck=check;item._htmlRow.querySelector('.row-item-left').prepend(check);
    const edit=button('Edit',()=>details(item),'studio-edit-object');item._htmlRow.querySelector('.row-item-left').append(edit);
  }
  function candidates(){return [...selected].filter(item=>SavegameEditor.pouches[item.category].items.includes(item));}
  function batch(action){
    const items=candidates();if(!items.length)return;
    const ui=makeDialog(t(action==='quantity'?'Set quantity':action==='repair'?'Repair':action==='pristine'?'Pristine':action==='upgrade'?'Upgrade one level':'Delete'));
    const text=element('p','',t('Apply to {count} objects?',{count:items.length}));ui.body.append(text);
    const qty=element('input');qty.type='number';qty.min='1';qty.max='999999';qty.value='99';qty.setAttribute('aria-label',t('Quantity'));if(action==='quantity')ui.body.append(qty);
    ui.footer.append(button('Accept',()=>{
      const value=Number(qty.value);if(action==='quantity'&&(!Number.isInteger(value)||value<1||value>999999)){qty.reportValidity();return;}
      const prepared=[];let removed=0;
      // Validate a complete set of drafts before mutating any live model.
      for(const item of items){const draft=clone(item);let changed=false;
        if(action==='quantity'&&draft.quantity!==undefined&&(draft.category!=='key'||Item.KEY_COUNTABLE.includes(draft.id))){draft.quantity=Math.min(value,Item.getMaximumQuantity(draft.id));changed=json(item)!==json(draft);}
        if(action==='repair'&&draft instanceof Equipment)changed=!!draft.restoreDurability();
        if(action==='pristine'&&draft.category==='weapons')changed=!!draft.restoreDecay();
        if(action==='upgrade'&&draft instanceof Armor)changed=!!draft.upgrade();
        if(changed)prepared.push([item,draft]);
      }
      if(action==='delete'){
        const groups=new Map();for(const item of items){if(!groups.has(item.category))groups.set(item.category,[]);groups.get(item.category).push(item);}
        if([...groups].some(([category,group])=>group.length>=SavegameEditor.pouches[category].items.length)){ui.error.textContent=t('At least one object must remain in each bag.');ui.error.hidden=false;return;}
        for(const item of items){SavegameEditor._removeItem(item.category,item);removed++;}
        if(removed)window.LocalBridge.markDirty();
      }else for(const[item,draft]of prepared)commit(item,draft);
      UI.toast(t('Changed: {count}',{count:removed||prepared.length}),'studio-batch');clear();ui.dialog.close();
    },'studio-confirm'));ui.open();
  }
  function setupSelection(){
    for(const category of Object.keys(keys).filter(key=>key!=='arrows')){
      const tab=document.getElementById(`tab-${category}`);const controls=tab.querySelector('.studio-page-controls');if(!controls)continue;
      controls.append(button('Select',()=>{clear();mode=true;updateSelection();}));
      const bar=element('div','studio-selection-bar');bar.hidden=true;bar.append(element('strong','studio-selected-count'));
      bar.append(button('Select visible',()=>{for(const cat of category==='bows'?['bows','arrows']:[category])for(const item of SavegameEditor.pouches[cat].items)if(!item._htmlRow.hidden)selected.add(item);updateSelection();}));
      const actions=[];
      if(['materials','devices','key','food','bows'].includes(category))actions.push(['Set quantity','quantity']);
      if(['weapons','bows','shields'].includes(category))actions.push(['Repair','repair']);
      if(category==='weapons')actions.push(['Pristine','pristine']);
      if(category==='armors')actions.push(['Upgrade one level','upgrade']);
      actions.push(['Delete','delete']);
      for(const[label,action]of actions){const control=button(label,()=>batch(action));control.dataset.batch=action;bar.append(control);}
      bar.append(button('Clear selection',clear));tab.querySelector('.studio-page-head').after(bar);bars.set(category,bar);
    }
  }
  function init(){
    if(initialized){clear();for(const pouch of Object.values(SavegameEditor.pouches))for(const item of pouch.items)decorate(item);return;}
    initialized=true;setupSelection();
    for(const menu of document.querySelectorAll('.studio-bulk-menu'))menu.hidden=true;
    const original=Pouch.updateItemRow;Pouch.updateItemRow=function(item){const row=original.call(this,item);decorate(item);return row;};
    SavegameEditor.editItem=item=>picker(item.category,item);
    for(const pouch of Object.values(SavegameEditor.pouches))for(const item of pouch.items)decorate(item);
    document.addEventListener('click',event=>{
      const add=event.target.closest('button');if(!add)return;
      const key=add.querySelector('[data-translate]')?.dataset.translate;
      if(/^Add /.test(key||'')){
        const map={'Add weapon':'weapons','Add bow':'bows','Add arrows':'arrows','Add shield':'shields','Add armor':'armors','Add material':'materials','Add food':'food','Add zonai device':'devices','Add key item':'key'};
        if(map[key]){event.preventDefault();event.stopImmediatePropagation();picker(map[key]);}
      }
      if(add.matches('#nav [data-target]'))clear();
    },true);
    document.addEventListener('input',event=>{if(event.target.matches('.studio-search-input'))clear();});
  }
  window.StudioWorkflows={init,add:category=>picker(category),clear};
})();
