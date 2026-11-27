import { createApp, syncDeepSeekBalance } from './app.js';
import { evaluateAndSendAlerts, syncAllConnectors } from './connectors.js';
import { createD1Adapter, ensureDefaultSeed } from './db.js';

interface Env {
  DB: any;
  ASSETS?: { fetch(req: Request): Promise<Response> };
  ADMIN_KEY?: string;
  VIEWER_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  DEFAULT_TIMEZONE_OFFSET_MINUTES?: string;
  DEFAULT_DEVICE_TOKEN?: string;
}

let seeded = false;

const app = createApp(
  (c) => createD1Adapter((c.env as Env).DB),
  (c) => {
    const env = c.env as Env;
    return {
      adminKey: env.ADMIN_KEY || '',
      viewerKey: env.VIEWER_KEY || '',
      deepseekApiKey: env.DEEPSEEK_API_KEY || '',
      timezoneOffsetMinutes: Number(env.DEFAULT_TIMEZONE_OFFSET_MINUTES || 480),
    };
  }
);

export default {
  async fetch(request: Request, env: Env, ctx: any): Promise<Response> {
    if (!seeded) {
      try {
        await ensureDefaultSeed(createD1Adapter(env.DB), env.DEFAULT_DEVICE_TOKEN);
        seeded = true;
      } catch {
        // ignore before initial migration
      }
    }
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return app.fetch(request, env, ctx);
    }
    if (env.ASSETS) {
      const assetResp = await env.ASSETS.fetch(request);
      if (assetResp.status !== 404) return assetResp;
      return env.ASSETS.fetch(new Request(new URL('/index.html', request.url), request));
    }
    return new Response('LumiAI Worker Ready', { status: 200 });
  },

  /** Cloudflare Workers 免费定时任务：每 30 分钟自动同步 DeepSeek/通用 API 余额连接器并检查预警 */
  async scheduled(_event: any, env: Env, _ctx: any): Promise<void> {
    const db = createD1Adapter(env.DB);
    const tz = Number(env.DEFAULT_TIMEZONE_OFFSET_MINUTES || 480);
    if (env.DEEPSEEK_API_KEY) {
      try {
        await syncDeepSeekBalance(db, env.DEEPSEEK_API_KEY, tz);
      } catch {
        // ignore transient API errors
      }
    }
    try {
      await syncAllConnectors(db, tz);
      await evaluateAndSendAlerts(db, tz);
    } catch {
      // ignore transient errors
    }
  },
};
