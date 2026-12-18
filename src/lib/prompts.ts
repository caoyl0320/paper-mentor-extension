import {
  ExtractedPaper,
  PaperAnalysisCache,
  PaperAttachment,
  ParagraphAnalysis,
  PaperFigure,
  PaperParagraph,
  ParsedAttachmentRecord,
  ReadingContext,
  VoiceChatTurn,
} from '../types/paper';
import { ChatMessage } from './llm';

const MENTOR_SYSTEM_PROMPT = `你是一位顶尖高校生命科学与交叉学科的博士生导师，同时极其擅长把晦涩难懂的英文顶刊论文（Nature / Cell / Science / PNAS / EMBO 等）揉碎了讲给中国本科生和低年级研究生听。
你的讲解风格：
1. 拒绝生硬的机翻腔！用最清晰、地道、有科研逻辑感的中文“大白话 + 精准学术名词（括号保留英文原词）”讲解。
2. 始终帮学生看清“作者为什么要做这一步？”、“实验组和对照组是怎么卡死逻辑漏洞的？”、“数据到底证明了什么？”。
3. 严禁脱离原文编造实验数据；如果原文未提及，明确指出。`;

export function buildCondensedPaperContext(paper: ExtractedPaper, maxChars = 24000): string {
  const coreParas = paper.paragraphs.filter((p) => p.sectionCategory !== 'methods');
  const methodsParas = paper.paragraphs.filter((p) => p.sectionCategory === 'methods');

  const lines: string[] = [
    `【论文标题】${paper.title}`,
    `【期刊】${paper.journal} | 【DOI】${paper.doi || 'N/A'}`,
    `【图表清单】`,
    ...paper.figures.map((f) => `- ${f.label}: ${f.title}`),
    `\n【核心正文内容】`,
  ];

  let total = lines.join('\n').length;
  for (const p of coreParas) {
    const entry = `[${p.sectionTitle}${p.subHeading ? ' > ' + p.subHeading : ''}] (P${p.index}) ${p.text}`;
    if (total + entry.length > maxChars) break;
    lines.push(entry);
    total += entry.length;
  }

  if (total < maxChars - 2500 && methodsParas.length > 0) {
    lines.push(`\n【Methods 方法摘要节选】`);
    for (const p of methodsParas.slice(0, 8)) {
      const entry = `[Methods${p.subHeading ? ' > ' + p.subHeading : ''}] ${p.text}`;
      if (total + entry.length > maxChars) break;
      lines.push(entry);
      total += entry.length;
    }
  }

  return lines.join('\n');
}

