const $=id=>document.getElementById(id),esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
let employees=[],dataset=null,reviews=new Map(),user=null,firestore=null,unsubscribe=null,reviewReady=false,editing=null,saving=false,page=1,filtered=[];
let rhAbsenceData={},scaleAbsenceData={},absenceRequests=new Map(),absenceUnsubscribers=[],absenceRequestUnsubscribe=null,absenceDate='',absenceGeneration=0;
let absenceReady={rh:false,scale:false,requests:false},absenceErrors=new Set();
function systemSourcesReady(){return Object.values(absenceReady).every(Boolean)&&absenceErrors.size===0}
function renderAbsenceStatus(){
 const node=$('systemStatus');
 if(!user){node.textContent='Entre no RH para consultar férias, afastamentos e folgas.';return}
 node.textContent=absenceErrors.size?'Não foi possível confirmar todas as justificativas do RH. Atualize ou reconecte antes de concluir a conferência.':systemSourcesReady()?'Férias, afastamentos e folgas aprovadas consultados no Firebase. Os casos identificados ficam separados das pendências sem justificativa.':'Consultando férias, afastamentos e aprovações no Firebase…';
}
function systemJustifications(){return systemSourcesReady()?presenceJustifications(rhAbsenceData,$('date').value,scaleAbsenceData,absenceRequests,employees,dataset):new Map()}
function subscribeAbsenceRequests(){
 if(absenceRequestUnsubscribe)absenceRequestUnsubscribe();absenceRequestUnsubscribe=null;
 absenceDate=$('date').value;absenceRequests=new Map();absenceReady.requests=false;absenceErrors.delete('requests');
 if(!user||!firestore||!absenceDate){renderAbsenceStatus();return}
 const date=absenceDate,generation=absenceGeneration;
 absenceRequestUnsubscribe=firestore.collection('escala_cobertura').where('offDate','==',date).onSnapshot({includeMetadataChanges:true},snapshot=>{
  if(generation!==absenceGeneration||date!==absenceDate)return;
  absenceRequests=new Map(snapshot.docs.map(doc=>[doc.id,doc.data()]));absenceReady.requests=!snapshot.metadata.fromCache;absenceErrors.delete('requests');renderAbsenceStatus();render();
 },()=>{if(generation!==absenceGeneration||date!==absenceDate)return;absenceReady.requests=false;absenceErrors.add('requests');renderAbsenceStatus();render()});
 renderAbsenceStatus();
}
function subscribeAbsenceSources(){
 absenceGeneration++;for(const unsubscribe of absenceUnsubscribers)unsubscribe();absenceUnsubscribers=[];
 if(absenceRequestUnsubscribe)absenceRequestUnsubscribe();absenceRequestUnsubscribe=null;
 rhAbsenceData={};scaleAbsenceData={};absenceRequests=new Map();absenceErrors.clear();absenceReady={rh:false,scale:false,requests:false};
 if(!user||!firestore){renderAbsenceStatus();return}
 const generation=absenceGeneration;
 for(const [key,path]of [['rh','dados_principais'],['scale','controle_escala']]){
  absenceUnsubscribers.push(firestore.collection('sistema_rh_dados').doc(path).onSnapshot({includeMetadataChanges:true},snapshot=>{
   if(generation!==absenceGeneration)return;
   const data=snapshot.exists?snapshot.data():{};if(key==='rh')rhAbsenceData=data;else scaleAbsenceData=data;
   absenceReady[key]=!snapshot.metadata.fromCache;absenceErrors.delete(key);renderAbsenceStatus();render();
  },()=>{if(generation!==absenceGeneration)return;absenceReady[key]=false;absenceErrors.add(key);renderAbsenceStatus();render()}));
 }
 renderAbsenceStatus();
}

