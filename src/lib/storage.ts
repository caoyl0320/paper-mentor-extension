import {
  BookmarkFolder,
  BookmarkedPaper,
  BookmarkStore,
  CitationGraphData,
  JournalMetrics,
  LlmSettings,
  PaperAnalysisCache,
  PaperHighlightNote,
  ProviderId,
} from '../types/paper';
import { DEFAULT_HOSTED_PROXY_URL } from '../config/hosted';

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
  translateTargetLang: 'zh-CN',
  translateMode: 'bilingual',
  sciHubMirror: 'https://sci-hub.se',
  easyScholarKey: '',
  authMode: DEFAULT_HOSTED_PROXY_URL ? 'hosted_trial' : 'byok',
  hostedProxyUrl: DEFAULT_HOSTED_PROXY_URL,
  licenseCode: '',
  hostedModel: 'deepseek-chat',
  uiFontScale: 1.05,
  uiFontFamily: 'sans',
  uiLineHeight: 'normal',
};

export interface NormalizedTypographySettings {
  uiFontScale: number;
  uiFontFamily: 'sans' | 'serif' | 'sharp';
  uiLineHeight: 'compact' | 'normal' | 'relaxed';
}

export function normalizeTypographySettings(
  settings: Partial<LlmSettings> | null | undefined
): NormalizedTypographySettings {
  const rawScale = Number(settings?.uiFontScale);
  const clampedScale = Number.isFinite(rawScale)
    ? Math.min(1.5, Math.max(0.85, Math.round(rawScale * 100) / 100))
    : 1.05;
  const family =
    settings?.uiFontFamily === 'serif' || settings?.uiFontFamily === 'sharp' || settings?.uiFontFamily === 'sans'
      ? settings.uiFontFamily
      : 'sans';
  const lineHeight =
    settings?.uiLineHeight === 'compact' ||
    settings?.uiLineHeight === 'normal' ||
    settings?.uiLineHeight === 'relaxed'
      ? settings.uiLineHeight
      : 'normal';
  return {
    uiFontScale: clampedScale,
    uiFontFamily: family,
    uiLineHeight: lineHeight,
  };
}

const SETTINGS_KEY = 'paper_mentor_llm_settings_v1';
const CACHE_PREFIX = 'paper_mentor_cache_v1:';
const ANNOTATIONS_PREFIX = 'paper_mentor_notes_v1:';
const BOOKMARKS_KEY = 'paper_mentor_bookmarks_v1';
const METRICS_PREFIX = 'paper_mentor_metrics_v1:';
const CGRAPH_PREFIX = 'paper_mentor_cgraph_v1:';
const METRICS_TTL_MS = 7 * 24 * 3600 * 1000;
const CGRAPH_TTL_MS = 3 * 24 * 3600 * 1000;