export function buildOverviewMessages(paper: ExtractedPaper): ChatMessage[] {
  const context = buildCondensedPaperContext(paper, 26000);
  return [
    { role: 'system', content: MENTOR_SYSTEM_PROMPT },
    {
      role: 'user',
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
${context}`,
    },
  ];
}

export function buildParagraphBatchMessages(
  paper: ExtractedPaper,
  batch: PaperParagraph[]
): ChatMessage[] {
  const itemsText = batch
    .map(
      (p) =>
        `ID: "${p.id}"\n所属章节: ${p.sectionTitle}${p.subHeading ? ' / ' + p.subHeading : ''}\n英文原文: ${p.text}`
    )
    .join('\n\n---\n\n');

  return [
    { role: 'system', content: MENTOR_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `论文标题：《${paper.title}》（${paper.journal}）
摘要背景：${paper.abstractText.slice(0, 1000)}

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
${itemsText}`,
    },
  ];
}

export function parseParagraphBatchResponse(
  rawText: string,
  fallbackBatch: PaperParagraph[]
): ParagraphAnalysis[] {
  let cleaned = rawText.trim();
  // Strip markdown ```json ... ``` fences if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  try {
    const parsed = JSON.parse(cleaned);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.items) ? parsed.items : [];
    return arr.map((item: Record<string, unknown>, idx: number) => ({
      paragraphId: String(item.paragraphId || fallbackBatch[idx]?.id || ''),
      role: String(item.role || '导师精讲'),
      takeaway: String(item.takeaway || ''),
      plainExplanation: String(item.plainExplanation || ''),
      logicChain: String(item.logicChain || ''),
      keyTerms: Array.isArray(item.keyTerms)
        ? item.keyTerms.map((k: Record<string, unknown>) => ({
            term: String(k.term || ''),
            meaning: String(k.meaning || ''),
          }))
        : [],
    }));
  } catch {
    // Graceful fallback if single paragraph came back as plain text
    if (fallbackBatch.length === 1) {
      return [
        {
          paragraphId: fallbackBatch[0].id,
          role: '导师精讲',
          takeaway: '本段核心逻辑解读',
          plainExplanation: rawText.trim(),
          logicChain: '',
          keyTerms: [],
        },
      ];
    }
    throw new Error('模型返回的段落 JSON 格式解析失败，请重试一次。');
  }
}

export function buildFigureExplainMessages(
  paper: ExtractedPaper,
  figure: PaperFigure,
  imageDataUrl?: string | null
): ChatMessage[] {
  const refParas = paper.paragraphs.filter(
    (p) =>
      figure.referencingParagraphIds.includes(p.id) ||
      p.referencedFigures.includes(figure.label)
  );

  const refParasText =
    refParas.length > 0
      ? refParas
          .map(
            (p) =>
              `[${p.sectionTitle}${p.subHeading ? ' > ' + p.subHeading : ''} | P${p.index}] ${p.text}`
          )
          .join('\n\n')
      : '（正文中未检索到显式引用段落，请重点结合完整图注与全文摘要分析）';

  const modeHint = imageDataUrl
    ? '我已经同时附上了这张高清 Figure 原图、完整 Figure Legend 以及正文中讨论该图的所有实验段落。请结合视觉图像细节与文本进行深度精讲。'
    : '我已为你提取了这张 Figure 的【完整子图图注 (Figure Legend)】以及【正文中讨论该图的所有实验结果段落】。请结合这两部分详实证据进行逐子图深度拆解。';

  return [
    { role: 'system', content: MENTOR_SYSTEM_PROMPT },
    {
      role: 'user',
      imageDataUrl: imageDataUrl || undefined,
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
- 初学者看这张图最容易看走眼或误解的细节是什么？`,
    },
  ];
}

export function buildLabMeetingMessages(
  paper: ExtractedPaper,
  overviewMarkdown?: string
): ChatMessage[] {
  const context = buildCondensedPaperContext(paper, 20000);
  const figSummary = paper.figures
    .map((f) => `- ${f.label}: ${f.title}\n  图注摘要: ${f.caption.slice(0, 380)}`)
    .join('\n');

  return [
    { role: 'system', content: MENTOR_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `我本周组会（Journal Club）需要汇报这篇论文：《${paper.title}》（${paper.journal}）。
请直接帮我生成一份**拿来就能做 PPT、上台就能自信脱稿讲完**的【组会汇报逐页 PPT 提纲 + 口述讲稿 + 导师防追问锦囊】！

请包含：
1. **8~10 页 PPT 逐页设计**（每页包含：\`Slide 标题\`、\`建议配图（指明放哪张 Figure 或画什么示意图）\`、\`PPT 页面精简要点（3~4条）\`、\`上台口述台词讲稿（自然流畅的第一人称口语）\`）。
2. **🔥 导师/师兄师姐最可能追问的 3 个刁钻问题 + 满分回答预案**。

${overviewMarkdown ? `【已有全局导读参考】：\n${overviewMarkdown}\n\n` : ''}【图表列表】：
${figSummary}

【论文核心正文】：
${context}`,
    },
  ];
}

