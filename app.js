'use strict';
const secret=new URLSearchParams(location.hash.slice(1)).get('k'),locked=document.getElementById('gate'),wrap=document.getElementById('review'),onResults=location.pathname.endsWith('results.html'),reviewHref='./#k='+secret,resultsHref='results.html#k='+secret;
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
  catch(e){if(n===2)throw e}finally{clearTimeout(timer)}
  await new Promise(ok=>setTimeout(ok,600*(n+1)))
 }
 if(!Array.isArray(db?.submissions))throw Error('Invalid ballot');
 let rows=await Promise.all(db.submissions.map(async x=>JSON.parse(str(await openBytes(Uint8Array.from(atob(x),v=>v.charCodeAt(0)),'vote')))));
 if(!rows.every(r=>typeof r?.name==='string'&&r.ids?.join()===model.arr.map(t=>t.id).join()&&Array.isArray(r.answers)&&/^[KFX-]{4}$/.test(r.answers.join(''))&&r.notes&&typeof r.ts==='string'))throw Error('Invalid submission');
 return {db,rows}
}
const reviewer=r=>r.name.trim().toLowerCase();
const hasFeedback=r=>r.answers.some(v=>v!=='-')||!!r.overall?.trim()||r.ids.some(id=>r.notes[id]?.trim());
const sameFeedback=(a,b)=>!!b&&reviewer(a)===reviewer(b)&&a.ids.join()===b.ids.join()&&
 a.answers.join()===b.answers.join()&&(a.overall||'')===(b.overall||'')&&a.ids.every(i=>(a.notes[i]||'')===(b.notes[i]||''));
function currentRows(rows){
 const seen=new Set();
 return rows.filter(r=>{let k=reviewer(r);if(seen.has(k))return false;seen.add(k);return true});
}
async function submit(row){
 if(!hasFeedback(row))return;
 const {db,rows}=await readVotes();
 const previous=rows.find(x=>reviewer(x)===reviewer(row));
 if(sameFeedback(row,previous))return previous;
 // Keep the earlier encrypted entries. Only the newest revision per reviewer counts.
 db.submissions.unshift(await seal(row));
 if(loc)localStorage.setItem('waffle24:testing',JSON.stringify(db));
 else {
 let ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),20000);
 try{await fetch(model.store,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(db),signal:ctrl.signal,referrerPolicy:'no-referrer'})}catch{}finally{clearTimeout(timer)}
 }
 let again=await readVotes();
 if(!db.submissions.every(x=>again.db.submissions.includes(x))||
  !sameFeedback(row,again.rows.find(x=>reviewer(x)===reviewer(row))))throw Error('Unconfirmed')
 return row
}
async function photo(item,crop){
 let b=await binary(item.media),img=new Image();item.web=URL.createObjectURL(new Blob([b],{type:'image/png'}));img.src=item.web;await img.decode();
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
 let links=document.querySelectorAll('[data-result]');for(let a of links)a.href=resultsHref;
 if(!onResults){
 let count=0,queue=model.arr.slice();
 await Promise.all([0,1].map(async()=>{while(queue.length){
 let s=queue.shift();[s.beforeCrop,s.afterCrop]=await Promise.all([photo(s.parent,s.crop),photo(s,s.crop)]);
 locked.querySelector('p').textContent='Opening comparisons · '+(++count)+' of 4'
 }}))
 }
 await app();locked.hidden=true;wrap.hidden=false;
 }catch(e){locked.querySelector('p').textContent='Could not open this review. Use the complete link in Apple Notes or try again.';document.getElementById('retry').hidden=false}
}
document.getElementById('retry').onclick=()=>location.reload();
start();
window.addEventListener('hashchange',()=>{
 const incoming=new URLSearchParams(location.hash.slice(1)).get('k');
 if(incoming!==secret)location.reload()
});

