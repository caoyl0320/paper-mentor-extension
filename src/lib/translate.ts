import { LlmSettings } from '../types/paper';
import { streamLlmCompletion } from './llm';

export interface LanguageOption {
  code: string;
  label: string;
  nativeName: string;
}

export const TRANSLATE_LANGUAGES: LanguageOption[] = [
  { code: 'zh-CN', label: '简体中文', nativeName: '简体中文' },
  { code: 'zh-TW', label: '繁体中文', nativeName: '繁體中文' },
  { code: 'en', label: '英语', nativeName: 'English' },
  { code: 'ja', label: '日语', nativeName: '日本語' },
  { code: 'ko', label: '韩语', nativeName: '한국어' },
  { code: 'fr', label: '法语', nativeName: 'Français' },
  { code: 'de', label: '德语', nativeName: 'Deutsch' },
  { code: 'es', label: '西班牙语', nativeName: 'Español' },
  { code: 'pt', label: '葡萄牙语', nativeName: 'Português' },
  { code: 'ru', label: '俄语', nativeName: 'Русский' },
  { code: 'ar', label: '阿拉伯语', nativeName: 'العربية' },
  { code: 'hi', label: '印地语', nativeName: 'हिन्दी' },
  { code: 'it', label: '意大利语', nativeName: 'Italiano' },
  { code: 'nl', label: '荷兰语', nativeName: 'Nederlands' },
  { code: 'tr', label: '土耳其语', nativeName: 'Türkçe' },
  { code: 'vi', label: '越南语', nativeName: 'Tiếng Việt' },
  { code: 'th', label: '泰语', nativeName: 'ไทย' },
  { code: 'id', label: '印尼语', nativeName: 'Bahasa Indonesia' },
  { code: 'ms', label: '马来语', nativeName: 'Bahasa Melayu' },
  { code: 'pl', label: '波兰语', nativeName: 'Polski' },
  { code: 'uk', label: '乌克兰语', nativeName: 'Українська' },
  { code: 'sv', label: '瑞典语', nativeName: 'Svenska' },
  { code: 'fa', label: '波斯语', nativeName: 'فارسی' },
  { code: 'he', label: '希伯来语', nativeName: 'עברית' },
  { code: 'bn', label: '孟加拉语', nativeName: 'বাংলা' },
  { code: 'ur', label: '乌尔都语', nativeName: 'اردو' },
  { code: 'el', label: '希腊语', nativeName: 'Ελληνικά' },
  { code: 'cs', label: '捷克语', nativeName: 'Čeština' },
  { code: 'ro', label: '罗马尼亚语', nativeName: 'Română' },
  { code: 'hu', label: '匈牙利语', nativeName: 'Magyar' },
  { code: 'da', label: '丹麦语', nativeName: 'Dansk' },
  { code: 'fi', label: '芬兰语', nativeName: 'Suomi' },
  { code: 'no', label: '挪威语', nativeName: 'Norsk' },
  { code: 'ta', label: '泰米尔语', nativeName: 'தமிழ்' },
  { code: 'te', label: '泰卢固语', nativeName: 'తెలుగు' },
  { code: 'sw', label: '斯瓦希里语', nativeName: 'Kiswahili' },
  { code: 'tl', label: '菲律宾语', nativeName: 'Filipino' },
  { code: 'bg', label: '保加利亚语', nativeName: 'Български' },
  { code: 'hr', label: '克罗地亚语', nativeName: 'Hrvatski' },
  { code: 'sk', label: '斯洛伐克语', nativeName: 'Slovenčina' },
  { code: 'sr', label: '塞尔维亚语', nativeName: 'Српски' },
  { code: 'ca', label: '加泰罗尼亚语', nativeName: 'Català' },
];

export interface TranslateResult {
  translatedText: string;
  detectedSourceLang?: string;
  dictEntries?: Array<{ pos: string; terms: string[] }>;
  engine: 'google' | 'llm';
}

export function getLanguageLabel(code: string): string {
  const found = TRANSLATE_LANGUAGES.find((l) => l.code === code);
  return found ? `${found.label}` : code;
}

/**
 * Looks up a biomedical abbreviation/acronym definition in the paper's full text.
 * Matches patterns like "poly(ADP-ribose) polymerase 1 (PARP1)" or "PARP1 (poly(ADP-ribose) polymerase 1)".
 */