let handledPresenceOpenRequest='';
function applyPresenceOpenRequest(){
 if(saving)return false;
 let request;try{request=JSON.parse(localStorage.getItem('csva_presence_open_request'))}catch{return false}
 if(!request||request.requestId===handledPresenceOpenRequest||!/^\d{4}-\d{2}-\d{2}$/.test(request.date)||!String(request.requestId).includes('-'))return false;
 const created=Number(String(request.requestId).split('-')[0]);if(!Number.isFinite(created)||Math.abs(Date.now()-created)>10*60*1000)return false;
 handledPresenceOpenRequest=request.requestId;
 $('date').value=request.date;$('filter').value='pending';$('search').value='';
 const shift=String(request.shift||'');$('shift').value=[...$('shift').options].some(option=>option.value===shift)?shift:'';
 $('complete').checked=false;page=1;subscribeReviews();return true;
}

function loadRoster(){try{const value=JSON.parse(localStorage.getItem('csva_employees_v5'));employees=Array.isArray(value)?value:[]}catch{employees=[]}
 const old=$('shift').value,shifts=[...new Set(employees.map(employee=>String(employee.shift||'Geral')))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
 $('shift').innerHTML='<option value="">Todos os turnos</option>'+shifts.map(shift=>`<option value="${esc(shift)}">${esc(shift)}</option>`).join('');if(shifts.includes(old))$('shift').value=old;
}
async function loadImport(){
 try{const previous=dataset?.revision;dataset=await presenceStore('readonly',store=>store.get('latest'))||null;
  if(previous!==dataset?.revision){$('complete').checked=false;page=1}
  if(!applyPresenceOpenRequest()&&!$('date').value&&dataset?.dates?.length){$('date').value=dataset.dates.at(-1);subscribeReviews()}
  $('importStatus').textContent=dataset?'Última importação: '+new Date(dataset.importedAt).toLocaleString('pt-BR')+' · '+dataset.source+' · '+dataset.dates.length+' dia(s).':'Nenhum resumo encontrado. Importe e processe os arquivos no Controle de Ponto primeiro.';
 }catch{$('importStatus').textContent='Não foi possível acessar o resumo local. Permita o armazenamento do navegador e importe os arquivos novamente.';dataset=null}
 render();
}
function subscribeReviews(){
 subscribeAbsenceRequests();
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
 const date=$('date').value,all=presenceRows(employees,dataset,date,reviews,systemJustifications()),day=dataset?.days?.[date],confirmed=$('complete').checked&&!!day;
 const search=normalize($('search').value),shift=$('shift').value,filter=$('filter').value;
 const selected=all.filter(row=>(!shift||row.shift===shift)&&(!search||normalize(row.name+' '+row.id).includes(search)));
 const pending=selected.filter(row=>row.pending&&!row.justified&&row.decision==='pending').length;
 $('stats').innerHTML=[['Funcionários na seleção',selected.length],['Sem batidas ou incompletos',selected.filter(row=>row.pending).length],['Pendências sem justificativa',pending],['Justificativa já registrada no RH',selected.filter(row=>row.justified).length],['Conferidos (RH ou equipe)',selected.filter(row=>row.autoChecked||row.review&&row.decision!=='pending').length]].map(([label,count])=>`<div class="stat">${esc(label)}<b>${count}</b></div>`).join('');
 filtered=selected.filter(row=>filter==='all'||filter==='justified'&&row.systemInfo.length>0||filter==='reviewed'&&(row.autoChecked||row.review&&row.decision!=='pending')||filter==='signals'&&row.pending||filter==='pending'&&row.pending&&!row.justified&&row.decision==='pending');
 const pages=Math.max(1,Math.ceil(filtered.length/200));page=Math.min(page,pages);
 const groups=new Map();for(const row of filtered.slice((page-1)*200,page*200)){if(!groups.has(row.shift))groups.set(row.shift,[]);groups.get(row.shift).push(row)}
 const warning=!date?'Selecione o dia para começar.':!day?'Sem batidas importadas para esta data. Isso não comprova ausência. Se já houver decisões, use “Já conferidos” para consultá-las.':!confirmed?'Confirme acima que os arquivos do dia e dos turnos estão completos antes de registrar uma decisão.':'';
 const nextDayWarning=day&&selected.some(row=>row.overnight&&!row.nextDayAvailable)?'O resumo não contém batidas no dia seguinte. Para conferir as saídas de jornadas noturnas, importe também esse dia e confirme se os arquivos estão completos.':'';
 $('results').innerHTML=`${filter==='pending'&&selected.some(row=>row.systemInfo.length)?`<div class="note">${selected.filter(row=>row.justified).length} pessoa(s) com justificativa registrada ou descanso previsto não entram nas pendências sem justificativa. <button type="button" id="showJustified">Ver informações registradas no RH</button></div>`:''}${warning?`<div class="note">${esc(warning)}</div>`:''}${nextDayWarning?`<div class="note">${esc(nextDayWarning)}</div>`:''}${day?.unmatched?`<div class="note">${day.unmatched} batida(s) sem associação única com o cadastro do RH. Confira os nomes/CPFs na aba Controle de Ponto antes de concluir ausências.</div>`:''}${!employees.length?'<p>Abra a aba Funcionários e aguarde carregar o cadastro do RH.</p>':''}<p>${filtered.length} registro(s) na seleção · ${date?dateBr(date):'Sem data'}.</p>${[...groups].map(([shift,rows])=>`<div class="group"><h2>Turno ${esc(shift)} · ${rows.length}</h2><div class="scroll"><table><thead><tr><th>Funcionário</th><th>Registros do dia</th><th>Informação já registrada no RH</th><th>Resultado da conferência</th><th>Ação</th></tr></thead><tbody>${rows.map(row=>`<tr><td><b>${esc(row.name)}</b><small>Matrícula ${esc(row.id)}</small></td><td>${esc(row.signal)}<small>${row.count} batida(s)${row.times.length?' · '+esc(row.times.join(' · ')):''}</small></td><td>${row.systemInfo.length?row.systemInfo.map(info=>`<span class="pill ${info.coversDay===false?'':'done'}">${esc(info.label)}</span><small>${esc(info.source)}</small>`).join(''):systemSourcesReady()?'<small>Sem justificativa identificada nas fontes consultadas</small>':'<small>Consulta de justificativas ainda não confirmada</small>'}</td><td><span class="pill ${row.autoChecked||row.decision!=='pending'?'done':''}">${esc(presenceReviewLabel(row))}</span>${row.review?.note?`<small>${esc(row.review.note)}</small>`:''}</td><td><button data-review="${esc(row.id)}" ${!user||!reviewReady||!systemSourcesReady()||(!confirmed&&!row.review&&!row.autoChecked)?'disabled':''}>${row.autoChecked?(row.review?.note?'Editar observação':'Adicionar observação'):row.review?'Revisar':'Conferir'}</button></td></tr>`).join('')}</tbody></table></div></div>`).join('')}${!filtered.length?'<p>Nenhum caso nesta seleção. Altere os filtros para consultar os demais funcionários.</p>':''}<div class="actions"><button id="prev" ${page===1?'disabled':''}>Anterior</button><span>Página ${page} de ${pages}</span><button id="next" ${page===pages?'disabled':''}>Próxima</button></div>`;
 $('results').querySelectorAll('[data-review]').forEach(button=>button.addEventListener('click',()=>openReview(button.dataset.review)));
 if($('showJustified'))$('showJustified').onclick=()=>{$('filter').value='justified';page=1;render()};
 $('prev').onclick=()=>{page--;render()};$('next').onclick=()=>{page++;render()};
}
function openReview(id){
 const row=presenceRows(employees,dataset,$('date').value,reviews,systemJustifications()).find(row=>row.id===id);if(!row)return;
 editing={...row,date:$('date').value,version:row.review?.revision||null,importRevision:dataset?.revision||'',source:dataset?.source||''};
 $('reviewTitle').textContent=row.name+' · '+dateBr(editing.date);$('reviewEvidence').textContent='Turno '+row.shift+' · '+row.signal+' · '+row.times.join(' · ')+(row.systemInfo.length?' · RH: '+row.systemInfo.map(info=>info.label+' ('+info.source+')').join('; '):'');
 $('autoDecisionOption').hidden=!row.justified;$('autoDecisionOption').disabled=!row.justified;
 $('decision').value=row.autoChecked?'system':row.decision;$('note').value=row.review?.note||'';$('leaveNote').hidden=row.decision!=='leave';$('formStatus').textContent='';
 $('savedInfo').textContent=row.autoChecked?(row.systemInfo.every(info=>info.label==='Descanso previsto (12/36)'||info.label==='Folga semanal prevista')?'Descanso ou folga previstos pelo cadastro. Confira mudanças, trocas e convocações antes de concluir.':'Conferido pelo RH com base na justificativa vigente. Você pode apenas adicionar uma observação; nenhuma nova aprovação será criada.'):row.review?'Última conferência por '+(row.review.updatedEmail||'usuário RH')+'.':'Nenhuma decisão registrada.';
 $('history').replaceChildren();for(const entry of [...row.review?.history||[]].slice(-8).reverse()){const p=document.createElement('p');p.textContent=new Date(entry.at).toLocaleString('pt-BR')+' · '+entry.by+' · '+(PRESENCE_LABELS[entry.decision]||entry.decision)+(entry.note?' · '+entry.note:'');$('history').appendChild(p)}
 $('save').disabled=false;$('modal').showModal();
}
async function saveReview(event){
 event.preventDefault();if(saving||!editing||!user||!reviewReady||!systemSourcesReady())return;
 const decision=$('decision').value,note=$('note').value.trim(),row=editing,currentUser=user;
 if(!Object.hasOwn(PRESENCE_LABELS,decision))return;
 const known=systemJustifications().get(row.id)||[];
 if(decision==='system'&&!known.some(info=>info.coversDay!==false)){$('formStatus').textContent='A justificativa do RH mudou. Feche e abra novamente a conferência.';return}
 if(decision==='absence'&&known.length&&!confirm('O RH já informa: '+known.map(info=>info.label).join(', ')+'. Deseja manter a classificação manual de falta?'))return;
 if(['medical','leave','clock','other','system'].includes(decision)&&!note){$('formStatus').textContent='Informe uma observação para esta classificação.';return}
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
function presencePrintSelection(employees,dataset,date,reviews,justifications,shift,search){
 const query=normalize(search||'');
 return presenceRows(employees,dataset,date,reviews,justifications).filter(row=>row.pending&&!row.justified&&row.decision==='pending'&&(!shift||row.shift===shift)&&(!query||normalize(row.name+' '+row.id).includes(query)));
}
function presencePrintHtml(rows,date,importedAt,search){
 const groups=new Map();for(const row of rows){if(!groups.has(row.shift))groups.set(row.shift,[]);groups.get(row.shift).push(row)}
 return [...groups].map(([shift,people])=>`<section class="presence-print-turn"><h1>Conferência de Presença — Pendências</h1><h2>Turno ${esc(shift)} · ${dateBr(date)}</h2><p>${people.length} funcionário(s) para verificar${search?' · Busca aplicada: '+esc(search):''}.<br>Importação de ponto: ${esc(new Date(importedAt).toLocaleString('pt-BR'))}.</p><p class="presence-print-alert">Sem batida ou registro incompleto não confirma falta. Encarregado: informe o motivo de cada pendência e devolva ao RH para conferência. Trocas por folga seguem a aprovação do Controle de Escala.</p><table><colgroup><col style="width:33%"><col style="width:25%"><col style="width:42%"></colgroup><thead><tr><th>Funcionário</th><th>Registros no ponto</th><th>Motivo informado pelo encarregado</th></tr></thead><tbody>${people.map(row=>`<tr><td><strong>${esc(row.name)}</strong><br>Matrícula ${esc(row.id)}</td><td>${esc(row.signal)}<br>${row.count} batida(s)${row.times.length?'<br>'+esc(row.times.join(' · ')):''}</td><td><div class="presence-print-response"></div></td></tr>`).join('')}</tbody></table><div class="presence-print-signature"><p>Encarregado responsável: __________________________________________________</p><p>Data do retorno: ____/____/________ &nbsp; Assinatura: ______________________________</p></div></section>`).join('');
}
let presencePrintTitle=null,presencePrintPrepared=false;
function preparePresencePrint(){
 const date=$('date').value;
 if(!user||!reviewReady||!systemSourcesReady())return {error:'Aguarde a confirmação dos dados no Firebase antes de imprimir as pendências.'};
 if(!dataset?.dates?.includes(date))return {error:'Selecione um dia com arquivos de ponto importados.'};
 if(!$('complete').checked)return {error:'Confirme que os arquivos do dia e dos turnos selecionados foram importados por completo.'};
 const rows=presencePrintSelection(employees,dataset,date,reviews,systemJustifications(),$('shift').value,$('search').value);
 if(!rows.length)return {error:'Não há pendências sem justificativa para o dia, turno e busca selecionados.'};
 return {html:presencePrintHtml(rows,date,dataset.importedAt,$('search').value.trim()),date};
}
function printPresencePending(){
 const report=preparePresencePrint();if(report.error){alert(report.error);return}
 $('presencePrint').innerHTML=report.html;presencePrintPrepared=true;presencePrintTitle=document.title;document.title='Pendencias-presenca-'+report.date+($('shift').value?'-'+$('shift').value:'-por-turno');
 try{window.print()}catch{presencePrintPrepared=false;document.title=presencePrintTitle;presencePrintTitle=null;alert('Não foi possível abrir a impressão. Use a opção Imprimir do navegador.')}
}
function setupPresencePrint(){
 $('printPending').onclick=printPresencePending;
 window.addEventListener('beforeprint',()=>{
  if(presencePrintPrepared)return;
  const report=preparePresencePrint();$('presencePrint').innerHTML=report.error?'<h1>Conferência de Presença</h1><p>'+esc(report.error)+'</p>':report.html;
 });
 window.addEventListener('afterprint',()=>{if(presencePrintTitle!==null)document.title=presencePrintTitle;presencePrintTitle=null;presencePrintPrepared=false;$('presencePrint').replaceChildren()});
}

function startPresence(){
 setupPresencePrint();
 loadRoster();loadImport();
 try{if(!firebase.apps.length)firebase.initializeApp(PRESENCE_FIREBASE_CONFIG);firestore=firebase.firestore();firebase.auth().onAuthStateChanged(value=>{user=value;subscribeAbsenceSources();subscribeReviews()})}catch{$('cloudStatus').textContent='O Firebase não carregou. Verifique sua conexão.'}
 $('date').onchange=()=>{if(saving)return;page=1;$('complete').checked=false;subscribeReviews()};
 for(const id of ['shift','filter','complete'])$(id).onchange=()=>{page=1;if(id==='shift')$('complete').checked=false;render()};
 $('search').oninput=()=>{page=1;render()};$('refresh').onclick=()=>{loadRoster();loadImport();subscribeAbsenceSources();subscribeReviews()};
 $('decision').onchange=()=>{$('leaveNote').hidden=$('decision').value!=='leave'};$('close').onclick=()=>{if(!saving)$('modal').close()};$('modal').addEventListener('cancel',event=>{if(saving)event.preventDefault()});$('reviewForm').onsubmit=saveReview;
 $('export').onclick=()=>{const rows=[['Data','Turno','Matrícula','Funcionário','Sinal do ponto','Batidas','Informação no RH','Decisão','Observação'],...filtered.map(row=>[$('date').value,row.shift,row.id,row.name,row.signal,row.times.join(' / '),row.systemInfo.map(info=>info.label+' · '+info.source).join(' / '),presenceReviewLabel(row),row.review?.note||''])];const csv='\ufeff'+rows.map(row=>row.map(value=>'"'+String(value??'').replace(/^[=+@-]/,"'$&").replace(/"/g,'""')+'"').join(';')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='conferencia-presenca-'+$('date').value+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
 window.addEventListener('storage',event=>{if(event.key==='csva_employees_v5'){loadRoster();render()}if(event.key==='csva_presence_import_revision')loadImport();if(event.key==='csva_presence_open_request'){loadRoster();applyPresenceOpenRequest();render()}});
 window.addEventListener('focus',()=>{loadRoster();loadImport()});
}
startPresence();
