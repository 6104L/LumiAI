export type GrokWeek = {
  start: number;
  end: number;
  at: number;
  used: number;
  firstAt: number;
  firstUsed: number;
  bot: number | null;
  chat: number | null;
  imagine: number | null;
  total: number;
  input: number;
  cached: number;
  cacheWrite: number;
  output: number;
  events: number;
  measured: number;
  missing: number;
  priced: number;
  usd: number | null;
  closed: boolean;
};
export type GrokReport = {
  history: { events: number; total: number };
  success: number | null;
  attempt: number | null;
  error: string | null;
  stale: boolean;
  weeks: GrokWeek[];
};

type EventRow = {
  ms: number;
  product: string;
  model: string | null;
  usd: string | null;
  kind: string | null;
  total: number | null;
  input: number | null;
  cached: number | null;
  write: number | null;
  output: number | null;
};
const time = (v: number | null) =>
  v
    ? new Date(v + 28800000).toISOString().slice(0, 19).replace("T", " ")
    : "尚未同步";
const num = (v: number | null) =>
  v == null ? "未知" : v.toLocaleString("zh-CN");
const pct = (v: number | null) => (v == null ? "未知" : num(v) + "%");
const css = `
:host{display:block;min-width:0}
section{font:13px/1.55 system-ui,sans-serif;font-variant-numeric:tabular-nums;color:inherit;padding:15px 16px;border-radius:20px;background:color-mix(in srgb,currentColor 4%,transparent);border:1px solid color-mix(in srgb,currentColor 12%,transparent);box-shadow:inset 0 1px #ffffff18;overflow-wrap:anywhere}
header,nav,.pair{display:flex;align-items:baseline;justify-content:space-between;gap:4px 10px;flex-wrap:wrap}
strong{font-size:15px}b{font-size:21px;letter-spacing:-.5px}small{display:block;font-size:12px;opacity:.76}
.track{height:5px;border-radius:5px;background:color-mix(in srgb,currentColor 11%,transparent);overflow:hidden;margin:7px 0 9px}
.fill{height:100%;background:currentColor;border-radius:5px}
.group{margin:12px 0 7px;display:grid;grid-template-columns:repeat(auto-fit,minmax(124px,1fr));gap:7px}
.group strong{display:block}details,article{border-top:1px solid color-mix(in srgb,currentColor 11%,transparent);margin-top:10px;padding-top:8px}
summary,button{cursor:pointer;font:inherit;font-weight:550;min-height:40px;line-height:40px}
button{color:inherit;padding:0 14px;background:color-mix(in srgb,currentColor 7%,transparent);border:0;border-radius:20px}
button:active{transform:scale(.97)}button:disabled{opacity:.38;cursor:default}
.warn{font-weight:650;margin:4px 0}.list{max-height:320px;overflow:auto;overscroll-behavior:contain}
`;
export function renderGrok(
  host: HTMLElement,
  report: GrokReport,
  offline: boolean,
  base: string,
  headers: () => Record<string, string>,
) {
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  const open = new Map(
    Array.from(root.querySelectorAll("details[open]")).map((d) => [
      d.id,
      Number(d.getAttribute("data-page") || 0),
    ]),
  );
  root.replaceChildren();
  const controller = new AbortController();
  function el<K extends keyof HTMLElementTagNameMap>(
    parent: Node,
    tag: K,
    text = "",
    cls = "",
  ) {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    parent.appendChild(node);
    return node;
  }
  el(root, "style", css);
  const main = el(root, "section");
  main.setAttribute("aria-label", "Grok Premium");
  const head = el(main, "header");
  el(head, "strong", "Grok Premium");
  const [week, ...past] = report.weeks;
  if (week)
    el(head, "b", (week.closed ? "上期采样 " : "已用 ") + pct(week.used));
  if (offline || report.error || report.stale)
    el(
      main,
      "div",
      offline
        ? "连接中断 · 保留上次数据"
        : report.error
          ? "同步失败 · 等待重试"
          : report.success
            ? "数据已过期"
            : "等待首次同步",
      "warn",
    );
  function show(w: GrokWeek, box: HTMLElement) {
    const track = el(box, "div", "", "track");
    el(track, "div", "", "fill").style.width = pct(w.used);
    el(
      box,
      "div",
      "Bot " +
        pct(w.bot) +
        "　Chat " +
        pct(w.chat) +
        "　Imagine " +
        pct(w.imagine),
    );
    el(
      box,
      "small",
      (w.closed ? "结束 " : "重置 ") + time(w.end) + " 北京时间",
    );
    const g = el(box, "div", "", "group");
    for (const [key, n] of [
      ["总 Token", w.total],
      ["未缓存输入", w.input],
      ["缓存输入", w.cached],
      ["输出", w.output],
      ...(w.cacheWrite ? [["缓存写入", w.cacheWrite]] : []),
    ] as [string, number][]) {
      const metric = el(g, "div");
      el(metric, "small", key);
      el(metric, "strong", num(n));
    }
    if (w.measured < w.events || w.missing)
      el(box, "small", "部分事件缺少计量，仅统计已知值");
    el(box, "small", "周期开始 " + time(w.start));
    el(
      box,
      "small",
      (w.at === w.firstAt ? "首次采样 " : "已观测 ") +
        pct(w.firstUsed) +
        (w.at === w.firstAt ? "" : " → " + pct(w.used)) +
        " · " +
        time(w.firstAt).slice(5, 16) +
        (w.at === w.firstAt ? "" : " 起"),
    );
    if (w.closed) el(box, "small", "末次采样 " + time(w.at) + " · 非结算值");
    el(
      box,
      "small",
      "Token 上限未知 · " +
        (w.priced === w.events && w.usd !== null
          ? "合约金额 $" + Number(w.usd.toFixed(10))
          : "费用未知") +
        " · 额度单价未知",
    );
    eventList(box, w, w.closed ? "本期事件" : "本周事件");
  }
  function eventList(
    box: HTMLElement,
    w: { start: number; events: number },
    name: string,
  ) {
    const d = el(box, "details");
    d.id = "events-" + w.start;
    el(d, "summary", name + " · " + num(w.events));
    const list = el(d, "div", "", "list");
    const nav = el(d, "nav");
    const prev = el(nav, "button", "上一页"),
      label = el(nav, "span"),
      next = el(nav, "button", "下一页");
    prev.type = next.type = "button";
    let page = open.get(d.id) ?? 0;
    let request = 0;
    async function load(n: number) {
      const id = ++request;
      prev.disabled = next.disabled = true;
      list.textContent = "读取中…";
      try {
        const res = await fetch(
          base + "/api/grok/events?start=" + w.start + "&page=" + n,
          {
            headers: headers(),
            redirect: "error",
            cache: "no-store",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(12000),
            ]),
          },
        );
        if (!res.ok) throw Error();
        const rows: EventRow[] = await res.json();
        if (id !== request) return;
        list.replaceChildren();
        for (const row of rows) {
          const a = el(list, "article");
          el(a, "small", time(row.ms) + " · " + row.product);
          el(
            a,
            "div",
            (row.model ?? "模型未知") + " · " + num(row.total) + " Token",
          );
          el(
            a,
            "small",
            "未缓存 " +
              num(row.input) +
              " / 缓存 " +
              num(row.cached) +
              " / 输出 " +
              num(row.output) +
              (row.write ? " / 写入 " + num(row.write) : ""),
          );
          el(
            a,
            "small",
            (row.kind === "included"
              ? "订阅内"
              : row.kind === "credits"
                ? "积分"
                : (row.kind ?? "类型未知")) +
              " · " +
              (row.usd === null ? "费用未知" : "$" + Number(row.usd)),
          );
        }
        if (!rows.length) list.textContent = "暂无事件";
        list.scrollTop = 0;
        page = n;
        d.dataset.page = String(n);
      } catch {
        if (id === request) list.textContent = "读取失败，请收起后重试";
      }
      if (id === request) {
        label.textContent =
          page + 1 + " / " + Math.max(1, Math.ceil(w.events / 25));
        prev.disabled = page === 0;
        next.disabled = (page + 1) * 25 >= w.events;
      }
    }
    d.ontoggle = () => {
      if (d.open) void load(page);
    };
    prev.onclick = () => void load(page - 1);
    next.onclick = () => void load(page + 1);
    d.open = open.has(d.id);
  }
  if (week) show(week, main);
  for (const w of past) {
    const details = el(main, "details");
    details.id = "week-" + w.start;
    el(
      details,
      "summary",
      time(w.start).slice(0, 10) +
        " · " +
        num(w.total) +
        " Token · " +
        pct(w.used),
    );
    show(w, details);
    details.open = open.has(details.id);
  }
  if (report.history?.events > 0)
    eventList(
      main,
      { start: 0, events: report.history.events },
      "全部历史 · " + num(report.history.total) + " Token",
    );
  el(main, "small", "同步 " + time(report.success) + " · 北京时间");
  return () => controller.abort();
}
