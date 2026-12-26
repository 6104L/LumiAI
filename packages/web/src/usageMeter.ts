export interface Bucket {
 day:string; platform:string; model:string; session:string; tokens:number[]; usd:number[]; cny:number[];
 count:number; unknown:number; estimated:number; partial:number; tiered:number; children:number;
}
export type Meter={version:number;groups:Bucket[];excluded:number;prices:string};
type Axis='model'|'platform'|'session'|'day';
type State={axis:Axis;filter:Partial<Record<Axis,string>>;kinds:number[];limit:number};
const saved=new WeakMap<HTMLElement,State>();
const kinds=['新增输入','普通输出','推理','缓存写入','缓存读取'];
const axes:Record<Axis,string>={model:'模型',platform:'平台',session:'会话',day:'日期'};
const names:Record<string,string>={antigravity:'Antigravity',gemini:'Gemini Web',codex:'Codex',grok:'Grok',deepseek:'DeepSeek',pi:'Pi',claude_code:'Claude Code'};
const format=(n:number)=>n.toLocaleString('en-US');
const english=(n:number)=>n>=1e9?(n/1e9).toFixed(2)+'B':n>=1e6?(n/1e6).toFixed(2)+'M':n>=1e4?(n/1e3).toFixed(1)+'K':format(n);
const money=(n:number,s:string)=>n===0?s+'0':n<0.01?'<'+s+'0.01':s+n.toLocaleString('en-US',{maximumFractionDigits:2,minimumFractionDigits:2});
const label=(axis:Axis,key:string)=>axis==='session'?(key?'会话 '+key.slice(0,10):'无会话标识'):axis==='platform'?names[key]??key:key;
const styles=`
:host{display:block;container-type:inline-size;min-width:0;color:inherit}
section{--line:color-mix(in srgb,currentColor 11%,transparent);--tint:color-mix(in srgb,currentColor 5%,transparent);padding:15px 16px;border:1px solid var(--line);border-radius:20px;background:var(--tint);box-shadow:inset 0 1px #fff1;font:13px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums}
*{box-sizing:border-box;min-width:0}header,nav,.rail,.filters,.row,.meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
header,.row,.meta{justify-content:space-between}strong{font-size:15px}small{font-size:12px;opacity:.74;display:block;overflow-wrap:anywhere}
button{color:inherit;background:transparent;font:inherit;cursor:pointer;border:0;min-height:34px;border-radius:11px;padding:5px 10px;transition:background .14s;overflow-wrap:anywhere}
button:hover,button:focus-visible{background:var(--line)}button:active{transform:scale(.98)}
button[aria-pressed=true]{background:color-mix(in srgb,currentColor 12%,transparent);box-shadow:inset 0 0 0 1px var(--line);font-weight:630}
header button,.filters button{background:var(--tint);font-size:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(134px,100%),1fr));gap:12px 8px;margin:15px 0}
.grid b{font-size:clamp(17px,3.6vw,21px);letter-spacing:-.45px;font-weight:640;display:block;overflow-wrap:anywhere}
.rail{padding:8px 0;border-block:1px solid var(--line);gap:4px}
.rail button{flex:1 0 90px;padding:5px 6px;text-align:left;font-size:12px}
.rail b{display:block;font-size:14px}
nav{margin:9px 0 5px;gap:2px}nav button{flex:auto;padding:6px}
.rows{max-height:284px;overflow:auto;overscroll-behavior:contain}
.row{width:100%;padding:7px 3px;text-align:left;row-gap:5px}
.row span{flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.row i{height:4px;flex-basis:100%;background:var(--line);border-radius:4px}
.row i b{display:block;height:100%;background:currentColor;opacity:.72;border-radius:4px}
.meta{margin-top:10px}.filters button{max-width:100%}details{border-top:1px solid var(--line);margin-top:10px}summary{cursor:pointer;padding:9px 0 3px;font-size:12px}
@container(max-width:340px){.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.grid b{font-size:16px}}
`;
const phone=":host(.phoneMeter) section{background:var(--sheet);box-shadow:none;border:0;padding:14px}\n:host(.phoneMeter) .grid{display:grid;grid-template-columns:1.2fr 1fr;gap:8px;margin:9px 0 5px}\n:host(.phoneMeter) .grid div:first-child{grid-row:1/2}\n:host(.phoneMeter) .grid div:last-child{grid-row:1/2;grid-column:2}\n:host(.phoneMeter) .grid div:nth-child(2),:host(.phoneMeter) .grid div:nth-child(3){display:flex;align-items:baseline;gap:6px}\n:host(.phoneMeter) .grid b{font-size:clamp(17px,5.7cqw,22px)}\n:host(.phoneMeter) .grid div:nth-child(2) b,:host(.phoneMeter) .grid div:nth-child(3) b{font-size:13px}\n:host(.phoneMeter) .rail{display:grid;grid-template-columns:1fr 1fr;gap:2px 14px;margin-top:10px}\n:host(.phoneMeter) .rail button{display:flex;align-items:center;justify-content:space-between;padding:0 2px;border-radius:0;min-height:31px;color:var(--text-sub);font-size:11.5px}\n:host(.phoneMeter) .rail button[aria-pressed=true]{background:none;box-shadow:none;color:inherit;font-weight:500}\n:host(.phoneMeter) .rail button[aria-pressed=false]{opacity:.65;text-decoration:line-through}\n:host(.phoneMeter) .rail b{font-size:12px}\n:host(.phoneMeter) .rail button:last-child{grid-column:1/-1;color:var(--good)}\n:host(.phoneMeter) .row i b{background:var(--good);opacity:1}\n:host(.phoneMeter) nav button[aria-pressed=true],:host(.phoneMeter) header button{background:var(--soft);box-shadow:none}\n:host(.phoneMeter) header button{color:var(--good);font-size:12px;border-radius:20px}\n:host(.phoneMeter) .row{font-size:12px}\n@container(max-width:310px){:host(.phoneMeter) .rail{grid-template-columns:1fr}:host(.phoneMeter) .grid{grid-template-columns:1fr 1fr}}";
export function renderMeter(host:HTMLElement,m:Meter,region:string,requestRegion:(s:string)=>void,unit='en',include=false,model?:string,onRead?:(v:boolean)=>void){
 const compact=(n:number)=>unit==='en'?english(n):n>=1e8?(n/1e8).toFixed(2)+' 亿':n>=1e4?(n/1e4).toFixed(2)+' 万':format(n)
 const root=host.shadowRoot??host.attachShadow({mode:'open'});
 const state:State=saved.get(host)??{axis:'model',filter:model?{model}:{},kinds:include?[0,1,2,3,4]:[0,1,2,3],limit:12};
 if(onRead&&state.kinds.includes(4)!==include)state.kinds=include?[0,1,2,3,4]:[0,1,2,3]
 saved.set(host,state);
 const filter=state.filter;
 for(const key of Object.keys(filter) as Axis[])if(!m.groups.some(b=>b[key]===filter[key]))delete filter[key];
 function add<K extends keyof HTMLElementTagNameMap>(parent:Node,tag:K,text='',cls=''){
   const e=document.createElement(tag);e.textContent=text;e.className=cls;parent.appendChild(e);return e;
 }
 const button=(parent:Node,text:string,click:()=>void,pressed?:boolean)=>{
   const btn=add(parent,'button',text);btn.type='button';btn.onclick=()=>{click();draw()};
   if(pressed!==undefined)btn.setAttribute('aria-pressed',String(pressed));
   return btn;
 };
 function draw(){
   const expanded=root.querySelector('details')?.open;
   root.replaceChildren();add(root,'style',styles+phone);
   const card=add(root,'section');card.setAttribute('aria-label','调用统计');
   const header=add(card,'header');
   add(header,'strong','调用统计');
   const selected=state.kinds;
   const withRead=selected.includes(4);
   button(header,withRead?'含缓存读取':'不含缓存读取',()=>{state.kinds=withRead?[0,1,2,3]:[0,1,2,3,4];onRead?.(!withRead)},withRead);
   const filters=add(card,'div','','filters');
   for(const k of Object.keys(filter) as Axis[])button(filters,label(k,filter[k]!)+' ×',()=>{delete filter[k]});
   const rows=m.groups.filter(r=>(Object.keys(filter) as Axis[]).every(k=>r[k]===filter[k]));
   const series=new Map<string,{value:number;children:number;missing:number;usd:number;cny:number}>();
   const totals=[0,0,0,0,0];
   let count=0,usd=0,cny=0,unknown=0,est=0,partial=0,children=0,tiered=0,web=0;
   for(const b of rows){
     count+=b.count;unknown+=b.unknown;est+=b.estimated;partial+=b.partial;children+=b.children;tiered+=b.tiered;
     const key=b[state.axis];const item=series.get(key)??{value:0,children:0,missing:0,usd:0,cny:0};
     item.children+=b.children;item.missing+=b.unknown;
     for(let i=0;i<5;i++){
       totals[i]+=b.tokens[i];
       if(b.platform==='gemini')web+=b.tokens[i];
       if(selected.includes(i)){item.value+=b.tokens[i];usd+=b.usd[i];cny+=b.cny[i];item.usd+=b.usd[i];item.cny+=b.cny[i]}
     }
     series.set(key,item);
   }
   const sum=selected.reduce((s,i)=>s+totals[i],0);
   const prompts=totals[0]+totals[3]+totals[4];
   const grid=add(card,'div','','grid');
   function metric(name:string,text:string,title:string){
    const cell=add(grid,'div');add(cell,'small',name);add(cell,'b',text).title=title;
   }
   metric('所选 Token',compact(sum),format(sum));
   metric('缓存命中',prompts?(100*totals[4]/prompts).toFixed(1)+'%':'—',format(totals[4])+' / '+format(prompts));
   metric('用量记录',compact(count),format(count));
   const priced=count-unknown;
   const amount=(u:number,c:number)=>[u?money(u,'$'):'',c?money(c,'¥'):''].filter(Boolean).join(' · ');
   metric(unknown?'已定价部分估算':'公开价估算',priced?amount(usd,cny)||'0':'—','所选类型，非实付');
   add(card,'small','按所选类型估价 · 非实际扣费');
   const rail=add(card,'div','','rail');
   kinds.forEach((k,i)=>{
    const active=selected.includes(i);
    const btn=button(rail,k,()=>{state.kinds=active?selected.length===1?[0,1,2,3]:selected.filter(v=>v!==i):[...selected,i];onRead?.(state.kinds.includes(4))},active);
    add(btn,'b',compact(totals[i]));btn.title=k+' '+format(totals[i]);
   });
   const nav=add(card,'nav');
   for(const k of Object.keys(axes) as Axis[])button(nav,axes[k],()=>{state.axis=k;state.limit=12},state.axis===k);
   const sorted=[...series].sort((a,b)=>state.axis==='day'?b[0].localeCompare(a[0]):b[1].value-a[1].value);
   const max=sorted.reduce((n,r)=>Math.max(n,r[1].value),0);
   const list=add(card,'div','','rows');
   if(!sorted.length)add(list,'small','所选时段暂无记录');
   for(const [key,item] of sorted.slice(0,state.limit)){
     const btn=button(list,'',()=>{if(filter[state.axis]===key)delete filter[state.axis];else filter[state.axis]=key;state.limit=12});
     btn.className='row';const text=label(state.axis,key);
     add(btn,'span',text+(state.axis==='session'&&item.children?' · 含子代理':''));
     add(btn,'small',(amount(item.usd,item.cny)||'')+(item.missing?' 缺价':''));
     add(btn,'b',compact(item.value));btn.title=text+' · '+format(item.value)+' Token';
     add(add(btn,'i'),'b').style.width=(max?item.value/max*100:0)+'%';
   }
   if(sorted.length>state.limit)button(card,'更多记录',()=>{state.limit+=30});
   const meta=add(card,'div','','meta');
   add(meta,'small','全部类型 '+format(totals.reduce((a,b)=>a+b,0))+' Token');
   if(unknown)add(meta,'small',format(unknown)+' 条缺价格或地域');
   if(est)add(card,'small',format(est)+' 条来自可见内容计量、估算或导入');
   if(web)add(card,'small','Gemini Web 已同步 '+format(web)+' Token · 无官方额度读数');
   const d=add(card,'details');d.open=Boolean(expanded);
   add(d,'summary','估价地区与统计口径');
   const areas=add(d,'nav');
   for(const [code,name] of [['auto','按来源'],['china','中国区'],['international','国际区']])button(areas,name,()=>requestRegion(code),region===code);
   add(d,'small','按所选类型估算，非实付。价格表 '+m.prices+'，按单次完整提示长度选阶梯。地区仅影响分区报价，明确地区优先。');
   add(d,'small','命中率按缓存读取 ÷ 全部提示计算。输出与推理互斥。会话归并可识别子代理，缺少标识的历史单列。');
   add(d,'small','子代理 '+children+' 条 · 高阶价格 '+tiered+' 条 · 分项异常 '+partial+' 条 · 本时段排除余额换算和空计量 '+m.excluded+' 条');
 }
 draw();
}
