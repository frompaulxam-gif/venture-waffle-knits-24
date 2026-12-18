'use strict';
const fragment=new URLSearchParams(location.hash.slice(1)),secret=fragment.get('k');
const sandbox=fragment.get('sandbox'),scope=sandbox===null?'':'&sandbox='+encodeURIComponent(sandbox);
const locked=document.getElementById('gate'),wrap=document.getElementById('review'),onResults=location.pathname.endsWith('results.html');
const reviewHref='./#k='+secret+scope,resultsHref='results.html#k='+secret+scope;
const enc=s=>new TextEncoder().encode(s),str=b=>new TextDecoder().decode(b);
let key,model;
const loc=['localhost','127.0.0.1'].includes(location.hostname);
async function openBytes(b,id){return crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,12),additionalData:enc(id)},key,b.slice(12))}
async function binary(id){
 const res=await fetch('media/'+id+'.bin',{referrerPolicy:'no-referrer'});
 if(!res.ok)throw Error('Load');
 return openBytes(await res.arrayBuffer(),id)
}
async function seal(row){
 let iv=crypto.getRandomValues(new Uint8Array(12)),cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc('vote')},key,enc(JSON.stringify(row))));
 let b='';for(let a of [iv,cipher])for(let i=0;i<a.length;i+=12288)b+=String.fromCharCode(...a.subarray(i,i+12288));return btoa(b)
}
async function readVotes(){
 let db;
 if(loc) db=JSON.parse(localStorage.getItem('waffle24:testing')||'{"submissions":[]}');
 else for(let n=0;n<3;n++){
  let ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),13000);
  try{let res=await fetch(model.store,{cache:'no-store',signal:ctrl.signal,referrerPolicy:'no-referrer'});if(!res.ok)throw Error('Read');db=await res.json();break}
  catch(e){if(n===2||navigator.onLine===false)throw e}finally{clearTimeout(timer)}
  await new Promise(ok=>setTimeout(ok,600*(n+1)))
 }
 if(!Array.isArray(db?.submissions))throw Error('Invalid ballot');
 let rows=await Promise.all(db.submissions.map(async x=>JSON.parse(str(await openBytes(Uint8Array.from(atob(x),v=>v.charCodeAt(0)),'vote')))));
 return {db,rows:rows.map(expand)};
}
// B25–28 retain their original order. New looks start open. Old ciphertext is left untouched.
function expand(r){
 const ids=model.arr.map(t=>t.id),n=r?.ids?.length;
 const valid=a=>Array.isArray(a)&&a.length===n&&a.every(x=>['K','F','X','-'].includes(x));
 if(![4,ids.length].includes(n)||r.ids.join()!==ids.slice(0,n).join()||
  typeof r.name!=='string'||typeof r.ts!=='string'||!r.notes||!valid(r.answers)||(r.raw&&!valid(r.raw)))throw Error('Invalid submission');
 if(n===ids.length)return r;
 const more=Array(ids.length-n).fill('-');
 return {...r,ids,answers:r.answers.concat(more),...(r.raw?{raw:r.raw.concat(more)}:{}),originalCount:n};
}
const reviewer=r=>r.name.trim().toLowerCase()||'anonymous';
const hasFeedback=r=>r.answers.some(v=>v!=='-')||!!r.overall?.trim()||r.ids.some(id=>r.notes[id]?.trim());
const raw=r=>r.raw||r.answers;
const sameFeedback=(a,b)=>!!b&&reviewer(a)===reviewer(b)&&a.ids.join()===b.ids.join()&&
 a.answers.join()===b.answers.join()&&(a.overall||'')===(b.overall||'')&&a.ids.every(i=>(a.notes[i]||'')===(b.notes[i]||''));
