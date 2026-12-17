import { LlmSettings } from '../types/paper';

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
  signal?: AbortSignal;
  onToken?: (delta: string, fullText: string) => void;
}

function resolveEndpointConfig(settings: LlmSettings, useVision = false) {
  if (useVision && settings.enableVision) {
    if (settings.visionProvider === 'same') {
      return {
        isGeminiNative: settings.provider === 'gemini',
        apiKey: settings.apiKey.trim(),
        baseUrl: settings.baseUrl.trim().replace(/\/+$/, ''),
        model: settings.model.trim(),
      };
    }
    return {
      isGeminiNative: settings.visionProvider === 'gemini',
      apiKey: (settings.visionApiKey || settings.apiKey).trim(),
      baseUrl: settings.visionBaseUrl.trim().replace(/\/+$/, ''),
      model: settings.visionModel.trim(),
    };
  }
  return {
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
  if (!cfg.apiKey) {
    throw new Error('请先点击右上角「⚙️ API 设置」填写你的 API Key（如 DeepSeek API Key）。');
  }

  if (cfg.isGeminiNative) {
    return streamGeminiNative(cfg, opts);
  }
  return streamOpenAiCompatible(cfg, opts);
}

async function streamOpenAiCompatible(
  cfg: { apiKey: string; baseUrl: string; model: string },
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

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`API 请求失败 (${response.status}): ${errText.slice(0, 300) || response.statusText}`);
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
    messages: [
      { role: 'system', content: 'You are a helpful academic research assistant.' },
      { role: 'user', content: '请只回复“连接成功”四个字。' },
    ],
  });
  return reply.trim();
}
