import { HostedQuotaInfo, LlmSettings } from '../types/paper';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  imageDataUrl?: string; // Optional data:image/...;base64,... for vision models
}

export interface StreamOptions {
  settings: LlmSettings;
  messages: ChatMessage[];
  useVisionEndpoint?: boolean;
  temperature?: number;
  jsonMode?: boolean;
  paperKey?: string;
  taskType?: string;
  signal?: AbortSignal;
  onToken?: (delta: string, fullText: string) => void;
}

export function buildHostedHeaders(
  settings: LlmSettings,
  paperKey?: string,
  taskType?: string
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (settings.clientInstallId?.trim()) {
    headers['X-PM-Client-Id'] = settings.clientInstallId.trim();
  }
  if (paperKey?.trim()) {
    headers['X-PM-Paper-Key'] = paperKey.trim().slice(0, 240);
  }
  if (settings.licenseCode?.trim()) {
    headers['X-PM-License-Code'] = settings.licenseCode.trim();
  }
  if (taskType?.trim()) {
    headers['X-PM-Task'] = taskType.trim();
  }
  return headers;
}

export function parseProxyErrorMessage(status: number, errText: string): string {
  let code = '';
  let serverMessage = '';
  try {
    const parsed = JSON.parse(errText);
    code = String(parsed?.error?.code || '');
    serverMessage = String(parsed?.error?.message || '');
  } catch {
    // Plain-text upstream error body
  }

  if (status === 402 || code === 'TRIAL_EXHAUSTED') {
    return (
      serverMessage ||
      '免费体验额度已用完（最多 3 篇论文）。请点击右上角「⚙️ 设置」输入内测/订阅授权码解锁，或切换为「自填 API Key」模式继续使用。'
    );
  }
  if (status === 429 && code === 'DAILY_CAP_REACHED') {
    return (
      serverMessage ||
      '今日全站免费体验通道已达上限，请明日再试，或切换为「自填 API Key」模式继续使用。'
    );
  }
  if (status === 401 || status === 403) {
    return serverMessage
      ? `授权验证失败 (${status})：${serverMessage}`
      : `API Key 或授权码无效 (${status})，请检查右上角「⚙️ 设置」。`;
  }
  return `API 请求失败 (${status}): ${serverMessage || errText.slice(0, 300) || '请稍后重试'}`;
}

