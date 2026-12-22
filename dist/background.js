"use strict";
(() => {
  // src/lib/llm.ts
  function buildHostedHeaders(settings, paperKey, taskType) {
    const headers = {};
    if (settings.clientInstallId?.trim()) {
      headers["X-PM-Client-Id"] = settings.clientInstallId.trim();
    }
    if (paperKey?.trim()) {
      headers["X-PM-Paper-Key"] = paperKey.trim().slice(0, 240);
    }
    if (settings.licenseCode?.trim()) {
      headers["X-PM-License-Code"] = settings.licenseCode.trim();
    }
    if (taskType?.trim()) {
      headers["X-PM-Task"] = taskType.trim();
    }
    return headers;
  }
  function parseProxyErrorMessage(status, errText) {
    let code = "";
    let serverMessage = "";
    try {
      const parsed = JSON.parse(errText);
      code = String(parsed?.error?.code || "");
      serverMessage = String(parsed?.error?.message || "");
    } catch {
    }
    if (status === 402 || code === "TRIAL_EXHAUSTED") {
      return serverMessage || "免费体验额度已用完（最多 3 篇论文）。请点击右上角「⚙️ 设置」输入内测/订阅授权码解锁，或切换为「自填 API Key」模式继续使用。";
    }
    if (status === 429 && code === "DAILY_CAP_REACHED") {
      return serverMessage || "今日全站免费体验通道已达上限，请明日再试，或切换为「自填 API Key」模式继续使用。";
    }
    if (status === 401 || status === 403) {
      return serverMessage ? `授权验证失败 (${status})：${serverMessage}` : `API Key 或授权码无效 (${status})，请检查右上角「⚙️ 设置」。`;
    }
    return `API 请求失败 (${status}): ${serverMessage || errText.slice(0, 300) || "请稍后重试"}`;
  }
  function resolveEndpointConfig(settings, useVision = false) {
    const hostedUrl = (settings.hostedProxyUrl || "").trim().replace(/\/+$/, "");
    if (settings.authMode === "hosted_trial" && hostedUrl) {
      return {
        isHosted: true,
        isGeminiNative: false,
        apiKey: "hosted-proxy",
        baseUrl: hostedUrl,
        model: (settings.hostedModel || "deepseek-chat").trim()
      };
    }
    if (useVision && settings.enableVision) {
      if (settings.visionProvider === "same") {
        return {
          isHosted: false,
          isGeminiNative: settings.provider === "gemini",
          apiKey: settings.apiKey.trim(),
          baseUrl: settings.baseUrl.trim().replace(/\/+$/, ""),
          model: settings.model.trim()
        };
      }
      return {
        isHosted: false,
        isGeminiNative: settings.visionProvider === "gemini",
        apiKey: (settings.visionApiKey || settings.apiKey).trim(),
        baseUrl: settings.visionBaseUrl.trim().replace(/\/+$/, ""),
        model: settings.visionModel.trim()
      };
    }
    return {
      isHosted: false,
      isGeminiNative: settings.provider === "gemini",
      apiKey: settings.apiKey.trim(),
      baseUrl: settings.baseUrl.trim().replace(/\/+$/, ""),
      model: settings.model.trim()
    };
  }
  async function streamLlmCompletion(opts) {
    const cfg = resolveEndpointConfig(opts.settings, opts.useVisionEndpoint);
    if (opts.settings.authMode === "hosted_trial" && !cfg.isHosted) {
      throw new Error("请先点击右上角「⚙️ 设置」填写免 Key 代理地址，或切换为「自填 API Key」。");
    }
    if (!cfg.isHosted && !cfg.apiKey) {
      throw new Error("请先点击右上角「⚙️ 设置」填写你的 API Key，或切换至「☁️ 免 Key 体验 / 授权」。");
    }
    if (cfg.isGeminiNative) {
      return streamGeminiNative(cfg, opts);
    }
    return streamOpenAiCompatible(cfg, opts);
  }
  async function streamOpenAiCompatible(cfg, opts) {
    let endpoint = cfg.baseUrl;
    if (!endpoint.endsWith("/chat/completions")) {
      if (/\/v\d+$/.test(endpoint) || endpoint.includes("compatible-mode")) {
        endpoint = `${endpoint}/chat/completions`;
      } else if (endpoint === "https://api.deepseek.com") {
        endpoint = "https://api.deepseek.com/chat/completions";
      } else {
        endpoint = `${endpoint}/v1/chat/completions`;
      }
    }
    const formattedMessages = opts.messages.map((m) => {
      if (m.imageDataUrl && m.role === "user") {
        return {
          role: m.role,
          content: [
            { type: "text", text: m.content },
            { type: "image_url", image_url: { url: m.imageDataUrl } }
          ]
        };
      }
      return { role: m.role, content: m.content };
    });
    const body = {
      model: cfg.model,
      messages: formattedMessages,
      stream: true,
      temperature: opts.temperature ?? 0.3
    };
    if (opts.jsonMode && !cfg.model.includes("reasoner")) {
      body.response_format = { type: "json_object" };
    }
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${cfg.apiKey}`,
      ...cfg.isHosted ? buildHostedHeaders(opts.settings, opts.paperKey, opts.taskType) : {}
    };
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: opts.signal
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(
        cfg.isHosted ? parseProxyErrorMessage(response.status, errText) : `API 请求失败 (${response.status}): ${errText.slice(0, 300) || response.statusText}`
      );
    }
    if (!response.body) {
      const data = await response.json();
      const content = data?.choices?.[0]?.message?.content || "";
      opts.onToken?.(content, content);
      return content;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let fullText = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") continue;
        try {
          const parsed = JSON.parse(payload);
          const delta = parsed?.choices?.[0]?.delta?.content || "";
          if (delta) {
            fullText += delta;
            opts.onToken?.(delta, fullText);
          }
        } catch {
        }
      }
    }
    return fullText;
  }
  async function streamGeminiNative(cfg, opts) {
    const systemMsg = opts.messages.find((m) => m.role === "system");
    const chatMsgs = opts.messages.filter((m) => m.role !== "system");
    const contents = chatMsgs.map((m) => {
      const parts = [{ text: m.content }];
      if (m.imageDataUrl) {
        const match = m.imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (match) {
          parts.push({
            inline_data: {
              mime_type: match[1],
              data: match[2]
            }
          });
        }
      }
      return {
        role: m.role === "assistant" ? "model" : "user",
        parts
      };
    });
    const url = `${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(cfg.apiKey)}`;
    const body = {
      contents,
      generationConfig: {
        temperature: opts.temperature ?? 0.3,
        ...opts.jsonMode ? { responseMimeType: "application/json" } : {}
      }
    };
    if (systemMsg) {
      body.systemInstruction = { parts: [{ text: systemMsg.content }] };
    }
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: opts.signal
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`Gemini API 请求失败 (${response.status}): ${errText.slice(0, 300)}`);
    }
    if (!response.body) {
      throw new Error("Gemini API 未返回可读数据流");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let fullText = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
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
        }
      }
    }
    return fullText;
  }

  // src/lib/translate.ts
  var TRANSLATE_LANGUAGES = [
    { code: "zh-CN", label: "简体中文", nativeName: "简体中文" },
    { code: "zh-TW", label: "繁体中文", nativeName: "繁體中文" },
    { code: "en", label: "英语", nativeName: "English" },
    { code: "ja", label: "日语", nativeName: "日本語" },
    { code: "ko", label: "韩语", nativeName: "한국어" },
    { code: "fr", label: "法语", nativeName: "Français" },
    { code: "de", label: "德语", nativeName: "Deutsch" },
    { code: "es", label: "西班牙语", nativeName: "Español" },
    { code: "pt", label: "葡萄牙语", nativeName: "Português" },
    { code: "ru", label: "俄语", nativeName: "Русский" },
    { code: "ar", label: "阿拉伯语", nativeName: "العربية" },
    { code: "hi", label: "印地语", nativeName: "हिन्दी" },
    { code: "it", label: "意大利语", nativeName: "Italiano" },
    { code: "nl", label: "荷兰语", nativeName: "Nederlands" },
    { code: "tr", label: "土耳其语", nativeName: "Türkçe" },
    { code: "vi", label: "越南语", nativeName: "Tiếng Việt" },
    { code: "th", label: "泰语", nativeName: "ไทย" },
    { code: "id", label: "印尼语", nativeName: "Bahasa Indonesia" },
    { code: "ms", label: "马来语", nativeName: "Bahasa Melayu" },
    { code: "pl", label: "波兰语", nativeName: "Polski" },
    { code: "uk", label: "乌克兰语", nativeName: "Українська" },
    { code: "sv", label: "瑞典语", nativeName: "Svenska" },
    { code: "fa", label: "波斯语", nativeName: "فارسی" },
    { code: "he", label: "希伯来语", nativeName: "עברית" },
    { code: "bn", label: "孟加拉语", nativeName: "বাংলা" },
    { code: "ur", label: "乌尔都语", nativeName: "اردو" },
    { code: "el", label: "希腊语", nativeName: "Ελληνικά" },
    { code: "cs", label: "捷克语", nativeName: "Čeština" },
    { code: "ro", label: "罗马尼亚语", nativeName: "Română" },
    { code: "hu", label: "匈牙利语", nativeName: "Magyar" },
    { code: "da", label: "丹麦语", nativeName: "Dansk" },
    { code: "fi", label: "芬兰语", nativeName: "Suomi" },
    { code: "no", label: "挪威语", nativeName: "Norsk" },
    { code: "ta", label: "泰米尔语", nativeName: "தமிழ்" },
    { code: "te", label: "泰卢固语", nativeName: "తెలుగు" },
    { code: "sw", label: "斯瓦希里语", nativeName: "Kiswahili" },
    { code: "tl", label: "菲律宾语", nativeName: "Filipino" },
    { code: "bg", label: "保加利亚语", nativeName: "Български" },
    { code: "hr", label: "克罗地亚语", nativeName: "Hrvatski" },
    { code: "sk", label: "斯洛伐克语", nativeName: "Slovenčina" },
    { code: "sr", label: "塞尔维亚语", nativeName: "Српски" },
    { code: "ca", label: "加泰罗尼亚语", nativeName: "Català" }
  ];
  function getLanguageLabel(code) {
    const found = TRANSLATE_LANGUAGES.find((l) => l.code === code);
    return found ? `${found.label}` : code;
  }
  var singleCache = /* @__PURE__ */ new Map();
  var MAX_CACHE_ENTRIES = 600;
  function setCache(key, val) {
    if (singleCache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = singleCache.keys().next().value;
      if (firstKey) singleCache.delete(firstKey);
    }
    singleCache.set(key, val);
  }
  function parseGoogleSingleResponse(data) {
    if (!Array.isArray(data)) {
      throw new Error("Invalid Google translate single response");
    }
    const sentenceParts = Array.isArray(data[0]) ? data[0] : [];
    const translatedChunks = [];
    for (const part of sentenceParts) {
      if (Array.isArray(part) && typeof part[0] === "string") {
        translatedChunks.push(part[0]);
      }
    }
    const translatedText = translatedChunks.join("").trim();
    const detectedSourceLang = typeof data[2] === "string" ? data[2] : void 0;
    const dictEntries = [];
    if (Array.isArray(data[1])) {
      for (const block of data[1]) {
        if (Array.isArray(block) && typeof block[0] === "string" && Array.isArray(block[1])) {
          const terms = block[1].filter((t) => typeof t === "string").slice(0, 6);
          if (terms.length > 0) {
            dictEntries.push({ pos: block[0], terms });
          }
        }
      }
    }
    return {
      translatedText,
      detectedSourceLang,
      dictEntries: dictEntries.length > 0 ? dictEntries : void 0,
      engine: "google"
    };
  }
  function parseGoogleBatchResponse(data, expectedCount) {
    if (!Array.isArray(data)) {
      throw new Error("Invalid Google translate batch response");
    }
    if (expectedCount === 1 && data.length > 0 && typeof data[0] === "string") {
      return [data[0]];
    }
    const out = [];
    for (const item of data) {
      if (typeof item === "string") {
        out.push(item);
      } else if (Array.isArray(item) && typeof item[0] === "string") {
        out.push(item[0]);
      } else {
        out.push("");
      }
    }
    if (out.length !== expectedCount) {
      throw new Error(`Batch length mismatch: expected ${expectedCount}, got ${out.length}`);
    }
    return out;
  }
  async function fetchGoogleSingle(text, targetLang) {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&dt=bd`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: `q=${encodeURIComponent(text)}`
    });
    if (!resp.ok) {
      throw new Error(`Google translate HTTP ${resp.status}`);
    }
    const data = await resp.json();
    return parseGoogleSingleResponse(data);
  }
  async function fetchGoogleBatchChunk(texts, targetLang) {
    const params = new URLSearchParams();
    params.set("client", "gtx");
    params.set("sl", "auto");
    params.set("tl", targetLang);
    for (const t of texts) {
      params.append("q", t);
    }
    const url = `https://translate.googleapis.com/translate_a/t?${params.toString()}`;
    let resp;
    if (url.length <= 3600) {
      resp = await fetch(url, { method: "GET" });
    } else {
      const bodyParams = new URLSearchParams();
      for (const t of texts) bodyParams.append("q", t);
      resp = await fetch(
        `https://translate.googleapis.com/translate_a/t?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: bodyParams.toString()
        }
      );
    }
    if (!resp.ok) {
      throw new Error(`Google batch HTTP ${resp.status}`);
    }
    const data = await resp.json();
    return parseGoogleBatchResponse(data, texts.length);
  }
  async function translateViaLlm(text, targetLang, settings) {
    const langName = getLanguageLabel(targetLang);
    const translated = await streamLlmCompletion({
      settings,
      temperature: 0.1,
      messages: [
        {
          role: "system",
          content: `你是一位专业学术翻译专家。请将用户提供的文本精准、自然地翻译为${langName}（${targetLang}）。只输出译文，不要加任何解释或引号。`
        },
        { role: "user", content: text }
      ]
    });
    return {
      translatedText: translated.trim(),
      engine: "llm"
    };
  }
  async function translateSingleText(text, targetLang, settings) {
    const trimmed = text.trim();
    if (!trimmed) {
      return { translatedText: "", engine: "google" };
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
      throw new Error("Empty Google translation");
    } catch (err) {
      const canUseLlm = Boolean(settings?.apiKey?.trim()) || settings?.authMode === "hosted_trial" && Boolean(settings?.hostedProxyUrl?.trim());
      if (canUseLlm && settings) {
        const llmRes = await translateViaLlm(trimmed, targetLang, settings);
        setCache(cacheKey, llmRes);
        return llmRes;
      }
      throw err;
    }
  }
  async function translateBatchTexts(texts, targetLang, settings) {
    if (texts.length === 0) return [];
    const results = new Array(texts.length).fill("");
    const pendingIndices = [];
    for (let i = 0; i < texts.length; i++) {
      const t = texts[i].trim();
      if (!t) {
        results[i] = "";
        continue;
      }
      const cached = singleCache.get(`${targetLang}::${t}`);
      if (cached) {
        results[i] = cached.translatedText;
      } else {
        pendingIndices.push(i);
      }
    }
    let cursor = 0;
    while (cursor < pendingIndices.length) {
      const chunkIdx = [];
      const chunkTexts = [];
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
            engine: "google"
          });
        }
      } catch {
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

  // src/config/hosted.ts
  var DEFAULT_HOSTED_PROXY_URL = true ? "https://papermentor-proxy.caoyl0320.workers.dev".trim().replace(/\/+$/, "") : "";

  // src/lib/storage.ts
  var DEFAULT_SETTINGS = {
    provider: "deepseek",
    apiKey: "",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-chat",
    enableVision: false,
    visionProvider: "qwen_vl",
    visionApiKey: "",
    visionBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    visionModel: "qwen-vl-max",
    translateTargetLang: "zh-CN",
    translateMode: "bilingual",
    sciHubMirror: "https://sci-hub.se",
    easyScholarKey: "",
    authMode: DEFAULT_HOSTED_PROXY_URL ? "hosted_trial" : "byok",
    hostedProxyUrl: DEFAULT_HOSTED_PROXY_URL,
    licenseCode: "",
    hostedModel: "deepseek-chat",
    uiFontScale: 1.05,
    uiFontFamily: "sans",
    uiLineHeight: "normal"
  };
  var SETTINGS_KEY = "paper_mentor_llm_settings_v1";
  var METRICS_PREFIX = "paper_mentor_metrics_v1:";
  var METRICS_TTL_MS = 7 * 24 * 3600 * 1e3;
  var CGRAPH_TTL_MS = 3 * 24 * 3600 * 1e3;
  function generateInstallId() {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return `pm-${crypto.randomUUID()}`;
      }
    } catch {
    }
    return `pm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
  async function loadSettings() {
    const res = await chrome.storage.local.get(SETTINGS_KEY);
    const stored = res[SETTINGS_KEY] || {};
    const merged = { ...DEFAULT_SETTINGS, ...stored };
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
      if (DEFAULT_HOSTED_PROXY_URL && !(stored.apiKey || "").trim()) {
        merged.authMode = "hosted_trial";
      } else if ((stored.apiKey || "").trim()) {
        merged.authMode = "byok";
      }
      shouldPersist = true;
    }
    if (!merged.hostedModel) {
      merged.hostedModel = "deepseek-chat";
    }
    if (shouldPersist) {
      await chrome.storage.local.set({ [SETTINGS_KEY]: merged });
    }
    return merged;
  }
  async function loadCachedJournalMetrics(key) {
    const storageKey = METRICS_PREFIX + key.toLowerCase();
    const res = await chrome.storage.local.get(storageKey);
    const item = res[storageKey];
    if (!item) return null;
    if (Date.now() - item.updatedAt > METRICS_TTL_MS) return null;
    return item;
  }
  async function saveCachedJournalMetrics(key, metrics) {
    const storageKey = METRICS_PREFIX + key.toLowerCase();
    await chrome.storage.local.set({ [storageKey]: metrics });
  }

  // src/lib/metrics.ts
  var CURATED_JOURNAL_METRICS = {
    nature: { if: 50.5, jcr: "Q1", cas: "中科院1区 Top" },
    science: { if: 44.7, jcr: "Q1", cas: "中科院1区 Top" },
    cell: { if: 45.5, jcr: "Q1", cas: "中科院1区 Top" },
    "new england journal of medicine": { if: 96.2, jcr: "Q1", cas: "中科院1区 Top" },
    nejm: { if: 96.2, jcr: "Q1", cas: "中科院1区 Top" },
    lancet: { if: 98.4, jcr: "Q1", cas: "中科院1区 Top" },
    "the lancet": { if: 98.4, jcr: "Q1", cas: "中科院1区 Top" },
    jama: { if: 63.1, jcr: "Q1", cas: "中科院1区 Top" },
    bmj: { if: 93.6, jcr: "Q1", cas: "中科院1区 Top" },
    "nature medicine": { if: 58.7, jcr: "Q1", cas: "中科院1区 Top" },
    "nature biotechnology": { if: 33.1, jcr: "Q1", cas: "中科院1区 Top" },
    "nature methods": { if: 36.1, jcr: "Q1", cas: "中科院1区 Top" },
    "nature genetics": { if: 31.7, jcr: "Q1", cas: "中科院1区 Top" },
    "nature cell biology": { if: 17.3, jcr: "Q1", cas: "中科院1区 Top" },
    "nature immunology": { if: 27.7, jcr: "Q1", cas: "中科院1区 Top" },
    "nature neuroscience": { if: 21.2, jcr: "Q1", cas: "中科院1区 Top" },
    "nature cancer": { if: 23.5, jcr: "Q1", cas: "中科院1区 Top" },
    "nature metabolism": { if: 18.9, jcr: "Q1", cas: "中科院1区 Top" },
    "nature chemical biology": { if: 12.9, jcr: "Q1", cas: "中科院1区 Top" },
    "nature structural molecular biology": { if: 12.5, jcr: "Q1", cas: "中科院1区 Top" },
    "nature structural & molecular biology": { if: 12.5, jcr: "Q1", cas: "中科院1区 Top" },
    "nature microbiology": { if: 20.5, jcr: "Q1", cas: "中科院1区 Top" },
    "nature communications": { if: 14.7, jcr: "Q1", cas: "中科院1区 Top" },
    "nature aging": { if: 17, jcr: "Q1", cas: "中科院1区 Top" },
    "nature biomedical engineering": { if: 26.8, jcr: "Q1", cas: "中科院1区 Top" },
    "nature plants": { if: 15.8, jcr: "Q1", cas: "中科院1区 Top" },
    "nature ecology evolution": { if: 13.9, jcr: "Q1", cas: "中科院1区 Top" },
    "nature ecology & evolution": { if: 13.9, jcr: "Q1", cas: "中科院1区 Top" },
    "nature chemistry": { if: 19.2, jcr: "Q1", cas: "中科院1区 Top" },
    "nature materials": { if: 37.2, jcr: "Q1", cas: "中科院1区 Top" },
    "nature nanotechnology": { if: 38.1, jcr: "Q1", cas: "中科院1区 Top" },
    "nature reviews molecular cell biology": { if: 81.3, jcr: "Q1", cas: "中科院1区 Top" },
    "nature reviews genetics": { if: 39.1, jcr: "Q1", cas: "中科院1区 Top" },
    "nature reviews immunology": { if: 67.7, jcr: "Q1", cas: "中科院1区 Top" },
    "nature reviews cancer": { if: 72.5, jcr: "Q1", cas: "中科院1区 Top" },
    "nature reviews neuroscience": { if: 28.7, jcr: "Q1", cas: "中科院1区 Top" },
    "nature reviews drug discovery": { if: 122.7, jcr: "Q1", cas: "中科院1区 Top" },
    "nature reviews microbiology": { if: 69.2, jcr: "Q1", cas: "中科院1区 Top" },
    "nature reviews bioengineering": { if: 37, jcr: "Q1", cas: "中科院1区 Top" },
    "nature protocols": { if: 13.1, jcr: "Q1", cas: "中科院1区 Top" },
    "molecular cell": { if: 14.5, jcr: "Q1", cas: "中科院1区 Top" },
    "developmental cell": { if: 10.7, jcr: "Q1", cas: "中科院1区 Top" },
    "cancer cell": { if: 48.8, jcr: "Q1", cas: "中科院1区 Top" },
    immunity: { if: 25.5, jcr: "Q1", cas: "中科院1区 Top" },
    neuron: { if: 14.7, jcr: "Q1", cas: "中科院1区 Top" },
    "cell metabolism": { if: 27.7, jcr: "Q1", cas: "中科院1区 Top" },
    "cell stem cell": { if: 19.8, jcr: "Q1", cas: "中科院1区 Top" },
    "cell host microbe": { if: 20.6, jcr: "Q1", cas: "中科院1区 Top" },
    "cell host & microbe": { if: 20.6, jcr: "Q1", cas: "中科院1区 Top" },
    "cell chemical biology": { if: 6.6, jcr: "Q1", cas: "中科院1区 Top" },
    "cell systems": { if: 9, jcr: "Q1", cas: "中科院1区 Top" },
    "cell discovery": { if: 13, jcr: "Q1", cas: "中科院1区 Top" },
    "cell research": { if: 28.1, jcr: "Q1", cas: "中科院1区 Top" },
    "cell reports": { if: 7.5, jcr: "Q1", cas: "中科院2区 Top" },
    "cell reports medicine": { if: 11.7, jcr: "Q1", cas: "中科院1区 Top" },
    "cell genomics": { if: 11.1, jcr: "Q1", cas: "中科院1区 Top" },
    "current biology": { if: 8.1, jcr: "Q1", cas: "中科院1区 Top" },
    structure: { if: 4.4, jcr: "Q1", cas: "中科院2区" },
    "science advances": { if: 11.7, jcr: "Q1", cas: "中科院1区 Top" },
    "science translational medicine": { if: 15.8, jcr: "Q1", cas: "中科院1区 Top" },
    "science immunology": { if: 17.6, jcr: "Q1", cas: "中科院1区 Top" },
    "science signaling": { if: 6.7, jcr: "Q1", cas: "中科院2区" },
    pnas: { if: 9.4, jcr: "Q1", cas: "中科院1区 Top" },
    "proceedings of the national academy of sciences": { if: 9.4, jcr: "Q1", cas: "中科院1区 Top" },
    "proceedings of the national academy of sciences of the united states of america": { if: 9.4, jcr: "Q1", cas: "中科院1区 Top" },
    "embo journal": { if: 9.4, jcr: "Q1", cas: "中科院1区 Top" },
    "the embo journal": { if: 9.4, jcr: "Q1", cas: "中科院1区 Top" },
    "embo reports": { if: 6.5, jcr: "Q1", cas: "中科院1区" },
    "embo molecular medicine": { if: 9, jcr: "Q1", cas: "中科院1区 Top" },
    "molecular systems biology": { if: 7.7, jcr: "Q1", cas: "中科院1区" },
    elife: { if: 6.4, jcr: "Q1", cas: "中科院1区 Top" },
    "nucleic acids research": { if: 16.6, jcr: "Q1", cas: "中科院1区 Top" },
    "genome biology": { if: 10.1, jcr: "Q1", cas: "中科院1区 Top" },
    "genome research": { if: 6.2, jcr: "Q1", cas: "中科院1区" },
    "genome medicine": { if: 10.4, jcr: "Q1", cas: "中科院1区 Top" },
    "plos biology": { if: 7.8, jcr: "Q1", cas: "中科院1区 Top" },
    "plos genetics": { if: 4, jcr: "Q1", cas: "中科院2区" },
    "plos computational biology": { if: 3.8, jcr: "Q1", cas: "中科院2区" },
    "plos one": { if: 2.9, jcr: "Q1", cas: "中科院3区" },
    "journal of biological chemistry": { if: 4, jcr: "Q2", cas: "中科院2区" },
    jbc: { if: 4, jcr: "Q2", cas: "中科院2区" },
    "journal of cell biology": { if: 7.4, jcr: "Q1", cas: "中科院1区 Top" },
    "journal of experimental medicine": { if: 12.6, jcr: "Q1", cas: "中科院1区 Top" },
    "journal of clinical investigation": { if: 13.3, jcr: "Q1", cas: "中科院1区 Top" },
    "genes development": { if: 7.5, jcr: "Q1", cas: "中科院1区 Top" },
    "genes & development": { if: 7.5, jcr: "Q1", cas: "中科院1区 Top" },
    "molecular biology and evolution": { if: 11, jcr: "Q1", cas: "中科院1区 Top" },
    "trends in biochemical sciences": { if: 11.1, jcr: "Q1", cas: "中科院1区 Top" },
    "trends in cell biology": { if: 13, jcr: "Q1", cas: "中科院1区 Top" },
    "trends in genetics": { if: 13.6, jcr: "Q1", cas: "中科院1区 Top" },
    "trends in immunology": { if: 13.1, jcr: "Q1", cas: "中科院1区 Top" },
    "trends in microbiology": { if: 14, jcr: "Q1", cas: "中科院1区 Top" },
    "trends in neuroscience": { if: 14.6, jcr: "Q1", cas: "中科院1区 Top" },
    "trends in neurosciences": { if: 14.6, jcr: "Q1", cas: "中科院1区 Top" },
    // Chemistry & Materials
    jacs: { if: 14.4, jcr: "Q1", cas: "中科院1区 Top" },
    "advanced materials": { if: 27.4, jcr: "Q1", cas: "中科院1区 Top" },
    "chemical reviews": { if: 51.4, jcr: "Q1", cas: "中科院1区 Top" },
    "chemical society reviews": { if: 40.4, jcr: "Q1", cas: "中科院1区 Top" },
    "energy & environmental science": { if: 32.4, jcr: "Q1", cas: "中科院1区 Top" },
    "acs nano": { if: 15.8, jcr: "Q1", cas: "中科院1区 Top" },
    "nano letters": { if: 9.6, jcr: "Q1", cas: "中科院1区 Top" },
    // Clinical Medicine
    "journal of clinical oncology": { if: 42.1, jcr: "Q1", cas: "中科院1区 Top" },
    // Physics & CS/Engineering
    "physical review letters": { if: 8.1, jcr: "Q1", cas: "中科院1区 Top" },
    "physical review x": { if: 12.1, jcr: "Q1", cas: "中科院1区 Top" },
    "ieee transactions on pattern analysis and machine intelligence": { if: 20.8, jcr: "Q1", cas: "中科院1区 Top" },
    "trends in biotechnology": { if: 14.3, jcr: "Q1", cas: "中科院1区 Top" },
    "trends in plant science": { if: 17.3, jcr: "Q1", cas: "中科院1区 Top" },
    "protein cell": { if: 13.6, jcr: "Q1", cas: "中科院1区 Top" },
    "protein & cell": { if: 13.6, jcr: "Q1", cas: "中科院1区 Top" },
    "signal transduction and targeted therapy": { if: 40.8, jcr: "Q1", cas: "中科院1区 Top" },
    "national science review": { if: 16.3, jcr: "Q1", cas: "中科院1区 Top" },
    "molecular plant": { if: 17.1, jcr: "Q1", cas: "中科院1区 Top" },
    "plant cell": { if: 10, jcr: "Q1", cas: "中科院1区 Top" },
    "the plant cell": { if: 10, jcr: "Q1", cas: "中科院1区 Top" },
    "new phytologist": { if: 8.3, jcr: "Q1", cas: "中科院1区 Top" },
    bioinformatics: { if: 4.4, jcr: "Q1", cas: "中科院2区" },
    "briefings in bioinformatics": { if: 6.8, jcr: "Q1", cas: "中科院2区" },
    "bmc biology": { if: 4.4, jcr: "Q1", cas: "中科院2区" },
    "bmc genomics": { if: 3.5, jcr: "Q1", cas: "中科院2区" },
    "communications biology": { if: 5.2, jcr: "Q1", cas: "中科院2区" },
    iscience: { if: 4.6, jcr: "Q1", cas: "中科院2区" },
    "scientific reports": { if: 3.8, jcr: "Q1", cas: "中科院3区" },
    "advanced science": { if: 14.3, jcr: "Q1", cas: "中科院1区 Top" },
    "journal of the american chemical society": { if: 14.4, jcr: "Q1", cas: "中科院1区 Top" },
    "angewandte chemie international edition": { if: 16.1, jcr: "Q1", cas: "中科院1区 Top" },
    "chemical science": { if: 7.6, jcr: "Q1", cas: "中科院1区 Top" },
    "cancer discovery": { if: 29.7, jcr: "Q1", cas: "中科院1区 Top" },
    blood: { if: 21, jcr: "Q1", cas: "中科院1区 Top" },
    gut: { if: 23, jcr: "Q1", cas: "中科院1区 Top" },
    gastroenterology: { if: 25.7, jcr: "Q1", cas: "中科院1区 Top" },
    hepatology: { if: 12.9, jcr: "Q1", cas: "中科院1区 Top" },
    circulation: { if: 35.5, jcr: "Q1", cas: "中科院1区 Top" },
    "journal of hepatology": { if: 26.8, jcr: "Q1", cas: "中科院1区 Top" },
    "science bulletin": { if: 18.8, jcr: "Q1", cas: "中科院1区 Top" },
    "journal of molecular biology": { if: 4.7, jcr: "Q1", cas: "中科院2区" },
    biochemistry: { if: 2.9, jcr: "Q2", cas: "中科院3区" },
    "febs journal": { if: 4.5, jcr: "Q1", cas: "中科院2区" },
    "febs letters": { if: 3, jcr: "Q2", cas: "中科院3区" },
    "cell death differentiation": { if: 13.7, jcr: "Q1", cas: "中科院1区 Top" },
    "cell death & differentiation": { if: 13.7, jcr: "Q1", cas: "中科院1区 Top" },
    "cell death disease": { if: 8.1, jcr: "Q1", cas: "中科院1区 Top" },
    "cell death & disease": { if: 8.1, jcr: "Q1", cas: "中科院1区 Top" },
    "molecular therapy": { if: 12.1, jcr: "Q1", cas: "中科院1区 Top" },
    autophagy: { if: 14.6, jcr: "Q1", cas: "中科院1区 Top" },
    "nucleic acids res": { if: 16.6, jcr: "Q1", cas: "中科院1区 Top" },
    "nat commun": { if: 14.7, jcr: "Q1", cas: "中科院1区 Top" },
    "nat methods": { if: 36.1, jcr: "Q1", cas: "中科院1区 Top" },
    "nat biotechnol": { if: 33.1, jcr: "Q1", cas: "中科院1区 Top" },
    "nat med": { if: 58.7, jcr: "Q1", cas: "中科院1区 Top" },
    "nat genet": { if: 31.7, jcr: "Q1", cas: "中科院1区 Top" },
    "nat cell biol": { if: 17.3, jcr: "Q1", cas: "中科院1区 Top" },
    "nat immunol": { if: 27.7, jcr: "Q1", cas: "中科院1区 Top" },
    "nat neurosci": { if: 21.2, jcr: "Q1", cas: "中科院1区 Top" },
    "nat struct mol biol": { if: 12.5, jcr: "Q1", cas: "中科院1区 Top" },
    "mol cell": { if: 14.5, jcr: "Q1", cas: "中科院1区 Top" },
    "proc natl acad sci u s a": { if: 9.4, jcr: "Q1", cas: "中科院1区 Top" },
    "sci adv": { if: 11.7, jcr: "Q1", cas: "中科院1区 Top" },
    "j biol chem": { if: 4, jcr: "Q2", cas: "中科院2区" },
    "j cell biol": { if: 7.4, jcr: "Q1", cas: "中科院1区 Top" },
    "embo j": { if: 9.4, jcr: "Q1", cas: "中科院1区 Top" },
    "embo rep": { if: 6.5, jcr: "Q1", cas: "中科院1区" },
    "genome biol": { if: 10.1, jcr: "Q1", cas: "中科院1区 Top" },
    "cell rep": { if: 7.5, jcr: "Q1", cas: "中科院2区 Top" },
    "curr biol": { if: 8.1, jcr: "Q1", cas: "中科院1区 Top" }
  };
  function normalizeJournalName(name) {
    return name.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[.,:;!?'"’“”]/g, " ").replace(/\s+/g, " ").trim();
  }
  function lookupCuratedJournal(journalName) {
    if (!journalName) return null;
    const norm = normalizeJournalName(journalName);
    if (!norm) return null;
    if (CURATED_JOURNAL_METRICS[norm]) return CURATED_JOURNAL_METRICS[norm];
    const noThe = norm.replace(/^the\s+/, "");
    if (CURATED_JOURNAL_METRICS[noThe]) return CURATED_JOURNAL_METRICS[noThe];
    const noAmp = noThe.replace(/\s*&\s*/g, " ").replace(/\s+/g, " ").trim();
    if (CURATED_JOURNAL_METRICS[noAmp]) return CURATED_JOURNAL_METRICS[noAmp];
    const withAnd = noThe.replace(/\s*&\s*/g, " and ").replace(/\s+/g, " ").trim();
    if (CURATED_JOURNAL_METRICS[withAnd]) return CURATED_JOURNAL_METRICS[withAnd];
    return null;
  }
  function cleanDoi(raw) {
    if (!raw) return "";
    const m = raw.match(/10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/);
    return m ? m[0].replace(/[.,;)\]]+$/, "") : "";
  }
  async function fetchJsonSafe(url, timeoutMs = 8e3) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: "application/json" }
      });
      if (!resp.ok) return null;
      return await resp.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  async function fetchJournalMetricsAndOa(params) {
    const cleanedDoi = cleanDoi(params.doi || "");
    const cacheKey = cleanedDoi || normalizeJournalName(params.journal || params.title || "");
    if (!cacheKey) return null;
    try {
      const cached = await loadCachedJournalMetrics(cacheKey);
      if (cached && (!params.easyScholarKey || cached.ifSource === "easyscholar")) {
        return cached;
      }
    } catch {
    }
    let journalName = (params.journal || "").trim();
    let issn = (params.issn || "").trim();
    let resolvedDoi = cleanedDoi;
    let citedByCount;
    let oaPdfUrl;
    let openAlex2yr;
    let hIndex;
    if (resolvedDoi) {
      const cr = await fetchJsonSafe(`https://api.crossref.org/works/${encodeURIComponent(resolvedDoi)}`);
      const msg = cr?.message;
      if (msg) {
        if (!issn && Array.isArray(msg.ISSN) && msg.ISSN[0]) issn = String(msg.ISSN[0]);
        if (!journalName && Array.isArray(msg["container-title"]) && msg["container-title"][0]) {
          journalName = String(msg["container-title"][0]);
        }
        if (typeof msg["is-referenced-by-count"] === "number") {
          citedByCount = msg["is-referenced-by-count"];
        }
      }
    } else if (params.title && params.title.length > 10) {
      const cr = await fetchJsonSafe(
        `https://api.crossref.org/works?query.title=${encodeURIComponent(params.title.slice(0, 140))}&rows=1`
      );
      const first = cr?.message?.items?.[0];
      if (first?.DOI) {
        const candidateTitle = String(first.title?.[0] || "").toLowerCase();
        const targetWords = params.title.toLowerCase().split(/\W+/).filter((w) => w.length > 4);
        const hitCount = targetWords.filter((w) => candidateTitle.includes(w)).length;
        if (targetWords.length > 0 && hitCount / targetWords.length >= 0.55) {
          resolvedDoi = cleanDoi(String(first.DOI));
          if (!issn && Array.isArray(first.ISSN) && first.ISSN[0]) issn = String(first.ISSN[0]);
          if (!journalName && Array.isArray(first["container-title"]) && first["container-title"][0]) {
            journalName = String(first["container-title"][0]);
          }
          if (typeof first["is-referenced-by-count"] === "number") {
            citedByCount = first["is-referenced-by-count"];
          }
        }
      }
    }
    const oaPromise = resolvedDoi ? fetchJsonSafe(`https://api.unpaywall.org/v2/${encodeURIComponent(resolvedDoi)}?email=papermentor@example.org`) : Promise.resolve(null);
    const openAlexUrl = issn ? `https://api.openalex.org/sources/issn:${encodeURIComponent(issn)}?select=id,display_name,summary_stats,works_count,cited_by_count&mailto=papermentor@example.org` : journalName ? `https://api.openalex.org/sources?search=${encodeURIComponent(journalName)}&per-page=1&select=id,display_name,summary_stats&mailto=papermentor@example.org` : "";
    const openAlexPromise = openAlexUrl ? fetchJsonSafe(openAlexUrl) : Promise.resolve(null);
    const easyPromise = params.easyScholarKey?.trim() && journalName ? fetchJsonSafe(
      `https://www.easyscholar.cc/open/getPublicationRank?secretKey=${encodeURIComponent(params.easyScholarKey.trim())}&publicationName=${encodeURIComponent(journalName)}`
    ) : Promise.resolve(null);
    const [unpaywallData, oaSourceRaw, easyData] = await Promise.all([
      oaPromise,
      openAlexPromise,
      easyPromise
    ]);
    if (unpaywallData?.best_oa_location?.url_for_pdf) {
      oaPdfUrl = String(unpaywallData.best_oa_location.url_for_pdf);
    }
    const oaSource = oaSourceRaw?.results ? oaSourceRaw.results[0] : oaSourceRaw;
    if (oaSource?.summary_stats) {
      if (typeof oaSource.summary_stats["2yr_mean_citedness"] === "number") {
        openAlex2yr = Math.round(oaSource.summary_stats["2yr_mean_citedness"] * 10) / 10;
      }
      if (typeof oaSource.summary_stats.h_index === "number") {
        hIndex = oaSource.summary_stats.h_index;
      }
      if (!journalName && oaSource.display_name) {
        journalName = String(oaSource.display_name);
      }
    }
    const curated = lookupCuratedJournal(journalName);
    let impactFactor = curated?.if ?? openAlex2yr;
    let ifSource = curated ? "curated_jcr" : "openalex_2yr";
    let jcrQuartile = curated?.jcr;
    let casQuartile = curated?.cas;
    const officialRank = easyData?.data?.officialRank?.all;
    if (officialRank && typeof officialRank === "object") {
      const sciif = parseFloat(String(officialRank.sciif || ""));
      if (Number.isFinite(sciif) && sciif > 0) {
        impactFactor = Math.round(sciif * 10) / 10;
        ifSource = "easyscholar";
      }
      if (typeof officialRank.sci === "string" && /^Q[1-4]$/i.test(officialRank.sci.trim())) {
        jcrQuartile = officialRank.sci.trim().toUpperCase();
      }
      if (typeof officialRank.sciUp === "string" && officialRank.sciUp.trim()) {
        casQuartile = `中科院${officialRank.sciUp.trim()}`;
      } else if (typeof officialRank.sciBase === "string" && officialRank.sciBase.trim()) {
        casQuartile = `中科院${officialRank.sciBase.trim()}`;
      }
    }
    const metrics = {
      journal: journalName || params.journal || "Unknown Journal",
      issn: issn || void 0,
      impactFactor,
      ifSource,
      jcrQuartile,
      casQuartile,
      hIndex,
      citedByCount,
      oaPdfUrl,
      resolvedDoi: resolvedDoi || void 0,
      updatedAt: Date.now()
    };
    try {
      await saveCachedJournalMetrics(cacheKey, metrics);
    } catch {
    }
    return metrics;
  }

  // src/lib/zoteroConnector.ts
  var ZOTERO_CONNECTOR_BASES = [
    "http://127.0.0.1:23119/connector",
    "http://localhost:23119/connector"
  ];
  var ZOTERO_CONNECTOR_BASE = ZOTERO_CONNECTOR_BASES[0];
  var ZOTERO_API_HEADERS = {
    "Content-Type": "application/json",
    "X-Zotero-Connector-API-Version": "3"
  };
  function parseCreatorName(rawName) {
    const name = rawName.trim();
    if (name.includes(",")) {
      const [last, ...rest] = name.split(",");
      return {
        creatorType: "author",
        lastName: last.trim(),
        firstName: rest.join(",").trim()
      };
    }
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length <= 1) {
      return { creatorType: "author", firstName: "", lastName: name };
    }
    return {
      creatorType: "author",
      lastName: parts[parts.length - 1],
      firstName: parts.slice(0, -1).join(" ")
    };
  }
  function buildZoteroSaveItemsPayload(paper, opts) {
    const yearMatch = String(paper.publishedDate || "").match(/\b(19|20)\d{2}\b/);
    const dateStr = paper.publishedDate || (yearMatch ? yearMatch[0] : "");
    const attachments = [];
    if (opts.oaPdfUrl && /^https?:\/\//i.test(opts.oaPdfUrl)) {
      attachments.push({
        title: "Full Text PDF",
        url: opts.oaPdfUrl.trim(),
        mimeType: "application/pdf"
      });
    }
    const tags = [{ tag: "PaperMentor" }];
    if (paper.journal) {
      tags.push({ tag: paper.journal.trim() });
    }
    const item = {
      itemType: "journalArticle",
      title: (paper.title || "Untitled Paper").trim(),
      creators: (paper.authors || []).filter((a) => a.trim()).map(parseCreatorName),
      publicationTitle: (paper.journal || "").trim(),
      date: dateStr,
      DOI: (paper.doi || "").trim(),
      url: (paper.url || "").trim(),
      abstractNote: (paper.abstractText || "").replace(/\s+/g, " ").trim().slice(0, 4e3),
      attachments,
      notes: opts.notes || [],
      tags
    };
    return {
      sessionID: opts.sessionID,
      uri: paper.url || (paper.doi ? `https://doi.org/${paper.doi}` : "https://papermentor.app"),
      items: [item]
    };
  }
  async function fetchWithTimeout(url, init, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { credentials: "omit", ...init, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }
  function sleepMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  function describeFetchError(err) {
    if (!err) return "unknown error";
    if (err instanceof Error) {
      if (err.name === "AbortError") return "请求超时";
      return err.message || err.name;
    }
    return String(err);
  }
  async function probeZoteroDesktop(timeoutMs = 3e3) {
    let lastError = "";
    let lastStatus;
    for (let i = 0; i < ZOTERO_CONNECTOR_BASES.length; i++) {
      const base = ZOTERO_CONNECTOR_BASES[i];
      const maxAttempts = i === 0 ? 2 : 1;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const resp = await fetchWithTimeout(
            `${base}/ping`,
            {
              method: "POST",
              headers: ZOTERO_API_HEADERS,
              body: "{}"
            },
            timeoutMs
          );
          if (resp.ok) {
            return {
              ok: true,
              baseUrl: base,
              version: resp.headers?.get?.("X-Zotero-Version") || void 0,
              status: resp.status
            };
          }
          lastStatus = resp.status;
          lastError = `POST ${base}/ping -> HTTP ${resp.status}`;
        } catch (err) {
          lastError = `POST ${base}/ping -> ${describeFetchError(err)}`;
        }
        try {
          const resp = await fetchWithTimeout(
            `${base}/ping`,
            {
              method: "GET",
              headers: { "X-Zotero-Connector-API-Version": "3" }
            },
            timeoutMs
          );
          if (resp.ok) {
            return {
              ok: true,
              baseUrl: base,
              version: resp.headers?.get?.("X-Zotero-Version") || void 0,
              status: resp.status
            };
          }
          lastStatus = resp.status;
          lastError = `GET ${base}/ping -> HTTP ${resp.status}`;
        } catch (err) {
          lastError = `GET ${base}/ping -> ${describeFetchError(err)}`;
        }
        if (attempt < maxAttempts) {
          await sleepMs(120);
        }
      }
    }
    return {
      ok: false,
      status: lastStatus,
      error: lastError || "无法连接 127.0.0.1:23119 / localhost:23119"
    };
  }
  async function getZoteroSelectedCollection(timeoutMs = 3e3, baseUrl = ZOTERO_CONNECTOR_BASE) {
    try {
      const resp = await fetchWithTimeout(
        `${baseUrl}/getSelectedCollection`,
        {
          method: "POST",
          headers: ZOTERO_API_HEADERS,
          body: JSON.stringify({})
        },
        timeoutMs
      );
      if (!resp.ok) return null;
      const data = await resp.json();
      const targets = Array.isArray(data?.targets) ? data.targets.filter((t) => t?.id && t?.name).map((t) => ({
        id: String(t.id),
        name: String(t.name),
        level: Number(t.level || 0)
      })) : [];
      return {
        name: String(data?.name || data?.libraryName || "我的文库"),
        libraryName: data?.libraryName ? String(data.libraryName) : void 0,
        targets
      };
    } catch {
      return null;
    }
  }
  async function testZoteroDesktopConnection() {
    const probe = await probeZoteroDesktop(3e3);
    if (!probe.ok || !probe.baseUrl) {
      return {
        ok: false,
        error: probe.error || "无法连接 Zotero 本地服务（端口 23119）"
      };
    }
    const col = await getZoteroSelectedCollection(3e3, probe.baseUrl);
    return {
      ok: true,
      baseUrl: probe.baseUrl,
      version: probe.version,
      collectionName: col?.name || "我的文库",
      libraryName: col?.libraryName
    };
  }
  async function savePaperToZoteroDesktop(paper, opts) {
    const probe = await probeZoteroDesktop(3e3);
    if (!probe.ok) {
      return {
        ok: false,
        noteCount: 0,
        error: "ZOTERO_NOT_RUNNING",
        detail: probe.error
      };
    }
    const activeBase = probe.baseUrl || ZOTERO_CONNECTOR_BASE;
    const col = await getZoteroSelectedCollection(3e3, activeBase);
    const sessionID = `pm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const payload = buildZoteroSaveItemsPayload(paper, {
      sessionID,
      oaPdfUrl: opts.oaPdfUrl,
      notes: opts.notes
    });
    try {
      const resp = await fetchWithTimeout(
        `${activeBase}/saveItems`,
        {
          method: "POST",
          headers: ZOTERO_API_HEADERS,
          body: JSON.stringify(payload)
        },
        1e4
      );
      if (!resp.ok && resp.status !== 201) {
        const errText = await resp.text().catch(() => "");
        return {
          ok: false,
          baseUrl: activeBase,
          noteCount: 0,
          error: `Zotero 返回异常 (${resp.status}): ${errText.slice(0, 160)}`
        };
      }
      return {
        ok: true,
        sessionID,
        baseUrl: activeBase,
        collectionName: col?.name || "我的文库",
        libraryName: col?.libraryName,
        targets: col?.targets || [],
        noteCount: (opts.notes || []).length
      };
    } catch (err) {
      return {
        ok: false,
        baseUrl: activeBase,
        noteCount: 0,
        error: describeFetchError(err)
      };
    }
  }
  async function updateZoteroSessionTarget(sessionID, target, baseUrl = ZOTERO_CONNECTOR_BASE) {
    try {
      const resp = await fetchWithTimeout(
        `${baseUrl}/updateSession`,
        {
          method: "POST",
          headers: ZOTERO_API_HEADERS,
          body: JSON.stringify({ sessionID, target })
        },
        3e3
      );
      return resp.ok;
    } catch {
      return false;
    }
  }

  // src/background/index.ts
  chrome.runtime.onInstalled.addListener(() => {
    if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
      chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
    }
  });
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "OPEN_SIDE_PANEL") {
      const tabId = sender.tab?.id;
      const windowId = sender.tab?.windowId;
      if (tabId && chrome.sidePanel?.open) {
        if (message.figureId) {
          chrome.storage.session?.set({ pendingFocusFigureId: message.figureId, pendingFocusTimestamp: Date.now() }).catch(() => {
          });
        }
        if (message.targetTab) {
          chrome.storage.session?.set({ pendingTargetTab: message.targetTab, pendingFocusTimestamp: Date.now() }).catch(() => {
          });
        }
        if (message.askText) {
          chrome.storage.session?.set({ pendingAskText: message.askText, pendingFocusTimestamp: Date.now() }).catch(() => {
          });
        }
        chrome.sidePanel.open({ tabId }).then(() => {
          if (message.figureId) {
            setTimeout(() => {
              chrome.runtime.sendMessage({
                type: "FOCUS_FIGURE_IN_PANEL",
                figureId: message.figureId,
                tabId
              }).catch(() => {
              });
            }, 350);
          }
          if (message.targetTab) {
            setTimeout(() => {
              chrome.runtime.sendMessage({
                type: "SWITCH_TAB_IN_PANEL",
                targetTab: message.targetTab,
                tabId
              }).catch(() => {
              });
            }, 350);
          }
          if (message.askText) {
            setTimeout(() => {
              chrome.runtime.sendMessage({
                type: "ASK_MENTOR_ABOUT_TEXT",
                text: message.askText,
                tabId
              }).catch(() => {
              });
            }, 380);
          }
          sendResponse({ ok: true });
        }).catch((err) => {
          if (windowId) {
            chrome.sidePanel.open({ windowId }).then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, error: String(e) }));
          } else {
            sendResponse({ ok: false, error: String(err) });
          }
        });
        return true;
      }
    }
    if (message?.type === "TRANSLATE_TEXT") {
      loadSettings().then(
        (settings) => translateSingleText(String(message.text || ""), String(message.targetLang || "zh-CN"), settings)
      ).then((result) => sendResponse({ ok: true, result })).catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    if (message?.type === "TRANSLATE_BATCH") {
      loadSettings().then(
        (settings) => translateBatchTexts(
          Array.isArray(message.texts) ? message.texts : [],
          String(message.targetLang || "zh-CN"),
          settings
        )
      ).then((results) => sendResponse({ ok: true, results })).catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    if (message?.type === "FETCH_JOURNAL_METRICS") {
      loadSettings().then(
        (settings) => fetchJournalMetricsAndOa({
          journal: String(message.journal || ""),
          doi: message.doi ? String(message.doi) : void 0,
          title: message.title ? String(message.title) : void 0,
          issn: message.issn ? String(message.issn) : void 0,
          easyScholarKey: settings.easyScholarKey
        })
      ).then((metrics) => sendResponse({ ok: true, metrics })).catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    if (message?.type === "OPEN_PDF_VIEWER" && message.src) {
      const q = new URLSearchParams();
      q.set("src", String(message.src));
      if (message.paperKey) q.set("paperKey", String(message.paperKey));
      if (message.attId) q.set("attId", String(message.attId));
      if (message.title) q.set("title", String(message.title));
      chrome.tabs.create({ url: chrome.runtime.getURL(`pdf-viewer.html?${q.toString()}`), active: true });
      sendResponse({ ok: true });
      return true;
    }
    if (message?.type === "ZOTERO_SAVE_PAPER" && message.paper) {
      savePaperToZoteroDesktop(message.paper, {
        oaPdfUrl: message.oaPdfUrl ? String(message.oaPdfUrl) : void 0,
        notes: Array.isArray(message.notes) ? message.notes : []
      }).then((result) => sendResponse(result)).catch((err) => sendResponse({ ok: false, noteCount: 0, error: String(err) }));
      return true;
    }
    if (message?.type === "ZOTERO_TEST_CONNECTION") {
      testZoteroDesktopConnection().then((result) => sendResponse(result)).catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    if (message?.type === "ZOTERO_UPDATE_COLLECTION" && message.sessionID && message.target) {
      updateZoteroSessionTarget(
        String(message.sessionID),
        String(message.target),
        message.baseUrl ? String(message.baseUrl) : void 0
      ).then((ok) => sendResponse({ ok })).catch(() => sendResponse({ ok: false }));
      return true;
    }
    return false;
  });
})();