export function findAbbreviationExpansionInText(term: string, fullText: string): string | null {
  const cleanTerm = term.trim().replace(/[.,;:!?()[\]]+$/g, '');
  if (!cleanTerm || !fullText) return null;
  if (cleanTerm.length < 2 || cleanTerm.length > 14) return null;
  if (!/^[A-Za-z][A-Za-z0-9\-/]*$/.test(cleanTerm)) return null;
  // Skip plain lowercase common English words unless they contain digits/hyphens/uppercase
  if (/^[a-z]+$/.test(cleanTerm)) return null;

  const esc = cleanTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Pattern 1: "full name (TERM)"
  const p1 = new RegExp(`([A-Za-z][A-Za-z0-9\\-/,\\s()]{4,85})\\s*\\(\\s*${esc}\\s*\\)`, 'g');
  let m: RegExpExecArray | null;
  while ((m = p1.exec(fullText)) !== null) {
    const raw = m[1].trim();
    const parts = raw.split(/[.;:!?]\s+/);
    let candidate = parts[parts.length - 1].replace(/^(the|a|an|of|and|with|by|in|for|such as|including)\s+/i, '').trim();
    const words = candidate.split(/\s+/);
    if (words.length > 9) {
      candidate = words.slice(-8).join(' ');
    }
    if (candidate.length >= 5 && candidate.toLowerCase() !== cleanTerm.toLowerCase()) {
      return candidate;
    }
  }

  // Pattern 2: "TERM (full name)"
  const p2 = new RegExp(`\\b${esc}\\s*\\(\\s*([A-Za-z][A-Za-z0-9\\-/,\\s]{4,75})\\s*\\)`, 'i');
  const m2 = p2.exec(fullText);
  if (m2?.[1]) {
    const candidate = m2[1].split(/[.;:!?]/)[0].trim();
    if (candidate.length >= 5 && candidate.toLowerCase() !== cleanTerm.toLowerCase()) {
      return candidate;
    }
  }
  return null;
}

const singleCache = new Map<string, TranslateResult>();
const MAX_CACHE_ENTRIES = 600;

function setCache(key: string, val: TranslateResult) {
  if (singleCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = singleCache.keys().next().value;
    if (firstKey) singleCache.delete(firstKey);
  }
  singleCache.set(key, val);
}

/**
 * Pure parser for Google translate_a/single?dt=t&dt=bd JSON response.
 */
export function parseGoogleSingleResponse(data: unknown): TranslateResult {
  if (!Array.isArray(data)) {
    throw new Error('Invalid Google translate single response');
  }
  const sentenceParts = Array.isArray(data[0]) ? data[0] : [];
  const translatedChunks: string[] = [];
  for (const part of sentenceParts) {
    if (Array.isArray(part) && typeof part[0] === 'string') {
      translatedChunks.push(part[0]);
    }
  }
  const translatedText = translatedChunks.join('').trim();
  const detectedSourceLang = typeof data[2] === 'string' ? data[2] : undefined;

  const dictEntries: Array<{ pos: string; terms: string[] }> = [];
  if (Array.isArray(data[1])) {
    for (const block of data[1]) {
      if (Array.isArray(block) && typeof block[0] === 'string' && Array.isArray(block[1])) {
        const terms = block[1].filter((t: unknown): t is string => typeof t === 'string').slice(0, 6);
        if (terms.length > 0) {
          dictEntries.push({ pos: block[0], terms });
        }
      }
    }
  }

  return {
    translatedText,
    detectedSourceLang,
    dictEntries: dictEntries.length > 0 ? dictEntries : undefined,
    engine: 'google',
  };
}

/**
 * Pure parser for Google translate_a/t?client=gtx JSON response.
 * Multi-q returns: [["译文1","en"], ["译文2","en"], ...] or ["译文1","en"] for single q.
 */
export function parseGoogleBatchResponse(data: unknown, expectedCount: number): string[] {
  if (!Array.isArray(data)) {
    throw new Error('Invalid Google translate batch response');
  }
  if (expectedCount === 1 && data.length > 0 && typeof data[0] === 'string') {
    return [data[0]];
  }
  const out: string[] = [];
  for (const item of data) {
    if (typeof item === 'string') {
      out.push(item);
    } else if (Array.isArray(item) && typeof item[0] === 'string') {
      out.push(item[0]);
    } else {
      out.push('');
    }
  }
  if (out.length !== expectedCount) {
    throw new Error(`Batch length mismatch: expected ${expectedCount}, got ${out.length}`);
  }
  return out;
}