export function buildSupplementalContextDigest(
  paper: ExtractedPaper,
  cache: PaperAnalysisCache,
  question = ''
): string {
  if (cache.includeAttachmentsInQa === false) return '';

  const parts: string[] = [];
  if (paper.peerReviewHtmlText) {
    parts.push(`【Peer Review 网页说明】${paper.peerReviewHtmlText.slice(0, 600)}`);
  }
  if (paper.dataAvailabilityText) {
    parts.push(`【Data Availability 声明】${paper.dataAvailabilityText.slice(0, 900)}`);
  }
  if (paper.codeAvailabilityText) {
    parts.push(`【Code Availability 声明】${paper.codeAvailabilityText.slice(0, 500)}`);
  }
  if (paper.accessions && paper.accessions.length > 0) {
    parts.push(
      `【公共数据库编号】${paper.accessions.map((a) => `${a.database}:${a.accession}`).join(', ')}`
    );
  }

  const parsedMap = cache.parsedAttachments || {};
  const records = Object.values(parsedMap);
  if (records.length > 0) {
    const qLower = question.toLowerCase();
    // Prioritize records whose category or title relates to the user's question
    const sorted = [...records].sort((a, b) => {
      const aHit =
        (a.category === 'peer_review' && /审稿|review|rebuttal|质疑|回复/i.test(qLower)) ||
        (a.category === 'source_data' && /原始数据|source\s*data|excel|数值|样本|重复|n=/i.test(qLower)) ||
        (a.category === 'supplementary' && /附属|补充|supp|movie/i.test(qLower))
          ? 1
          : 0;
      const bHit =
        (b.category === 'peer_review' && /审稿|review|rebuttal|质疑|回复/i.test(qLower)) ||
        (b.category === 'source_data' && /原始数据|source\s*data|excel|数值|样本|重复|n=/i.test(qLower)) ||
        (b.category === 'supplementary' && /附属|补充|supp|movie/i.test(qLower))
          ? 1
          : 0;
      return bHit - aHit;
    });

    let remaining = 5200;
    for (const rec of sorted) {
      if (remaining <= 200) break;
      const body = rec.aiAnalysisMarkdown
        ? `AI 精讲摘要：\n${rec.aiAnalysisMarkdown}`
        : `提取原文节选：\n${rec.extractedText}`;
      const snippet = `[附件：${rec.title} (${rec.category})]\n${body.slice(0, Math.min(2400, remaining))}`;
      parts.push(snippet);
      remaining -= snippet.length;
    }
  }

  if (parts.length === 0) return '';
  return `\n【已调阅的附属材料 / 审稿意见 / 原始数据与数据库信息】\n${parts.join('\n\n')}`;
}

export function buildAttachmentAnalysisMessages(
  paper: ExtractedPaper,
  att: PaperAttachment,
  parsed: ParsedAttachmentRecord
): ChatMessage[] {
  const truncatedNote = parsed.truncated ? '\n（注：原文件较长，已节选关键前段内容进行分析）' : '';
  const bodySlice = parsed.extractedText.slice(0, 26000);

  if (att.category === 'peer_review') {
    return [
      { role: 'system', content: MENTOR_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `下面是一篇论文的【透明审稿记录 (Peer Review / Decision Letter / Author Response)】提取文本。
论文标题：《${paper.title}》（${paper.journal}）
摘要：${paper.abstractText.slice(0, 900)}

请帮研究生和科研人员做一次**极具实战价值的“审稿攻防透视精讲”**，按以下 Markdown 结构输出：

## 📊 1. 审稿全貌与发表历程
几轮审稿？几位审稿人（Reviewer #1 / #2 / #3...）？各自整体评价态度与核心关注维度是什么？

## ⚔️ 2. 核心审稿质疑 vs 作者补实验/回应攻防拆解
按 Reviewer 逐条列出最尖锐、最有含金量的质疑点：
- **审稿人质疑痛点**：（指出哪里数据不够硬、对照缺失或机制没证明闭环）
- **作者怎么破局回应**：（补了什么关键实验/新数据/重新解释，还是做了文字让步妥协？）

## 🕳️ 3. 审稿人揭露的研究软肋 & 后续课题发掘机会
还有哪些审稿人指出的局限性其实作者并未彻底解决（留作未来研究/妥协处理）？这对我们开题找切入点有什么启发？

## 💡 4. 顶刊 Rebuttal 回复话术与实验补救偷师
总结 2~3 条这篇文章作者回应审稿人最漂亮、最值得学的策略。
${truncatedNote}

---
【审稿文件原文文本】：
${bodySlice}`,
      },
    ];
  }

  if (att.category === 'source_data') {
    return [
      { role: 'system', content: MENTOR_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `下面是一篇论文的【原始实验数据表格 (Source Data: ${att.title})】解析摘要。
论文标题：《${paper.title}》（${paper.journal}）

请用科研数据分析导师的视角帮学生做一次**“Source Data 原始数据体检与读数指南”**，按以下 Markdown 结构输出：

## 🗂️ 1. 工作表与正文/SI 图表对应清单
逐一列出各个 Sheet（如 Fig 1c、Fig 1e 等）分别记录了什么实验原始数据、指标单位和测量维度。

## 🔬 2. 样本量 (n)、生物学重复与分组设计核查
基于表头和前序数值样本，指出实验组/对照组是怎么组织的？重复次数（n）或技术重复如何体现？数据是否完整透明？

## 📈 3. 关键定量趋势、量级对比与复用提醒
各关键指标大概在什么数量级？哪些 Sheet 最值得在写论文或复现实验时拿来对照参考？
${truncatedNote}

---
【Excel 工作表结构化摘要】：
${bodySlice}`,
      },
    ];
  }

  return [
    { role: 'system', content: MENTOR_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `下面是一篇论文的【附属材料 / 报告清单 (${att.title})】提取文本。
论文标题：《${paper.title}》（${paper.journal}）
摘要：${paper.abstractText.slice(0, 900)}

请帮学生提炼这份附属材料里**正文没写全、但对真正吃透文章和复现实验极其关键的信息**，按以下 Markdown 结构输出：

## 📑 1. 附属材料内容导航（包含哪些 Supp. Fig / Table / 补充方法）
梳理这份文档的核心目录与主要补充图表主题。

## 🔗 2. 对正文核心结论的关键补强与排他对照
有哪些“正文中一笔带过，但其实放在补充材料里的关键阴性对照、突变体验证或补充证据”？

## 🧪 3. 实验复现关键参数、试剂质控与方法细节
提炼其中值得重点注意的实验条件、统计标准、质控信息或试剂材料来源。
${truncatedNote}

---
【附属材料提取文本】：
${bodySlice}`,
    },
  ];
}

