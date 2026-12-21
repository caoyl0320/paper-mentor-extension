/**
 * PaperMentor Cloudflare Workers Zero-Key Proxy
 *
 * Features:
 * - Keeps DEEPSEEK_API_KEY (and optional GEMINI_API_KEY / OPENAI_API_KEY / OPENROUTER_API_KEY)
 *   safely inside Cloudflare Worker Secrets (never exposed in extension dist/).
 * - OpenAI-compatible SSE streaming passthrough at POST /v1/chat/completions.
 * - Per-client 3-free-papers trial deduplicated by X-PM-Paper-Key (multiple actions on the
 *   same paper count as 1 paper).
 * - Beta passcode / subscription license validation (BETA_PASSCODES secret or KV `license:<code>`).
 * - Global daily request cap (DAILY_MAX_REQUESTS) to protect API budget.
 * - Automatic multi-model routing with graceful fallback to DeepSeek (stripping image_url parts).
 *
 * Storage: uses Cloudflare KV binding `PM_QUOTA_KV` when present; falls back to an in-memory Map
 * so quick Cloudflare Dashboard paste testing works even before binding KV.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, X-PM-Client-Id, X-PM-Paper-Key, X-PM-License-Code, X-PM-Task',
  'Access-Control-Expose-Headers':
    'X-PM-Papers-Used, X-PM-Papers-Remaining, X-PM-Tier, X-PM-Model-Used',
};

const defaultMemoryStore = new Map();

function createStoreAdapter(env, memoryStore = defaultMemoryStore) {
  const kv = env && env.PM_QUOTA_KV;
  if (kv && typeof kv.get === 'function' && typeof kv.put === 'function') {
    return {
      async getJson(key) {
        const raw = await kv.get(key);
        if (!raw) return null;
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      },
      async putJson(key, value, ttlSeconds) {
        const opts = ttlSeconds ? { expirationTtl: ttlSeconds } : undefined;
        await kv.put(key, JSON.stringify(value), opts);
      },
    };
  }
  return {
    async getJson(key) {
      const entry = memoryStore.get(key);
      if (!entry) return null;
      if (entry.expiresAt && Date.now() > entry.expiresAt) {
        memoryStore.delete(key);
        return null;
      }
      return entry.value;
    },
    async putJson(key, value, ttlSeconds) {
      memoryStore.set(key, {
        value,
        expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : 0,
      });
    },
  };
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function getTodayKey(now = new Date()) {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `daily:${y}-${m}-${d}`;
}

function parsePositiveInt(raw, fallback) {
  const n = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function normalizeClientId(raw) {
  const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 96);
  return cleaned || 'anonymous';
}

function normalizePaperKey(raw) {
  return String(raw || '').trim().slice(0, 240);
}

function parseBetaPasscodes(env) {
  const raw = String((env && env.BETA_PASSCODES) || '');
  return raw
    .split(/[,;\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Validate license/beta passcode against BETA_PASSCODES env secret or KV `license:<code>`.
 */
export async function validateLicenseCode(rawCode, env, store) {
  const code = String(rawCode || '').trim();
  if (!code) {
    return { valid: false, label: '', tier: 'trial' };
  }

  const betaCodes = parseBetaPasscodes(env);
  if (betaCodes.includes(code)) {
    return { valid: true, label: '内测口令授权', tier: 'licensed' };
  }

  const kvRecord = await store.getJson(`license:${code}`);
  if (kvRecord && kvRecord.active) {
    if (kvRecord.expiresAt) {
      const exp = new Date(kvRecord.expiresAt).getTime();
      if (Number.isFinite(exp) && Date.now() > exp) {
        return { valid: false, label: '授权码已过期', tier: 'trial' };
      }
    }
    return {
      valid: true,
      label: String(kvRecord.label || kvRecord.tier || '订阅授权'),
      tier: 'licensed',
    };
  }

  return { valid: false, label: '无效或已过期的授权码', tier: 'trial' };
}