function generateInstallId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `pm-${crypto.randomUUID()}`;
    }
  } catch {
    // Fallback below
  }
  return `pm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function loadSettings(): Promise<LlmSettings> {
  const res = await chrome.storage.local.get(SETTINGS_KEY);
  const stored = (res[SETTINGS_KEY] || {}) as Partial<LlmSettings>;
  const merged: LlmSettings = { ...DEFAULT_SETTINGS, ...stored };
  let shouldPersist = false;

  if (!merged.clientInstallId) {
    merged.clientInstallId = generateInstallId();
    shouldPersist = true;
  }
  if (!merged.hostedProxyUrl && DEFAULT_HOSTED_PROXY_URL) {
    merged.hostedProxyUrl = DEFAULT_HOSTED_PROXY_URL;
    shouldPersist = true;
  }
  if (!stored.authMode) {
    if (DEFAULT_HOSTED_PROXY_URL && !(stored.apiKey || '').trim()) {
      merged.authMode = 'hosted_trial';
    } else if ((stored.apiKey || '').trim()) {
      merged.authMode = 'byok';
    }
    shouldPersist = true;
  }
  if (!merged.hostedModel) {
    merged.hostedModel = 'deepseek-chat';
  }

  if (shouldPersist) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: merged });
  }
  return merged;
}

export async function saveSettings(settings: LlmSettings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
}

export async function loadPaperCache(cacheKey: string): Promise<PaperAnalysisCache | null> {
  const key = CACHE_PREFIX + cacheKey;
  const res = await chrome.storage.local.get(key);
  return res[key] || null;
}

const HEAVY_INLINE_IMAGE_THRESHOLD = 200_000;

function isQuotaExceededError(err: unknown): boolean {
  const msg = String((err as Error)?.message || err || '').toLowerCase();
  return msg.includes('quota') || msg.includes('kquotabytes') || msg.includes('quota_bytes');
}

/**
 * Returns a shallow clone of `cache` with oversized inline `figureDataUrl` strings
 * removed from `pptDeck.slides`, keeping `figureImageUrl`, all slide text, speaker notes,
 * author profile, and all other cache fields intact.
 */
export function stripHeavyImagesFromCache(cache: PaperAnalysisCache): PaperAnalysisCache {
  if (!cache.pptDeck || !Array.isArray(cache.pptDeck.slides)) {
    return cache;
  }
  const slides = cache.pptDeck.slides.map((slide) => {
    if (
      typeof slide.figureDataUrl === 'string' &&
      slide.figureDataUrl.length > HEAVY_INLINE_IMAGE_THRESHOLD
    ) {
      const { figureDataUrl: _omitted, ...rest } = slide;
      return rest;
    }
    return slide;
  });
  return {
    ...cache,
    pptDeck: {
      ...cache.pptDeck,
      slides,
    },
  };
}

async function evictOldestOtherPaperCaches(keepKey: string): Promise<number> {
  const all = await chrome.storage.local.get(null);
  const candidates: Array<{ key: string; updatedAt: number }> = [];
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith(CACHE_PREFIX) || k === keepKey) continue;
    const updatedAt = typeof (v as PaperAnalysisCache)?.updatedAt === 'number'
      ? (v as PaperAnalysisCache).updatedAt
      : 0;
    candidates.push({ key: k, updatedAt });
  }
  if (candidates.length === 0) return 0;
  candidates.sort((a, b) => a.updatedAt - b.updatedAt);
  const toRemove = candidates.map((c) => c.key);
  await chrome.storage.local.remove(toRemove);
  return toRemove.length;
}

export async function savePaperCache(cache: PaperAnalysisCache): Promise<void> {
  const key = CACHE_PREFIX + cache.cacheKey;
  cache.updatedAt = Date.now();
  try {
    await chrome.storage.local.set({ [key]: cache });
    return;
  } catch (err) {
    if (!isQuotaExceededError(err)) throw err;
  }

  // Fallback 1: evict oldest other AI analysis caches (never touches notes, bookmarks, or settings)
  const evicted = await evictOldestOtherPaperCaches(key);
  if (evicted > 0) {
    try {
      await chrome.storage.local.set({ [key]: cache });
      return;
    } catch (err) {
      if (!isQuotaExceededError(err)) throw err;
    }
  }

  // Fallback 2: strip oversized inline base64 figureDataUrl snapshots so UI save never crashes
  const compact = stripHeavyImagesFromCache(cache);
  await chrome.storage.local.set({ [key]: compact });
}

export async function clearPaperCache(cacheKey: string): Promise<void> {
  // Only clears AI analysis cache; user highlights & personal notes under ANNOTATIONS_PREFIX remain intact!
  const key = CACHE_PREFIX + cacheKey;
  await chrome.storage.local.remove(key);
}

export async function getLocalCacheStats(): Promise<{ paperCount: number; bytes: number }> {
  const all = await chrome.storage.local.get(null);
  let paperCount = 0;
  for (const k of Object.keys(all)) {
    if (k.startsWith(CACHE_PREFIX)) paperCount++;
  }
  let bytes = 0;
  try {
    if (typeof chrome.storage.local.getBytesInUse === 'function') {
      bytes = await chrome.storage.local.getBytesInUse(null);
    } else {
      bytes = JSON.stringify(all).length;
    }
  } catch {
    bytes = JSON.stringify(all).length;
  }
  return { paperCount, bytes };
}

export async function clearAllAiCaches(): Promise<number> {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith(CACHE_PREFIX));
  if (keys.length > 0) {
    await chrome.storage.local.remove(keys);
  }
  return keys.length;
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

export async function countAnnotationsForCacheKeys(
  keys: string[]
): Promise<Record<string, number>> {
  if (keys.length === 0) return {};
  const storageKeys = keys.map((k) => getAnnotationsStorageKey(k));
  const res = await chrome.storage.local.get(storageKeys);
  const counts: Record<string, number> = {};
  for (const k of keys) {
    const arr = res[getAnnotationsStorageKey(k)];
    counts[k] = Array.isArray(arr) ? arr.length : 0;
  }
  return counts;
}

/* ==================== Bookmarks & Custom Folders ==================== */

export function getDefaultBookmarkFolders(): BookmarkFolder[] {
  const now = Date.now();
  return [
    { id: 'default-reading', name: '精读中', createdAt: now },
    { id: 'default-project', name: '课题相关', createdAt: now + 1 },
    { id: 'default-report', name: '待汇报', createdAt: now + 2 },
  ];
}

export async function loadBookmarkStore(): Promise<BookmarkStore> {
  const res = await chrome.storage.local.get(BOOKMARKS_KEY);
  const raw = res[BOOKMARKS_KEY] as BookmarkStore | undefined;
  if (raw && Array.isArray(raw.folders) && raw.folders.length > 0 && Array.isArray(raw.papers)) {
    return raw;
  }
  const initial: BookmarkStore = {
    folders: getDefaultBookmarkFolders(),
    papers: Array.isArray(raw?.papers) ? raw!.papers : [],
  };
  await chrome.storage.local.set({ [BOOKMARKS_KEY]: initial });
  return initial;
}

export async function saveBookmarkStore(store: BookmarkStore): Promise<void> {
  await chrome.storage.local.set({ [BOOKMARKS_KEY]: store });
}

export async function createBookmarkFolder(name: string): Promise<{ store: BookmarkStore; folder: BookmarkFolder }> {
  const trimmed = name.trim();
  const store = await loadBookmarkStore();
  const folder: BookmarkFolder = {
    id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: trimmed || '未命名文件夹',
    createdAt: Date.now(),
  };
  store.folders.push(folder);
  await saveBookmarkStore(store);
  return { store, folder };
}

export async function renameBookmarkFolder(id: string, name: string): Promise<BookmarkStore> {
  const trimmed = name.trim();
  const store = await loadBookmarkStore();
  if (!trimmed) return store;
  const folder = store.folders.find((f) => f.id === id);
  if (folder) {
    folder.name = trimmed;
    await saveBookmarkStore(store);
  }
  return store;
}

export async function deleteBookmarkFolder(id: string): Promise<BookmarkStore> {
  const store = await loadBookmarkStore();
  if (store.folders.length <= 1) return store;
  store.folders = store.folders.filter((f) => f.id !== id);
  const fallbackId = store.folders[0].id;
  for (const p of store.papers) {
    if (p.folderId === id) {
      p.folderId = fallbackId;
      p.updatedAt = Date.now();
    }
  }
  await saveBookmarkStore(store);
  return store;
}

export async function upsertBookmarkedPaper(paper: BookmarkedPaper): Promise<BookmarkStore> {
  const store = await loadBookmarkStore();
  const targetFolderId = store.folders.some((f) => f.id === paper.folderId)
    ? paper.folderId
    : store.folders[0].id;
  const idx = store.papers.findIndex((p) => p.cacheKey === paper.cacheKey);
  if (idx >= 0) {
    store.papers[idx] = { ...store.papers[idx], ...paper, folderId: targetFolderId, updatedAt: Date.now() };
  } else {
    store.papers.unshift({ ...paper, folderId: targetFolderId, updatedAt: Date.now() });
  }
  await saveBookmarkStore(store);
  return store;
}

export async function removeBookmarkedPaper(cacheKey: string): Promise<BookmarkStore> {
  const store = await loadBookmarkStore();
  store.papers = store.papers.filter((p) => p.cacheKey !== cacheKey);
  await saveBookmarkStore(store);
  return store;
}

/* ==================== Journal Metrics Cache (7d TTL) ==================== */

export async function loadCachedJournalMetrics(key: string): Promise<JournalMetrics | null> {
  const storageKey = METRICS_PREFIX + key.toLowerCase();
  const res = await chrome.storage.local.get(storageKey);
  const item = res[storageKey] as JournalMetrics | undefined;
  if (!item) return null;
  if (Date.now() - item.updatedAt > METRICS_TTL_MS) return null;
  return item;
}

export async function saveCachedJournalMetrics(key: string, metrics: JournalMetrics): Promise<void> {
  const storageKey = METRICS_PREFIX + key.toLowerCase();
  await chrome.storage.local.set({ [storageKey]: metrics });
}

/* ==================== Citation Graph Cache (3d TTL) ==================== */

export async function loadCachedCitationGraph(key: string): Promise<CitationGraphData | null> {
  const storageKey = CGRAPH_PREFIX + key.toLowerCase();
  const res = await chrome.storage.local.get(storageKey);
  const item = res[storageKey] as CitationGraphData | undefined;
  if (!item) return null;
  if (Date.now() - item.fetchedAt > CGRAPH_TTL_MS) return null;
  return item;
}

export async function saveCachedCitationGraph(key: string, graph: CitationGraphData): Promise<void> {
  const storageKey = CGRAPH_PREFIX + key.toLowerCase();
  await chrome.storage.local.set({ [storageKey]: graph });
}