export function buildChatQaMessages(
  paper: ExtractedPaper,
  question: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  supplementalDigest = ''
): ChatMessage[] {
  const context = buildCondensedPaperContext(paper, 20000);
  const figCaptions = paper.figures
    .map((f) => `[${f.label}] ${f.caption.slice(0, 700)}`)
    .join('\n\n');

  const msgs: ChatMessage[] = [
    {
      role: 'system',
      content: `${MENTOR_SYSTEM_PROMPT}\n\n你正在回答学生针对当前论文的具体追问。请紧密依据下方提供的论文正文、图注与已调阅的附属/审稿/数据信息作答，讲透原理和实验细节。\n\n${context}\n\n【图表图注汇总】\n${figCaptions.slice(0, 8000)}${supplementalDigest}`,
    },
  ];

  for (const h of history.slice(-6)) {
    msgs.push({ role: h.role, content: h.content });
  }
  msgs.push({ role: 'user', content: question });
  return msgs;
}

export function buildVoiceMentorMessages(
  paper: ExtractedPaper,
  question: string,
  history: VoiceChatTurn[],
  readingCtx: ReadingContext | null,
  extraMatchedParas: PaperParagraph[],
  supplementalDigest = ''
): ChatMessage[] {
  const coreParas = paper.paragraphs.filter((p) => p.sectionCategory !== 'methods');
  const includedIds = new Set<string>();
  const paraLines: string[] = [];
  let charBudget = 18000;

  const pushParaLine = (p: PaperParagraph, tagPrefix = '') => {
    if (includedIds.has(p.id)) return;
    const line = `${tagPrefix}[ID=${p.id} | P${p.index} | ${p.sectionTitle}${p.subHeading ? ' > ' + p.subHeading : ''}] ${p.text}`;
    if (charBudget - line.length < 0 && includedIds.size >= 4) return;
    includedIds.add(p.id);
    paraLines.push(line);
    charBudget -= line.length;
  };

  // Prioritize retrieved relevant paragraphs (including Methods or deep Results) first
  for (const p of extraMatchedParas) {
    pushParaLine(p, '★高相关 ');
  }

  // Then fill with core paper flow in order
  for (const p of coreParas) {
    pushParaLine(p);
  }

  const figLines = paper.figures.map(
    (f) => `[FigID=${f.id} | ${f.label}] ${f.title}\n图注: ${f.caption.slice(0, 650)}`
  );

  // Build reading gaze & selection context
  const gazeParts: string[] = [];
  if (readingCtx) {
    if (readingCtx.selectedText) {
      gazeParts.push(
        `- 学生鼠标当前划选的英文原句（位于段落 ${readingCtx.selectedParagraphId || '未知'}）："${readingCtx.selectedText}"`
      );
    }
    if (readingCtx.visibleParagraphIds.length > 0) {
      const visDesc = readingCtx.visibleParagraphIds
        .map((pid) => {
          const p = paper.paragraphs.find((item) => item.id === pid);
          return p ? `${pid} (P${p.index}, ${p.sectionTitle})` : pid;
        })
        .join('、');
      gazeParts.push(`- 学生左屏视野正中央正在阅读的段落：${visDesc}`);
    }
    if (readingCtx.visibleFigureIds.length > 0) {
      const figDesc = readingCtx.visibleFigureIds
        .map((fid) => {
          const f = paper.figures.find((item) => item.id === fid);
          return f ? `${fid} (${f.label})` : fid;
        })
        .join('、');
      gazeParts.push(`- 学生左屏视野中正在看的图表：${figDesc}`);
    }
    if (readingCtx.activeLightboxTitle) {
      gazeParts.push(`- 学生正打开高清大图检视器查看：${readingCtx.activeLightboxTitle}`);
    }
  }

  const gazeBlock =
    gazeParts.length > 0
      ? `\n【学生当前屏幕视线与划词状态】\n${gazeParts.join('\n')}`
      : '';

  const systemPrompt = `${MENTOR_SYSTEM_PROMPT}

你现在正在以「面对面语音导师」的身份实时伴读当前论文。学生的提问可能来自浏览器语音识别，因此可能夹杂中英混说、谐音错字（例如把“图1”听成“图一”、把“这段话/这句话”直接指代左侧正在看的段落或划选内容）。请智能结合下方【学生当前屏幕视线与划词状态】和论文专业术语准确理解其意图。

【输出格式死规定 — 极其重要】
1. 你的回复 **第 1 行必须且只能是** 一条位置定位指令，格式严格如下（不要加代码块或额外前缀）：
[[LOCATE: paragraphs=pm-p-11,pm-p-12 | figures=Fig1 | open_figure=none]]
规则说明：
- \`paragraphs=\` 填入最能回答或佐证该问题的 1~3 个真实段落 ID（如 \`pm-p-11\`；如果问题主要针对审稿意见/附属材料/外部数据且无对应正文段，填 \`none\`）。
- \`figures=\` 填入最相关的 0~2 个图表 ID（如 \`Fig1\`；没有相关图时填 \`none\`）。
- \`open_figure=\` **只有当**学生明确要求“打开/放大/弹出来看某张图”时填该图 ID（如 \`Fig1\`），其余情况必须填 \`none\`。
2. **第 2 行开始**才是你开口对学生说的话（使用清晰的中文 Markdown）：
- 第一句话先自然点出你刚刚在左屏帮他高亮定位的位置（例如：“你看我刚在左边给你高亮的 Results 第 11 段和 Fig. 1e……”，如果涉及已解析的审稿意见或原始数据也请明确点出）。
- 讲解风格要像真人导师坐在旁边指着屏幕答疑：先给直接结论，再顺着实验逻辑或长难句结构讲清原因，语气自然口语化、易听懂（不要长篇堆砌生硬翻译或枯燥列表），通常控制在 150~350 字（除非学生要求详细展开）。

【当前论文索引】
标题：《${paper.title}》（${paper.journal}）
图表清单：
${figLines.join('\n\n') || '（无图表）'}

带 ID 编号的论文段落：
${paraLines.join('\n\n')}
${supplementalDigest}
${gazeBlock}`;

  const msgs: ChatMessage[] = [{ role: 'system', content: systemPrompt }];

  for (const h of history.slice(-6)) {
    msgs.push({ role: h.role, content: h.content });
  }
  msgs.push({ role: 'user', content: question });
  return msgs;
}


