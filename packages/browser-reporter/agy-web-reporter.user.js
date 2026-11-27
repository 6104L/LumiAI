// ==UserScript==
// @name         LumiAI · 五合一 AI 网页端自动上报器 (AI Studio / Gemini / Claude / ChatGPT / DeepSeek)
// @namespace    https://github.com/lumiai-monitor/lumiai
// @version      2.2.0
// @description  隐私优先：自动统计 AI Studio、Gemini、Claude、ChatGPT、DeepSeek 网页端用量并增量上报至 LumiAI（绝不上传任何对话正文）
// @match        https://aistudio.google.com/*
// @match        https://gemini.google.com/*
// @match        https://claude.ai/*
// @match        https://chatgpt.com/*
// @match        https://chat.deepseek.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      *
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  const DEFAULT_SERVER = 'http://127.0.0.1:3845';
  const host = location.hostname;
  const PLATFORM = host.includes('aistudio.google.com')
    ? 'ai_studio'
    : host.includes('gemini.google.com')
      ? 'gemini'
      : host.includes('claude.ai')
        ? 'claude'
        : host.includes('chatgpt.com')
          ? 'chatgpt'
          : 'deepseek';
  const PROVIDER =
    PLATFORM === 'claude'
      ? 'claude'
      : PLATFORM === 'chatgpt'
        ? 'openai'
        : PLATFORM === 'deepseek'
          ? 'deepseek'
          : 'gemini';

  const getCfg = () => ({
    serverUrl: (GM_getValue('agy_server_url', DEFAULT_SERVER) || DEFAULT_SERVER).replace(/\/$/, ''),
    deviceToken: GM_getValue('agy_device_token', ''),
  });

  let reportedToday = 0;
  let badgeEl = null;

  function updateBadge(text, ok = true) {
    if (!badgeEl) return;
    badgeEl.textContent = text;
    badgeEl.style.borderColor = ok ? 'rgba(158,198,123,0.5)' : 'rgba(232,121,121,0.5)';
  }

  function localDateStr(ms = Date.now()) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function estimateTokens(text) {
    if (!text) return 0;
    const cjk = (text.match(/[\u4e00-\u9fff\u3040-\u30ff]/g) || []).length;
    const other = Math.max(0, text.length - cjk);
    return Math.max(1, Math.round(cjk * 1.45 + other * 0.28));
  }

  function reportUsage({ modelId, modelDisplay, inputTokens, cacheReadTokens = 0, outputTokens, thinkingTokens = 0, eventKey }) {
    const cfg = getCfg();
    if (!cfg.deviceToken) {
      updateBadge('AGY 未填 Token', false);
      return;
    }
    if (inputTokens + cacheReadTokens + outputTokens <= 0) return;

    const now = Date.now();
    const payload = {
      agent_version: 'browser-2.0.0',
      events: [
        {
          event_key: eventKey || `web_${PLATFORM}_${now}_${Math.random().toString(36).slice(2, 8)}`,
          occurred_at_ms: now,
          local_date: localDateStr(now),
          platform: PLATFORM,
          model_id: modelId,
          model_display: modelDisplay || modelId,
          provider: PROVIDER,
          input_tokens: Math.max(0, Math.round(inputTokens)),
          cache_read_tokens: Math.max(0, Math.round(cacheReadTokens)),
          output_tokens: Math.max(0, Math.round(outputTokens)),
          thinking_tokens: Math.max(0, Math.round(thinkingTokens)),
          source: 'browser_script',
        },
      ],
    };

    GM_xmlhttpRequest({
      method: 'POST',
      url: `${cfg.serverUrl}/api/ingest`,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.deviceToken}`,
      },
      data: JSON.stringify(payload),
      onload(res) {
        if (res.status >= 200 && res.status < 300) {
          reportedToday++;
          updateBadge(`AGY ✓ ${reportedToday}`, true);
        } else {
          updateBadge(`AGY 错 ${res.status}`, false);
        }
      },
      onerror() {
        updateBadge('AGY 网络错', false);
      },
    });
  }

  // =========================================================================
  // 1. Google AI Studio：拦截精确 usageMetadata
  // =========================================================================
  if (PLATFORM === 'ai_studio') {
    const origFetch = window.fetch;
    window.fetch = async function (...args) {
      const resp = await origFetch.apply(this, args);
      try {
        const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
        if (/generateContent|streamGenerateContent|GenerateContent/i.test(url)) {
          const clone = resp.clone();
          const urlModel = url.match(/models\/([a-zA-Z0-9._-]+)/)?.[1] || '';
          clone
            .text()
            .then((txt) => {
              const promptMatches = [...txt.matchAll(/"promptTokenCount"\s*:\s*(\d+)/g)];
              const candMatches = [...txt.matchAll(/"candidatesTokenCount"\s*:\s*(\d+)/g)];
              const cacheMatches = [...txt.matchAll(/"cachedContentTokenCount"\s*:\s*(\d+)/g)];
              const thinkMatches = [...txt.matchAll(/"thoughtsTokenCount"\s*:\s*(\d+)/g)];
              const modelInBody = txt.match(/"modelVersion"\s*:\s*"([^"]+)"/)?.[1] || urlModel || 'gemini-3-1-pro';
              if (promptMatches.length || candMatches.length) {
                const promptTotal = Number(promptMatches.at(-1)?.[1] || 0);
                const cacheRead = Number(cacheMatches.at(-1)?.[1] || 0);
                const candTokens = Number(candMatches.at(-1)?.[1] || 0);
                const thinkTokens = Number(thinkMatches.at(-1)?.[1] || 0);
                reportUsage({
                  modelId: modelInBody,
                  modelDisplay: modelInBody,
                  inputTokens: Math.max(0, promptTotal - cacheRead),
                  cacheReadTokens: cacheRead,
                  outputTokens: candTokens + thinkTokens,
                  thinkingTokens: thinkTokens,
                });
              }
            })
            .catch(() => {});
        }
      } catch {}
      return resp;
    };
  }

  // =========================================================================
  // 2. Gemini / ChatGPT / DeepSeek 网页端：监听每轮回复完成自动估算上报
  // =========================================================================
  if (PLATFORM !== 'ai_studio') {
    const SELECTORS = {
      gemini: {
        resp: 'model-response, .model-response-text, [data-response-id]',
        query: 'user-query, .user-query-container',
        detectModel() {
          const txt = (document.querySelector('[data-test-id="bard-mode-menu-button"], button[aria-label*="model" i]')?.textContent || '').toLowerCase();
          if (txt.includes('3.1')) return { id: 'gemini-3-1-pro', name: 'Gemini 3.1 Pro' };
          if (txt.includes('flash')) return { id: 'gemini-3-flash', name: 'Gemini 3 Flash' };
          if (txt.includes('2.5')) return { id: 'gemini-2-5-pro', name: 'Gemini 2.5 Pro' };
          return { id: 'gemini-3-pro', name: 'Gemini 3 Pro' };
        },
      },
      claude: {
        resp: '[data-is-streaming], .font-claude-message, [data-testid="chat-message-content"]',
        query: '[data-testid="user-message"], .font-user-message',
        detectModel() {
          const txt = (document.querySelector('[data-testid="model-selector-dropdown"], button[aria-label*="model" i]')?.textContent || '').toLowerCase();
          if (txt.includes('opus')) return { id: 'claude-opus-4-6', name: 'Claude Opus 4.6' };
          if (txt.includes('haiku')) return { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5' };
          return { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6' };
        },
      },
      chatgpt: {
        resp: '[data-message-author-role="assistant"]',
        query: '[data-message-author-role="user"]',
        detectModel() {
          const txt = (document.querySelector('[data-testid="model-switcher-dropdown-button"], header button')?.textContent || '').toLowerCase();
          if (txt.includes('o4-mini')) return { id: 'o4-mini', name: 'OpenAI o4-mini' };
          if (txt.includes('o3')) return { id: 'o3', name: 'OpenAI o3' };
          if (txt.includes('4o')) return { id: 'gpt-4o', name: 'GPT-4o' };
          return { id: 'gpt-5', name: 'GPT-5' };
        },
      },
      deepseek: {
        resp: '.ds-markdown, [class*="assistant"], [data-role="assistant"]',
        query: '[class*="user-message"], [data-role="user"]',
        detectModel() {
          const r1Active = Array.from(document.querySelectorAll('button')).some(
            (b) => /深度思考|DeepThink|R1/i.test(b.textContent || '') && (b.getAttribute('aria-pressed') === 'true' || /active|selected|checked/i.test(b.className))
          );
          return r1Active ? { id: 'deepseek-r1', name: 'DeepSeek R1' } : { id: 'deepseek-v3', name: 'DeepSeek V3' };
        },
      },
    };

    const spec = SELECTORS[PLATFORM];
    let lastTurnCount = 0;
    let settleTimer = null;

    function checkNewTurn() {
      const responses = document.querySelectorAll(spec.resp);
      if (responses.length <= lastTurnCount) return;
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        const curResponses = document.querySelectorAll(spec.resp);
        if (curResponses.length <= lastTurnCount) return;
        const queries = document.querySelectorAll(spec.query);
        const lastRespText = curResponses[curResponses.length - 1]?.textContent?.trim() || '';
        const lastQueryText = queries[queries.length - 1]?.textContent?.trim() || '';
        lastTurnCount = curResponses.length;
        if (!lastRespText) return;
        const m = spec.detectModel();
        reportUsage({
          modelId: m.id,
          modelDisplay: m.name,
          inputTokens: estimateTokens(lastQueryText),
          outputTokens: estimateTokens(lastRespText),
        });
      }, 2800);
    }

    window.addEventListener('DOMContentLoaded', () => {
      setTimeout(() => {
        lastTurnCount = document.querySelectorAll(spec.resp).length;
        const obs = new MutationObserver(checkNewTurn);
        obs.observe(document.body, { childList: true, subtree: true });
      }, 2200);
    });
  }

  // =========================================================================
  // 3. 右下角极简悬浮胶囊
  // =========================================================================
  window.addEventListener('DOMContentLoaded', () => {
    badgeEl = document.createElement('button');
    badgeEl.type = 'button';
    badgeEl.textContent = getCfg().deviceToken ? `AGY(${PLATFORM}) 就绪` : 'AGY 点此配置';
    Object.assign(badgeEl.style, {
      position: 'fixed',
      right: '14px',
      bottom: '14px',
      zIndex: '99999',
      padding: '5px 10px',
      borderRadius: '999px',
      background: 'rgba(30, 36, 40, 0.85)',
      backdropFilter: 'blur(10px)',
      color: '#e6edf3',
      border: '1px solid rgba(255,255,255,0.16)',
      fontSize: '11px',
      fontFamily: 'system-ui, sans-serif',
      cursor: 'pointer',
      opacity: '0.78',
      boxShadow: '0 4px 12px rgba(0,0,0,0.35)',
    });
    badgeEl.addEventListener('mouseenter', () => (badgeEl.style.opacity = '1'));
    badgeEl.addEventListener('mouseleave', () => (badgeEl.style.opacity = '0.78'));
    badgeEl.addEventListener('click', () => {
      const cfg = getCfg();
      const url = prompt('LumiAI 服务地址（如 http://127.0.0.1:3845 或你的域名）：', cfg.serverUrl);
      if (url === null) return;
      const tok = prompt('请输入 Device Token（在 LumiAI 共享组面板生成）：', cfg.deviceToken);
      if (tok === null) return;
      GM_setValue('agy_server_url', url.trim());
      GM_setValue('agy_device_token', tok.trim());
      updateBadge(tok.trim() ? `LumiAI(${PLATFORM}) 已保存` : 'LumiAI 未填 Token', Boolean(tok.trim()));
    });
    document.body.appendChild(badgeEl);
  });
})();
