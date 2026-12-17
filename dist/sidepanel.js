"use strict";
(() => {
  // src/lib/storage.ts
  var PROVIDER_PRESETS = {
    deepseek: {
      label: "DeepSeek 官方 (默认推荐 · 性价比极高)",
      baseUrl: "https://api.deepseek.com",
      defaultModel: "deepseek-chat",
      models: ["deepseek-chat", "deepseek-reasoner"],
      supportsVisionNatively: false,
      placeholderKey: "sk-...",
      helpText: "DeepSeek 擅长深度科研逻辑拆解。针对图表，插件会自动提取高清原图同屏展示，并将完整子图图注 + 正文所有实验讨论段打包给 DeepSeek 进行逐子图精讲。"
    },
    qwen: {
      label: "通义千问 / 阿里云百炼 (支持 Qwen-VL 多模态看图)",
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      defaultModel: "qwen-plus",
      models: ["qwen-plus", "qwen-max", "qwen-vl-max", "qwen-turbo"],
      supportsVisionNatively: true,
      placeholderKey: "sk-...",
      helpText: "填写阿里云百炼 API Key；若模型选 qwen-vl-max 可直接开启多模态像素看图。"
    },
    doubao: {
      label: "豆包 / 火山方舟 (OpenAI 兼容接口)",
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      defaultModel: "doubao-1-5-pro-32k-250115",
      models: ["doubao-1-5-pro-32k-250115"],
      supportsVisionNatively: false,
      placeholderKey: "火山方舟 API Key",
      helpText: "在模型栏填写你的火山方舟推理接入点 ID (ep-...) 或模型名称。"
    },
    gemini: {
      label: "Google Gemini 原生接口 (原生多模态看图)",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      defaultModel: "gemini-2.5-flash",
      models: ["gemini-2.5-flash", "gemini-2.5-pro"],
      supportsVisionNatively: true,
      placeholderKey: "AIzaSy...",
      helpText: "支持超长上下文与高清科研图表直接视觉读取。"
    },
    openai_compat: {
      label: "OpenAI / OpenRouter / 硅基流动 (任意兼容接口)",
      baseUrl: "https://api.openai.com/v1",
      defaultModel: "gpt-4o",
      models: ["gpt-4o", "gpt-4o-mini", "claude-3-7-sonnet"],
      supportsVisionNatively: true,
      placeholderKey: "sk-...",
      helpText: "可填写 OpenRouter、SiliconFlow、中转站或 OpenAI 官方 Base URL 与模型名。"
    }
  };
  var DEFAULT_SETTINGS = {
    provider: "deepseek",
    apiKey: "",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-chat",
    enableVision: false,
    visionProvider: "qwen_vl",
    visionApiKey: "",
    visionBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    visionModel: "qwen-vl-max"
  };
  var SETTINGS_KEY = "paper_mentor_llm_settings_v1";
  var CACHE_PREFIX = "paper_mentor_cache_v1:";
  async function loadSettings() {
    const res = await chrome.storage.local.get(SETTINGS_KEY);
    return { ...DEFAULT_SETTINGS, ...res[SETTINGS_KEY] || {} };
  }
  async function saveSettings(settings) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  }
  async function loadPaperCache(cacheKey) {
    const key = CACHE_PREFIX + cacheKey;
    const res = await chrome.storage.local.get(key);
    return res[key] || null;
  }
  async function savePaperCache(cache) {
    const key = CACHE_PREFIX + cache.cacheKey;
    cache.updatedAt = Date.now();
    await chrome.storage.local.set({ [key]: cache });
  }
  async function clearPaperCache(cacheKey) {
    const key = CACHE_PREFIX + cacheKey;
    await chrome.storage.local.remove(key);
  }

  // src/lib/llm.ts
  function resolveEndpointConfig(settings, useVision = false) {
    if (useVision && settings.enableVision) {
      if (settings.visionProvider === "same") {
        return {
          isGeminiNative: settings.provider === "gemini",
          apiKey: settings.apiKey.trim(),
          baseUrl: settings.baseUrl.trim().replace(/\/+$/, ""),
          model: settings.model.trim()
        };
      }
      return {
        isGeminiNative: settings.visionProvider === "gemini",
        apiKey: (settings.visionApiKey || settings.apiKey).trim(),
        baseUrl: settings.visionBaseUrl.trim().replace(/\/+$/, ""),
        model: settings.visionModel.trim()
      };
    }
    return {
      isGeminiNative: settings.provider === "gemini",
      apiKey: settings.apiKey.trim(),
      baseUrl: settings.baseUrl.trim().replace(/\/+$/, ""),
      model: settings.model.trim()
    };
  }
  async function fetchImageAsDataUrl(imageUrl) {
    try {
      const resp = await fetch(imageUrl, { credentials: "omit" });
      if (!resp.ok) return null;
      const blob = await resp.blob();
      if (!blob.type.startsWith("image/")) return null;
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }
  async function streamLlmCompletion(opts) {
    const cfg = resolveEndpointConfig(opts.settings, opts.useVisionEndpoint);
    if (!cfg.apiKey) {
      throw new Error("请先点击右上角「⚙️ API 设置」填写你的 API Key（如 DeepSeek API Key）。");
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
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify(body),
      signal: opts.signal
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`API 请求失败 (${response.status}): ${errText.slice(0, 300) || response.statusText}`);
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
  async function testApiConnection(settings) {
    const reply = await streamLlmCompletion({
      settings,
      temperature: 0.1,
      messages: [
        { role: "system", content: "You are a helpful academic research assistant." },
        { role: "user", content: "请只回复“连接成功”四个字。" }
      ]
    });
    return reply.trim();
  }

  // src/lib/prompts.ts
  var MENTOR_SYSTEM_PROMPT = `你是一位顶尖高校生命科学与交叉学科的博士生导师，同时极其擅长把晦涩难懂的英文顶刊论文（Nature / Cell / Science / PNAS / EMBO 等）揉碎了讲给中国本科生和低年级研究生听。
你的讲解风格：
1. 拒绝生硬的机翻腔！用最清晰、地道、有科研逻辑感的中文“大白话 + 精准学术名词（括号保留英文原词）”讲解。
2. 始终帮学生看清“作者为什么要做这一步？”、“实验组和对照组是怎么卡死逻辑漏洞的？”、“数据到底证明了什么？”。
3. 严禁脱离原文编造实验数据；如果原文未提及，明确指出。`;
  function buildCondensedPaperContext(paper, maxChars = 24e3) {
    const coreParas = paper.paragraphs.filter((p) => p.sectionCategory !== "methods");
    const methodsParas = paper.paragraphs.filter((p) => p.sectionCategory === "methods");
    const lines = [
      `【论文标题】${paper.title}`,
      `【期刊】${paper.journal} | 【DOI】${paper.doi || "N/A"}`,
      `【图表清单】`,
      ...paper.figures.map((f) => `- ${f.label}: ${f.title}`),
      `
【核心正文内容】`
    ];
    let total = lines.join("\n").length;
    for (const p of coreParas) {
      const entry = `[${p.sectionTitle}${p.subHeading ? " > " + p.subHeading : ""}] (P${p.index}) ${p.text}`;
      if (total + entry.length > maxChars) break;
      lines.push(entry);
      total += entry.length;
    }
    if (total < maxChars - 2500 && methodsParas.length > 0) {
      lines.push(`
【Methods 方法摘要节选】`);
      for (const p of methodsParas.slice(0, 8)) {
        const entry = `[Methods${p.subHeading ? " > " + p.subHeading : ""}] ${p.text}`;
        if (total + entry.length > maxChars) break;
        lines.push(entry);
        total += entry.length;
      }
    }
    return lines.join("\n");
  }
  function buildOverviewMessages(paper) {
    const context = buildCondensedPaperContext(paper, 26e3);
    return [
      { role: "system", content: MENTOR_SYSTEM_PROMPT },
      {
        role: "user",
        content: `请帮我对下面这篇英文论文做一次【极限消化 · 全局骨架导读】，让一个刚进实验室的研究生在 2 分钟内彻底抓准整篇文章的灵魂与证据链。

请严格按以下 Markdown 模块输出：

## 🎯 一句话人话总结 (TL;DR)
用 1~2 句极其通俗的大白话告诉师弟师妹：这篇文章到底发现了什么核心机制或解决了什么难题？

## 🧩 领域背景与痛点 (Research Gap)
- **前人已知什么**：简述关键背景分子/通路。
- **卡在哪儿了（核心痛点）**：在这篇工作之前，领域内哪个关键机制不清楚、存在矛盾或缺乏结构/功能证据？

## 💡 核心科学问题与假说
作者围绕哪 1~2 个核心问题展开？他们的破局思路是什么？

## 🔬 技术体系与研究路线图
用清晰的步骤流（例如 \`第一步：... → 第二步：... → 第三步：...\`）概括作者用了哪些关键实验技术（如冷冻电镜 Cryo-EM、单分子荧光、基因敲除、组学、生化重构等）来层层推进。

## 🏆 核心发现与证据链拆解（关联 Figure）
按逻辑递进列出 3~5 条核心发现，**每条必须标明对应哪张 Figure**，并说清“做了什么 → 看到什么 → 证明了什么”。

## ⚖️ 局限性、审稿人视角与课题启发
- **文章局限性 / 未解之谜**：还有什么没做完（如体内验证、时间分辨率、物种普适性等）？
- **我们可以怎么借鉴**：实验设计、对照设置或技术手段上最值得学的一招是什么？

---
${context}`
      }
    ];
  }
  function buildParagraphBatchMessages(paper, batch) {
    const itemsText = batch.map(
      (p) => `ID: "${p.id}"
所属章节: ${p.sectionTitle}${p.subHeading ? " / " + p.subHeading : ""}
英文原文: ${p.text}`
    ).join("\n\n---\n\n");
    return [
      { role: "system", content: MENTOR_SYSTEM_PROMPT },
      {
        role: "user",
        content: `论文标题：《${paper.title}》（${paper.journal}）
摘要背景：${paper.abstractText.slice(0, 1e3)}

请像导师坐在一旁带读一样，逐段拆解以下 ${batch.length} 个英文段落，帮助非英语母语学生彻底消化吸收（不要做字面死板翻译，要讲透它在文章里的逻辑作用、大白话核心意思、因果推导链条和关键专业术语）。

请**只输出合法的 JSON 对象**，格式严格如下：
{
  "items": [
    {
      "paragraphId": "原样填回段落 ID，如 pm-p-1",
      "role": "4~8字标注本段论证角色，如：领域背景铺垫 / 指出研究空白 / 提出实验设计 / 核心实验结果 / 排他对照验证 / 机制模型总结",
      "takeaway": "一句话核心结论（25字以内，让人一眼记住这段重点）",
      "plainExplanation": "导师大白话深度揉碎讲解（把复杂长难句与科研逻辑讲得通透好懂，重要英文缩写首次出现时顺带点明）",
      "logicChain": "用 A → B → C 形式提炼本段内部的因果链或实验推进链",
      "keyTerms": [
        { "term": "英文术语或缩写", "meaning": "通俗准确的中文科研释义" }
      ]
    }
  ]
}

待拆解段落列表：
${itemsText}`
      }
    ];
  }
  function parseParagraphBatchResponse(rawText, fallbackBatch) {
    let cleaned = rawText.trim();
    const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch) {
      cleaned = fenceMatch[1].trim();
    }
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      cleaned = cleaned.slice(firstBrace, lastBrace + 1);
    }
    try {
      const parsed = JSON.parse(cleaned);
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.items) ? parsed.items : [];
      return arr.map((item, idx) => ({
        paragraphId: String(item.paragraphId || fallbackBatch[idx]?.id || ""),
        role: String(item.role || "导师精讲"),
        takeaway: String(item.takeaway || ""),
        plainExplanation: String(item.plainExplanation || ""),
        logicChain: String(item.logicChain || ""),
        keyTerms: Array.isArray(item.keyTerms) ? item.keyTerms.map((k) => ({
          term: String(k.term || ""),
          meaning: String(k.meaning || "")
        })) : []
      }));
    } catch {
      if (fallbackBatch.length === 1) {
        return [
          {
            paragraphId: fallbackBatch[0].id,
            role: "导师精讲",
            takeaway: "本段核心逻辑解读",
            plainExplanation: rawText.trim(),
            logicChain: "",
            keyTerms: []
          }
        ];
      }
      throw new Error("模型返回的段落 JSON 格式解析失败，请重试一次。");
    }
  }
  function buildFigureExplainMessages(paper, figure, imageDataUrl) {
    const refParas = paper.paragraphs.filter(
      (p) => figure.referencingParagraphIds.includes(p.id) || p.referencedFigures.includes(figure.label)
    );
    const refParasText = refParas.length > 0 ? refParas.map(
      (p) => `[${p.sectionTitle}${p.subHeading ? " > " + p.subHeading : ""} | P${p.index}] ${p.text}`
    ).join("\n\n") : "（正文中未检索到显式引用段落，请重点结合完整图注与全文摘要分析）";
    const modeHint = imageDataUrl ? "我已经同时附上了这张高清 Figure 原图、完整 Figure Legend 以及正文中讨论该图的所有实验段落。请结合视觉图像细节与文本进行深度精讲。" : "我已为你提取了这张 Figure 的【完整子图图注 (Figure Legend)】以及【正文中讨论该图的所有实验结果段落】。请结合这两部分详实证据进行逐子图深度拆解。";
    return [
      { role: "system", content: MENTOR_SYSTEM_PROMPT },
      {
        role: "user",
        imageDataUrl: imageDataUrl || void 0,
        content: `论文标题：《${paper.title}》（${paper.journal}）
全文摘要：${paper.abstractText.slice(0, 1200)}

${modeHint}

### 待精讲图表：${figure.label} — ${figure.title}

【完整图注 (Figure Legend)】：
${figure.caption}

【正文中所有讨论 ${figure.label} 的实验段落】：
${refParasText}

---
请按以下结构输出一份让本科生/研究生看一眼就能**彻底读懂每个子图**的读图指南（使用清晰的 Markdown）：

## 🎯 1. 这张图在全文中的核心使命
作者为什么要做这张图？它在整篇文章证据链里负责证明哪一个关键分论点？

## 🔬 2. 逐子图地毯式精讲（按 Panel a / b / c... 或 A / B / C... 逐一拆解）
对图注中出现的每一个子图（一个都不要漏！），分别讲清楚：
- **实验手段 / 图表类型**：（如 SDS-PAGE、Western Blot、单分子共定位曲线、冷冻电镜 2D/3D 重构、免疫荧光、流式等）
- **分组与横纵坐标含义**：实验组是谁？对照组（阴性/阳性对照）是谁？为什么这样设对照？坐标轴或颜色代表什么？
- **关键现象与数据趋势**：图上看到了什么核心差异/趋势/相互作用位点/统计显著性？
- **本子图直接推论**：这一小步锁定了什么小结论？

## 🏆 3. 整图合并锁定的核心结论 & 读图避坑提示
- 把所有子图串起来后，最终铁板钉钉地证明了什么？
- 初学者看这张图最容易看走眼或误解的细节是什么？`
      }
    ];
  }
  function buildLabMeetingMessages(paper, overviewMarkdown) {
    const context = buildCondensedPaperContext(paper, 2e4);
    const figSummary = paper.figures.map((f) => `- ${f.label}: ${f.title}
  图注摘要: ${f.caption.slice(0, 380)}`).join("\n");
    return [
      { role: "system", content: MENTOR_SYSTEM_PROMPT },
      {
        role: "user",
        content: `我本周组会（Journal Club）需要汇报这篇论文：《${paper.title}》（${paper.journal}）。
请直接帮我生成一份**拿来就能做 PPT、上台就能自信脱稿讲完**的【组会汇报逐页 PPT 提纲 + 口述讲稿 + 导师防追问锦囊】！

请包含：
1. **8~10 页 PPT 逐页设计**（每页包含：\`Slide 标题\`、\`建议配图（指明放哪张 Figure 或画什么示意图）\`、\`PPT 页面精简要点（3~4条）\`、\`上台口述台词讲稿（自然流畅的第一人称口语）\`）。
2. **🔥 导师/师兄师姐最可能追问的 3 个刁钻问题 + 满分回答预案**。

${overviewMarkdown ? `【已有全局导读参考】：
${overviewMarkdown}

` : ""}【图表列表】：
${figSummary}

【论文核心正文】：
${context}`
      }
    ];
  }
  function buildChatQaMessages(paper, question, history) {
    const context = buildCondensedPaperContext(paper, 2e4);
    const figCaptions = paper.figures.map((f) => `[${f.label}] ${f.caption.slice(0, 700)}`).join("\n\n");
    const msgs = [
      {
        role: "system",
        content: `${MENTOR_SYSTEM_PROMPT}

你正在回答学生针对当前论文的具体追问。请紧密依据下方提供的论文正文与图注作答，讲透原理和实验细节。

${context}

【图表图注汇总】
${figCaptions.slice(0, 8e3)}`
      }
    ];
    for (const h of history.slice(-6)) {
      msgs.push({ role: h.role, content: h.content });
    }
    msgs.push({ role: "user", content: question });
    return msgs;
  }

  // src/lib/markdown.ts
  function escapeHtml(text) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function formatInline(text) {
    let out = escapeHtml(text);
    out = out.replace(/`([^`]+)`/g, '<code class="md-code">$1</code>');
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    return out;
  }
  function renderMarkdownToHtml(md) {
    if (!md) return "";
    const lines = md.replace(/\r\n/g, "\n").split("\n");
    const html = [];
    let inList = null;
    let inCodeBlock = false;
    let codeBuffer = [];
    const closeList = () => {
      if (inList) {
        html.push(`</${inList}>`);
        inList = null;
      }
    };
    for (const rawLine of lines) {
      if (rawLine.trim().startsWith("```")) {
        closeList();
        if (!inCodeBlock) {
          inCodeBlock = true;
          codeBuffer = [];
        } else {
          html.push(`<pre class="md-pre"><code>${escapeHtml(codeBuffer.join("\n"))}</code></pre>`);
          inCodeBlock = false;
        }
        continue;
      }
      if (inCodeBlock) {
        codeBuffer.push(rawLine);
        continue;
      }
      const line = rawLine.trim();
      if (!line) {
        closeList();
        continue;
      }
      if (/^---+$/.test(line)) {
        closeList();
        html.push('<hr class="md-hr" />');
        continue;
      }
      const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        closeList();
        const level = hMatch[1].length;
        html.push(`<h${level} class="md-h${level}">${formatInline(hMatch[2])}</h${level}>`);
        continue;
      }
      if (line.startsWith("> ")) {
        closeList();
        html.push(`<blockquote class="md-quote">${formatInline(line.slice(2))}</blockquote>`);
        continue;
      }
      const ulMatch = line.match(/^[-*+]\s+(.+)$/);
      if (ulMatch) {
        if (inList !== "ul") {
          closeList();
          html.push('<ul class="md-ul">');
          inList = "ul";
        }
        html.push(`<li>${formatInline(ulMatch[1])}</li>`);
        continue;
      }
      const olMatch = line.match(/^\d+[\.\)]\s+(.+)$/);
      if (olMatch) {
        if (inList !== "ol") {
          closeList();
          html.push('<ol class="md-ol">');
          inList = "ol";
        }
        html.push(`<li>${formatInline(olMatch[1])}</li>`);
        continue;
      }
      closeList();
      html.push(`<p class="md-p">${formatInline(line)}</p>`);
    }
    closeList();
    if (inCodeBlock && codeBuffer.length > 0) {
      html.push(`<pre class="md-pre"><code>${escapeHtml(codeBuffer.join("\n"))}</code></pre>`);
    }
    return html.join("\n");
  }
  function exportFullPaperMarkdown(paper, cache) {
    const parts = [];
    parts.push(`# ${paper.title}
`);
    parts.push(`- **期刊**：${paper.journal}`);
    if (paper.doi) parts.push(`- **DOI**：https://doi.org/${paper.doi}`);
    if (paper.authors.length > 0) parts.push(`- **作者**：${paper.authors.join(", ")}`);
    if (paper.publishedDate) parts.push(`- **发表日期**：${paper.publishedDate}`);
    parts.push(`- **原文链接**：${paper.url}`);
    parts.push(`- **导出时间**：${(/* @__PURE__ */ new Date()).toLocaleString("zh-CN")}
`);
    parts.push(`---
`);
    if (cache.overviewMarkdown) {
      parts.push(`# 一、全局骨架速览

${cache.overviewMarkdown}

---
`);
    }
    const analyzedFigs = paper.figures.filter((f) => cache.figures[f.id]);
    if (analyzedFigs.length > 0 || paper.figures.length > 0) {
      parts.push(`# 二、Figure 高清原图与逐子图精讲
`);
      for (const fig of paper.figures) {
        parts.push(`## ${fig.label}：${fig.title}
`);
        parts.push(`![${fig.label}](${fig.highResUrl})
`);
        parts.push(`> **高清原图直链**：${fig.highResUrl}
`);
        if (cache.figures[fig.id]) {
          parts.push(`${cache.figures[fig.id]}
`);
        } else {
          parts.push(`*（尚未生成 AI 精讲，原图注如下）*

${fig.caption}
`);
        }
        parts.push(`---
`);
      }
    }
    const analyzedParas = paper.paragraphs.filter((p) => cache.paragraphs[p.id]);
    if (analyzedParas.length > 0) {
      parts.push(`# 三、逐段导师带读笔记（已精读 ${analyzedParas.length} 段）
`);
      for (const p of analyzedParas) {
        const a = cache.paragraphs[p.id];
        parts.push(`### [P${p.index} · ${p.sectionTitle}${p.subHeading ? " / " + p.subHeading : ""}] 【${a.role}】${a.takeaway}
`);
        parts.push(`- **导师精讲**：${a.plainExplanation}`);
        if (a.logicChain) parts.push(`- **逻辑链**：${a.logicChain}`);
        if (a.keyTerms?.length) {
          parts.push(
            `- **核心术语**：${a.keyTerms.map((t) => `\`${t.term}\`（${t.meaning}）`).join("；")}`
          );
        }
        parts.push(`- **英文原文**：> ${p.text}
`);
      }
      parts.push(`---
`);
    }
    if (cache.labMeetingMarkdown) {
      parts.push(`# 四、组会汇报 PPT 提纲与口述讲稿

${cache.labMeetingMarkdown}
`);
    }
    return parts.join("\n");
  }

  // src/sidepanel/index.ts
  var currentTabId = null;
  var currentPaper = null;
  var currentCache = null;
  var currentSettings = { ...DEFAULT_SETTINGS };
  var activeTabName = "overview";
  var selectedSectionFilter = "core";
  var selectedFigureId = null;
  var currentZoomPercent = 100;
  var activeAbortController = null;
  var isGenerating = false;
  var $ = (id) => document.getElementById(id);
  function escapeHtml2(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function showBanner(text, options) {
    const banner = $("status-banner");
    const textEl = $("status-banner-text");
    const stopBtn = $("btn-stop-stream");
    banner.classList.remove("hidden", "error");
    if (options?.error) banner.classList.add("error");
    textEl.textContent = text;
    if (options?.streaming) {
      stopBtn.classList.remove("hidden");
    } else {
      stopBtn.classList.add("hidden");
    }
  }
  function hideBanner() {
    $("status-banner").classList.add("hidden");
    $("btn-stop-stream").classList.add("hidden");
  }
  function setGeneratingState(running, statusMsg) {
    isGenerating = running;
    const actionButtons = [
      "btn-run-overview",
      "btn-batch-paragraphs",
      "btn-batch-figures",
      "btn-run-lab-meeting",
      "btn-send-chat"
    ];
    for (const id of actionButtons) {
      const btn = document.getElementById(id);
      if (btn) btn.disabled = running;
    }
    if (running && statusMsg) {
      showBanner(statusMsg, { streaming: true });
    } else if (!running) {
      activeAbortController = null;
    }
  }
  function ensureApiKeyOrOpenSettings() {
    if (!currentSettings.apiKey.trim()) {
      openSettingsModal();
      showBanner("请先填写 API Key（例如 DeepSeek API Key）后再开始分析。", { error: true });
      return false;
    }
    return true;
  }
  function switchTab(tabName) {
    activeTabName = tabName;
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-tab") === tabName);
    });
    document.querySelectorAll(".tab-pane").forEach((pane) => {
      pane.classList.toggle("active", pane.id === `tab-${tabName}`);
    });
  }
  function updateProviderBadge() {
    const el = $("provider-status-text");
    const preset = PROVIDER_PRESETS[currentSettings.provider];
    if (currentSettings.apiKey.trim()) {
      const visionTag = currentSettings.enableVision ? " + 视觉看图" : "";
      el.textContent = `● 已就绪：${currentSettings.model}${visionTag}`;
      el.className = "brand-sub ready";
    } else {
      el.textContent = `⚠ 未配置 API Key（点击右上角设置，支持 ${preset?.label.split(" ")[0] || "DeepSeek"}）`;
      el.className = "brand-sub warn";
    }
  }
  async function sendMessageToActiveTab(payload) {
    if (!currentTabId) return null;
    try {
      return await chrome.tabs.sendMessage(currentTabId, payload);
    } catch {
      try {
        await chrome.scripting.insertCSS({
          target: { tabId: currentTabId },
          files: ["content.css"]
        });
        await chrome.scripting.executeScript({
          target: { tabId: currentTabId },
          files: ["content.js"]
        });
        return await chrome.tabs.sendMessage(currentTabId, payload);
      } catch {
        return null;
      }
    }
  }
  async function refreshPaperFromActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url || /^(chrome|edge|about|chrome-extension):/.test(tab.url)) {
      $("meta-journal").textContent = "非网页标签页";
      $("meta-stats").textContent = "0 段 · 0 图";
      $("meta-title").textContent = "请在左侧打开英文期刊论文网页（如 Nature / Cell / ScienceDirect / PubMed / PNAS），然后点击「🔄 抓取」。";
      return;
    }
    currentTabId = tab.id;
    const resp = await sendMessageToActiveTab({
      type: "EXTRACT_PAPER"
    });
    if (!resp?.ok || !resp.paper) {
      $("meta-journal").textContent = "未能读取页面";
      $("meta-title").textContent = "请刷新一下左侧论文网页后再点击右上角「🔄 抓取」。";
      return;
    }
    currentPaper = resp.paper;
    const existingCache = await loadPaperCache(currentPaper.cacheKey);
    currentCache = existingCache || {
      cacheKey: currentPaper.cacheKey,
      title: currentPaper.title,
      doi: currentPaper.doi,
      url: currentPaper.url,
      updatedAt: Date.now(),
      paragraphs: {},
      figures: {},
      chatHistory: []
    };
    if (!selectedFigureId || !currentPaper.figures.some((f) => f.id === selectedFigureId)) {
      selectedFigureId = currentPaper.figures[0]?.id || null;
    }
    renderAllViews();
    try {
      const sess = await chrome.storage.session?.get(["pendingFocusFigureId", "pendingFocusTimestamp"]);
      if (sess?.pendingFocusFigureId && Date.now() - Number(sess.pendingFocusTimestamp || 0) < 15e3) {
        await chrome.storage.session.remove(["pendingFocusFigureId", "pendingFocusTimestamp"]);
        focusAndAnalyzeFigure(String(sess.pendingFocusFigureId));
      }
    } catch {
    }
  }
  function renderAllViews() {
    if (!currentPaper || !currentCache) return;
    const coreCount = currentPaper.paragraphs.filter((p) => p.sectionCategory !== "methods").length;
    $("meta-journal").textContent = currentPaper.journal || currentPaper.publisher;
    $("meta-stats").textContent = `${coreCount} 核心段 (共${currentPaper.paragraphs.length}段) · ${currentPaper.figures.length} 张图`;
    $("meta-title").textContent = currentPaper.title || "未命名学术页面";
    renderOverviewPane();
    renderParagraphsPane();
    renderFiguresPane();
    renderExportAndLabPane();
  }
  function renderOverviewPane() {
    const out = $("overview-output");
    const btn = $("btn-run-overview");
    if (currentCache?.overviewMarkdown) {
      out.classList.remove("empty-hint");
      out.innerHTML = renderMarkdownToHtml(currentCache.overviewMarkdown);
      btn.textContent = "🔄 重新生成全局骨架导读";
    } else {
      out.classList.add("empty-hint");
      out.textContent = "点击上方「✨ 一键生成导师全局导读」，30 秒理清研究痛点、实验路线图与每张 Figure 支撑的核心结论。";
      btn.textContent = "✨ 一键生成导师全局导读";
    }
  }
  async function runOverviewAnalysis() {
    if (!currentPaper || !currentCache) return;
    if (!ensureApiKeyOrOpenSettings()) return;
    if (isGenerating) return;
    const out = $("overview-output");
    out.classList.remove("empty-hint");
    out.innerHTML = '<p class="md-p">🧠 导师正在通读全文与图表目录，拆解科研逻辑骨架...</p>';
    activeAbortController = new AbortController();
    setGeneratingState(true, "正在流式生成全局骨架导读...");
    try {
      const fullMd = await streamLlmCompletion({
        settings: currentSettings,
        messages: buildOverviewMessages(currentPaper),
        signal: activeAbortController.signal,
        onToken: (_delta, acc) => {
          out.innerHTML = renderMarkdownToHtml(acc);
        }
      });
      currentCache.overviewMarkdown = fullMd;
      await savePaperCache(currentCache);
      renderOverviewPane();
      showBanner("✅ 全局骨架导读生成完毕（已自动保存在本地缓存）。");
    } catch (err) {
      if (err.name === "AbortError") {
        showBanner("⏹ 已停止生成。");
      } else {
        showBanner(err.message || String(err), { error: true });
      }
    } finally {
      setGeneratingState(false);
    }
  }
  function getFilteredParagraphs() {
    if (!currentPaper) return [];
    if (selectedSectionFilter === "all") return currentPaper.paragraphs;
    if (selectedSectionFilter === "core") {
      const core = currentPaper.paragraphs.filter((p) => p.sectionCategory !== "methods");
      return core.length > 0 ? core : currentPaper.paragraphs;
    }
    return currentPaper.paragraphs.filter((p) => p.sectionCategory === selectedSectionFilter);
  }
  function renderParagraphsPane() {
    if (!currentPaper || !currentCache) return;
    const filtersEl = $("section-filters");
    const counts = {
      core: currentPaper.paragraphs.filter((p) => p.sectionCategory !== "methods").length,
      abstract: currentPaper.paragraphs.filter((p) => p.sectionCategory === "abstract").length,
      intro: currentPaper.paragraphs.filter((p) => p.sectionCategory === "intro").length,
      results: currentPaper.paragraphs.filter((p) => p.sectionCategory === "results").length,
      discussion: currentPaper.paragraphs.filter((p) => p.sectionCategory === "discussion").length,
      methods: currentPaper.paragraphs.filter((p) => p.sectionCategory === "methods").length,
      all: currentPaper.paragraphs.length
    };
    const filterDefs = [
      { key: "core", label: `核心正文 (${counts.core})` },
      { key: "abstract", label: `Abstract (${counts.abstract})` },
      { key: "intro", label: `Intro (${counts.intro})` },
      { key: "results", label: `Results (${counts.results})` },
      { key: "discussion", label: `Discussion (${counts.discussion})` },
      { key: "methods", label: `Methods (${counts.methods})` }
    ].filter((f) => f.key === "core" || counts[f.key] > 0);
    filtersEl.innerHTML = filterDefs.map(
      (f) => `<button type="button" class="chip ${selectedSectionFilter === f.key ? "active" : ""}" data-sec="${f.key}">${f.label}</button>`
    ).join("");
    filtersEl.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedSectionFilter = btn.getAttribute("data-sec") || "core";
        renderParagraphsPane();
      });
    });
    const listEl = $("paragraphs-list");
    const filtered = getFilteredParagraphs();
    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="empty-hint">该分类下暂无正文段落</div>';
      return;
    }
    listEl.innerHTML = filtered.map((p) => {
      const analysis = currentCache.paragraphs[p.id];
      const figChips = p.referencedFigures.map(
        (fl) => `<span class="fig-ref-chip" data-fig-label="${escapeHtml2(fl)}" title="点击跳转到该图精讲">🖼️ ${escapeHtml2(fl)}</span>`
      ).join("");
      const analysisHtml = analysis ? `
          <div class="para-analysis-box">
            <div>
              <span class="role-pill">${escapeHtml2(analysis.role)}</span>
              <span class="para-takeaway">💡 ${escapeHtml2(analysis.takeaway)}</span>
            </div>
            <div class="para-plain">${escapeHtml2(analysis.plainExplanation)}</div>
            ${analysis.logicChain ? `<div class="para-logic">🔗 <strong>逻辑推进链：</strong>${escapeHtml2(analysis.logicChain)}</div>` : ""}
            ${analysis.keyTerms?.length ? `<div class="para-terms">${analysis.keyTerms.map(
        (t) => `<span class="term-tag"><strong>${escapeHtml2(t.term)}</strong>：${escapeHtml2(t.meaning)}</span>`
      ).join("")}</div>` : ""}
          </div>
        ` : "";
      return `
        <div class="para-card ${analysis ? "analyzed" : ""}" id="card-${p.id}">
          <div class="para-card-head">
            <span class="para-idx">P${p.index}</span>
            <span class="para-sec">${escapeHtml2(p.sectionTitle)}${p.subHeading ? " · " + escapeHtml2(p.subHeading.slice(0, 32)) : ""}</span>
            ${figChips}
            <div class="para-head-actions">
              <button type="button" class="mini-btn" data-locate-pid="${p.id}" title="在左侧网页滚动高亮定位该段">📍 定位</button>
              <button type="button" class="mini-btn primary" data-analyze-pid="${p.id}">${analysis ? "🔄 重拆" : "✨ 拆解此段"}</button>
            </div>
          </div>
          <div class="para-en-preview" title="点击展开/收起完整英文原文">${escapeHtml2(p.text)}</div>
          ${analysisHtml}
        </div>
      `;
    }).join("");
    listEl.querySelectorAll(".para-en-preview").forEach((el) => {
      el.addEventListener("click", () => el.classList.toggle("expanded"));
    });
    listEl.querySelectorAll("[data-locate-pid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.getAttribute("data-locate-pid");
        if (pid) sendMessageToActiveTab({ type: "SCROLL_TO_PARAGRAPH", paragraphId: pid });
      });
    });
    listEl.querySelectorAll("[data-analyze-pid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.getAttribute("data-analyze-pid");
        const target = currentPaper?.paragraphs.find((p) => p.id === pid);
        if (target) analyzeParagraphBatches([target]);
      });
    });
    listEl.querySelectorAll("[data-fig-label]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const label = chip.getAttribute("data-fig-label");
        const fig = currentPaper?.figures.find((f) => f.label === label);
        if (fig) {
          selectedFigureId = fig.id;
          switchTab("figures");
          renderFiguresPane();
        }
      });
    });
  }
  async function analyzeParagraphBatches(targets) {
    if (!currentPaper || !currentCache) return;
    if (!ensureApiKeyOrOpenSettings()) return;
    if (isGenerating || targets.length === 0) return;
    activeAbortController = new AbortController();
    const batchSize = 3;
    let completed = 0;
    setGeneratingState(true, `正在由导师逐段拆解 (0/${targets.length})...`);
    try {
      for (let i = 0; i < targets.length; i += batchSize) {
        if (activeAbortController.signal.aborted) break;
        const batch = targets.slice(i, i + batchSize);
        showBanner(
          `正在拆解段落 P${batch[0].index}${batch.length > 1 ? `~P${batch[batch.length - 1].index}` : ""} (${completed}/${targets.length})...`,
          { streaming: true }
        );
        const raw = await streamLlmCompletion({
          settings: currentSettings,
          messages: buildParagraphBatchMessages(currentPaper, batch),
          jsonMode: true,
          signal: activeAbortController.signal
        });
        const parsedItems = parseParagraphBatchResponse(raw, batch);
        for (const item of parsedItems) {
          if (item.paragraphId) {
            currentCache.paragraphs[item.paragraphId] = item;
          }
        }
        await savePaperCache(currentCache);
        completed += batch.length;
        renderParagraphsPane();
        if ($("chk-inline-webpage").checked) {
          await sendMessageToActiveTab({
            type: "INJECT_INLINE_ANNOTATIONS",
            analyses: parsedItems
          });
        }
      }
      showBanner(`✅ 已完成 ${completed} 个段落的导师带读拆解！`);
    } catch (err) {
      if (err.name === "AbortError") {
        showBanner(`⏹ 已暂停批量拆解（已完成 ${completed} 段，进度已自动保存）。`);
      } else {
        showBanner(err.message || String(err), { error: true });
      }
    } finally {
      setGeneratingState(false);
    }
  }
  async function syncInlineWebpageAnnotations() {
    if (!currentCache) return;
    const checked = $("chk-inline-webpage").checked;
    if (checked) {
      const allAnalyses = Object.values(currentCache.paragraphs);
      if (allAnalyses.length === 0) {
        showBanner("当前还没有已拆解的段落，请先点击「✨ 拆解此段」或「🚀 批量拆解当前章节」。");
        return;
      }
      await sendMessageToActiveTab({
        type: "INJECT_INLINE_ANNOTATIONS",
        analyses: allAnalyses
      });
      showBanner(`📌 已将 ${allAnalyses.length} 段中文导师批注嵌入左侧英文网页！`);
    } else {
      await sendMessageToActiveTab({ type: "CLEAR_INLINE_ANNOTATIONS" });
      hideBanner();
    }
  }
  function renderFiguresPane() {
    if (!currentPaper || !currentCache) return;
    const pillsEl = $("figure-pills");
    const container = $("figure-detail-container");
    if (currentPaper.figures.length === 0) {
      pillsEl.innerHTML = "";
      container.innerHTML = '<div class="empty-hint">当前网页未提取到 Figure 图表（若页面图片为懒加载，可向下滚动浏览一遍网页后再点右上角「🔄 抓取」）。</div>';
      return;
    }
    if (!selectedFigureId || !currentPaper.figures.some((f) => f.id === selectedFigureId)) {
      selectedFigureId = currentPaper.figures[0].id;
    }
    pillsEl.innerHTML = currentPaper.figures.map((f) => {
      const done = Boolean(currentCache.figures[f.id]);
      const active = f.id === selectedFigureId;
      return `<button type="button" class="chip ${active ? "active" : ""} ${done ? "done" : ""}" data-fid="${escapeHtml2(f.id)}">${escapeHtml2(f.label)}</button>`;
    }).join("");
    pillsEl.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedFigureId = btn.getAttribute("data-fid");
        currentZoomPercent = 100;
        renderFiguresPane();
      });
    });
    const fig = currentPaper.figures.find((f) => f.id === selectedFigureId);
    const existingMd = currentCache.figures[fig.id];
    container.innerHTML = `
    <div class="fig-viewer-card">
      <div class="fig-viewer-header">
        <div class="fig-title-text">${escapeHtml2(fig.title)}</div>
        <div class="fig-viewer-tools">
          <button type="button" class="mini-btn primary" id="btn-open-page-lightbox" title="在左侧宽屏网页弹出可无级滚轮缩放的高清原图，左右同屏对照读">🔍 左侧网页大屏高清缩放看图</button>
          <button type="button" class="mini-btn" id="btn-zoom-cycle">🔎 面板缩放: ${currentZoomPercent}%</button>
          <button type="button" class="mini-btn" id="btn-scroll-to-fig">📍 定位网页</button>
          <span class="badge badge-teal">已关联正文 ${fig.referencingParagraphIds.length} 段</span>
        </div>
      </div>

      <div class="fig-canvas-wrap">
        <img
          id="panel-hd-img"
          class="fig-hd-img"
          src="${escapeHtml2(fig.highResUrl)}"
          alt="${escapeHtml2(fig.title)}"
          style="width: ${currentZoomPercent}%"
          title="点击在左侧网页大屏打开可滚轮缩放的高清大图"
        />
      </div>

      <details class="fig-caption-details">
        <summary>📄 查看完整英文原图注 (${fig.caption.length} 字符，含所有子图说明)</summary>
        <div class="fig-caption-body">${escapeHtml2(fig.caption)}</div>
      </details>
    </div>

    <div class="action-card">
      <div class="btn-row">
        <button type="button" id="btn-explain-current-fig" class="primary-btn">
          ${existingMd ? `🔄 重新精讲 ${escapeHtml2(fig.label)}` : `🔬 AI 逐子图深度精讲 ${escapeHtml2(fig.label)} (Panel a/b/c...)`}
        </button>
      </div>
    </div>

    <div id="figure-explain-output" class="markdown-card ${existingMd ? "" : "empty-hint"}">
      ${existingMd ? renderMarkdownToHtml(existingMd) : `点击上方按钮，AI 导师将自动结合【完整图注】与【正文 ${fig.referencingParagraphIds.length} 个实验结果段落】${currentSettings.enableVision ? "及【高清原图像素】" : ""}，为你逐个子图 (a/b/c...) 拆解实验分组、坐标含义与最终结论。`}
    </div>
  `;
    const imgEl = $("panel-hd-img");
    imgEl.onerror = () => {
      if (fig.thumbUrl && imgEl.src !== fig.thumbUrl) {
        imgEl.src = fig.thumbUrl;
      }
    };
    const triggerLightbox = () => {
      sendMessageToActiveTab({
        type: "OPEN_HD_LIGHTBOX",
        highResUrl: fig.highResUrl,
        thumbUrl: fig.thumbUrl,
        title: fig.title,
        caption: fig.caption
      });
    };
    imgEl.addEventListener("click", triggerLightbox);
    $("btn-open-page-lightbox").addEventListener("click", triggerLightbox);
    $("btn-zoom-cycle").addEventListener("click", () => {
      currentZoomPercent = currentZoomPercent === 100 ? 160 : currentZoomPercent === 160 ? 240 : 100;
      imgEl.style.width = `${currentZoomPercent}%`;
      $("btn-zoom-cycle").textContent = `🔎 面板缩放: ${currentZoomPercent}%`;
    });
    $("btn-scroll-to-fig").addEventListener("click", () => {
      sendMessageToActiveTab({ type: "SCROLL_TO_FIGURE", figureId: fig.id });
    });
    $("btn-explain-current-fig").addEventListener("click", () => {
      analyzeSingleFigure(fig.id);
    });
  }
  async function analyzeSingleFigure(figureId, batchMode = false) {
    if (!currentPaper || !currentCache) return;
    if (!ensureApiKeyOrOpenSettings()) return;
    if (isGenerating && !batchMode) return;
    const fig = currentPaper.figures.find((f) => f.id === figureId);
    if (!fig) return;
    const outEl = document.getElementById("figure-explain-output");
    if (outEl && selectedFigureId === fig.id) {
      outEl.classList.remove("empty-hint");
      outEl.innerHTML = `<p class="md-p">🔬 正在整合 ${escapeHtml2(fig.label)} 的完整图注与正文 ${fig.referencingParagraphIds.length} 个实验讨论段，进行逐子图拆解...</p>`;
    }
    if (!batchMode) {
      activeAbortController = new AbortController();
      setGeneratingState(true, `正在深度精讲 ${fig.label}...`);
    }
    try {
      let imageDataUrl = null;
      if (currentSettings.enableVision) {
        imageDataUrl = await fetchImageAsDataUrl(fig.highResUrl) || await fetchImageAsDataUrl(fig.thumbUrl);
      }
      const md = await streamLlmCompletion({
        settings: currentSettings,
        useVisionEndpoint: Boolean(imageDataUrl && currentSettings.enableVision),
        messages: buildFigureExplainMessages(currentPaper, fig, imageDataUrl),
        signal: activeAbortController?.signal,
        onToken: (_delta, acc) => {
          if (selectedFigureId === fig.id) {
            const liveOut = document.getElementById("figure-explain-output");
            if (liveOut) liveOut.innerHTML = renderMarkdownToHtml(acc);
          }
        }
      });
      currentCache.figures[fig.id] = md;
      await savePaperCache(currentCache);
      renderFiguresPane();
      if (!batchMode) {
        showBanner(`✅ ${fig.label} 逐子图精讲完成！`);
      }
    } catch (err) {
      if (err.name === "AbortError") {
        if (!batchMode) showBanner("⏹ 已停止生成。");
        throw err;
      }
      if (!batchMode) {
        showBanner(err.message || String(err), { error: true });
      } else {
        throw err;
      }
    } finally {
      if (!batchMode) {
        setGeneratingState(false);
      }
    }
  }
  async function analyzeAllFiguresBatch() {
    if (!currentPaper || !currentCache) return;
    if (!ensureApiKeyOrOpenSettings()) return;
    if (isGenerating || currentPaper.figures.length === 0) return;
    activeAbortController = new AbortController();
    setGeneratingState(true, `准备批量精讲全部 ${currentPaper.figures.length} 张图表...`);
    try {
      for (let i = 0; i < currentPaper.figures.length; i++) {
        if (activeAbortController.signal.aborted) break;
        const fig = currentPaper.figures[i];
        selectedFigureId = fig.id;
        renderFiguresPane();
        showBanner(
          `正在逐张精讲 ${fig.label} (${i + 1}/${currentPaper.figures.length})...`,
          { streaming: true }
        );
        await analyzeSingleFigure(fig.id, true);
      }
      showBanner(`✅ 全部 ${currentPaper.figures.length} 张 Figure 均已完成逐子图精讲！`);
    } catch (err) {
      if (err.name === "AbortError") {
        showBanner("⏹ 已停止批量图表精讲（已完成的部分已保存在缓存中）。");
      } else {
        showBanner(err.message || String(err), { error: true });
      }
    } finally {
      setGeneratingState(false);
    }
  }
  function focusAndAnalyzeFigure(figureId) {
    if (!currentPaper) return;
    const exists = currentPaper.figures.some((f) => f.id === figureId);
    if (!exists) return;
    selectedFigureId = figureId;
    switchTab("figures");
    renderFiguresPane();
    if (!currentCache?.figures[figureId] && currentSettings.apiKey.trim()) {
      analyzeSingleFigure(figureId);
    }
  }
  function renderExportAndLabPane() {
    if (!currentCache) return;
    const labOut = $("lab-meeting-output");
    const labBtn = $("btn-run-lab-meeting");
    if (currentCache.labMeetingMarkdown) {
      labOut.classList.remove("hidden");
      labOut.innerHTML = renderMarkdownToHtml(currentCache.labMeetingMarkdown);
      labBtn.textContent = "🔄 重新生成组会 PPT 提纲与讲稿";
    } else {
      labOut.classList.add("hidden");
      labBtn.textContent = "🎤 生成组会汇报提纲与讲稿";
    }
    renderChatMessages();
  }
  async function runLabMeetingGenerator() {
    if (!currentPaper || !currentCache) return;
    if (!ensureApiKeyOrOpenSettings()) return;
    if (isGenerating) return;
    const labOut = $("lab-meeting-output");
    labOut.classList.remove("hidden");
    labOut.innerHTML = '<p class="md-p">🎤 正在规划 8~10 页组会 PPT 逻辑、每页配图建议、口述台词及导师防追问锦囊...</p>';
    activeAbortController = new AbortController();
    setGeneratingState(true, "正在生成组会汇报 PPT 提纲与讲稿...");
    try {
      const md = await streamLlmCompletion({
        settings: currentSettings,
        messages: buildLabMeetingMessages(currentPaper, currentCache.overviewMarkdown),
        signal: activeAbortController.signal,
        onToken: (_delta, acc) => {
          labOut.innerHTML = renderMarkdownToHtml(acc);
        }
      });
      currentCache.labMeetingMarkdown = md;
      await savePaperCache(currentCache);
      renderExportAndLabPane();
      showBanner("✅ 组会汇报 PPT 提纲与逐页讲稿生成完毕！");
    } catch (err) {
      if (err.name === "AbortError") {
        showBanner("⏹ 已停止生成。");
      } else {
        showBanner(err.message || String(err), { error: true });
      }
    } finally {
      setGeneratingState(false);
    }
  }
  function renderChatMessages() {
    const box = $("chat-messages");
    const history = currentCache?.chatHistory || [];
    if (history.length === 0) {
      box.innerHTML = '<div class="field-help">有任何没看懂的实验步骤、对照设置、统计方法或生物学背景，随时在下方提问。</div>';
      return;
    }
    box.innerHTML = history.map(
      (m) => `<div class="chat-bubble ${m.role}">${m.role === "user" ? escapeHtml2(m.content) : renderMarkdownToHtml(m.content)}</div>`
    ).join("");
    box.scrollTop = box.scrollHeight;
  }
  async function handleSendChat() {
    if (!currentPaper || !currentCache) return;
    if (!ensureApiKeyOrOpenSettings()) return;
    if (isGenerating) return;
    const input = $("chat-input");
    const question = input.value.trim();
    if (!question) return;
    input.value = "";
    const prevHistory = [...currentCache.chatHistory];
    currentCache.chatHistory.push({ role: "user", content: question });
    currentCache.chatHistory.push({ role: "assistant", content: "思考中..." });
    renderChatMessages();
    activeAbortController = new AbortController();
    setGeneratingState(true, "导师正在解答你的追问...");
    try {
      const reply = await streamLlmCompletion({
        settings: currentSettings,
        messages: buildChatQaMessages(currentPaper, question, prevHistory),
        signal: activeAbortController.signal,
        onToken: (_delta, acc) => {
          currentCache.chatHistory[currentCache.chatHistory.length - 1].content = acc;
          renderChatMessages();
        }
      });
      currentCache.chatHistory[currentCache.chatHistory.length - 1].content = reply;
      await savePaperCache(currentCache);
      hideBanner();
    } catch (err) {
      if (err.name === "AbortError") {
        showBanner("⏹ 已停止回答。");
      } else {
        currentCache.chatHistory.pop();
        renderChatMessages();
        showBanner(err.message || String(err), { error: true });
      }
    } finally {
      setGeneratingState(false);
    }
  }
  function downloadMarkdownNote() {
    if (!currentPaper || !currentCache) return;
    const md = exportFullPaperMarkdown(currentPaper, currentCache);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const safeName = (currentPaper.title || "paper-note").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeName}-精读笔记.md`;
    a.click();
    URL.revokeObjectURL(url);
    showBanner("💾 已导出完整 Markdown 精读笔记！");
  }
  async function copyMarkdownNote() {
    if (!currentPaper || !currentCache) return;
    const md = exportFullPaperMarkdown(currentPaper, currentCache);
    await navigator.clipboard.writeText(md);
    showBanner("📋 已复制全文精读 Markdown 到剪贴板（可直接粘贴到 Notion / Obsidian）！");
  }
  function populateSettingsForm() {
    const providerSel = $("cfg-provider");
    providerSel.innerHTML = Object.keys(PROVIDER_PRESETS).map((id) => `<option value="${id}">${PROVIDER_PRESETS[id].label}</option>`).join("");
    providerSel.value = currentSettings.provider;
    $("cfg-apikey").value = currentSettings.apiKey;
    $("cfg-baseurl").value = currentSettings.baseUrl;
    $("cfg-model").value = currentSettings.model;
    $("cfg-enable-vision").checked = currentSettings.enableVision;
    $("cfg-vision-provider").value = currentSettings.visionProvider;
    $("cfg-vision-apikey").value = currentSettings.visionApiKey;
    $("cfg-vision-baseurl").value = currentSettings.visionBaseUrl;
    $("cfg-vision-model").value = currentSettings.visionModel;
    refreshProviderPresetUi(false);
    refreshVisionFieldsUi();
    $("cfg-test-result").classList.add("hidden");
  }
  function refreshProviderPresetUi(overwriteFields) {
    const providerId = $("cfg-provider").value || "deepseek";
    const preset = PROVIDER_PRESETS[providerId];
    $("cfg-provider-help").textContent = preset.helpText;
    $("cfg-apikey").placeholder = preset.placeholderKey;
    if (overwriteFields) {
      $("cfg-baseurl").value = preset.baseUrl;
      $("cfg-model").value = preset.defaultModel;
    }
    const chipsEl = $("cfg-model-chips");
    chipsEl.innerHTML = preset.models.map((m) => `<button type="button" class="chip" data-preset-model="${m}">${m}</button>`).join("");
    chipsEl.querySelectorAll("[data-preset-model]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("cfg-model").value = btn.getAttribute("data-preset-model") || "";
      });
    });
  }
  function refreshVisionFieldsUi() {
    const enabled = $("cfg-enable-vision").checked;
    $("vision-extra-fields").classList.toggle("hidden", !enabled);
    const vProv = $("cfg-vision-provider").value;
    $("vision-custom-inputs").classList.toggle("hidden", vProv === "same");
  }
  function collectFormSettings() {
    return {
      provider: $("cfg-provider").value,
      apiKey: $("cfg-apikey").value.trim(),
      baseUrl: $("cfg-baseurl").value.trim(),
      model: $("cfg-model").value.trim(),
      enableVision: $("cfg-enable-vision").checked,
      visionProvider: $("cfg-vision-provider").value,
      visionApiKey: $("cfg-vision-apikey").value.trim(),
      visionBaseUrl: $("cfg-vision-baseurl").value.trim(),
      visionModel: $("cfg-vision-model").value.trim()
    };
  }
  function openSettingsModal() {
    populateSettingsForm();
    $("settings-modal").classList.remove("hidden");
  }
  function closeSettingsModal() {
    $("settings-modal").classList.add("hidden");
  }
  async function init() {
    currentSettings = await loadSettings();
    updateProviderBadge();
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.getAttribute("data-tab");
        if (tab) switchTab(tab);
      });
    });
    $("btn-refresh-paper").addEventListener("click", () => refreshPaperFromActiveTab());
    $("btn-open-settings").addEventListener("click", openSettingsModal);
    $("btn-close-settings").addEventListener("click", closeSettingsModal);
    $("btn-stop-stream").addEventListener("click", () => {
      activeAbortController?.abort();
    });
    $("btn-run-overview").addEventListener("click", runOverviewAnalysis);
    $("btn-batch-paragraphs").addEventListener("click", () => {
      if (!currentCache) return;
      const unanalyzed = getFilteredParagraphs().filter((p) => !currentCache.paragraphs[p.id]);
      const targets = unanalyzed.length > 0 ? unanalyzed : getFilteredParagraphs();
      analyzeParagraphBatches(targets);
    });
    $("chk-inline-webpage").addEventListener("change", syncInlineWebpageAnnotations);
    $("btn-batch-figures").addEventListener("click", analyzeAllFiguresBatch);
    $("btn-run-lab-meeting").addEventListener("click", runLabMeetingGenerator);
    $("btn-send-chat").addEventListener("click", handleSendChat);
    $("chat-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSendChat();
      }
    });
    $("btn-download-md").addEventListener("click", downloadMarkdownNote);
    $("btn-copy-md").addEventListener("click", copyMarkdownNote);
    $("btn-clear-cache").addEventListener("click", async () => {
      if (!currentPaper) return;
      await clearPaperCache(currentPaper.cacheKey);
      await sendMessageToActiveTab({ type: "CLEAR_INLINE_ANNOTATIONS" });
      await refreshPaperFromActiveTab();
      showBanner("🗑️ 已清空当前论文的本地分析缓存。");
    });
    $("cfg-provider").addEventListener("change", () => refreshProviderPresetUi(true));
    $("cfg-enable-vision").addEventListener("change", refreshVisionFieldsUi);
    $("cfg-vision-provider").addEventListener("change", refreshVisionFieldsUi);
    $("btn-test-api").addEventListener("click", async () => {
      const resBox = $("cfg-test-result");
      resBox.className = "test-result";
      resBox.textContent = "⏳ 正在测试 API 连通性...";
      resBox.classList.remove("hidden");
      try {
        const candidate = collectFormSettings();
        const reply = await testApiConnection(candidate);
        resBox.className = "test-result ok";
        resBox.textContent = `✅ API 连通正常！模型响应：「${reply.slice(0, 40)}」`;
      } catch (err) {
        resBox.className = "test-result err";
        resBox.textContent = `❌ 连接失败：${err.message || String(err)}`;
      }
    });
    $("btn-save-settings").addEventListener("click", async () => {
      currentSettings = collectFormSettings();
      await saveSettings(currentSettings);
      updateProviderBadge();
      closeSettingsModal();
      showBanner("✅ API 设置已保存！现在可以点击一键导读或逐图精讲了。");
    });
    chrome.tabs.onActivated.addListener(() => {
      if (!isGenerating) refreshPaperFromActiveTab();
    });
    chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (tabId === currentTabId && changeInfo.status === "complete" && !isGenerating) {
        refreshPaperFromActiveTab();
      }
    });
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg?.type === "FOCUS_FIGURE_IN_PANEL" && msg.figureId) {
        if (!currentPaper || msg.tabId !== currentTabId) {
          refreshPaperFromActiveTab().then(() => focusAndAnalyzeFigure(msg.figureId));
        } else {
          focusAndAnalyzeFigure(msg.figureId);
        }
      }
    });
    await refreshPaperFromActiveTab();
    if (!currentSettings.apiKey.trim()) {
      openSettingsModal();
    }
  }
  init().catch(console.error);
})();
