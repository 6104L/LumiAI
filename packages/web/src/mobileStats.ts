import type {Bucket} from './usageMeter'
import type {PoolQuotaView} from '@agy-monitor/shared'
export function health(percent:number | null, dark:boolean) {
  if(percent===null||!Number.isFinite(percent))return 'var(--muted)'
  const stops = dark ? [[0,255,86,82],[16,255,146,58],[35,255,204,64],[60,62,218,143],[100,44,211,140]]
                     : [[0,199,42,43],[16,204,87,9],[35,163,119,0],[60,0,135,82],[100,0,130,80]]
  const x=Math.min(100,Math.max(0,percent))
  const i=stops.findIndex((s,j)=>j>0&&s[0]>=x)
  const a=stops[i-1],b=stops[i],t=(x-a[0])/(b[0]-a[0])
  return 'rgb('+a.slice(1).map((v,j)=>Math.round(v+(b[j+1]-v)*t)).join(',')+')'
}
export function valid(q:PoolQuotaView|undefined, key:string, now:number) {
  if(!q || q.source!=='auto'||q.pool!==key||!Number.isFinite(q.remaining_pct)||q.remaining_pct<0||q.remaining_pct>100||!q.observed_at_ms||q.observed_at_ms>now+60000||(q.reset_at_ms!=null&&q.reset_at_ms<=now))return null
  return q
}
export function beijing(ms:number){
  return new Date(ms+28800000).toISOString().slice(0,16)
}
export const sum=(a:number[],read=true)=>a.slice(0,read?5:4).reduce((s,n)=>s+n,0)
export function aggregate(rows:Bucket[],read:boolean){
  const tokens=[0,0,0,0,0], platforms=new Map<string,number>()
  let usd=0,cny=0,count=0,unknown=0,estimated=0
  for(const g of rows){
    tokens.forEach((_,i)=>tokens[i]+=g.tokens[i])
    count+=g.count;unknown+=g.unknown;estimated+=g.estimated
    usd+=sum(g.usd,read);cny+=sum(g.cny,read)
    platforms.set(g.platform,(platforms.get(g.platform)??0)+sum(g.tokens,read))
  }
  const prompts=tokens[0]+tokens[3]+tokens[4]
  return {tokens,count,unknown,estimated,usd,cny,hit:prompts?(tokens[4]*100/prompts).toFixed(1)+'%':'—',
    total:sum(tokens,read),platforms:[...platforms].filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1])}
}
export function completeDays(rows:Bucket[],today:string,n:number,read:boolean){
 const t=Date.parse(today+'T00:00:00Z')
 const bins=new Map<string,Bucket[]>()
 for(const g of rows){
   if(!bins.has(g.day))bins.set(g.day,[])
   bins.get(g.day)!.push(g)
 }
 return Array.from({length:n},(_,i)=>{
   const day=new Date(t-(n-i)*86400000).toISOString().slice(0,10)
   return {day,...aggregate(bins.get(day)??[],read),measured:bins.has(day)}
 })
}