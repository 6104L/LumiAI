// 在 AI Studio 主页面上下文拦截官方 fetch usageMetadata，通过 postMessage 仅发送纯数字给 content.js
(function () {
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
              window.postMessage(
                {
                  source: 'AGY_AISTUDIO_USAGE',
                  modelId: modelInBody,
                  inputTokens: Math.max(0, promptTotal - cacheRead),
                  cacheReadTokens: cacheRead,
                  outputTokens: candTokens + thinkTokens,
                  thinkingTokens: thinkTokens,
                },
                '*'
              );
            }
          })
          .catch(() => {});
      }
    } catch {}
    return resp;
  };
})();
