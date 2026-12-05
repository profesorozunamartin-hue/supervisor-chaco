// Supervisor Chaco: read-only checks of existing public endpoints.
export const SYSTEMS = Object.freeze({
  OPGC: {base:'https://opgc-chaco.pages.dev', catalog:'/api/v1/documents?limit=1&offset=0&q=', status:'/api/v1/health'},
  MOP: {base:'https://mop-chaco.pages.dev', catalog:'/data/studies.json', status:'/data/status.json'},
  SIO: {base:'https://sio-chaco.pages.dev', catalog:'/data/indicators.json', status:'/data/status.json'},
  BEPP:{base:'https://bepp-chaco.pages.dev', catalog:'/data/experiences.json', status:'/data/status.json'}
});
const json = (body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const count = v=>Number.isSafeInteger(v)&&v>=0?v:null;
const date = v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
const short = x=>String(x??'').slice(0,250);
async function read(url, fetcher){
  try {
    const r=await fetcher(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(10000),redirect:'manual',cache:'no-store'});
    if(!r.ok)throw Error('HTTP '+r.status);
    if(Number(r.headers.get('content-length'))>8_000_000)throw Error('Respuesta demasiado grande');
    const s=await r.text();if(s.length>8_000_000)throw Error('Respuesta demasiado grande');
    const data=JSON.parse(s);if(!data||typeof data!=='object'||Array.isArray(data))throw Error('JSON incompatible');
    return {ok:true,data};
  }catch(e){return {ok:false,error:short(e.message)};}
}
export async function inspect(name, fetcher=fetch, now=Date.now(), staleHours=48){
  const def=SYSTEMS[name];if(!def)throw Error('Sistema desconocido');
  const start=Date.now();const [cat,stat]=await Promise.all([read(def.base+def.catalog,fetcher),read(def.base+def.status,fetcher)]);
  const alerts=[];const s=stat.data??{};const c=cat.data??{};
  const valid=cat.ok&&c.schema_version===1&&Array.isArray(c.items);
  const baseOk=name==='OPGC'?stat.ok&&s.ok===true&&s.database===true:stat.ok&&s.schema_version===1&&Array.isArray(s.sources);
  let recordCount=null, sampleCount=null, malformed=null, connectors=null, lastChecked=null, freshness='unknown';
  if(!valid)alerts.push({code:'catalog_unavailable',detail:cat.error??'Contrato de catálogo incompatible'});
  if(!baseOk)alerts.push({code:'status_unavailable',detail:stat.error??'Contrato de estado incompatible o base no confirmada'});
  if(valid){
    sampleCount=c.items.length;
    recordCount=name==='OPGC'?(count(c.total)??count(c.total_count)??count(s.total_documents)??count(s.documents_count)):sampleCount;
    malformed=c.items.filter(x=>!x||!x.id||!x.title||typeof x.url!=='string'||!/^https?:\/\//i.test(x.url)||(name==='SIO'&&(typeof x.value!=='number'||!Number.isFinite(x.value)||!x.unit||!x.period))).length;
    if(malformed)alerts.push({code:'malformed_records',detail:`${malformed} registros de la muestra/catálogo tienen campos inválidos`});
    if(recordCount===0||sampleCount===0)alerts.push({code:'empty_catalog',detail:'La consulta no devolvió registros; verificar cobertura'});
  }
  if(baseOk){
    lastChecked=date(s.checked_at??s.last_checked_at??s.last_run_at);
    if(lastChecked){const h=(now-Date.parse(lastChecked))/3600000;freshness=h<-.25?'future':h>staleHours?'stale':'recent';if(freshness!=='recent')alerts.push({code:'freshness_'+freshness,detail:'Fecha de control fuera de rango'});}
    else alerts.push({code:'freshness_unknown',detail:'La fuente no expone una fecha de control reconocida'});
    if(Array.isArray(s.sources)){
      connectors=s.sources.map(x=>({name:short(x.source??x.name??'Sin nombre'),status:short(x.status??'unknown')}));
      const bad=connectors.filter(x=>!['ok','success','healthy'].includes(x.status.toLowerCase()));
      if(bad.length)alerts.push({code:'connectors_degraded',detail:`${bad.length}/${connectors.length} conectores no informan éxito`});
      if(!connectors.length)alerts.push({code:'connectors_unknown',detail:'No hay conectores informados'});
    }else alerts.push({code:'connectors_unknown',detail:'La API no expone detalle de conectores'});
    if(typeof s.health==='string'&&!['ok','healthy','success'].includes(s.health.toLowerCase()))alerts.push({code:'source_health',detail:short(s.health)});
    const declared=count(s.count)??count(s.documented_count);
    if(name!=='OPGC'&&valid&&declared!==null&&declared!==recordCount)alerts.push({code:'count_mismatch',detail:`Estado: ${declared}; catálogo: ${recordCount}`});
  }
  const state=!valid||(!baseOk&&name==='OPGC')?'error':alerts.length?'partial':'ok';
  return {system:name,state,checked_at:new Date(now).toISOString(),duration_ms:Date.now()-start,catalog_url:def.base+def.catalog,status_url:def.base+def.status,record_count:recordCount,sample_count:sampleCount,malformed_count:malformed,source_checked_at:lastChecked,freshness,connectors,alerts};
}
export function compare(current,previous){
  if(!previous)return current;
  if(current.record_count!==null&&previous.record_count!==null&&previous.record_count>=10&&current.record_count<previous.record_count*.8){
    current.alerts.push({code:'count_drop',detail:`De ${previous.record_count} a ${current.record_count}; verificar causa`});
    if(current.state==='ok')current.state='partial';
  }
  return current;
}
async function latest(db){
  const r=await db.prepare('SELECT payload FROM checks WHERE id IN (SELECT MAX(id) FROM checks GROUP BY system) ORDER BY system').all();
  return (r.results??[]).map(x=>JSON.parse(x.payload));
}
export async function run(env,now=Date.now(),fetcher=fetch){
  if(!env.DB)throw Error('Falta binding D1 DB');
  const prev=Object.fromEntries((await latest(env.DB)).map(x=>[x.system,x]));
  const hours=Number(env.STALE_HOURS??48);const staleHours=Number.isFinite(hours)&&hours>0?hours:48;
  const rows=await Promise.all(Object.keys(SYSTEMS).map(async n=>compare(await inspect(n,fetcher,now,staleHours),prev[n])));
  const runId=crypto.randomUUID();
  await env.DB.batch(rows.map(x=>env.DB.prepare('INSERT INTO checks (run_id,system,checked_at,state,payload) VALUES (?,?,?,?,?)').bind(runId,x.system,x.checked_at,x.state,JSON.stringify(x))));
  // Keep a bounded rolling history, not source catalogues or documents.
  await env.DB.prepare('DELETE FROM checks WHERE checked_at < ?').bind(new Date(now-90*86400000).toISOString()).run();
  return rows;
}
export default {
  async scheduled(event,env,ctx){ctx.waitUntil(run(env,event.scheduledTime));},
  async fetch(request,env){
    const url=new URL(request.url);const p=url.pathname;
    try{
      if(request.method==='GET'&&(p==='/'||p==='/health'))return json({service:'Supervisor Chaco',schema_version:1,storage_configured:!!env.DB,scope:'Supervisión de fuentes públicas; no investiga.'});
      if(request.method==='GET'&&p==='/api/status'){
        const rows=await latest(env.DB);const latestAt=rows.reduce((a,x)=>x.checked_at>a?x.checked_at:a,'');
        return json({schema_version:1,service:'supervisor-chaco',checked_at:latestAt||null,monitor_stale:!latestAt||Date.now()-Date.parse(latestAt)>75*60000,systems:rows});
      }
      if(request.method==='GET'&&p==='/api/history'){
        const system=url.searchParams.get('system');if(system&&!SYSTEMS[system])return json({error:'Sistema inválido'},400);
        const limit=Math.min(100,Math.max(1,Math.trunc(Number(url.searchParams.get('limit'))||30)));
        const q=system?env.DB.prepare('SELECT payload FROM checks WHERE system=? ORDER BY id DESC LIMIT ?').bind(system,limit):env.DB.prepare('SELECT payload FROM checks ORDER BY id DESC LIMIT ?').bind(limit);
        return json({schema_version:1,checks:(await q.all()).results.map(x=>JSON.parse(x.payload))});
      }
      if(request.method==='POST'&&p==='/api/run'){
        if(!env.RUN_TOKEN||request.headers.get('Authorization')!=='Bearer '+env.RUN_TOKEN)return json({error:'No autorizado'},401);
        return json({schema_version:1,systems:await run(env)});
      }
      return json({error:'Ruta o método no disponible'},404);
    }catch(e){console.error('Supervisor:',e.message);return json({error:'Error interno; revisar logs y esquema D1'},503);}
  }
};
