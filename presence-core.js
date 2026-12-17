const PRESENCE_LABELS={pending:'Aguardando conferência',absence:'Falta confirmada',medical:'Atestado',leave:'Troca por folga',clock:'Esquecimento de ponto',other:'Outro motivo'};
function presenceRows(employees,dataset,date,reviews){
 const imported=!!dataset?.dates?.includes(date),counts=dataset?.days?.[date]?.employees||{};
 const result=[];const ids=new Set();
 for(const employee of employees){
  if(!employee||employee.id==null||String(employee.status||'').trim().toLowerCase()==='inativo')continue;
  const id=String(employee.id);if(ids.has(id))continue;ids.add(id);
  if(employee.admissionDate&&/^\d{4}-\d{2}-\d{2}$/.test(employee.admissionDate)&&employee.admissionDate>date)continue;
  const evidence=counts[id],review=reviews.get(id),count=evidence?.count||0;
  result.push({id,name:String(employee.name||id),shift:String(employee.shift||'Geral'),count,times:evidence?.times||[],imported,signal:!imported?'Sem arquivo para esta data':!count?'Sem batidas':count===1?'Uma batida — conferir':count%2?'Batidas ímpares — conferir':'Batidas encontradas',pending:imported&&(!count||count%2===1),decision:review?.decision||'pending',review});
 }
 return result.sort((a,b)=>a.shift.localeCompare(b.shift,'pt-BR')||a.name.localeCompare(b.name,'pt-BR'));
}
async function buildPresenceSummary(records,source){
 const days={},revision=Date.now()+'-'+Math.random().toString(36).slice(2);
 for(let i=0;i<records.length;i++){
  const record=records[i];if(!/^\d{4}-\d{2}-\d{2}$/.test(record.date||''))continue;
  const day=days[record.date]||(days[record.date]={employees:{},unmatched:0,total:0});day.total++;
  if(!record.rhEmployeeId){day.unmatched++;continue}
  const id=String(record.rhEmployeeId),item=day.employees[id]||(day.employees[id]={times:new Set()});
  item.times.add(record.time);
  if(i>0&&i%20000===0)await new Promise(resolve=>setTimeout(resolve,0));
 }
 for(const day of Object.values(days))for(const [id,item]of Object.entries(day.employees)){const times=[...item.times].sort();day.employees[id]={count:times.length,times}}
 return {version:1,revision,importedAt:new Date().toISOString(),source,dates:Object.keys(days).sort(),days};
}
function presenceStore(mode,action){return new Promise((resolve,reject)=>{
 const request=indexedDB.open('csva-presence-import',1);
 request.onupgradeneeded=()=>request.result.createObjectStore('imports');
 request.onerror=()=>reject(request.error);
 request.onsuccess=()=>{const db=request.result,tx=db.transaction('imports',mode),store=tx.objectStore('imports');let operation;
  try{operation=action(store)}catch(error){db.close();reject(error);return}
  tx.oncomplete=()=>{db.close();resolve(operation.result)};tx.onabort=tx.onerror=()=>{db.close();reject(tx.error||Error('Não foi possível acessar o resumo de ponto.'))};
 };
})}