async function app(){

const $=x=>document.getElementById(x),make=(p,tag,s='',cls='')=>{let e=document.createElement(tag);if(s)e.textContent=s;if(cls)e.className=cls;p.append(e);return e},items=model.arr,byId=new Map(items.map(s=>[s.id,s])),g=$('gallery'),url=s=>s.web;
const K='paulqc:venture-waffle-24:v1',opts=new URL(location.href).searchParams,results=onResults,words={K:'Keep',F:'Flag',X:'Kill','-':'Open'};
function read(k,f){try{return JSON.parse(localStorage.getItem(k))||f}catch{return f}}
function write(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true}catch{$('alert').textContent='Storage unavailable. Use Copy answers before leaving.';return false}}
const draft=read(K,null),state=draft||{answers:{},notes:{},name:'',overall:''},seed=new URLSearchParams(location.hash.slice(1)).get('votes');
if(!draft&&seed?.length===items.length&&/^[KFX-]+$/.test(seed)){items.forEach((s,i)=>state.answers[s.id]=seed[i]);write(K,state)}
const verdict=id=>state.notes[id]?.trim()&&state.answers[id]!=='X'?'F':state.answers[id]||'-',title=s=>[s.id,model.G[s.round],s.group,s.label].join(' / '),keyOrder=items.map(t=>t.id),link=(p,name,href,blank=false)=>{let a=make(p,'a',name);a.href=href;if(blank){a.target='_blank';a.rel='noopener'}return a};
function refresh(){
 let total=items.filter(s=>verdict(s.id)!=='-').length;$('count').textContent=total+' / '+items.length;$('next').disabled=total===items.length;
 for(let b of g.querySelectorAll('[data-v]'))b.setAttribute('aria-pressed',verdict(b.closest('figure').dataset.item)===b.dataset.v);
 for(let e of g.querySelectorAll('[data-count]')){let list=items.filter(s=>s.round===e.dataset.count);e.textContent=list.filter(s=>verdict(s.id)!=='-').length+' / '+list.length+' rated'}
}
const entry=()=>({name:state.name.trim()||'Anonymous',ts:new Date().toISOString(),ids:keyOrder,answers:keyOrder.map(verdict),notes:{...state.notes},overall:state.overall});
const sends=Array.from(document.querySelectorAll('.save'));
let confirmed=null,sending=false,checking=false,unknown=false,stored=true;
function showDelivery(){
 const row=entry(),any=hasFeedback(row),sent=any&&sameFeedback(row,confirmed);
 const badge=$('feedback');
 const text=sending?'Sending…':!stored?'Could not save here. Copy answers before leaving.':
  unknown?'Delivery unconfirmed. Check Results or copy answers.':
  checking?'Checking sent answers…':sent?'Sent · Confirmed in Results':
  any?'Draft on this device · Tap Send answers':'Rate a photo or add a note, then tap Send answers.';
 badge.textContent=text;
 badge.dataset.mode=unknown||!stored?'warning':sent?'sent':any?'draft':'empty';
 for(const b of sends){
   b.disabled=sending||!any||sent;
   b.textContent=sending?'Sending…':sent?'Sent':'Send answers';
 }
 $('copy').disabled=!any;
}
function persist(){stored=write(K,state);$('notice').textContent='';$('manual').hidden=true;let u=new URL(location.href);let hh=new URLSearchParams(u.hash.slice(1));hh.set('votes',keyOrder.map(verdict).join(''));u.hash=hh.toString();try{history.replaceState(null,'',u)}catch{}refresh();showDelivery()}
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
 n.oninput=()=>{state.notes[s.id]=n.value;persist()};
 let meta=make(foot,'div','','meta');meta.style.alignSelf='flex-start';meta.style.paddingTop='7px';if(s.source)link(meta,s.source.file.endsWith('.JPG')?'Camera':'Catalogue',url(s.source),true);
 let dl=link(meta,'Download photo',url(s));dl.download=s.id+'.png';
}
let details=false;
function display(){
 for(let [round,name] of Object.entries(model.G)){
 let sec=make(g,'section');sec.id=round;let titleBox=make(sec,'div','','row title');make(titleBox,round==='front'?'h1':'h2',name);
 let stat=make(titleBox,'span','','muted');stat.dataset.count=round;
 for(let s of items.filter(t=>t.round===round)){
 let grp=make(sec,'div','','group'),line=make(grp,'div','','line');grp.id='pair-'+s.id;make(line,'h3',s.group);
 make(line,'span',s.prior+'  /  '+s.id,'muted');
 let grid=make(grp,'div','','grid pair'),f=make(grid,'figure'),before={...s,...s.parent,label:'Earlier fit'};
 let photo=link(f,'',url(before),true);photo.className='photo';let im=make(photo,'img');im.alt=title(before);im.width=s.width;im.height=s.height;im.src=url(before);
 let cap=make(f,'figcaption'),row=make(cap,'div','','row');make(row,'b',before.label);let files=make(row,'div','','meta');
 let zoom=make(files,'button','Zoom','zoom');zoom.onclick=()=>showPic(details?{...before,...s.beforeCrop}:before);
 link(files,'Full size',url(before),true);card(grid,s);
 let later=$('img-'+s.id);later.querySelector('.zoom').onclick=()=>showPic(details?{...s,...s.afterCrop}:s);
 for(let a of grid.querySelectorAll('.photo'))a.onclick=e=>{if(!e.metaKey&&!e.ctrlKey&&!e.shiftKey){e.preventDefault();a.parentElement.querySelector('.zoom').click()}}
 }
 }fit(false);refresh()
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
function navigate(hash){if(!hash)window.scrollTo(0,0);else $(hash)?.scrollIntoView({block:'start'})}
const dialog=document.querySelector('dialog'),canvas=document.querySelector('.canvas'),big=$('large');
function zoom(x=.5,y=.5){let native=canvas.classList.toggle('native');$('zoom').textContent=native?'Fit':'100%';canvas.scrollTo(x*big.clientWidth-canvas.clientWidth/2,y*big.clientHeight-canvas.clientHeight/2)}
$('zoom').onclick=()=>zoom();big.onclick=e=>{let b=big.getBoundingClientRect();zoom((e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height)};$('close').onclick=()=>dialog.close();dialog.onclose=()=>big.removeAttribute('src');
async function saved(){
 $('actions').hidden=$('notes').hidden=true;$('bar').replaceChildren();link($('bar'),'Back to review',reviewHref);let reload=make($('bar'),'button','Refresh','link');reload.onclick=()=>location.reload();g.className='results';make(g,'h1','Sent answers');let rows;try{rows=(await readVotes()).rows}catch{make(g,'p','Could not check answers. Refresh to try again.','intro');return}
 if(!rows.length)make(g,'p','No answers sent yet.','intro');
 const latest=currentRows(rows),local=entry();
 if(hasFeedback(local)&&!latest.some(r=>sameFeedback(local,r))){
   const draftLine=make(g,'p','This browser has a different draft. ','intro');
   link(draftLine,'Check draft before sending',reviewHref+'&view=notes');
 }else if(!rows.length)make(g,'p','Open this review in the browser where you rated the photos. If your answers are there, tap Send answers.','intro');
 function draw(r,parent){let sec=make(parent,'section');make(sec,'h2',r.name);make(sec,'small',new Date(r.ts).toLocaleString('en-GB'));make(sec,'h3',['K','F','X','-'].map(k=>words[k]+' '+r.answers.filter(v=>v===k).length).join(' · '));
 if(r.overall)make(sec,'p',r.overall,'overall');let tab=make(sec,'table'),tr=make(tab,'tr');for(let h of ['Image','Choice','Note'])make(tr,'th',h);
 r.ids.forEach((id,i)=>{let s=byId.get(id);if(!s)return;let row=make(tab,'tr');link(make(row,'td'),title(s),reviewHref+'&view=pair-'+id);make(row,'td',words[r.answers[i]]);make(row,'td',r.notes[id]||'')})
 }
 for(const r of latest)draw(r,g);
 let older=rows.filter(r=>!latest.includes(r));
 if(older.length){let history=make(g,'details');make(history,'summary','Earlier answers · excluded from current picks');for(const r of older)draw(r,history)}
}
function init(){
 let menu=$('menu'),last='';
 for(let s of items){if(s.round!==last){make(menu,'b',model.G[s.round]);last=s.round}link(menu,s.group+' · Compare','#pair-'+s.id);link(menu,s.group+' · Earlier',url(s.parent),true);link(menu,s.group+' · Baggy',url(s),true);let m=make(menu,'button',s.group+' · Master','link');m.onclick=()=>document.querySelector('#img-'+s.id+' button.link').click()}
  document.addEventListener('click',e=>{let a=e.target.closest('a[href^="#"]');if(a&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey){e.preventDefault();go(a.hash.slice(1))}if(!e.target.closest('#files summary'))$('files').open=false});
 $('all').onclick=()=>fit(false);$('compare').onclick=()=>fit(true);$('next').onclick=()=>{let s=items.find(t=>verdict(t.id)==='-');if(s)go('pair-'+s.id)};
 window.addEventListener('popstate',()=>navigate(new URLSearchParams(location.hash.slice(1)).get('view')));
 for(let input of ['name','overall']){$(input).value=state[input];$(input).oninput=()=>{state[input]=$(input).value;persist()}}
 for(let b of sends)b.onclick=async()=>{
 const r=entry();if(sending||!hasFeedback(r)||sameFeedback(r,confirmed))return;
 sending=true;unknown=false;checking=false;$('notice').textContent='Sending…';showDelivery();
 try{confirmed=await submit(r);$('notice').textContent=sameFeedback(entry(),confirmed)?'Answers sent.':'Earlier draft sent. Send your latest changes when ready.'}
 catch{unknown=true;confirmed=null;$('notice').textContent='Check Results before retrying. Use Copy answers to keep a copy.'}
 finally{sending=false;showDelivery()}
 };
 $('copy').onclick=async()=>{let r=entry(),t=['Venture Archives · Waffle knits · Baggy trousers',r.name,...items.filter(s=>verdict(s.id)!=='-'||r.notes[s.id]).map(s=>title(s)+' · '+words[verdict(s.id)]+(r.notes[s.id]?' · '+r.notes[s.id]:'')),r.overall].join('\n');
 try{await navigator.clipboard.writeText(t);$('notice').textContent='Answers copied.';$('manual').hidden=true}catch{$('manual').value=t;$('manual').hidden=false;$('manual').select();$('notice').textContent='Copy the selected text below.'}};
 display();
 if(hasFeedback(entry())){
   checking=true;
   readVotes().then(({rows})=>{if(checking)confirmed=currentRows(rows).find(r=>sameFeedback(entry(),r))||null})
    .catch(()=>{if(checking)unknown=true})
    .finally(()=>{checking=false;showDelivery()});
 }
 showDelivery();requestAnimationFrame(()=>navigate(new URLSearchParams(location.hash.slice(1)).get('view')))
}
if(results)await saved();else init();

}