/**
 * Multi-model routing with automatic fallback to DeepSeek.
 */
export function resolveUpstreamConfig(requestedModel, env = {}) {
  const model = String(requestedModel || '').trim() || 'deepseek-chat';
  const lower = model.toLowerCase();

  // 1. Google Gemini OpenAI-compatible endpoint
  if (lower.startsWith('gemini-') && env.GEMINI_API_KEY) {
    return {
      provider: 'gemini',
      url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      apiKey: env.GEMINI_API_KEY,
      model,
      supportsVision: true,
    };
  }

  // 2. OpenAI official endpoint
  if (
    (lower.startsWith('gpt-') || lower.startsWith('o3') || lower.startsWith('o4')) &&
    env.OPENAI_API_KEY
  ) {
    return {
      provider: 'openai',
      url: 'https://api.openai.com/v1/chat/completions',
      apiKey: env.OPENAI_API_KEY,
      model,
      supportsVision: true,
    };
  }

  // 3. Claude or OpenRouter `vendor/model` format
  if ((lower.startsWith('claude-') || model.includes('/')) && env.OPENROUTER_API_KEY) {
    const routedModel = model.includes('/') ? model : `anthropic/${model}`;
    return {
      provider: 'openrouter',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: env.OPENROUTER_API_KEY,
      model: routedModel,
      supportsVision: true,
    };
  }

  // 4. Default workhorse: DeepSeek
  const deepseekModel = lower === 'deepseek-reasoner' ? 'deepseek-reasoner' : 'deepseek-chat';
  return {
    provider: 'deepseek',
    url: 'https://api.deepseek.com/chat/completions',
    apiKey: env.DEEPSEEK_API_KEY || '',
    model: deepseekModel,
    supportsVision: false,
  };
}

/**
 * When falling back to text-only DeepSeek, flatten multimodal array messages to plain text
 * so upstream requests never fail with HTTP 400.
 */
export function stripImagePartsForTextModel(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map((msg) => {
    if (!msg || !Array.isArray(msg.content)) return msg;
    const textChunks = msg.content
      .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text);
    const hasImage = msg.content.some((part) => part && part.type === 'image_url');
    const combined = textChunks.join('\n').trim();
    return {
      ...msg,
      content: hasImage
        ? `${combined}\n[注：当前代理通道使用纯文本 DeepSeek 模型，已自动忽略图片像素，请结合图注与正文进行分析。]`
        : combined,
    };
  });
}

/**
 * Inspect or consume per-client free-paper quota and global daily cap.
 */