const sameEdit=(a,b)=>sameFeedback(a,b)&&raw(a).join()===raw(b).join()&&a.name===b.name;
function currentRows(rows){
 // Renaming an in-progress answer must not leave an extra anonymous vote.
 const names=new Set(),threads=new Set();
 return rows.filter(r=>{
  let name=reviewer(r),seen=names.has(name)||(r.thread&&threads.has(r.thread));
  names.add(name);if(r.thread)threads.add(r.thread);
  return !seen;
 });
}
const effective=(ids,choices,notes)=>ids.map((id,i)=>notes[id]?.trim()&&choices[i]!=='X'?'F':choices[i]||'-');
function mergeEdits(local,base,remote,history=[],useSaved=false){
 // A legacy draft has no trustworthy timestamp or baseline. Fill gaps only.
 const conflicts=[],cleared=new Set();
 if(!base)for(const old of history){
  if(reviewer(old)!==reviewer(remote)&&(!remote.thread||old.thread!==remote.thread))continue;
  if(old.overall)cleared.add('Overall notes');
  for(const [i,id] of local.ids.entries()){
   if(raw(old)[i]!=='-')cleared.add(id);
   if(old.notes[id])cleared.add(id+' note');
  }
 }
 const choose=(l,b,r,blank,label)=>{
  if(l===r)return r;
  if(base&&l===b)return r;
  if(base&&r===b)return l;
  if(!base&&l===blank)return r;
  if(!base&&r===blank&&!cleared.has(label))return l;
  conflicts.push(label);return useSaved?r:l;
 };
 let out={...local,notes:{},thread:remote.thread||local.thread};
 out.name=choose(local.name,base?.name,remote.name,'Anonymous','Name');
 out.overall=choose(local.overall,base?.overall||'',remote.overall||'','','Overall notes');
 out.raw=local.ids.map((id,i)=>{
  out.notes[id]=choose(local.notes[id]||'',base?.notes[id]||'',remote.notes[id]||'','',id+' note');
  return choose(raw(local)[i],base&&raw(base)[i],raw(remote)[i],'-',id);
 });
 out.answers=effective(out.ids,out.raw,out.notes);
 return {out,conflicts}
}
async function submit(row,prior){
 const sealed=await seal(row),snapshot=JSON.stringify(prior.db);
 // Guard against a changed server snapshot or an unknown read. Preserve every earlier ciphertext.
 const latest=await readVotes();
 if(JSON.stringify(latest.db)!==snapshot)throw Error('Changed');
 const body=JSON.stringify({...prior.db,submissions:[sealed,...prior.db.submissions]});
 if(loc)localStorage.setItem('waffle24:testing',body);
 else {
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),15000);
  try{
   const res=await fetch(model.store,{method:'POST',headers:{'Content-Type':'application/json'},body,
    keepalive:enc(body).length<60000,signal:ctrl.signal,referrerPolicy:'no-referrer'});
   if(!res.ok)throw Error('Write');
  }finally{clearTimeout(timer)}
 }
 const again=await readVotes();
 const saved=currentRows(again.rows).find(x=>x.rev===row.rev);
 if(!again.db.submissions.includes(sealed)||!prior.db.submissions.every(x=>again.db.submissions.includes(x))||!sameEdit(row,saved))throw Error('Unconfirmed');
 return saved;
}
const previews=new Map();
async function photo(item,crop){
 if(!previews.has(item.media))previews.set(item.media,binary(item.media).then(b=>URL.createObjectURL(new Blob([b],{type:'image/png'}))));
 let img=new Image();item.web=await previews.get(item.media);img.src=item.web;await img.decode();
 let canvas=document.createElement('canvas');canvas.width=crop.width;canvas.height=crop.height;
 canvas.getContext('2d').drawImage(img,-crop.left,-crop.top);
 let detail=await new Promise(ok=>canvas.toBlob(ok,'image/png'));canvas.width=1;canvas.height=1;
 return {web:URL.createObjectURL(detail)}
}
async function start(){
 if(!/^[a-f0-9]{64}$/.test(secret||''))return;
 locked.querySelector('p').textContent='Opening review…';
 try{
 key=await crypto.subtle.importKey('raw',Uint8Array.from(secret.match(/../g),v=>parseInt(v,16)),'AES-GCM',false,['encrypt','decrypt']);
 model=JSON.parse(str(await binary('index')));
 model.G={logos:'Larger chest logos',...model.G};
 for(const [i,v] of model.arr.slice(0,2).entries())model.arr.push({
  ...v,id:'B'+(29+i),prior:v.id,parent:{media:v.media},media:'r'+i,uncropped:'t'+i,
  round:'logos',label:'Larger logo',crop:{left:i?220:250,top:392,width:448,height:280}
 });
 if(sandbox!==null){
  // Test data cannot read or write the live store or its browser drafts.
  if(!/^[a-f0-9]{32}$/.test(sandbox)||loc)throw Error('Invalid sandbox');
  model.store='https://textdb.dev/api/data/waffle24-test-'+sandbox;
  document.querySelector('.brand').textContent='Isolated test';
 }
 let links=document.querySelectorAll('[data-result]');for(let a of links)a.href=resultsHref;
 if(!onResults){
 let count=0,queue=model.arr.slice();
 await Promise.all([0,1].map(async()=>{while(queue.length){
 let s=queue.shift();[s.beforeCrop,s.afterCrop]=await Promise.all([photo(s.parent,s.crop),photo(s,s.crop)]);
 locked.querySelector('p').textContent='Opening comparisons · '+(++count)+' of '+model.arr.length
 }}))
 }
 await app();locked.hidden=true;wrap.hidden=false;
 }catch(e){locked.querySelector('p').textContent=e.message==='Draft needs recovery'?'Cannot read the draft on this device. It has been kept intact.':'Could not open this review. Use the complete link in Apple Notes or try again.';document.getElementById('retry').hidden=false}
}
document.getElementById('retry').onclick=()=>location.reload();
start();
window.addEventListener('hashchange',()=>{
 const incoming=new URLSearchParams(location.hash.slice(1)).get('k');
 if(incoming!==secret||new URLSearchParams(location.hash.slice(1)).get('sandbox')!==sandbox)location.reload()
});

