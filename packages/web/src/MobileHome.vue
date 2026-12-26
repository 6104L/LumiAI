<script setup lang="ts">
import {computed,ref,onBeforeUnmount,watch,nextTick} from 'vue'
import {PLATFORM_META,type DashboardResponse,type PlatformKey,type PlatformFilter,type UnitMode,type RangeKey} from '@agy-monitor/shared'
import {aggregate,beijing,completeDays,health,valid,sum} from './mobileStats'
import type {Meter} from './usageMeter'
const props=defineProps<{page:string;data:DashboardResponse;headers:()=>Record<string,string>;dark:boolean;unit:UnitMode;loading:boolean;error:string;unread:number;region:string;order:PlatformKey[];include:boolean}>()
const emit=defineEmits<{action:[key:string];detail:[platform:PlatformFilter,range:RangeKey,date?:string,model?:string];toggle:[]}>()
const el=ref<HTMLElement>(), sheet=ref(''), period=ref<7|30>(7), picked=ref(''), short=ref(false),hist=ref<Meter>(),failure=ref(false)
const time=ref(Date.now()),timer=window.setInterval(()=>{const prev=beijing(time.value).slice(0,10);time.value=Date.now();if(prev!==beijing(time.value).slice(0,10)&&!document.hidden&&!props.loading)emit('action','reload')},15000)
onBeforeUnmount(()=>clearInterval(timer))
const today=computed(()=>beijing(props.data.updated_at_ms).slice(0,10))
const cut=computed(()=>beijing(time.value).slice(0,10))
const hour=computed(()=>Number(beijing(time.value).slice(-5,-3)))
const welcome=computed(()=>hour.value<5?'晚上好':hour.value<11?'早上好':hour.value<14?'中午好':hour.value<18?'下午好':'晚上好')
const calendar=computed(()=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'long',day:'numeric',weekday:'long'}).format(time.value))
const meter=computed(()=>props.data.meter as Meter)
const stats=computed(()=>aggregate(meter.value.groups,props.include))
const prev=computed(()=>completeDays(hist.value?.groups??[],today.value,period.value,props.include))
const selected=computed(()=>prev.value.find(x=>x.day===picked.value)??prev.value[prev.value.length-1])
const max=computed(()=>Math.max(1,...prev.value.map(d=>d.total)))
const past=computed(()=>hist.value?.groups.filter(g=>g.day<today.value)??[])
const all=computed(()=>sum(aggregate(past.value,true).tokens)+sum(stats.value.tokens))
const retry=ref(0)
watch([today,()=>props.data.member_id,()=>props.data.is_admin,retry],async(_,__,cleanup)=>{
 hist.value=undefined;failure.value=false;picked.value=''
 const ac=new AbortController()
 cleanup(()=>ac.abort())
 try{
  const query=new URLSearchParams({region:props.region,range:'all',platform:'all',member:props.data.member_id||'all',meter:'2'})
  const res=await fetch('/api/dashboard?'+query,{headers:props.headers(),cache:'no-store',signal:AbortSignal.any([ac.signal,AbortSignal.timeout(18000)])})
  if(!res.ok)throw Error()
  const j=await res.json()
  if(ac.signal.aborted)return
  if(j.meter?.version!==2||j.member_id!==props.data.member_id||j.is_admin!==props.data.is_admin||j.range!=='all'||j.platform!=='all')throw Error()
  if(!ac.signal.aborted)hist.value=j.meter
 }catch{if(!ac.signal.aborted)failure.value=true}
},{immediate:true})
const slots=['codex','gemini','claude'] as const
const titles=['Codex','Gemini','Claude']
function stamp(ms?:number|null){return ms?beijing(ms).slice(-5):'未知'}
function date(ms?:number|null){
 if(!ms)return '重置时间未知'
 const t=beijing(ms)
 return (t.slice(0,10)===cut.value?'今天':t.slice(5,10).replace('-','/'))+' '+t.slice(-5)
}
const pools=computed(()=>slots.map((k,i)=>{
 const q=valid((short.value?props.data.quotas_5h:props.data.quotas)?.[k],k+(short.value?'_5h':''),time.value)
 const old=q&&(q.stale||time.value-q.observed_at_ms!>=900000)
 const pct=q?.remaining_pct??null
 return {q,pct,old,name:titles[i],color:health(old?null:pct,props.dark)}
}))
const headline=computed(()=>{
 if(props.error)return '同步失败 · 正在显示上次数据'
 if(cut.value!==today.value)return '已跨日 · 等待同步今天的用量'
 if(props.data.updated_at_ms<time.value-300000)return '读数陈旧 · 点击右上角同步'
 const lowest=pools.value.filter(p=>!p.old&&p.q).sort((a,b)=>a.pct!-b.pct!)[0]
 if(!lowest)return '暂无有效额度读数'
 const when=lowest.q?.reset_at_ms?'，'+date(lowest.q.reset_at_ms)+' 重置':''
 return lowest.name+(short.value?' 5 小时':' 周')+'额度剩余 '+lowest.pct+'%'+when
})
const names=(k:string)=>k==='gemini'?'Gemini Web':PLATFORM_META[k as PlatformKey]?.label??k
const palette:Record<string,string>={codex:'#12b897',antigravity:'#9982ee',gemini:'#5aa9ef',grok:'#879297',claude_code:'#ed9466',deepseek:'#60a8e9',pi:'#df80b4'}
const color=(k:string)=>palette[k]??PLATFORM_META[k as PlatformKey]?.color??'#93999f'
const allKeys=computed(()=>[...new Set<PlatformKey>(['grok','antigravity','codex','gemini','pi','deepseek',...props.order,...Object.keys(PLATFORM_META) as PlatformKey[]])])
const platformTotals=computed(()=>new Map(stats.value.platforms))
const number=(v:number)=>v.toLocaleString('en-US')
function fmt(n:number){
 const units:[number,string][]=props.unit==='en'?[[1e9,'B'],[1e6,'M'],[1e3,'K']]:[[1e8,'亿'],[1e4,'万']]
 for(const [v,u] of units)if(n>=v)return (n/v).toFixed(2)+' '+u
 return number(n)
}
const cost=computed(()=>{
 const s=stats.value
 const coin=(v:number,k:string)=>v<.01&&v>0?'＜'+k+'0.01':k+v.toFixed(2)
 return s.count<=s.unknown?'未知':[s.usd||!s.cny?coin(s.usd,'$'):'',s.cny?coin(s.cny,'¥'):''].filter(Boolean).join(' · ')
})
const activeSheet=ref<HTMLElement>()
watch(()=>props.page,v=>{sheet.value=v;nextTick(()=>{if(activeSheet.value)activeSheet.value.scrollTop=0})},{immediate:true})
function open(name:string){if(name==='全部平台'||name==='更多'){emit('action',name);return}sheet.value=name;nextTick(()=>{if(activeSheet.value)activeSheet.value.scrollTop=0})}
function act(name:string){if(!props.page)sheet.value='';emit('action',name)}
function detail(k:PlatformFilter='all',r:RangeKey='today',d?:string){sheet.value='';emit('detail',k,r,d)}
const modelList=computed(()=>{
 const map=new Map<string,number>()
 for(const g of meter.value.groups)map.set(g.model,(map.get(g.model)??0)+sum(g.tokens,props.include))
 return [...map].sort((a,b)=>b[1]-a[1])
})
const chartKeys=computed(()=>[...new Set(prev.value.flatMap(x=>x.platforms.map(([k])=>k)))])
const balance=computed(()=>{
 const d=props.data.deepseek_balance
 if(!d?.observed_at_ms||!d.currency||d.observed_at_ms>time.value+60000||!Number.isFinite(d.total_balance))return null
 return {amount:(d.currency==='CNY'?'¥':d.currency==='USD'?'$':d.currency+' ')+d.total_balance.toFixed(2),ms:d.observed_at_ms,old:time.value-d.observed_at_ms>=3600000}
})
const weekly=computed(()=>{
 const g=props.data.grok,w=g?.weeks?.find(w=>!w.closed&&w.start<=time.value&&time.value<w.end)
 if(!w||w.closed||!(w.start<=time.value&&time.value<w.end)||!Number.isFinite(w.used)||w.used<0||w.used>100||!w.at||w.at<w.start||w.at>=w.end||w.at>time.value+60000)return null
 return {left:Number((100-w.used).toFixed(2)),ms:w.at,end:w.end,old:g?.stale||g?.error||time.value-w.at>=1800000}
})
function observed(ms:number){
 return beijing(ms).slice(0,10)===cut.value?stamp(ms):beijing(ms).slice(5).replace('T',' ').replace('-','/')
}
const menus=[['unit','数字单位'],['theme','外观'],['reload','同步用量'],['import','导入用量'],['perks','权益与雷达'],['family','家庭组、余额与预警'],['tier','会员方案'],['tabs','平台管理'],['key','访问密钥']]
</script>
<template>
<div ref="el" class="lhome" :class="{night:dark}" @keydown.esc="!page&&(sheet='')">
<div v-show="!page" class="wrap">
 <div class="top line"><span>{{calendar}}</span><button @click="act('reload')" aria-label="同步用量"><i :class="{offline:error}"></i>{{loading?'同步中':error?'同步失败':stamp(data.updated_at_ms)+' 更新'}}　LumiAI ⟳</button></div>
 <div class="line head"><h1>{{welcome}}</h1><button class="black" @click="act('manual')">＋ 记一笔</button></div>
 <button class="hint" @click="open('额度详情')">{{headline}}</button>
 <section class="quota">
 <div class="line"><button class="sectionTitle" @click="open('额度详情')">剩余额度 <span>›</span></button>
 <div class="seg"><button @click="short=false" :aria-pressed="!short">周池</button><button @click="short=true" :aria-pressed="short">5 小时</button></div></div>
 <div class="trio">
 <button v-for="(p,i) in pools" :key="p.name" @click="open('额度详情')" class="agent" :style="{'--health':p.color}">

 <span class="identity">{{p.name}}</span>
 <b class="pct"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="var(--track)" stroke-width="3.7"/><circle v-if="p.q" cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="3.7" transform="rotate(-90 12 12)" pathLength="100" :stroke-dasharray="p.pct+' 100'"/></svg>{{p.q?p.pct+'%':'未知'}}</b>
 <small>{{p.q?(p.q.reset_at_ms?date(p.q.reset_at_ms)+' 重置':'重置时间未知'):'暂无读数'}}</small><small v-if="p.q" :class="{warn:p.old}">{{observed(p.q.observed_at_ms)}} {{p.old?'已陈旧':'采集'}}</small>
 </button></div>
 <div class="pair">
   <button class="provider" @click="detail('deepseek')">

     <span><b class="identity">DeepSeek</b>
     <small>余额 <strong>{{balance?.amount??'未知'}}</strong></small><small v-if="balance">{{observed(balance.ms)}} {{balance.old?'已陈旧':'同步'}}</small></span>
   </button>
   <button class="provider" @click="detail('grok')">

     <span><b class="identity">Grok</b>
     <small>周剩余 <strong :style="{color:health(weekly&&!weekly.old?weekly.left:null,dark)}"><svg v-if="weekly" width="12" height="12" style="display:inline;vertical-align:-1px;margin-right:3px" viewBox="0 0 24 24" fill="none" stroke-width="4"><circle cx="12" cy="12" r="9" stroke="var(--track)"/><circle cx="12" cy="12" r="9" stroke="currentColor" transform="rotate(-90 12 12)" pathLength="100" :stroke-dasharray="weekly.left+' 100'"/></svg>{{weekly?weekly.left+'%':'未知'}}</strong></small><small v-if="weekly">{{observed(weekly.ms)}} {{weekly.old?'已陈旧':'同步'}}</small></span>
   </button>
 </div>
 <div v-if="data.quotas.pi_gemini" class="extra"><button @click="detail('pi')">Pi 月度池 · 查看详情 ›</button></div>
 </section>
 <section class="card usage">
  <div class="line"><button class="sectionTitle" @click="open('用量明细')">{{cut===today?'今日用量':today}} <span>›</span></button><button class="toggle" :aria-pressed="include" @click="emit('toggle')">{{include?'含缓存读取':'不含缓存读取'}}<i></i></button></div>
  <div class="line numbers"><button @click="open('用量明细')"><strong>{{fmt(stats.total).split(' ')[0]}}</strong><span>{{fmt(stats.total).split(' ')[1]}} Token</span></button><button class="price" @click="open('用量明细')">{{stats.unknown?'部分估价':'公开价估算'}} · 非实付<b>{{cost}}</b></button></div>
  <div class="metrics"><span>{{number(stats.count)}} 次调用</span><span>命中 {{stats.hit}}</span><span>缓存读 {{fmt(stats.tokens[4])}}</span></div>
  <div v-if="stats.total" class="stack"><i v-for="[key,n] of stats.platforms" :key="key" :style="{flex:n,background:color(key)}"></i></div>
  <div class="legend"><button v-for="[k,n] of stats.platforms.slice(0,2)" :key="k" @click="detail(k as PlatformKey)"><i :style="{background:color(k)}"></i>{{names(k)}} {{(100*n/stats.total).toFixed(1)}}%</button><button @click="open('全部平台')">{{stats.platforms.length>2?'+'+(stats.platforms.length-2):'全部平台'}} ›</button></div>
 </section>
 <section class="trend">
 <div class="line"><div class="sectionTitle">用量趋势 <small>截至昨日</small></div><div class="seg"><button v-for="n in ([7,30] as const)" :key="n" @click="period=n;picked=''" :aria-pressed="period===n">{{n}} 天</button></div></div>
 <div v-if="hist" class="card plot">
 <div class="line"><button class="selection" @click="detail('all','day',selected.day)">{{selected.day.slice(5).replace('-','/')}}　<b>{{selected.measured?fmt(selected.total)+' Token':'无记录'}}</b> ›</button><small>{{include?'含缓存读取':'不含缓存读取'}}</small></div>
 <div class="bars" :class="{dense:period===30}">
 <button v-for="(d,i) of prev" :key="d.day" :aria-label="d.day+' '+(d.measured?number(d.total):'无记录')" :aria-pressed="selected.day===d.day" @click="picked=d.day">
 <span><i v-for="k of chartKeys" :key="k" :style="{height:((d.platforms.find(a=>a[0]===k)?.[1]??0)/max*100)+'%',background:color(k)}"></i></span>
 <small v-if="period===7||i%6===0||i===29">{{period===7?d.day.slice(-2):d.day.slice(5).replace('-','/')}}</small>
 </button></div>
 <div class="legend"><button v-for="k of chartKeys.slice(0,3)" :key="k" @click="detail(k as PlatformKey,'day',selected.day)"><i :style="{background:color(k)}"></i>{{names(k)}}</button><button v-if="chartKeys.length>3" @click="detail('all','day',selected.day)">+{{chartKeys.length-3}} ›</button></div>
 </div><button v-else class="fallback" @click="retry++">{{failure?'趋势未同步 · 点击重试':'正在读取历史用量…'}}</button>
 </section>
 <button class="line history" @click="detail('all','all')">历史用量 <span>{{hist?'累计 '+fmt(all)+' · 含缓存读取':'查看全部'}} ›</span></button>
 <div class="line"><div class="sectionTitle">{{cut===today?"今日模型":today+" 模型"}}</div><button @click="detail()">详细统计 ›</button></div>
 <div class="card models"><button v-for="[model,n] of modelList.slice(0,5)" :key="model" class="line" @click="emit('detail','all','today',undefined,model)"><span>{{model}}</span><b>{{fmt(n)}}</b></button><small v-if="!modelList.length">当前没有调用记录</small></div>
