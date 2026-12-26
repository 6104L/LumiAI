// Price data: Agent HUD 5ad3b761, Apache-2.0. See Agent-HUD-SOURCES.md and Agent-HUD-LICENSE.
import catalog from './hud-prices.json' with {type:'json'};
import type { DbAdapter } from './db.js';
type Rates={input:number;cacheWrite:number;cacheRead:number;output:number;reasoning?:number};
type Price={rates:Rates;tiers:{from:number;rates:Rates}[]};
type Region='china'|'international';
const models=new Map<string,{global:boolean;peakHours?:boolean;prices:Partial<Record<Region,Price>>}>(Object.entries(catalog.models));
export type Parts=[number,number,number,number,number];
export function split(input:number,output:number,thinking:number,write:number,read:number):Parts {
  const reason=Math.min(output,thinking);
  return [input,output-reason,reason,write,read];
}
export function quote(name:string,parts:Parts,area?:Region,atMs?:number){
  const key=name.toLowerCase().replace(/^gpt-(\d+)-(\d+)-/,'gpt-$1.$2-');
  const aliases:Record<string,string>=catalog.aliases;
  const m=models.get(Object.hasOwn(aliases,key)?aliases[key]:key);
  if(!m)return null;
  const region=m.global?'international':area;
  if(!region)return null;
  const p=m.prices[region];
  if(!p)return null;
  const [input,out,reason,write,read]=parts;
  const context=input+read+write;
  let rates=p.rates,from=0;
  for(const tier of p.tiers)if(context>=tier.from&&tier.from>=from){rates=tier.rates;from=tier.from}
  // Agent HUD's catalog uses off-peak rates. Its peak rule uses Beijing weekdays.
  let factor=1;
  if(m.peakHours){
    if(!atMs||!Number.isFinite(atMs))return null;
    const local=new Date(atMs+28800000);
    const day=local.getUTCDay(),hour=local.getUTCHours();
    if(day>0&&day<6&&((hour>=9&&hour<12)||(hour>=14&&hour<18)))factor=2;
  }
  const prices=[rates.input,rates.output,rates.reasoning??rates.output,rates.cacheWrite,rates.cacheRead];
  if(prices.some((r,i)=>parts[i] && !Number.isFinite(r)))return null;
  return {currency:region==='china'?'cny':'usd',byKind:parts.map((n,i)=>n?n*prices[i]*factor/1e12:0),from};
}
type Row={occurred_at_ms:number;platform:string;model_id:string;local_date:string;source:string;session_key:string|null;parent_key:string|null;region?:Region;input_tokens:number;output_tokens:number;thinking_tokens:number;cache_write_tokens:number;cache_read_tokens:number};
function empty():Parts{return [0,0,0,0,0]}
function group(day:string,platform:string,model:string,session:string) {
 return {day,platform,model,session,tokens:empty(),usd:empty(),cny:empty(),count:0,unknown:0,estimated:0,tiered:0,children:0,partial:0};
}
export async function meter(db:DbAdapter,where:string,args:unknown[],currency?:string,showSessions=true) {
 const links=showSessions ? await db.all<{session_key:string;parent_key:string}>('SELECT DISTINCT session_key,parent_key FROM usage_context WHERE parent_key IS NOT NULL AND session_key IS NOT NULL') : [];
 const parents=new Map(links.map(l=>[l.session_key,l.parent_key]));
 const roots=new Map<string,string>();
 function root(id:string|null){
  if(!id)return '';
  if(roots.has(id))return roots.get(id)!;
  const seen=new Set<string>();
  let v=id;
  while(parents.has(v)&&!seen.has(v)&&seen.size<64){seen.add(v);v=parents.get(v)!}
  if(seen.has(v))v=[...seen].sort()[0];
  roots.set(id,v);
  return v;
 }
 const rows=await db.all<Row>(`SELECT occurred_at_ms,platform,model_id,local_date,source,session_key,parent_key,region,input_tokens,output_tokens,thinking_tokens,cache_write_tokens,cache_read_tokens
 FROM usage_events LEFT JOIN usage_context USING(event_key) ${where}`,args);
 const grouped=new Map<string,ReturnType<typeof group>>();
 let excluded=0;
 for(const r of rows){
  // Balance deltas are not inference calls.
  if(r.source==='api_balance'){excluded++;continue}
  const session=showSessions ? root(r.session_key) : '';
  const id=[r.local_date,r.platform,r.model_id,session].join('|');
  let b=grouped.get(id);
  if(!b){b=group(r.local_date,r.platform,r.model_id,session);grouped.set(id,b)}
  const parts=split(r.input_tokens,r.output_tokens,r.thinking_tokens,r.cache_write_tokens,r.cache_read_tokens);
  if(!parts.some(Boolean)){excluded++;continue}
  b.count++;
  if(showSessions && r.session_key && r.session_key!==session)b.children++;
  if(r.thinking_tokens>r.output_tokens)b.partial++;
  if(['gemini_web','gemini_web_local_tok','import','manual','web','takeout'].includes(r.source))b.estimated++;
  const area=r.region??(r.platform==='deepseek'?(currency==='CNY'?'china':currency==='USD'?'international':undefined):undefined);
  const price=['import','manual','takeout'].includes(r.source)?null:quote(r.model_id,parts,area,r.occurred_at_ms);
  if(!price)b.unknown++;else if(price.from)b.tiered++;
  for(let i=0;i<5;i++){
   b.tokens[i]+=parts[i];
   if(price)b[price.currency as 'usd'|'cny'][i]+=price.byKind[i];
  }
 }
 return {version:2,prices:catalog.checkedOn,excluded,groups:[...grouped.values()].filter(b=>b.count)};
}
export function snapshot(row:{source:string;remaining_pct:number;observed_at_ms:number;reset_at_ms:number|null}|null,now:number){
 if(!row||row.source!=='auto'||!Number.isFinite(row.remaining_pct)||row.remaining_pct<0||row.remaining_pct>100||
 !row.observed_at_ms||row.observed_at_ms>now+60000||row.reset_at_ms!=null&&row.reset_at_ms<=now)return null;
 return {...row,stale:now-row.observed_at_ms>=900000};
}
