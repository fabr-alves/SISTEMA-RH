const $=id=>document.getElementById(id),esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
let employees=[],dataset=null,reviews=new Map(),user=null,firestore=null,unsubscribe=null,reviewReady=false,editing=null,saving=false,page=1,filtered=[];
function loadRoster(){try{const value=JSON.parse(localStorage.getItem('csva_employees_v5'));employees=Array.isArray(value)?value:[]}catch{employees=[]}
 const old=$('shift').value,shifts=[...new Set(employees.map(employee=>String(employee.shift||'Geral')))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
 $('shift').innerHTML='<option value="">Todos os turnos</option>'+shifts.map(shift=>`<option value="${esc(shift)}">${esc(shift)}</option>`).join('');if(shifts.includes(old))$('shift').value=old;
}
async function loadImport(){
 try{const previous=dataset?.revision;dataset=await presenceStore('readonly',store=>store.get('latest'))||null;
  if(previous!==dataset?.revision){$('complete').checked=false;page=1}
  if(!$('date').value&&dataset?.dates?.length){$('date').value=dataset.dates.at(-1);subscribeReviews()}
  $('importStatus').textContent=dataset?'Última importação: '+new Date(dataset.importedAt).toLocaleString('pt-BR')+' · '+dataset.source+' · '+dataset.dates.length+' dia(s).':'Nenhum resumo encontrado. Importe e processe os arquivos no Controle de Ponto primeiro.';
 }catch{$('importStatus').textContent='Não foi possível acessar o resumo local. Permita o armazenamento do navegador e importe os arquivos novamente.';dataset=null}
 render();
}
function subscribeReviews(){
 if(unsubscribe)unsubscribe();unsubscribe=null;reviews=new Map();reviewReady=false;
 if(!user||!firestore){$('cloudStatus').textContent='Entre no SISTEMA-RH para consultar e salvar as conferências.';render();return}
 const date=$('date').value;if(!date){$('cloudStatus').textContent='Selecione o dia da conferência.';render();return}
 $('cloudStatus').textContent='Consultando conferências do dia no Firebase…';
 unsubscribe=firestore.collection('sistema_rh_presenca').where('date','==',date).onSnapshot({includeMetadataChanges:true},snapshot=>{
  if($('date').value!==date)return;
  reviews=new Map(snapshot.docs.map(doc=>{const value=doc.data();return [String(value.employeeId),{...value,documentId:doc.id}]}));
  reviewReady=!snapshot.metadata.fromCache;
  $('cloudStatus').textContent=reviewReady?'Conferências carregadas do Firebase. As decisões são salvas somente quando você confirma.':'Sem confirmação do servidor. Reconecte para salvar.';render();
 },()=>{$('cloudStatus').textContent='Não foi possível consultar o Firebase. Confira a conexão e o acesso da sua conta.';reviewReady=false;render()});
}
function dateBr(date){return date.split('-').reverse().join('/')}
function normalize(value){return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()}
function render(){
 const date=$('date').value,all=presenceRows(employees,dataset,date,reviews),day=dataset?.days?.[date],confirmed=$('complete').checked&&!!day;
 const search=normalize($('search').value),shift=$('shift').value,filter=$('filter').value;
 const selected=all.filter(row=>(!shift||row.shift===shift)&&(!search||normalize(row.name+' '+row.id).includes(search)));
 const pending=selected.filter(row=>row.pending&&row.decision==='pending').length;
 $('stats').innerHTML=[['Funcionários na seleção',selected.length],['Sem batidas ou incompletos',selected.filter(row=>row.pending).length],['Casos sem decisão',pending],['Conferidos por você/equipe',selected.filter(row=>row.review&&row.decision!=='pending').length]].map(([label,count])=>`<div class="stat">${esc(label)}<b>${count}</b></div>`).join('');
 filtered=selected.filter(row=>filter==='all'||filter==='reviewed'&&row.review&&row.decision!=='pending'||filter==='signals'&&row.pending||filter==='pending'&&row.pending&&row.decision==='pending');
 const pages=Math.max(1,Math.ceil(filtered.length/200));page=Math.min(page,pages);
 const groups=new Map();for(const row of filtered.slice((page-1)*200,page*200)){if(!groups.has(row.shift))groups.set(row.shift,[]);groups.get(row.shift).push(row)}
 const warning=!date?'Selecione o dia para começar.':!day?'Sem batidas importadas para esta data. Isso não comprova ausência. Se já houver decisões, use “Já conferidos” para consultá-las.':!confirmed?'Confirme acima que os arquivos do dia e dos turnos estão completos antes de registrar uma decisão.':'';
 $('results').innerHTML=`${warning?`<div class="note">${esc(warning)}</div>`:''}${day?.unmatched?`<div class="note">${day.unmatched} batida(s) sem associação única com o cadastro do RH. Confira os nomes/CPFs na aba Controle de Ponto antes de concluir ausências.</div>`:''}${!employees.length?'<p>Abra a aba Funcionários e aguarde carregar o cadastro do RH.</p>':''}<p>${filtered.length} registro(s) na seleção · ${date?dateBr(date):'Sem data'}.</p>${[...groups].map(([shift,rows])=>`<div class="group"><h2>Turno ${esc(shift)} · ${rows.length}</h2><div class="scroll"><table><thead><tr><th>Funcionário</th><th>Registros do dia</th><th>Resultado da conferência</th><th>Ação</th></tr></thead><tbody>${rows.map(row=>`<tr><td><b>${esc(row.name)}</b><small>Matrícula ${esc(row.id)}</small></td><td>${esc(row.signal)}<small>${row.count} batida(s)${row.times.length?' · '+esc(row.times.join(' · ')):''}</small></td><td><span class="pill ${row.decision!=='pending'?'done':''}">${esc(PRESENCE_LABELS[row.decision]||PRESENCE_LABELS.pending)}</span>${row.review?.note?`<small>${esc(row.review.note)}</small>`:''}</td><td><button data-review="${esc(row.id)}" ${!user||!reviewReady||(!confirmed&&!row.review)?'disabled':''}>${row.review?'Revisar':'Conferir'}</button></td></tr>`).join('')}</tbody></table></div></div>`).join('')}${!filtered.length?'<p>Nenhum caso nesta seleção. Altere os filtros para consultar os demais funcionários.</p>':''}<div class="actions"><button id="prev" ${page===1?'disabled':''}>Anterior</button><span>Página ${page} de ${pages}</span><button id="next" ${page===pages?'disabled':''}>Próxima</button></div>`;
 $('results').querySelectorAll('[data-review]').forEach(button=>button.addEventListener('click',()=>openReview(button.dataset.review)));
 $('prev').onclick=()=>{page--;render()};$('next').onclick=()=>{page++;render()};
}
function openReview(id){
 const row=presenceRows(employees,dataset,$('date').value,reviews).find(row=>row.id===id);if(!row)return;
 editing={...row,date:$('date').value,version:row.review?.revision||null,importRevision:dataset?.revision||'',source:dataset?.source||''};
 $('reviewTitle').textContent=row.name+' · '+dateBr(editing.date);$('reviewEvidence').textContent='Turno '+row.shift+' · '+row.signal+' · '+row.times.join(' · ');
 $('decision').value=row.decision;$('note').value=row.review?.note||'';$('leaveNote').hidden=row.decision!=='leave';$('formStatus').textContent='';
 $('savedInfo').textContent=row.review?'Última conferência por '+(row.review.updatedEmail||'usuário RH')+'.':'Nenhuma decisão registrada.';
 $('history').replaceChildren();for(const entry of [...row.review?.history||[]].slice(-8).reverse()){const p=document.createElement('p');p.textContent=new Date(entry.at).toLocaleString('pt-BR')+' · '+entry.by+' · '+(PRESENCE_LABELS[entry.decision]||entry.decision)+(entry.note?' · '+entry.note:'');$('history').appendChild(p)}
 $('save').disabled=false;$('modal').showModal();
}
async function saveReview(event){
 event.preventDefault();if(saving||!editing||!user||!reviewReady)return;
 const decision=$('decision').value,note=$('note').value.trim(),row=editing,currentUser=user;
 if(!Object.hasOwn(PRESENCE_LABELS,decision))return;
 if(['medical','leave','clock','other'].includes(decision)&&!note){$('formStatus').textContent='Informe uma observação para esta classificação.';return}
 if(note.length>1000)return;
 saving=true;$('save').disabled=true;$('close').disabled=true;$('formStatus').textContent='Salvando no Firebase…';
 const revision=crypto.randomUUID();
 try{
  const ref=firestore.collection('sistema_rh_presenca').doc(row.date+'__'+encodeURIComponent(row.id));
  await firestore.runTransaction(async tx=>{
   const snapshot=await tx.get(ref),previous=snapshot.exists?snapshot.data():null;
   if((previous?.revision||null)!==row.version)throw Error('Outra pessoa atualizou esta conferência. Feche e abra novamente para consultar a decisão mais recente.');
   const entry={at:new Date().toISOString(),by:currentUser.email||currentUser.uid,decision,note};
   tx.set(ref,{employeeId:row.id,date:row.date,employeeName:row.name,shift:row.shift,decision,note,revision,updatedBy:currentUser.uid,updatedEmail:currentUser.email||'',updatedAt:firebase.firestore.FieldValue.serverTimestamp(),evidence:row.imported?{importRevision:row.importRevision,count:row.count,times:row.times,source:row.source}:null,history:[...previous?.history||[],entry].slice(-50)});
  });
  $('modal').close();$('cloudStatus').textContent='Conferência salva no Firebase. Nenhuma alteração foi feita na folha de ponto.';
 }catch(error){$('formStatus').textContent=error.code?'Não foi possível salvar no Firebase. Sua anotação continua aberta; reconecte e tente novamente.':error.message}
 finally{saving=false;$('save').disabled=false;$('close').disabled=false}
}
function startPresence(){
 loadRoster();loadImport();
 try{if(!firebase.apps.length)firebase.initializeApp(PRESENCE_FIREBASE_CONFIG);firestore=firebase.firestore();firebase.auth().onAuthStateChanged(value=>{user=value;subscribeReviews()})}catch{$('cloudStatus').textContent='O Firebase não carregou. Verifique sua conexão.'}
 $('date').onchange=()=>{if(saving)return;page=1;$('complete').checked=false;subscribeReviews()};
 for(const id of ['shift','filter','complete'])$(id).onchange=()=>{page=1;if(id==='shift')$('complete').checked=false;render()};
 $('search').oninput=()=>{page=1;render()};$('refresh').onclick=()=>{loadRoster();loadImport();subscribeReviews()};
 $('decision').onchange=()=>{$('leaveNote').hidden=$('decision').value!=='leave'};$('close').onclick=()=>{if(!saving)$('modal').close()};$('modal').addEventListener('cancel',event=>{if(saving)event.preventDefault()});$('reviewForm').onsubmit=saveReview;
 $('export').onclick=()=>{const rows=[['Data','Turno','Matrícula','Funcionário','Sinal do ponto','Batidas','Decisão','Observação'],...filtered.map(row=>[$('date').value,row.shift,row.id,row.name,row.signal,row.times.join(' / '),PRESENCE_LABELS[row.decision],row.review?.note||''])];const csv='\ufeff'+rows.map(row=>row.map(value=>'"'+String(value??'').replace(/^[=+@-]/,"'$&").replace(/"/g,'""')+'"').join(';')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='conferencia-presenca-'+$('date').value+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
 window.addEventListener('storage',event=>{if(event.key==='csva_employees_v5'){loadRoster();render()}if(event.key==='csva_presence_import_revision')loadImport()});
 window.addEventListener('focus',()=>{loadRoster();loadImport()});
}
startPresence();