</div>

<div v-if="sheet" :class="page?'inlinePage':'scrim'" @click.self="!page&&(sheet='')">
 <section class="popup" :role="page?'region':'dialog'" :aria-modal="page?undefined:true" :aria-label="sheet" ref="activeSheet">
 <div class="line pin"><b>{{sheet}}</b><button v-if="!page" aria-label="关闭" @click="sheet=''">×</button></div>
 <template v-if="sheet==='全部平台'">
 <button class="entry" @click="detail()">今日 · {{allKeys.length}} 个平台 <span>用量统计 ›</span></button>
 <button v-for="k of allKeys" :key="k" class="entry" @click="detail(k)"><span class="identity">{{names(k)}}</span><span>{{platformTotals.has(k)?fmt(platformTotals.get(k)!)+' Token': k==='grok'&&!data.grok?'暂无账单读数':'今日无记录'}} ›</span></button>
 </template>
 <template v-else-if="sheet==='用量明细'">
 <div class="note">北京时间 · {{today}} · {{stats.count}} 次调用</div>
 <div v-for="(label,i) of ['新增输入','普通输出','推理','缓存写入','缓存读取']" :key="label" class="entry">{{label}}<b>{{number(stats.tokens[i])}}</b></div>
 <div class="entry">不含缓存读取<b>{{number(sum(stats.tokens,false))}}</b></div>
 <div class="entry">含缓存读取<b>{{number(sum(stats.tokens))}}</b></div>
 <div class="note">当前{{include?'包含':'排除'}}缓存读取，按所选类型的模型公开价估算，非实际扣费。缓存命中率按缓存读取占全部提示 Token 的比例计算。{{stats.unknown?stats.unknown+' 条缺少报价或地域。':''}}{{stats.estimated?stats.estimated+' 条含估算或导入。':''}}</div>
 <button class="entry" @click="detail()">按模型、平台、会话或日期筛选 <span>›</span></button>
 </template>
 <template v-else-if="sheet==='额度详情'">
 <div class="note">北京时间 · {{short?'5 小时窗口':'周额度'}} · {{error?'同步失败，以下为上次读数':'按供应商独立读数显示'}}</div>
 <div v-for="(p,i) of pools" :key="p.name">
 <div class="entry">{{i?'AGY ':''}}{{p.name}}<b>{{p.q?p.pct+'% 剩余':'未知'}}</b></div>
 <div v-if="p.q" class="note">{{p.q.reset_at_ms?date(p.q.reset_at_ms)+' 重置':'重置时间未知'}} · {{observed(p.q.observed_at_ms)}} {{p.old?'读数陈旧':'采集'}}<br v-if="p.q.guidance">{{p.q.guidance}}</div>
 </div>
 <button class="entry" @click="detail('deepseek')">DeepSeek · API 余额 <b>{{balance?.amount??'未知'}} ›</b></button>
 <div v-if="balance" class="note">{{observed(balance.ms)}} {{balance.old?'读数陈旧':'采集'}}</div>
 <button class="entry" @click="detail('grok')">Grok · 独立周池 <b>{{weekly?weekly.left+'% 剩余':'未知'}} ›</b></button>
 <div v-if="weekly" class="note">{{date(weekly.end)}} 重置 · {{observed(weekly.ms)}} {{weekly.old?'读数陈旧':'采集'}}</div>
 <button class="entry" @click="open('全部平台')">Pi 及其他平台 <span>›</span></button>
 </template>
 <template v-else>
 <button v-if="data.is_admin" class="entry" @click="act('calibrate')">手动校准记录 <span>与官方读数分开 ›</span></button>
 <button v-for="[k,label] of menus" :key="k" class="entry" @click="act(k)">{{label}}<span>{{k==='theme'?(dark?'深色':'浅色'):k==='unit'?(unit==='cn'?'万 / 亿':'K / M / B'):''}} ›</span></button>
 </template>
 </section>
</div>
</div>
</template>
<style scoped src="./mobileHome.css"></style>