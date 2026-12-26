<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {formatTokens,type HeatmapDay,type UnitMode} from '@agy-monitor/shared'
import {aggregate,sum} from './mobileStats'
import type {Bucket} from './usageMeter'
const p=defineProps<{groups:Bucket[],include:boolean,days:HeatmapDay[],today:string,unit:UnitMode,daily:boolean,metric:'tokens'|'usd',selected?:string,models:any[],status:string}>()
const emit=defineEmits<{toggle:[],choose:[d:HeatmapDay],jump:[date:string],mode:[daily:boolean],metric:[value:'tokens'|'usd']}>()
const limit=ref(7),empty=ref(true)
const bins=computed(()=>{
 const map=new Map<string,Bucket[]>()
 for(const row of p.groups){
  if(!map.has(row.day))map.set(row.day,[])
  map.get(row.day)!.push(row)
 }
 return map
})
const days=computed(()=>p.days.map(d=>{
 const a=aggregate(bins.value.get(d.date)??[],p.include)
 return {...d,total_tokens:a.total,cache_read_tokens:a.tokens[4],event_count:a.count,cost_usd:a.usd,cny:a.cny,missing:a.unknown}
}))
const dates=computed(()=>days.value.filter(d=>d.date<=p.today))
const breakdown=computed(()=>{
 const totals=new Map<string,number>()
 for(const g of bins.value.get(p.selected||'')??[])totals.set(g.model,(totals.get(g.model)||0)+sum(g.tokens,p.include))
 return [...totals].sort((a,b)=>b[1]-a[1]).map(([id,n])=>({id,n,label:p.models.find(m=>m.model_id===id)?.display_name||id}))
})
const price=(d:typeof days.value[number])=>{
 if(!d.event_count||d.missing>=d.event_count)return '—'
 return [d.cost_usd||!d.cny?usd(d.cost_usd):'',d.cny?'¥'+d.cny.toFixed(2):''].filter(Boolean).join(' · ')+(d.missing?'+':'')
}
const active=computed(()=>dates.value.filter(d=>d.total_tokens>0))
const peak=computed(()=>active.value.reduce<HeatmapDay|undefined>((m,d)=>!m||d.total_tokens>m.total_tokens?d:m,undefined))
const avg=computed(()=>Math.round(active.value.reduce((s,d)=>s+d.total_tokens,0)/(active.value.length||1)))
const streak=computed(()=>{
 let n=0
 for(const d of dates.value.slice().reverse()){
  if(d.date===p.today&&!d.total_tokens)continue
  if(!d.total_tokens)break
  n++
 }
 return n
})
const list=computed(()=>dates.value.slice().reverse().filter(d=>empty.value||d.event_count))
const value=(d:HeatmapDay)=>p.metric==='usd'?d.cost_usd:d.total_tokens
const max=computed(()=>Math.max(0,...dates.value.map(value)))
const fmt=(n:number)=>formatTokens(n,p.unit)
const usd=(n:number)=>n>0&&n<.01?'<$0.01':'$'+n.toFixed(2)
const short=(s:string)=>s.slice(5).replace('-','/')
const fromRow=ref(false)
const picked=computed(()=>dates.value.find(d=>d.date===p.selected))
const weeks=computed(()=>Math.ceil(p.days.length/7))
const months=computed(()=>p.days.filter((_,i)=>i%7===0).map((d,i)=>!i||p.days[(i-1)*7].date.slice(0,7)!==d.date.slice(0,7)?Number(d.date.slice(5,7))+'月':''))
const shade=(d:HeatmapDay)=>{
 if(!d.total_tokens)return 0
 const q=d.total_tokens/(peak.value?.total_tokens||1)
 return q<.05?1:q<.2?2:q<.5?3:4
}
watch(()=>p.daily,v=>limit.value=v?14:7,{immediate:true})
</script>
<template>
<section class="activity" aria-label="用量日历">
 <div class="line"><strong>使用节奏</strong><div class="seg"><button :aria-pressed="!daily" @click="emit('mode',false)">热力图</button><button :aria-pressed="daily" @click="emit('mode',true)">每日用量</button></div></div>
 <div class="line caption"><span>{{dates.length?short(dates[0].date)+' – '+short(dates[dates.length-1].date):'暂无记录'}} · <button class="readOpt" :aria-pressed="include" @click="emit('toggle')">{{include?'含缓存读取':'不含缓存读取'}} ⇄</button></span><span v-if="!daily" class="key">少 <i v-for="i in 5" :key="i" :data-l="i-1"></i> 多</span></div>
 <template v-if="!daily&&weeks">
 <div class="matrix" :style="{'--weeks':weeks}">
  <div class="months"><span v-for="(m,i) in months" :key="i">{{m}}</span></div>
  <div class="labels"><span v-for="d in '一二三四五六日'" :key="d">{{'一三五日'.includes(d)?d:''}}</span></div>
  <div class="cells"><button v-for="d in days" :key="d.date" :disabled="d.date>today" :data-l="shade(d)" :aria-label="d.date+' '+d.total_tokens+' Token'" :aria-pressed="selected===d.date" :class="{now:d.date===today}" @click="fromRow=false;emit('choose',d)"></button></div>
 </div>
 <div class="kpis"><div>活跃天数<b>{{active.length}} 天</b></div><div>活跃日均<b>{{fmt(avg)}}</b></div><div>单日最高<b>{{peak?fmt(peak.total_tokens):'—'}}</b></div><div>连续使用<b>{{streak}} 天{{streak===dates.length&&streak?'+':''}}</b></div></div>
 </template>
 <template v-if="picked&&!daily&&!fromRow">
 <div class="detail"><button class="line" @click="emit('jump',picked.date)"><b>{{picked.date}} · {{fmt(picked.total_tokens)}}</b><span>当日详情 ›</span></button>
 <div>{{picked.event_count}} 条记录 · 缓存读 {{fmt(picked.cache_read_tokens)}} · 公开价 {{price(picked)}}</div>
 <span v-if="status&&!breakdown.length">{{status}}</span>
 <div v-for="m of breakdown" :key="m.id" class="line"><span>{{m.label}}</span><b>{{fmt(m.n)}}</b></div>
 </div></template>
 <div class="line sub"><strong>{{daily?'日期明细':'每日用量'}}</strong><button @click="emit('metric',metric==='tokens'?'usd':'tokens')">{{metric==='tokens'?'Token':'美元估价'}} ⇄</button></div>
 <div class="line caption"><span>北京时间 · 今日未完</span><span>公开价估算 · 非实付</span></div>
 <template v-for="d of list.slice(0,limit)" :key="d.date">
 <button class="day" :aria-expanded="selected===d.date" @click="fromRow=true;emit('choose',d)">
 <span>{{d.date===today?'今日':short(d.date)}} <small>周{{'一二三四五六日'[d.day_of_week-1]}}</small></span>
 <span class="bar"><i :style="{width:(max?100*value(d)/max:0)+'%'}"></i></span>
 <b>{{d.event_count?fmt(d.total_tokens):'无记录'}}</b><small>{{price(d)}} ›</small>
 </button>
 <div v-if="(daily||fromRow)&&picked?.date===d.date" class="detail">
 <button class="line" @click="emit('jump',d.date)">{{d.event_count}} 条 · 缓存读 {{fmt(d.cache_read_tokens)}}<b>当日详情 ›</b></button>
 <span v-if="status&&!breakdown.length">{{status}}</span>
 <div v-for="m of breakdown" :key="m.id" class="line"><span>{{m.label}}</span><b>{{fmt(m.n)}}</b></div>
 </div>
 </template>
 <div v-if="list.some(d=>d.missing)" class="caption">+ 表示部分缺价，— 表示无报价或无记录</div><div class="line foot"><button @click="empty=!empty">{{empty?'只看有记录的日期':'显示全部日期'}}</button><button v-if="list.length>limit" @click="limit+=14">更多日期 ↓</button><button v-else-if="limit>14" @click="limit=7">收起 ↑</button></div>
