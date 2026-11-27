const DEFAULT_SERVER = '';
const DEFAULT_TOKEN = '';

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'AGY_REPORT') return false;

  chrome.storage.local.get(['serverUrl', 'deviceToken'], async (cfg) => {
    const serverUrl = (cfg.serverUrl || DEFAULT_SERVER).replace(/\/$/, '');
    const deviceToken = cfg.deviceToken || DEFAULT_TOKEN;
    if (!serverUrl || !deviceToken) {
      sendResponse({ ok: false, error: 'Please click the LumiAI badge to configure serverUrl and deviceToken' });
      return;
    }
    try {
      const resp = await fetch(`${serverUrl}/api/ingest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify(msg.payload),
      });
      sendResponse({ ok: resp.ok, status: resp.status });
    } catch (err) {
      sendResponse({ ok: false, error: String(err) });
    }
  });
  return true;
});