async function app(){

const $=x=>document.getElementById(x),make=(p,tag,s='',cls='')=>{let e=document.createElement(tag);if(s)e.textContent=s;if(cls)e.className=cls;p.append(e);return e},items=model.arr,byId=new Map(items.map(s=>[s.id,s])),g=$('gallery'),url=s=>s.web;
const K='paulqc:venture-waffle-24:v1'+(sandbox?':test:'+sandbox:''),results=onResults,words={K:'Keep',F:'Flag',X:'Kill','-':'Open'};
function read(k,f){
 let value;
 try{value=localStorage.getItem(k)}catch{return f}
 if(!value)return f;
 try{
  const v=JSON.parse(value);
  if(k===K&&v?.sync?.base)v.sync.base=expand(v.sync.base);
  if(k===K&&(!v?.answers||!v.notes||typeof v.overall!=='string'||typeof v.name!=='string'))throw Error('Invalid draft');
  return v;
 }catch{
  if(k===K)throw Error('Draft needs recovery');
  return f;
 }
}
function write(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true}catch{$('alert').textContent='Storage unavailable. Use Copy answers before leaving.';return false}}
const draft=read(K,null),state=draft||{answers:{},notes:{},name:'',overall:''},seed=new URLSearchParams(location.hash.slice(1)).get('votes');
if(!results&&!draft&&[4,items.length].includes(seed?.length)&&/^[KFX-]+$/.test(seed)){items.forEach((s,i)=>state.answers[s.id]=seed[i]||'-')}
const verdict=id=>state.notes[id]?.trim()&&state.answers[id]!=='X'?'F':state.answers[id]||'-',title=s=>[s.id,model.G[s.round],s.group,s.label].join(' / '),keyOrder=items.map(t=>t.id),link=(p,name,href,blank=false)=>{let a=make(p,'a',name);a.href=href;if(blank){a.target='_blank';a.rel='noopener'}return a};
const changes=items.filter(s=>s.round==='logos');
function refresh(){
 let total=changes.filter(s=>verdict(s.id)!=='-').length;$('count').textContent=total+' / '+changes.length+' new';$('next').disabled=total===changes.length;
 for(let b of g.querySelectorAll('[data-v]'))b.setAttribute('aria-pressed',verdict(b.closest('figure').dataset.item)===b.dataset.v);
 for(let e of g.querySelectorAll('[data-count]')){let list=items.filter(s=>s.round===e.dataset.count);e.textContent=list.filter(s=>verdict(s.id)!=='-').length+' / '+list.length+' rated'}
}
const uid=()=>crypto.randomUUID();
let sync=state.sync||{client:uid(),thread:uid(),seq:0,base:null};
const entry=()=>{
 const raw=keyOrder.map(id=>state.answers[id]||'-');
 return {name:state.name.trim()||'Anonymous',ts:new Date().toISOString(),ids:keyOrder,answers:effective(keyOrder,raw,state.notes),
  raw,notes:{...state.notes},overall:state.overall,client:sync.client,thread:sync.thread,rev:sync.rev,seq:sync.seq}
};
let stored=true,active=false,timer,queued=false,retry=0,conflict=null;
const status=(msg,mode='empty')=>{
 const b=$('feedback');
 b.textContent=(sandbox?'Isolated test · ':'')+msg;b.dataset.mode=mode;
 $('footerStatus').textContent=msg;$('copyTop').disabled=$('copy').disabled=!hasFeedback(entry())&&!sync.pending&&!sync.base;
};
function cache(){
 state.sync=sync;stored=write(K,state);
 if(stored)$('alert').textContent='';
}
function renderEdit(){
 for(const s of items){
  const note=$('img-'+s.id).querySelector('textarea'),text=state.notes[s.id]||'';
  if(note.value!==text)note.value=text;if(text)note.closest('details').open=true;
 }
 for(const id of ['name','overall'])if($(id).value!==state[id])$(id).value=state[id];
 const u=new URL(location.href),params=new URLSearchParams(u.hash.slice(1)),votes=keyOrder.map(verdict).join('');
 if(params.get('votes')!==votes&&(hasFeedback(entry())||params.has('votes'))){
  params.set('votes',votes);u.hash=params.toString();try{history.replaceState(null,'',u)}catch{}
 }
 refresh();
}
function restore(row){
 state.answers=Object.fromEntries(keyOrder.map((id,i)=>[id,raw(row)[i]]));
 state.notes={...row.notes};state.overall=row.overall||'';
 if(row.name!==(state.name.trim()||'Anonymous'))state.name=row.name==='Anonymous'?'':row.name;
 sync.thread=row.thread||sync.thread;renderEdit();
}
function ready(row){
 conflict=null;$('resolve').hidden=true;retry=0;
 if(row){
  restore(row);sync.base=row;sync.rev=null;sync.pending=false;cache();
  status(loc?'Saved in this browser only':stored?'Saved · Confirmed in Results':'Saved online · Browser storage unavailable','sent');
 }else status('Changes save automatically');
}
function schedule(delay=0){
 clearTimeout(timer);timer=setTimeout(run,delay);
}
function persist(text=false){
 sync.seq++;sync.rev=uid();sync.pending=true;
 cache();dismissCopy();renderEdit();
 if(conflict){status('Two versions · Check the highlighted differences','warning');schedule(450);return}
 status(stored?'Saving… · Draft on this device':'Saving… · Keep this tab open','draft');
 schedule(text?520:90);
}
function resolveConflict(remote,merged,rows){
 conflict={remote,merged,rows};$('resolve').hidden=false;
 const box=$('differences');box.replaceChildren();
 for(const label of merged.conflicts){
  let readField=r=>label==='Name'?r.name:label==='Overall notes'?r.overall:label.endsWith(' note')?r.notes[label.split(' ')[0]]:words[raw(r)[keyOrder.indexOf(label)]];
  const line=make(box,'p');make(line,'b',label);
  make(line,'span','This device · '+(readField(entry())||'Blank'));make(line,'span','Saved · '+(readField(remote)||'Blank'));
 }
 status('Two versions · Choose which changes to keep','warning');
}
function resolve(useLocal){
 if(!conflict)return;
 const {remote,rows}=conflict,next=mergeEdits(entry(),sync.base,remote,rows,!useLocal).out;
 // Retain the exact draft locally even following an explicit conflict choice.
 if(!write(K+':conflict:'+sync.rev,entry()))return;
 sync.base=remote;conflict=null;$('resolve').hidden=true;
 restore({...next,thread:remote.thread||sync.thread});persist();
}
$('useLocal').onclick=()=>resolve(true);$('useSaved').onclick=()=>resolve(false);
function getLatest(rows){
 let list=currentRows(rows),local=entry();
 const own=list.find(r=>r.thread===sync.thread);
 const named=list.find(r=>reviewer(r)===reviewer(local));
 if(own&&named&&own!==named)throw Error('Name taken');
 return own||named||list.find(r=>sync.base&&reviewer(r)===reviewer(sync.base));
}
function incorporate(newer){
 if(!stored||!newer?.sync||newer.sync.client!==sync.client)return;
 if(newer.sync.seq<sync.seq||(newer.sync.seq===sync.seq&&newer.sync.pending&&!sync.pending))return;
 Object.assign(state,newer);sync=state.sync;renderEdit();
}
async function reconcile(){
 const prior=await readVotes();
 incorporate(read(K,null));
 const latest=getLatest(prior.rows);
 let local=entry();
 if(!sync.pending){
  if(latest)return ready(!latest.raw&&sameFeedback(local,latest)?{...latest,raw:local.raw}:latest);
  if(sync.base)throw Error('Missing');
  return ready(null);
 }
 if(latest){
  // Old tabs/drafts must never replace a decision that already superseded them.
  if(sameEdit(local,latest)||(!sync.base&&sameFeedback(local,latest)&&!latest.raw)){
   if(!latest.raw&&local.raw.join()!==latest.answers.join()){
    // Old manual votes stored only effective flags. Preserve the underlying picks locally.
    return ready({...latest,raw:local.raw});
   }
   return ready(latest);
  }
  if(!sync.base&&prior.rows.some(r=>sameEdit(local,r)))return ready(latest);
  if(latest.client===sync.client&&latest.seq>sync.seq)return ready(latest);
  const ownFlight=latest.client===sync.client&&latest.seq<sync.seq;
  if(!ownFlight){
   const merged=mergeEdits(local,sync.base,latest,prior.rows);
   if(merged.conflicts.length)return resolveConflict(latest,merged,prior.rows);
   if(sameEdit(merged.out,latest))return ready(latest);
   restore(merged.out);sync.base=latest;cache();local=entry();
  }
 }else{
  if(sync.base)throw Error('Missing');
  if(!hasFeedback(local)){sync.pending=false;sync.rev=null;cache();return ready(null)}
 }
 conflict=null;$('resolve').hidden=true;
 if(!online())throw Error('Offline');
 const saved=await submit(local,prior);
 incorporate(read(K,null));
 if(sync.rev===local.rev)return ready(saved);
 if(sync.pending){sync.base=saved;cache();queued=true}
}
const online=()=>loc||navigator.onLine!==false;
async function run(){
 if(active){queued=true;return}
 if(!online()){
  status(sync.pending&&stored?'Offline · Saved on device · Will retry':'Offline · Waiting to reconnect','warning');return
 }
 active=true;queued=false;
 try{
  if(navigator.locks?.request)await navigator.locks.request(K,reconcile);else await reconcile();
  retry=0;
 }catch(e){
  const fail=e.message==='Name taken'?'Name already used · Choose another name':
   !stored?'Save unconfirmed · Copy answers before leaving':
   sync.pending?'On device only · Retrying automatically':'Could not verify saved answers · Retrying';
  status(fail,'warning');
  if(e.message!=='Name taken')schedule(Math.min(30000,1100*2**Math.min(5,retry++)));
 }finally{active=false;if(queued)schedule(50)}
}
function autosave(){
 const has=hasFeedback(entry());
 if((!state.sync&&draft&&has)||(sync.base&&!sync.pending&&!sameEdit(entry(),sync.base))){
  // Also catch edits made in an older cached page after a prior sync.
  sync.seq++;sync.rev=uid();sync.pending=true;cache();
 }
 if(!draft&&has){status('Shared picks · Edit to save');return}
 status(sync.pending?'Restoring draft · Checking saved answers…':'Checking saved answers…','draft');
 schedule();
}
function flush(){if(sync.pending&&!conflict){clearTimeout(timer);run()}}
window.addEventListener('storage',e=>{
 if(e.key===K&&e.newValue){incorporate(read(K,null));schedule(120)}
});
window.addEventListener('online',()=>schedule());
window.addEventListener('offline',()=>schedule());
window.addEventListener('pagehide',flush);
window.addEventListener('pageshow',e=>{if(e.persisted)schedule()});
document.addEventListener('visibilitychange',()=>{if(document.hidden)flush();else schedule()});
function showPic(s){
 let big=$('large'),canvas=big.parentNode;big.src=url(s);big.alt=title(s);$('viewerName').textContent=s.group+' · '+s.label;$('full').href=url(s);$('zoom').textContent='100%';canvas.classList.remove('native');document.querySelector('dialog').showModal();canvas.scrollTo(0,0)
}
function card(grid,s,custom){
 let f=make(grid,'figure');f.id='img-'+s.id;f.dataset.item=s.id;
 let photo=link(f,'',url(s),true);photo.className='photo';photo.title='Open original size';let im=make(photo,'img');im.alt=title(s);im.width=s.width;im.height=s.height;im.loading='eager';im.src=url(s);
 let cap=make(f,'figcaption'),row=make(cap,'div','','row');make(row,'b',custom||s.label);let files=make(row,'div','','meta');
 let zoom=make(files,'button','Zoom','zoom');zoom.onclick=()=>showPic(s);
 let open=link(files,'Full size',url(s),true);open.title=s.width+' × '+s.height;
 if(s.uncropped){
 let m=make(files,'button','Master','link');
 m.onclick=async()=>{if(m.disabled)return;m.disabled=true;m.textContent='Opening…';try{
 if(!s.master){const raw=await binary(s.uncropped);let web=URL.createObjectURL(new Blob([raw],{type:'image/png'}));s.master={web}}
 showPic({...s,...s.master,label:s.id+' · Uncropped master'});m.textContent='Master'
 }catch{m.textContent='Retry master'}finally{m.disabled=false}}
 }
 let pick=make(cap,'div','','pick');pick.setAttribute('role','group');pick.setAttribute('aria-label',title(s));
 for(let key of ['K','F','X']){let b=make(pick,'button',words[key]);b.dataset.v=key;b.onclick=()=>{state.answers[s.id]=state.answers[s.id]===key?'-':key;persist()}}
 let foot=make(cap,'div','','row'),det=make(foot,'details','','caption');det.style.flex='1';make(det,'summary','Note');let n=make(det,'textarea');n.rows=2;n.setAttribute('aria-label','Note for '+title(s));n.value=state.notes[s.id]||'';det.open=!!n.value;
 n.oninput=()=>{state.notes[s.id]=n.value;persist(true)};
 let meta=make(foot,'div','','meta');meta.style.alignSelf='flex-start';meta.style.paddingTop='7px';if(s.source)link(meta,s.source.file.endsWith('.JPG')?'Camera':'Catalogue',url(s.source),true);
 let dl=link(meta,'Download photo',url(s));dl.download=s.id+'.png';
}
let details=false;
function display(){
 for(let [round,name] of Object.entries(model.G)){
 if(round==='front'){
  const earlier=make(g,'details');earlier.id='earlier';make(earlier,'summary','Previous review · B25–B28');
 }
 let sec=make(round==='logos'?g:$('earlier'),'section');sec.id=round;let titleBox=make(sec,'div','','row title');make(titleBox,round==='logos'?'h1':'h2',name);
 if(round==='logos')make(sec,'p','Compare the two new fronts. The backs are unchanged.','intro');
 let stat=make(titleBox,'span','','muted');stat.dataset.count=round;
 for(let s of items.filter(t=>t.round===round)){
 let grp=make(sec,'div','','group'),line=make(grp,'div','','line');grp.id='pair-'+s.id;make(line,'h3',s.group);
 make(line,'span',s.prior+'  /  '+s.id,'muted');
 let grid=make(grp,'div','','grid pair'),f=make(grid,'figure'),before={...s,...s.parent,id:s.prior,label:s.round==='logos'?'Original logo':'Earlier fit'};
 let photo=link(f,'',url(before),true);photo.className='photo';let im=make(photo,'img');im.alt=title(before);im.width=s.width;im.height=s.height;im.src=url(before);
 let cap=make(f,'figcaption'),row=make(cap,'div','','row');make(row,'b',before.label);let files=make(row,'div','','meta');
 let zoom=make(files,'button','Zoom','zoom');zoom.onclick=()=>showPic(details?{...before,...s.beforeCrop}:before);
 link(files,'Full size',url(before),true);card(grid,s);
 let later=$('img-'+s.id);later.querySelector('.zoom').onclick=()=>showPic(details?{...s,...s.afterCrop}:s);
 for(let a of grid.querySelectorAll('.photo'))a.onclick=e=>{if(!e.metaKey&&!e.ctrlKey&&!e.shiftKey){e.preventDefault();a.parentElement.querySelector('.zoom').click()}}
 }
 }fit(!!read(K+':detail',false));refresh()
}
function fit(d){
 let ref=Array.from(g.querySelectorAll('.group')).find(el=>el.getBoundingClientRect().bottom>document.querySelector('header').offsetHeight);
 let y=ref?.getBoundingClientRect().top;details=d;
 $('all').setAttribute('aria-pressed',!d);$('compare').setAttribute('aria-pressed',d);
 for(let s of items){let imgs=$('pair-'+s.id).querySelectorAll('.photo img'),refs=d?[s.beforeCrop,s.afterCrop]:[s.parent,s];
 imgs.forEach((im,i)=>{im.width=d?s.crop.width:s.width;im.height=d?s.crop.height:s.height;im.src=url(refs[i]);im.parentElement.href=im.src})}
 if(ref)window.scrollBy(0,ref.getBoundingClientRect().top-y)
}
function go(hash,replace=false){
 let u=new URL(location.href);let hh=new URLSearchParams(u.hash.slice(1));hh.set('view',hash);u.hash=hh.toString();try{history[replace?'replaceState':'pushState'](null,'',u)}catch{}
 navigate(hash)
}
function navigate(hash){if($(hash)?.closest('#earlier'))$('earlier').open=true;if(!hash)window.scrollTo(0,0);else $(hash)?.scrollIntoView({block:'start'})}
const dialog=document.querySelector('dialog'),canvas=document.querySelector('.canvas'),big=$('large');
function zoom(x=.5,y=.5){let native=canvas.classList.toggle('native');$('zoom').textContent=native?'Fit':'100%';canvas.scrollTo(x*big.clientWidth-canvas.clientWidth/2,y*big.clientHeight-canvas.clientHeight/2)}
$('zoom').onclick=()=>zoom();big.onclick=e=>{let b=big.getBoundingClientRect();zoom((e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height)};$('close').onclick=()=>dialog.close();dialog.onclose=()=>big.removeAttribute('src');
// Format plain text only. Never serialize page URLs, server metadata or encryption material.
const cleanText=value=>{
 let text=String(value??'');
 for(const sensitive of [secret,model.store,sandbox])if(sensitive)text=text.split(sensitive).join('[private]');
 return text.replace(/(?:[a-z][a-z0-9+.-]*:\/\/|applenotes:|www\.|(?:[\w-]+\.)+(?:com|org|net|io|dev|co\.uk)\/)[^\s<>"']+/gi,'[link removed]')
  .replace(/(?:^|[?&#\s])(?:k|token|auth|access[_-]?token|api[_-]?key|key|secret|password|sandbox|signature)\s*[:=]\s*[^\s&]+/gi,' [private]')
  .replace(/\b(?:Bearer\s+\S+|(?:gh[pousr]_|github_pat_|sk-)[a-z0-9_-]{10,}|[a-f0-9]{32,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/gi,'[private]');
};
function answerText(rows,mode){
 const lines=['Venture Archives · ⭐[24] · Black and white waffle knits',mode];
 for(const r of rows){
  lines.push('',cleanText(r.name));
  for(const round of ['logos','front','back']){
   const entries=[];
   r.ids.slice(0,r.originalCount||r.ids.length).forEach((id,i)=>{
    const s=byId.get(id);if(s?.round!==round)return;
    const score=r.scores?.[id]??r.scores?.[i];
    const label=[s.id,s.group,round==='back'?'back':'front',s.label].join(' · ');
    const note=cleanText(r.notes[id]);
    entries.push(label+' — '+words[r.answers[i]]+(score!=null?' · Score '+cleanText(score):'')+(note?' · '+note:''));
   });
   if(entries.length)lines.push('',round==='logos'?'Larger logos · Revised fronts':round==='front'?'Baggy trousers · Original fronts':'Baggy trousers · Backs',...entries);
  }
  if(r.overall)lines.push('','Overall notes',cleanText(r.overall));
 }
 return lines.join('\n');
}
let displayed=[],copyTimer,copyVersion=0;
function dismissCopy(){
 clearTimeout(copyTimer);copyVersion++;$('copyTools').hidden=true;$('manual').hidden=true;
 $('manual').value='';$('copyMessage').textContent='';
}
function selectCopy(){
 const box=$('manual');clearTimeout(copyTimer);
 $('copyTools').hidden=false;box.hidden=false;
 $('copyMessage').textContent='Select the text and choose Copy. On iPhone, touch and hold the selection.';
 box.focus({preventScroll:true});box.select();box.setSelectionRange(0,box.value.length);
}
async function copyRows(rows,mode){
 dismissCopy();
 const version=copyVersion,text=answerText(rows,mode);
 $('manual').value=text;
 try{
  await navigator.clipboard.writeText(text);
  if(version!==copyVersion)return;
  $('copyTools').hidden=false;$('copyMessage').textContent='Answers copied.';
  copyTimer=setTimeout(dismissCopy,6000);
 }catch{if(version===copyVersion)selectCopy()}
}
$('selectCopy').onclick=selectCopy;$('closeCopy').onclick=dismissCopy;
$('copyTop').onclick=$('copy').onclick=()=>results?copyRows(displayed,'Saved answers'):
 copyRows([entry()],sync.pending?'Current draft · Save pending':'Current answers');

async function saved(){
 $('actions').hidden=$('notes').hidden=true;$('bar').replaceChildren();link($('bar'),'Back to review',reviewHref);let reload=make($('bar'),'button','Refresh','link');reload.onclick=()=>location.reload();g.className='results';make(g,'h1','Saved answers');let rows;try{rows=(await readVotes()).rows}catch{make(g,'p','Could not check answers. Refresh to try again.','intro');return}
 if(!rows.length)make(g,'p','No answers saved yet.','intro');
 const latest=currentRows(rows),local=entry();
 displayed=latest;$('copyTop').disabled=!latest.length;
 if(hasFeedback(local)&&!latest.some(r=>sameFeedback(local,r))){
   const draftLine=make(g,'p','This browser has a different draft. ','intro');
   link(draftLine,'Open draft to sync',reviewHref+'&view=notes');
 }else if(!rows.length)make(g,'p','Open the review in the browser you used. Any unsent draft will sync automatically.','intro');
 function draw(r,parent){let sec=make(parent,'section');make(sec,'h2',r.name);make(sec,'small',new Date(r.ts).toLocaleString('en-GB'));
 if(parent!==g){const oldCopy=make(sec,'button','Copy this version','link olderCopy');oldCopy.onclick=()=>copyRows([r],'Earlier answers · '+new Date(r.ts).toLocaleString('en-GB'))}make(sec,'h3',['K','F','X','-'].map(k=>words[k]+' '+r.answers.slice(0,r.originalCount||r.ids.length).filter(v=>v===k).length).join(' · '));
 if(r.overall)make(sec,'p',r.overall,'overall');let tab=make(sec,'table'),tr=make(tab,'tr');for(let h of ['Image','Choice','Note'])make(tr,'th',h);
 r.ids.slice(0,r.originalCount||r.ids.length).forEach((id,i)=>{let s=byId.get(id);if(!s)return;let row=make(tab,'tr');link(make(row,'td'),title(s),reviewHref+'&view=pair-'+id);let score=r.scores?.[id]??r.scores?.[i];make(row,'td',words[r.answers[i]]+(score!=null?' · Score '+score:''));make(row,'td',r.notes[id]||'')})
 }
 for(const r of latest)draw(r,g);
 let older=rows.filter(r=>!latest.includes(r));
 if(older.length){let history=make(g,'details');make(history,'summary','Earlier answers · excluded from current picks');for(const r of older)draw(r,history)}
}
function init(){
 let menu=$('menu'),last='';
 for(let s of [...changes,...items.filter(x=>x.round!=='logos')]){if(s.round!==last){make(menu,'b',model.G[s.round]);last=s.round}link(menu,s.group+' · Compare','#pair-'+s.id);link(menu,s.group+' · '+s.prior,url(s.parent),true);link(menu,s.group+' · '+s.id,url(s),true);let m=make(menu,'button',s.group+' · Master','link');m.onclick=()=>document.querySelector('#img-'+s.id+' button.link').click()}
  document.addEventListener('click',e=>{let a=e.target.closest('a[href^="#"]');if(a&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey){e.preventDefault();go(a.hash.slice(1))}if(!e.target.closest('#files summary'))$('files').open=false});
 for(const id of ['all','compare'])$(id).onclick=()=>{fit(id==='compare');write(K+':detail',details)};$('next').onclick=()=>{let s=changes.find(t=>verdict(t.id)==='-');if(s)go('pair-'+s.id)};
 window.addEventListener('popstate',()=>navigate(new URLSearchParams(location.hash.slice(1)).get('view')));
 for(let input of ['name','overall']){$(input).value=state[input];$(input).oninput=()=>{state[input]=$(input).value;persist(true)}}
 display();
 autosave();requestAnimationFrame(()=>navigate(new URLSearchParams(location.hash.slice(1)).get('view')))
}
if(results)await saved();else init();

}
