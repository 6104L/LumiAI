import {DatabaseSync} from 'node:sqlite';
export function openUsageMirror(path) {
 const db=new DatabaseSync(path,{readOnly:true})
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='grok_state'").get()){db.close();return undefined}
 const minute=60000,clock=Date.now
 const state=()=>db.prepare("SELECT success,attempt,error FROM grok_state WHERE singleton=1").get()
  let memo;
  function report() {
    const { success, attempt, error } = state(),
      now = clock();
    const stale = !!error || !success || now - success > 30 * minute;
    if (
      memo &&
      memo.attempt === attempt &&
      memo.success === success &&
      memo.stale === Boolean(stale || memo.weeks[0]?.closed) &&
      (!memo.weeks.length || memo.weeks[0].closed === now >= memo.weeks[0].end)
    )
      return memo;
    const weeks = db
      .prepare(
        `SELECT * FROM grok_sample WHERE at IN (SELECT max(at) FROM grok_sample GROUP BY start)
        ORDER BY start DESC`,
      )
      .all()
      .map((w) => {
        const totals = db
          .prepare(
            `SELECT count(*) events, count(total) measured,coalesce(sum(total),0) total,
        coalesce(sum(input),0) input,coalesce(sum(cached),0) cached,coalesce(sum(write),0) cacheWrite,
        coalesce(sum(output),0) output, count(CASE WHEN total>0 AND input IS NULL THEN 1 END) missing,
        count(usd) priced,sum(CAST(usd AS REAL)) usd FROM grok_event WHERE ms>=? AND ms<?`,
          )
          .get(w.start, w.end);
        const first = db
          .prepare(
            "SELECT at,used FROM grok_sample WHERE start=? ORDER BY at LIMIT 1",
          )
          .get(w.start);
        return {
          ...w,
          ...totals,
          firstAt: first.at,
          firstUsed: first.used,
          closed: now >= w.end,
        };
      });
    const history = db
      .prepare(
        "SELECT count(*) events,coalesce(sum(total),0) total FROM grok_event",
      )
      .get();
    memo = {
      history: {...history},
      success,
      attempt,
      error,
      stale: Boolean(stale || weeks[0]?.closed),
      weeks,
    };
    return memo;
  }
  function events(start, page) {
    if (!Number.isSafeInteger(page) || page < 0 || page > 1000000) return [];
    if (start === 0)
      return db
        .prepare(
          "SELECT ms,product,model,kind,usd,total,input,cached,write,output FROM grok_event ORDER BY ms DESC,id LIMIT 25 OFFSET ?",
        )
        .all(page * 25);
    const w = db
      .prepare(
        "SELECT end FROM grok_sample WHERE start=? ORDER BY at DESC LIMIT 1",
      )
      .get(start);
    if (!w) return [];
    return db
      .prepare(
        `SELECT ms,product,model,kind,usd,total,input,cached,write,output FROM grok_event
      WHERE ms>=? AND ms<? ORDER BY ms DESC,id LIMIT 25 OFFSET ?`,
      )
      .all(start, w.end, page * 25);
  }
  return { report, events, close: () => db.close() };
}