export async function checkAndConsumeQuota({
  store,
  env = {},
  clientId,
  paperKey = '',
  licenseCode = '',
  consume = true,
  taskType = '',
  now = new Date(),
}) {
  const freeLimit = parsePositiveInt(env.FREE_PAPER_LIMIT, 3);
  const dailyMaxRequests = parsePositiveInt(env.DAILY_MAX_REQUESTS, 500);
  const cid = normalizeClientId(clientId);
  const pKey = normalizePaperKey(paperKey);

  const license = await validateLicenseCode(licenseCode, env, store);

  const todayKey = getTodayKey(now);
  const dailyRecord = (await store.getJson(todayKey)) || { count: 0 };
  const dailyRequestsUsed = Number(dailyRecord.count) || 0;

  const clientKey = `client:${cid}`;
  const clientRecord = (await store.getJson(clientKey)) || { papers: [], updatedAt: 0 };
  const papers = Array.isArray(clientRecord.papers) ? clientRecord.papers.slice() : [];

  const isPing = String(taskType || '').toLowerCase() === 'ping';

  // Global daily circuit breaker (protect owner's API balance)
  if (consume && !isPing && dailyRequestsUsed >= dailyMaxRequests) {
    return {
      allowed: false,
      status: 429,
      errorCode: 'DAILY_CAP_REACHED',
      message: `今日免费体验通道已达全站上限（${dailyMaxRequests} 次/天），请明日再试，或切换至「自填 API Key」模式继续使用。`,
      tier: license.tier,
      freeLimit,
      papersUsed: papers.length,
      papersRemaining: license.valid ? -1 : Math.max(0, freeLimit - papers.length),
      licenseValid: license.valid,
      licenseLabel: license.label,
      dailyRequestsUsed,
      dailyMaxRequests,
    };
  }

  // Per-client 3-free-papers deduplicated check (skipped for valid license or ping)
  if (!license.valid && consume && !isPing) {
    const isExistingPaper = pKey && papers.includes(pKey);
    if (!isExistingPaper) {
      if (papers.length >= freeLimit) {
        return {
          allowed: false,
          status: 402,
          errorCode: 'TRIAL_EXHAUSTED',
          message: `免费体验额度已用完（已分析 ${papers.length}/${freeLimit} 篇论文）。请输入内测/订阅授权码解锁，或切换至「自填 API Key」继续免费使用。`,
          tier: 'trial',
          freeLimit,
          papersUsed: papers.length,
          papersRemaining: 0,
          licenseValid: false,
          licenseLabel: license.label,
          dailyRequestsUsed,
          dailyMaxRequests,
        };
      }
      if (pKey) {
        papers.push(pKey);
        await store.putJson(clientKey, { papers, updatedAt: Date.now() }, 60 * 60 * 24 * 365);
      }
    }
  }

  let nextDailyUsed = dailyRequestsUsed;
  if (consume && !isPing) {
    nextDailyUsed = dailyRequestsUsed + 1;
    await store.putJson(todayKey, { count: nextDailyUsed }, 60 * 60 * 48);
  }

  return {
    allowed: true,
    status: 200,
    tier: license.tier,
    freeLimit,
    papersUsed: papers.length,
    papersRemaining: license.valid ? -1 : Math.max(0, freeLimit - papers.length),
    licenseValid: license.valid,
    licenseLabel: license.label,
    dailyRequestsUsed: nextDailyUsed,
    dailyMaxRequests,
  };
}

/**
 * Factory creating the Worker fetch handler (injectable fetchFn & memoryStore for unit tests).
 */