</section>
</template>
<style scoped>
.readOpt{color:var(--fg);min-height:28px}.day>small{max-width:26cqw;overflow-wrap:anywhere}.detail .line span{min-width:0}.detail .line{gap:7px}
.activity{--lo:#e6ebe9;--a:#c2ead2;--b:#75d29f;--c:#22ad73;--d:#047a4c;--fg:#087d55;--bg:#fff;--line:#80808026;container-type:inline-size;background:var(--bg);border-radius:20px;padding:13px 15px 9px;box-shadow:0 2px 12px #00000008;color:var(--text-main);font-size:13px;font-variant-numeric:tabular-nums}
:global([data-theme=dark] .activity){--lo:#303433;--a:#154936;--b:#147849;--c:#19af67;--d:#54df89;--fg:#5ddba5;--bg:#1b1c1f}
.line,.key,.seg{display:flex;align-items:center;justify-content:space-between;gap:3px}strong{font-size:16px}.seg{padding:3px;background:var(--line);border-radius:22px}.seg button{font-weight:500;font-size:12px;padding:5px 11px;border-radius:20px}.seg [aria-pressed=true]{background:var(--bg);box-shadow:0 1px 4px #0001;font-weight:650}
.caption,.key,.months,.labels,.kpis,small,.foot,.detail{color:var(--text-sub);font-size:11.5px}.caption{margin:5px 0 9px}.key i{width:10px;height:10px;border-radius:2px}
.matrix{display:grid;grid-template-columns:19px 1fr;gap:4px;max-width:min(440px,calc(23px + var(--weeks) * 33px));margin:auto}.months,.cells{display:grid;grid-template-columns:repeat(var(--weeks),minmax(0,1fr));grid-column:2;gap:3px}.months span{white-space:nowrap;width:0;font-size:11px}.months span:last-child{justify-self:end;width:auto}.labels,.cells{display:grid;grid-template-rows:repeat(7,1fr);grid-auto-flow:column;gap:3px}.labels span{display:grid;place-items:center}.cells button{border-radius:4px;aspect-ratio:1;max-height:29px;width:100%;position:relative}.cells button:disabled{visibility:hidden}.cells button:after{content:'';position:absolute;inset:-1.5px}.cells .now,.cells [aria-pressed=true]{outline:1.5px solid currentColor;outline-offset:1px}.cells:has([aria-pressed=true]) .now:not([aria-pressed=true]){outline:0}
[data-l="0"]{background:var(--lo)}[data-l="1"]{background:var(--a)}[data-l="2"]{background:var(--b)}[data-l="3"]{background:var(--c)}[data-l="4"]{background:var(--d)}
.kpis{display:flex;justify-content:space-between;border-block:1px solid var(--line);padding:11px 0;margin:14px 0 0}.kpis b{display:block;font-size:clamp(12px,4cqw,15px);margin-top:3px;color:var(--text-main)}
.sub{margin-top:12px}.sub strong{font-size:15px}.sub button,.foot button,.detail button{color:var(--fg);font-size:12px}.day{display:grid;grid-template-columns:auto 1fr auto auto;gap:9px;align-items:center;text-align:right;width:100%;min-height:38px;border-top:1px solid var(--line);font-size:12px}.day>span:first-child{width:66px;text-align:left}.day b{min-width:64px;font-weight:600}.day>small{min-width:60px}.bar{background:var(--lo);overflow:hidden;height:7px;border-radius:6px}.bar i{display:block;height:100%;background:var(--c);border-radius:6px}.detail{padding:10px;background:var(--line);border-radius:12px;margin-top:7px;line-height:2;overflow-wrap:anywhere}.detail button{width:100%;font-size:12px}.detail b{white-space:nowrap}.foot button{min-height:34px}button{cursor:pointer;touch-action:manipulation}
@container(max-width:300px){.day{gap:4px}.day>small{min-width:52px}.day b{min-width:55px}.seg button{padding:5px 8px}.kpis{font-size:10.5px}.key i{width:8px;height:8px}}
</style>