async function fetchGoogleSingle(text: string, targetLang: string): Promise<TranslateResult> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&dt=bd`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: `q=${encodeURIComponent(text)}`,
  });
  if (!resp.ok) {
    throw new Error(`Google translate HTTP ${resp.status}`);
  }
  const data = await resp.json();
  return parseGoogleSingleResponse(data);
}

async function fetchGoogleBatchChunk(texts: string[], targetLang: string): Promise<string[]> {
  const params = new URLSearchParams();
  params.set('client', 'gtx');
  params.set('sl', 'auto');
  params.set('tl', targetLang);
  for (const t of texts) {
    params.append('q', t);
  }
  const url = `https://translate.googleapis.com/translate_a/t?${params.toString()}`;
  let resp: Response;
  if (url.length <= 3600) {
    resp = await fetch(url, { method: 'GET' });
  } else {
    const bodyParams = new URLSearchParams();
    for (const t of texts) bodyParams.append('q', t);
    resp = await fetch(
      `https://translate.googleapis.com/translate_a/t?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: bodyParams.toString(),
      }
    );
  }
  if (!resp.ok) {
    throw new Error(`Google batch HTTP ${resp.status}`);
  }
  const data = await resp.json();
  return parseGoogleBatchResponse(data, texts.length);
}

async function translateViaLlm(
  text: string,
  targetLang: string,
  settings: LlmSettings
): Promise<TranslateResult> {
  const langName = getLanguageLabel(targetLang);
  const translated = await streamLlmCompletion({
    settings,
    temperature: 0.1,
    messages: [
      {
        role: 'system',
        content: `你是一位专业学术翻译专家。请将用户提供的文本精准、自然地翻译为${langName}（${targetLang}）。只输出译文，不要加任何解释或引号。`,
      },
      { role: 'user', content: text },
    ],
  });
  return {
    translatedText: translated.trim(),
    engine: 'llm',
  };
}

export async function translateSingleText(
  text: string,
  targetLang: string,
  settings?: LlmSettings
): Promise<TranslateResult> {
  const trimmed = text.trim();
  if (!trimmed) {
    return { translatedText: '', engine: 'google' };
  }
  const cacheKey = `${targetLang}::${trimmed}`;
  const cached = singleCache.get(cacheKey);
  if (cached) return cached;

  try {
    const res = await fetchGoogleSingle(trimmed, targetLang);
    if (res.translatedText) {
      setCache(cacheKey, res);
      return res;
    }
    throw new Error('Empty Google translation');
  } catch (err) {
    const canUseLlm =
      Boolean(settings?.apiKey?.trim()) ||
      (settings?.authMode === 'hosted_trial' && Boolean(settings?.hostedProxyUrl?.trim()));
    if (canUseLlm && settings) {
      const llmRes = await translateViaLlm(trimmed, targetLang, settings);
      setCache(cacheKey, llmRes);
      return llmRes;
    }
    throw err;
  }
}

export async function translateBatchTexts(
  texts: string[],
  targetLang: string,
  settings?: LlmSettings
): Promise<string[]> {
  if (texts.length === 0) return [];
  const results = new Array<string>(texts.length).fill('');
  const pendingIndices: number[] = [];

  for (let i = 0; i < texts.length; i++) {
    const t = texts[i].trim();
    if (!t) {
      results[i] = '';
      continue;
    }
    const cached = singleCache.get(`${targetLang}::${t}`);
    if (cached) {
      results[i] = cached.translatedText;
    } else {
      pendingIndices.push(i);
    }
  }

  // Group into chunks of max 16 items and ~2600 chars
  let cursor = 0;
  while (cursor < pendingIndices.length) {
    const chunkIdx: number[] = [];
    const chunkTexts: string[] = [];
    let charCount = 0;

    while (cursor < pendingIndices.length && chunkIdx.length < 16) {
      const idx = pendingIndices[cursor];
      const txt = texts[idx].trim().slice(0, 1600);
      if (chunkIdx.length > 0 && charCount + txt.length > 2600) break;
      chunkIdx.push(idx);
      chunkTexts.push(txt);
      charCount += txt.length;
      cursor++;
    }

    try {
      const translatedChunk = await fetchGoogleBatchChunk(chunkTexts, targetLang);
      for (let j = 0; j < chunkIdx.length; j++) {
        const idx = chunkIdx[j];
        const out = translatedChunk[j] || chunkTexts[j];
        results[idx] = out;
        setCache(`${targetLang}::${texts[idx].trim()}`, {
          translatedText: out,
          engine: 'google',
        });
      }
    } catch {
      // Fallback per item
      for (let j = 0; j < chunkIdx.length; j++) {
        const idx = chunkIdx[j];
        try {
          const single = await translateSingleText(chunkTexts[j], targetLang, settings);
          results[idx] = single.translatedText;
        } catch {
          results[idx] = texts[idx];
        }
      }
    }
  }

  return results;
}