export function createWorkerHandler({ fetchFn = fetch, memoryStore = defaultMemoryStore } = {}) {
  return {
    async fetch(request, env = {}) {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      const url = new URL(request.url);
      const pathname = url.pathname.replace(/\/+$/, '') || '/';
      const store = createStoreAdapter(env, memoryStore);

      // 1. Health check
      if (request.method === 'GET' && (pathname === '/v1/health' || pathname === '/health' || pathname === '/')) {
        return jsonResponse({
          ok: true,
          service: 'papermentor-proxy',
          version: '0.5',
          storage: env && env.PM_QUOTA_KV ? 'kv' : 'memory',
          providers: {
            deepseek: Boolean(env.DEEPSEEK_API_KEY),
            gemini: Boolean(env.GEMINI_API_KEY),
            openrouter: Boolean(env.OPENROUTER_API_KEY),
            openai: Boolean(env.OPENAI_API_KEY),
          },
          freeLimit: parsePositiveInt(env.FREE_PAPER_LIMIT, 3),
          dailyMaxRequests: parsePositiveInt(env.DAILY_MAX_REQUESTS, 500),
        });
      }

      // 2. Quota lookup
      if (request.method === 'GET' && pathname === '/v1/quota') {
        const clientId = request.headers.get('X-PM-Client-Id') || '';
        const licenseCode = request.headers.get('X-PM-License-Code') || '';
        const status = await checkAndConsumeQuota({
          store,
          env,
          clientId,
          licenseCode,
          consume: false,
        });
        return jsonResponse(
          {
            ok: true,
            tier: status.tier,
            freeLimit: status.freeLimit,
            papersUsed: status.papersUsed,
            papersRemaining: status.papersRemaining,
            licenseValid: status.licenseValid,
            licenseLabel: status.licenseLabel,
            dailyRequestsUsed: status.dailyRequestsUsed,
            dailyMaxRequests: status.dailyMaxRequests,
          },
          200,
          {
            'X-PM-Papers-Used': String(status.papersUsed),
            'X-PM-Papers-Remaining': String(status.papersRemaining),
            'X-PM-Tier': status.tier,
          }
        );
      }

      // 3. OpenAI-compatible Chat Completions proxy
      if (request.method === 'POST' && pathname === '/v1/chat/completions') {
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonResponse(
            { error: { code: 'INVALID_JSON', message: '请求体不是合法的 JSON 格式。' } },
            400
          );
        }

        const clientId = request.headers.get('X-PM-Client-Id') || '';
        const paperKey = request.headers.get('X-PM-Paper-Key') || '';
        const licenseCode = request.headers.get('X-PM-License-Code') || '';
        const taskType = request.headers.get('X-PM-Task') || '';

        const quota = await checkAndConsumeQuota({
          store,
          env,
          clientId,
          paperKey,
          licenseCode,
          consume: true,
          taskType,
        });

        const quotaHeaders = {
          'X-PM-Papers-Used': String(quota.papersUsed),
          'X-PM-Papers-Remaining': String(quota.papersRemaining),
          'X-PM-Tier': quota.tier,
        };

        if (!quota.allowed) {
          return jsonResponse(
            {
              error: {
                code: quota.errorCode,
                message: quota.message,
                freeLimit: quota.freeLimit,
                papersUsed: quota.papersUsed,
                papersRemaining: quota.papersRemaining,
              },
            },
            quota.status,
            quotaHeaders
          );
        }

        const upstream = resolveUpstreamConfig(body.model, env);
        if (!upstream.apiKey) {
          return jsonResponse(
            {
              error: {
                code: 'SERVER_NOT_CONFIGURED',
                message: '代理服务尚未配置 DEEPSEEK_API_KEY Secret，请在 Cloudflare 后台添加环境变量。',
              },
            },
            500,
            quotaHeaders
          );
        }

        const outgoingBody = {
          ...body,
          model: upstream.model,
        };
        if (!upstream.supportsVision && Array.isArray(outgoingBody.messages)) {
          outgoingBody.messages = stripImagePartsForTextModel(outgoingBody.messages);
        }
        if (upstream.model.includes('reasoner') && outgoingBody.response_format) {
          delete outgoingBody.response_format;
        }

        const upstreamHeaders = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${upstream.apiKey}`,
        };
        if (upstream.provider === 'openrouter') {
          upstreamHeaders['HTTP-Referer'] = 'https://papermentor.app';
          upstreamHeaders['X-Title'] = 'PaperMentor Extension';
        }

        let upstreamResp;
        try {
          upstreamResp = await fetchFn(upstream.url, {
            method: 'POST',
            headers: upstreamHeaders,
            body: JSON.stringify(outgoingBody),
          });
        } catch (err) {
          return jsonResponse(
            {
              error: {
                code: 'UPSTREAM_FETCH_ERROR',
                message: `连接上游模型 (${upstream.provider}) 失败：${err && err.message ? err.message : String(err)}`,
              },
            },
            502,
            quotaHeaders
          );
        }

        const contentType = upstreamResp.headers.get('Content-Type') || 'application/json; charset=utf-8';
        return new Response(upstreamResp.body, {
          status: upstreamResp.status,
          headers: {
            'Content-Type': contentType,
            ...CORS_HEADERS,
            ...quotaHeaders,
            'X-PM-Model-Used': upstream.model,
          },
        });
      }

      return jsonResponse(
        { error: { code: 'NOT_FOUND', message: `未知接口路径：${pathname}` } },
        404
      );
    },
  };
}

export default createWorkerHandler();
