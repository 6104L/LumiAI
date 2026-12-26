import { test } from 'node:test';
import assert from 'node:assert/strict';
import { split,quote,snapshot,meter } from './meter.js';
import type { DbAdapter } from './db.js';
test('inclusive output is counted once, context includes read and write',()=>{
 assert.deepEqual(split(60,30,10,15,25),[60,20,10,15,25]);
 assert.deepEqual(split(0,3,4,0,0),[0,0,3,0,0]);
 assert.equal(quote('unpriced',[1,0,0,0,0]),null);
 assert.equal(quote('deepseek-flash',[1,0,0,0,0]),null);
 assert.equal(quote('deepseek-flash',[1,0,0,0,0],'china',Date.parse('2026-12-25T00:59:59Z'))?.currency,'cny');
 assert.equal(quote('deepseek-flash',[1,0,0,0,0],'international',Date.parse('2026-12-25T00:59:59Z'))?.currency,'usd');
 assert.equal(quote('gpt-6-3-astra',[271000,2,3,500,500])?.from,0);
 assert.equal(quote('gpt-6-3-astra',[271000,2,3,500,501])?.from,272001);
});
test('expired or inferred quota is never a fresh window',()=>{
 const row={source:'auto',remaining_pct:94,observed_at_ms:1,reset_at_ms:1000001};
 assert.equal(snapshot(row,1000000)?.stale,true);
 assert.equal(snapshot(row,1000001),null);
 assert.equal(snapshot({...row,source:'estimated'},2),null);
 assert.equal(snapshot(null,2),null);
});
test('parent totals, viewer privacy and exclusion of synthetic balance events',async()=>{
 const row={platform:'codex',model_id:'unknown',source:'codex',local_date:'2026-12-26',session_key:'child',parent_key:'root',input_tokens:20,output_tokens:5,thinking_tokens:1,cache_write_tokens:3,cache_read_tokens:10};
 const db={all:async(q:string)=>q.includes('DISTINCT')?[row]:[row,{...row,session_key:'root',parent_key:null},{...row,source:'api_balance'}]} as unknown as DbAdapter;
 const m=await meter(db,'',[]);
 assert.equal(m.groups.length,1);
 assert.equal(m.groups[0].session,'root');
 assert.equal(m.groups[0].children,1);
 assert.deepEqual(m.groups[0].tokens,[40,8,2,6,20]);
 const guest=await meter(db,'',[],undefined,false);
 assert.equal(guest.groups[0].session,'');
 assert.equal(guest.groups[0].children,0);
 assert.deepEqual(guest.groups[0].tokens,m.groups[0].tokens);
});
test('catalog aliases and Beijing peak boundaries are applied once',()=>{
 const cost=(s:string)=>quote('deepseek-v4-flash',[1000000,0,0,0,0],'china',Date.parse(s))!.byKind[0];
 const base=cost('2026-12-25T00:59:59Z');
 assert.ok(base>0);
 assert.equal(cost('2026-12-25T01:00:00Z'),2*base);
 assert.equal(cost('2026-12-25T04:00:00Z'),base);
 assert.equal(cost('2026-12-25T06:00:00Z'),2*base);
 assert.equal(cost('2026-12-25T10:00:00Z'),base);
 assert.equal(cost('2026-12-26T06:00:00Z'),base);
 assert.equal(quote('deepseek-flash',[1,0,0,0,0],'china'),null);
});

test('a balance delta never creates synthetic usage and missing totals cannot erase a balance',async(t)=>{
 const {syncDeepSeekBalance}=await import('./app.js');
 const writes:string[]=[];
 const db={first:async()=>({currency:'CNY',total_balance:20}),run:async(q:string)=>writes.push(q)} as unknown as DbAdapter;
 let total:string|undefined='10';
 t.mock.method(globalThis,'fetch',async()=>Response.json({is_available:true,balance_infos:[{currency:'CNY',total_balance:total}]}));
 const r=await syncDeepSeekBalance(db,'fixture');
 assert.equal(r.total_balance,10);
 assert.equal(writes.length,1);
 assert.match(writes[0],/INSERT INTO api_balances/);
 total=undefined;
 assert.equal((await syncDeepSeekBalance(db,'fixture')).ok,false);
 assert.equal(writes.length,1);
});
