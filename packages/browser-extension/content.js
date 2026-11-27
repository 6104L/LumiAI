(function () {
  'use strict';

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

  let reportedCount = 0;
  let badgeEl = null;

  function updateBadge(text, ok = true) {
    if (!badgeEl) return;
    badgeEl.textContent = text;
    badgeEl.style.borderColor = ok ? 'rgba(158,198,123,0.6)' : 'rgba(232,121,121,0.6)';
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

  function sendUsage({ modelId, modelDisplay, inputTokens, cacheReadTokens = 0, outputTokens, thinkingTokens = 0 }) {
    if (inputTokens + cacheReadTokens + outputTokens <= 0) return;
    const now = Date.now();
    const payload = {
      agent_version: 'edge-ext-2.0.0',
      events: [
        {
          event_key: `ext_${PLATFORM}_${now}_${Math.random().toString(36).slice(2, 8)}`,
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
          source: 'edge_ext',
        },
      ],
    };

    chrome.runtime.sendMessage({ type: 'AGY_REPORT', payload }, (res) => {
      if (res?.ok) {
        reportedCount++;
        updateBadge(`AGY ✓ ${reportedCount}`, true);
      } else {
        updateBadge(`AGY 错 ${res?.status || ''}`, false);
      }
    });
  }

  // 1. 监听 AI Studio 精确 usageMetadata
  if (PLATFORM === 'ai_studio') {
    window.addEventListener('message', (ev) => {
      if (ev.data?.source !== 'AGY_AISTUDIO_USAGE') return;
      sendUsage({
        modelId: ev.data.modelId,
        modelDisplay: ev.data.modelId,
        inputTokens: ev.data.inputTokens,
        cacheReadTokens: ev.data.cacheReadTokens,
        outputTokens: ev.data.outputTokens,
        thinkingTokens: ev.data.thinkingTokens,
      });
    });
  }

  // 2. Gemini / ChatGPT / DeepSeek 网页端监听每轮回复完成
  if (PLATFORM !== 'ai_studio') {
    const SPECS = {
      gemini: {
        resp: 'model-response, .model-response-text, [data-response-id]',
        query: 'user-query, .user-query-container',
        detectModel() {
          const txt = (
            document.querySelector('[data-test-id="bard-mode-menu-button"], button[aria-label*="model" i]')?.textContent ||
            ''
          ).toLowerCase();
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
          const txt = (
            document.querySelector('[data-testid="model-selector-dropdown"], button[aria-label*="model" i]')?.textContent || ''
          ).toLowerCase();
          if (txt.includes('opus')) return { id: 'claude-opus-4-6', name: 'Claude Opus 4.6' };
          if (txt.includes('haiku')) return { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5' };
          return { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6' };
        },
      },
      chatgpt: {
        resp: '[data-message-author-role="assistant"]',
        query: '[data-message-author-role="user"]',
        detectModel() {
          const txt = (
            document.querySelector('[data-testid="model-switcher-dropdown-button"], header button')?.textContent || ''
          ).toLowerCase();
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
            (b) =>
              /深度思考|DeepThink|R1/i.test(b.textContent || '') &&
              (b.getAttribute('aria-pressed') === 'true' || /active|selected|checked/i.test(b.className))
          );
          return r1Active ? { id: 'deepseek-r1', name: 'DeepSeek R1' } : { id: 'deepseek-v3', name: 'DeepSeek V3' };
        },
      },
    };

    const spec = SPECS[PLATFORM];
    let lastTurnCount = 0;
    let settleTimer = null;

    setTimeout(() => {
      lastTurnCount = document.querySelectorAll(spec.resp).length;
      const obs = new MutationObserver(() => {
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
          sendUsage({
            modelId: m.id,
            modelDisplay: m.name,
            inputTokens: estimateTokens(lastQueryText),
            outputTokens: estimateTokens(lastRespText),
          });
        }, 2800);
      });
      obs.observe(document.body, { childList: true, subtree: true });
    }, 2000);
  }

  // 3. 右下角极简液态玻璃状态胶囊（点击可修改服务器地址或 Token）
  badgeEl = document.createElement('button');
  badgeEl.type = 'button';
  badgeEl.textContent = `AGY(${PLATFORM}) 就绪`;
  Object.assign(badgeEl.style, {
    position: 'fixed',
    right: '14px',
    bottom: '14px',
    zIndex: '99999',
    padding: '5px 11px',
    borderRadius: '999px',
    background: 'rgba(28, 34, 42, 0.78)',
    backdropFilter: 'blur(12px)',
    color: '#edf1f5',
    border: '1px solid rgba(255,255,255,0.22)',
    fontSize: '11px',
    fontFamily: 'system-ui, sans-serif',
    cursor: 'pointer',
    opacity: '0.82',
    boxShadow: '0 4px 14px rgba(0,0,0,0.32)',
  });
  badgeEl.addEventListener('click', () => {
    chrome.storage.local.get(['serverUrl', 'deviceToken'], (cfg) => {
      const url = prompt('LumiAI 服务地址（如 http://127.0.0.1:3845 或你的域名）：', cfg.serverUrl || '');
      if (url === null) return;
      const tok = prompt('Device Token（在 LumiAI 共享组面板生成）：', cfg.deviceToken || '');
      if (tok === null) return;
      chrome.storage.local.set({ serverUrl: url.trim(), deviceToken: tok.trim() });
      updateBadge(`LumiAI(${PLATFORM}) 已保存`, true);
    });
  });
  document.body.appendChild(badgeEl);
})();