export async function fetchHostedQuota(settings: LlmSettings): Promise<HostedQuotaInfo> {
  const baseUrl = (settings.hostedProxyUrl || '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    throw new Error('请先填写免 Key 代理地址（Cloudflare Worker URL）。');
  }
  const resp = await fetch(`${baseUrl}/v1/quota`, {
    method: 'GET',
    headers: buildHostedHeaders(settings),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(parseProxyErrorMessage(resp.status, errText));
  }
  const data = await resp.json();
  return {
    ok: Boolean(data?.ok),
    tier: data?.tier === 'licensed' ? 'licensed' : 'trial',
    freeLimit: Number(data?.freeLimit ?? 3),
    papersUsed: Number(data?.papersUsed ?? 0),
    papersRemaining: Number(data?.papersRemaining ?? 0),
    licenseValid: Boolean(data?.licenseValid),
    licenseLabel: String(data?.licenseLabel || ''),
    dailyRequestsUsed: Number(data?.dailyRequestsUsed ?? 0),
    dailyMaxRequests: Number(data?.dailyMaxRequests ?? 500),
  };
}

export function hasAiCredentials(settings: LlmSettings): boolean {
  if (settings.authMode === 'hosted_trial') {
    return Boolean((settings.hostedProxyUrl || '').trim());
  }
  return Boolean((settings.apiKey || '').trim());
}

function resolveEndpointConfig(settings: LlmSettings, useVision = false) {
  const hostedUrl = (settings.hostedProxyUrl || '').trim().replace(/\/+$/, '');
  if (settings.authMode === 'hosted_trial' && hostedUrl) {
    return {
      isHosted: true,
      isGeminiNative: false,
      apiKey: 'hosted-proxy',
      baseUrl: hostedUrl,
      model: (settings.hostedModel || 'deepseek-chat').trim(),
    };
  }
  if (useVision && settings.enableVision) {
    if (settings.visionProvider === 'same') {
      return {
        isHosted: false,
        isGeminiNative: settings.provider === 'gemini',
        apiKey: settings.apiKey.trim(),
        baseUrl: settings.baseUrl.trim().replace(/\/+$/, ''),
        model: settings.model.trim(),
      };
    }
    return {
      isHosted: false,
      isGeminiNative: settings.visionProvider === 'gemini',
      apiKey: (settings.visionApiKey || settings.apiKey).trim(),
      baseUrl: settings.visionBaseUrl.trim().replace(/\/+$/, ''),
      model: settings.visionModel.trim(),
    };
  }
  return {
    isHosted: false,
    isGeminiNative: settings.provider === 'gemini',
    apiKey: settings.apiKey.trim(),
    baseUrl: settings.baseUrl.trim().replace(/\/+$/, ''),
    model: settings.model.trim(),
  };
}

export async function fetchImageAsDataUrl(imageUrl: string): Promise<string | null> {
  try {
    const resp = await fetch(imageUrl, { credentials: 'omit' });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob.type.startsWith('image/')) return null;
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function streamLlmCompletion(opts: StreamOptions): Promise<string> {
  const cfg = resolveEndpointConfig(opts.settings, opts.useVisionEndpoint);
  if (opts.settings.authMode === 'hosted_trial' && !cfg.isHosted) {
    throw new Error('请先点击右上角「⚙️ 设置」填写免 Key 代理地址，或切换为「自填 API Key」。');
  }
  if (!cfg.isHosted && !cfg.apiKey) {
    throw new Error('请先点击右上角「⚙️ 设置」填写你的 API Key，或切换至「☁️ 免 Key 体验 / 授权」。');
  }

  if (cfg.isGeminiNative) {
    return streamGeminiNative(cfg, opts);
  }
  return streamOpenAiCompatible(cfg, opts);
}

async function streamOpenAiCompatible(
  cfg: { isHosted: boolean; apiKey: string; baseUrl: string; model: string },
  opts: StreamOptions
): Promise<string> {
  let endpoint = cfg.baseUrl;
  if (!endpoint.endsWith('/chat/completions')) {
    if (/\/v\d+$/.test(endpoint) || endpoint.includes('compatible-mode')) {
      endpoint = `${endpoint}/chat/completions`;
    } else if (endpoint === 'https://api.deepseek.com') {
      endpoint = 'https://api.deepseek.com/chat/completions';
    } else {
      endpoint = `${endpoint}/v1/chat/completions`;
    }
  }

  const formattedMessages = opts.messages.map((m) => {
    if (m.imageDataUrl && m.role === 'user') {
      return {
        role: m.role,
        content: [
          { type: 'text', text: m.content },
          { type: 'image_url', image_url: { url: m.imageDataUrl } },
        ],
      };
    }
    return { role: m.role, content: m.content };
  });

  const body: Record<string, unknown> = {
    model: cfg.model,
    messages: formattedMessages,
    stream: true,
    temperature: opts.temperature ?? 0.3,
  };

  if (opts.jsonMode && !cfg.model.includes('reasoner')) {
    body.response_format = { type: 'json_object' };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${cfg.apiKey}`,
    ...(cfg.isHosted ? buildHostedHeaders(opts.settings, opts.paperKey, opts.taskType) : {}),
  };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: opts.signal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(
      cfg.isHosted
        ? parseProxyErrorMessage(response.status, errText)
        : `API 请求失败 (${response.status}): ${errText.slice(0, 300) || response.statusText}`
    );
  }

  if (!response.body) {
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content || '';
    opts.onToken?.(content, content);
    return content;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload);
        const delta = parsed?.choices?.[0]?.delta?.content || '';
        if (delta) {
          fullText += delta;
          opts.onToken?.(delta, fullText);
        }
      } catch {
        // Ignore partial chunk JSON errors
      }
    }
  }

  return fullText;
}

async function streamGeminiNative(
  cfg: { apiKey: string; baseUrl: string; model: string },
  opts: StreamOptions
): Promise<string> {
  const systemMsg = opts.messages.find((m) => m.role === 'system');
  const chatMsgs = opts.messages.filter((m) => m.role !== 'system');

  const contents = chatMsgs.map((m) => {
    const parts: Array<Record<string, unknown>> = [{ text: m.content }];
    if (m.imageDataUrl) {
      const match = m.imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (match) {
        parts.push({
          inline_data: {
            mime_type: match[1],
            data: match[2],
          },
        });
      }
    }
    return {
      role: m.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });

  const url = `${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(cfg.apiKey)}`;
  const body: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature: opts.temperature ?? 0.3,
      ...(opts.jsonMode ? { responseMimeType: 'application/json' } : {}),
    },
  };
  if (systemMsg) {
    body.systemInstruction = { parts: [{ text: systemMsg.content }] };
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: opts.signal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gemini API 请求失败 (${response.status}): ${errText.slice(0, 300)}`);
  }

  if (!response.body) {
    throw new Error('Gemini API 未返回可读数据流');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload);
        const parts = parsed?.candidates?.[0]?.content?.parts || [];
        for (const p of parts) {
          if (p.text) {
            fullText += p.text;
            opts.onToken?.(p.text, fullText);
          }
        }
      } catch {
        // Ignore partial chunk
      }
    }
  }

  return fullText;
}

export async function testApiConnection(settings: LlmSettings): Promise<string> {
  const reply = await streamLlmCompletion({
    settings,
    temperature: 0.1,
    taskType: 'ping',
    messages: [
      { role: 'system', content: 'You are a helpful academic research assistant.' },
      { role: 'user', content: '请只回复“连接成功”四个字。' },
    ],
  });
  return reply.trim();
}
