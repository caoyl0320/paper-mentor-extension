import { LlmSettings, PaperAnalysisCache, PaperHighlightNote, ProviderId } from '../types/paper';

export const PROVIDER_PRESETS: Record<
  ProviderId,
  {
    label: string;
    baseUrl: string;
    defaultModel: string;
    models: string[];
    supportsVisionNatively: boolean;
    placeholderKey: string;
    helpText: string;
  }
> = {
  deepseek: {
    label: 'DeepSeek 官方 (默认推荐 · 性价比极高)',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    supportsVisionNatively: false,
    placeholderKey: 'sk-...',
    helpText:
      'DeepSeek 擅长深度科研逻辑拆解。针对图表，插件会自动提取高清原图同屏展示，并将完整子图图注 + 正文所有实验讨论段打包给 DeepSeek 进行逐子图精讲。',
  },
  qwen: {
    label: '通义千问 / 阿里云百炼 (支持 Qwen-VL 多模态看图)',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    models: ['qwen-plus', 'qwen-max', 'qwen-vl-max', 'qwen-turbo'],
    supportsVisionNatively: true,
    placeholderKey: 'sk-...',
    helpText: '填写阿里云百炼 API Key；若模型选 qwen-vl-max 可直接开启多模态像素看图。',
  },
  doubao: {
    label: '豆包 / 火山方舟 (OpenAI 兼容接口)',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-1-5-pro-32k-250115',
    models: ['doubao-1-5-pro-32k-250115'],
    supportsVisionNatively: false,
    placeholderKey: '火山方舟 API Key',
    helpText: '在模型栏填写你的火山方舟推理接入点 ID (ep-...) 或模型名称。',
  },
  gemini: {
    label: 'Google Gemini 原生接口 (原生多模态看图)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    supportsVisionNatively: true,
    placeholderKey: 'AIzaSy...',
    helpText: '支持超长上下文与高清科研图表直接视觉读取。',
  },
  openai_compat: {
    label: 'OpenAI / OpenRouter / 硅基流动 (任意兼容接口)',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o',
    models: ['gpt-4o', 'gpt-4o-mini', 'claude-3-7-sonnet'],
    supportsVisionNatively: true,
    placeholderKey: 'sk-...',
    helpText: '可填写 OpenRouter、SiliconFlow、中转站或 OpenAI 官方 Base URL 与模型名。',
  },
};

export const DEFAULT_SETTINGS: LlmSettings = {
  provider: 'deepseek',
  apiKey: '',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  enableVision: false,
  visionProvider: 'qwen_vl',
  visionApiKey: '',
  visionBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  visionModel: 'qwen-vl-max',
};

const SETTINGS_KEY = 'paper_mentor_llm_settings_v1';
const CACHE_PREFIX = 'paper_mentor_cache_v1:';
const ANNOTATIONS_PREFIX = 'paper_mentor_notes_v1:';

export async function loadSettings(): Promise<LlmSettings> {
  const res = await chrome.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(res[SETTINGS_KEY] || {}) };
}

export async function saveSettings(settings: LlmSettings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
}

export async function loadPaperCache(cacheKey: string): Promise<PaperAnalysisCache | null> {
  const key = CACHE_PREFIX + cacheKey;
  const res = await chrome.storage.local.get(key);
  return res[key] || null;
}

export async function savePaperCache(cache: PaperAnalysisCache): Promise<void> {
  const key = CACHE_PREFIX + cache.cacheKey;
  cache.updatedAt = Date.now();
  await chrome.storage.local.set({ [key]: cache });
}

export async function clearPaperCache(cacheKey: string): Promise<void> {
  // Only clears AI analysis cache; user highlights & personal notes under ANNOTATIONS_PREFIX remain intact!
  const key = CACHE_PREFIX + cacheKey;
  await chrome.storage.local.remove(key);
}

export function getAnnotationsStorageKey(cacheKey: string): string {
  return ANNOTATIONS_PREFIX + cacheKey;
}

export async function loadPaperAnnotations(cacheKey: string): Promise<PaperHighlightNote[]> {
  const key = getAnnotationsStorageKey(cacheKey);
  const res = await chrome.storage.local.get(key);
  const list = res[key];
  return Array.isArray(list) ? list : [];
}

export async function savePaperAnnotations(
  cacheKey: string,
  notes: PaperHighlightNote[]
): Promise<void> {
  const key = getAnnotationsStorageKey(cacheKey);
  await chrome.storage.local.set({ [key]: notes });
}

export async function upsertPaperAnnotation(
  cacheKey: string,
  item: PaperHighlightNote
): Promise<PaperHighlightNote[]> {
  const notes = await loadPaperAnnotations(cacheKey);
  const idx = notes.findIndex((n) => n.id === item.id);
  if (idx >= 0) {
    notes[idx] = { ...item, updatedAt: Date.now() };
  } else {
    notes.push(item);
  }
  await savePaperAnnotations(cacheKey, notes);
  return notes;
}

export async function deletePaperAnnotation(
  cacheKey: string,
  highlightId: string
): Promise<PaperHighlightNote[]> {
  const notes = await loadPaperAnnotations(cacheKey);
  const filtered = notes.filter((n) => n.id !== highlightId);
  await savePaperAnnotations(cacheKey, filtered);
  return filtered;
}
