const PRESENCE_LABELS={system:'Conferido pelo RH',pending:'Aguardando conferência',absence:'Falta confirmada',medical:'Atestado',leave:'Troca por folga',clock:'Esquecimento de ponto',other:'Outro motivo'};
// A janela começa entre o fim da jornada anterior e o início da próxima.
// B: 15:00–00:27 (limite 08:00); C: 23:30–08:12 (limite 16:00).
const PRESENCE_OVERNIGHT_CUTOFF={B:'08:00',C:'16:00'};
function presenceNextDate(date){const d=new Date(date+'T00:00:00Z');if(Number.isNaN(d.getTime()))return '';d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10)}
function presenceTwelveHourSchedule(employee){
 const schedule=String(employee?.schedule||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 const night=/\b19:00\s*(?:as|a|-)\s*0?7:00\b/.test(schedule),day=/\b0?7:00\s*(?:as|a|-)\s*19:00\b/.test(schedule);
 if((!night&&!day)||!/\b12\s*[x/]\s*36\b/.test(schedule))return null;
 const reference=schedule.match(/\bref\s+(\d{4}-\d{2}-\d{2})\b/)?.[1]||'';
 const parsed=reference?new Date(reference+'T00:00:00Z'):null;
 return {cutoff:night?'13:00':null,reference:parsed&&!Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===reference?reference:''};
}
function presenceEvidence(dataset,date,id,shift,schedule=''){
 const twelve=presenceTwelveHourSchedule({schedule});
 const current=dataset?.days?.[date]?.employees?.[id],cutoff=twelve?twelve.cutoff:PRESENCE_OVERNIGHT_CUTOFF[String(shift||'').trim().toUpperCase()];
 if(!cutoff)return {count:current?.count||0,times:current?.times||[],overnight:false,nextDayAvailable:true};
 const nextDate=presenceNextDate(date),next=dataset?.days?.[nextDate]?.employees?.[id];
 const same=(current?.times||[]).filter(time=>/^\d{2}:\d{2}/.test(time)&&time.slice(0,5)>=cutoff);
 const following=(next?.times||[]).filter(time=>/^\d{2}:\d{2}/.test(time)&&time.slice(0,5)<cutoff);
 return {count:same.length+following.length,times:[...same,...following.map(time=>time+' (dia seguinte)')],overnight:true,nextDayAvailable:!!dataset?.dates?.includes(nextDate)};
}
function presenceRows(employees,dataset,date,reviews,justifications=new Map()){
 const imported=!!dataset?.dates?.includes(date);
 const result=[];const ids=new Set();
 for(const employee of employees){
  if(!employee||employee.id==null||employee.presenceExempt===true||String(employee.status||'').trim().toLowerCase()==='inativo')continue;
  const id=String(employee.id);if(ids.has(id))continue;ids.add(id);
  if(employee.admissionDate&&/^\d{4}-\d{2}-\d{2}$/.test(employee.admissionDate)&&employee.admissionDate>date)continue;
  const evidence=presenceEvidence(dataset,date,id,employee.shift,employee.schedule),review=reviews.get(id),count=evidence.count,systemInfo=justifications.get(id)||[];
  const justified=systemInfo.some(info=>info.coversDay!==false);
  const decision=review?.decision==='system'&&!justified?'pending':review?.decision||'pending';
  const autoChecked=justified&&(!review||review.decision==='pending'||review.decision==='system');
  result.push({systemInfo,justified,autoChecked,id,name:String(employee.name||id),shift:String(employee.shift||'Geral'),count,times:evidence.times,overnight:evidence.overnight,nextDayAvailable:evidence.nextDayAvailable,imported,signal:!imported?'Sem arquivo para esta data':!count?'Sem batidas':count===1?'Uma batida — conferir':count%2?'Batidas ímpares — conferir':'Batidas encontradas',pending:imported&&(!count||count%2===1),decision,review});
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

function presenceJustifications(rh,date,scale,requests,roster=[],dataset=null){
 const result=new Map();
 const add=(id,label,source,coversDay=true)=>{if(id==null)return;const key=String(id),list=result.get(key)||[];if(!list.some(item=>item.label===label&&item.source===source))list.push({label,source,coversDay});result.set(key,list)};
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return result;
 for(const vacation of rh?.vacations||[]){
  if(vacation&&(!vacation.status||vacation.status==='APROVADA')&&vacation.inicio<=date&&vacation.fim>=date)add(vacation.funcId,'Férias','Mapa de Férias · '+vacation.inicio.split('-').reverse().join('/')+' a '+vacation.fim.split('-').reverse().join('/'));
 }
 const labels={FE:'Férias',INSS:'Afastado — INSS',ATS:'Atestado registrado',ATSC:'Atestado de comparecimento — conferir período',LP:'Licença-paternidade',LM:'Licença-maternidade',FG:'Folga registrada'};
 for(const [id,value]of Object.entries(rh?.records?.[date]||{})){
  const statuses=Array.isArray(value)?value:typeof value==='string'?[value]:[];
  for(const status of statuses){const code=String(status).split(':')[0].trim();if(labels[code])add(id,labels[code],'Folha de ocorrências do RH',code!=='ATSC')}
 }
 const employees=new Map((scale?.employees||[]).filter(Boolean).map(employee=>[String(employee.id),employee]));
 const requestMap=requests instanceof Map?requests:new Map((requests||[]).map(request=>[request.id,request]));
 for(const record of scale?.records||[]){
  if(!record||record.choice!=='leave'||record.off!==date)continue;
  let approved=false;
  if(record.coverageRequestId){
   const decision=requestMap.get(record.coverageRequestId);
   approved=record.state==='pending'&&decision?.status==='approved'&&decision.recordId===record.id&&String(decision.employeeId)===String(record.employee)&&decision.shift===record.shift&&decision.workDate===record.date&&decision.offDate===record.off;
  }else approved=!record.requiresLeaveApproval&&['approved','exception'].includes(record.state);
  if(!approved)continue;
  const employee=employees.get(String(record.employee)),rhId=employee?.rhId??employee?.code;
  if(rhId==null||!String(rhId).trim())continue;
  add(rhId,'Folga aprovada','Controle de Escala · trabalho em '+record.date.split('-').reverse().join('/'));
 }
 const calls=new Set();
 for(const record of scale?.records||[]){if(!record||record.date!==date||record.state==='cancelled')continue;const employee=employees.get(String(record.employee)),rhId=employee?.rhId??employee?.code;if(rhId!=null&&String(rhId).trim())calls.add(String(rhId))}
 for(const employee of roster){
  if(!employee||employee.id==null)continue;
  const id=String(employee.id),schedule=presenceTwelveHourSchedule(employee),anchor=schedule?.reference;
  const weekly=employee.weeklyRest;
  if(!/\b12\s*[x/]\s*36\b/i.test(String(employee.schedule||''))&&weekly&&/^\d{4}-\d{2}-\d{2}$/.test(weekly.from||'')&&date>=weekly.from&&Array.isArray(weekly.days)&&weekly.days.includes(new Date(date+'T00:00:00Z').getUTCDay())&&!calls.has(id)&&!presenceEvidence(dataset,date,id,employee.shift,employee.schedule).count){
   add(id,'Folga semanal prevista','Folgas semanais registradas no cadastro');
  }
  if(!anchor||calls.has(id))continue;
  const elapsed=(Date.parse(date+'T00:00:00Z')-Date.parse(anchor+'T00:00:00Z'))/86400000;
  if(Number.isInteger(elapsed)&&elapsed>=-1&&Math.abs(elapsed)%2===1&&!presenceEvidence(dataset,date,id,employee.shift,employee.schedule).count)add(id,'Descanso previsto (12/36)','Escala alternada informada no cadastro');
 }
 return result;
}

function presencePendingSummary(employees,dataset,date,reviews,rh,scale,requests){
 const justifications=presenceJustifications(rh,date,scale,requests,employees,dataset);
 const rows=presenceRows(employees,dataset,date,reviews,justifications);
 const counts=new Map();
 for(const row of rows){if(!counts.has(row.shift))counts.set(row.shift,0);if(row.pending&&!row.justified&&row.decision==='pending')counts.set(row.shift,counts.get(row.shift)+1)}
 const byShift=[...counts].map(([shift,count])=>({shift,count})).sort((a,b)=>a.shift.localeCompare(b.shift,'pt-BR'));
 return {total:byShift.reduce((sum,item)=>sum+item.count,0),byShift};
}

function presenceReviewLabel(row){return row.autoChecked?(row.systemInfo.every(info=>info.label==='Descanso previsto (12/36)')?'Descanso previsto':row.systemInfo.every(info=>info.label==='Folga semanal prevista')?'Folga semanal prevista':PRESENCE_LABELS.system):PRESENCE_LABELS[row.decision]||PRESENCE_LABELS.pending}
