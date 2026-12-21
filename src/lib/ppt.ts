import PptxGenJSImport from 'pptxgenjs';
import type PptxGenJSType from 'pptxgenjs';
import {
  ExtractedPaper,
  LlmSettings,
  MechanismDiagramSpec,
  ParagraphAnalysis,
  PptDeckSpec,
  PptLiteraturePoint,
  PptSlideSpec,
  PptThemeId,
} from '../types/paper';
import {
  ExtractedSuppFigure,
  extractKeySupplementaryFigures,
  isSupplementaryFigureLabel,
} from './attachments';
import { renderMechanismCartoonSvg, svgToPngDataUrl } from './diagram';
import { fetchRelatedBackgroundLiterature } from './literature';
import { fetchImageAsDataUrl, streamLlmCompletion } from './llm';
import { buildCondensedPaperContext } from './prompts';

// Resolve PptxGenJS constructor across both ESM browser builds and Node CJS interop
const PptxGenCtor: typeof PptxGenJSType =
  ((PptxGenJSImport as unknown as { default?: typeof PptxGenJSType }).default ||
    PptxGenJSImport);

export interface PptThemePalette {
  id: PptThemeId;
  label: string;
  primary: string;      // Main dark header / primary brand color (6-char hex without #)
  accent: string;       // Highlight color
  softBg: string;       // Soft card tint
  pageBg: string;       // Slide canvas background
  cardBg: string;       // Card surface
  border: string;       // Subtle hairline border
  textDark: string;     // Primary body text
  textMuted: string;    // Secondary text
}

export const PPT_THEMES: Record<PptThemeId, PptThemePalette> = {
  navy: {
    id: 'navy',
    label: '深蓝顶刊风',
    primary: '0F2942',
    accent: '2563EB',
    softBg: 'EFF6FF',
    pageBg: 'F8FAFC',
    cardBg: 'FFFFFF',
    border: 'CBD5E1',
    textDark: '0F172A',
    textMuted: '475569',
  },
  emerald: {
    id: 'emerald',
    label: '生命科学青绿风',
    primary: '064E3B',
    accent: '0D9488',
    softBg: 'ECFDF5',
    pageBg: 'F4FBF9',
    cardBg: 'FFFFFF',
    border: 'A7F3D0',
    textDark: '062E25',
    textMuted: '3F6259',
  },
  minimal: {
    id: 'minimal',
    label: '极简学术灰白',
    primary: '18181B',
    accent: '4F46E5',
    softBg: 'F5F3FF',
    pageBg: 'FAFAFA',
    cardBg: 'FFFFFF',
    border: 'D4D4D8',
    textDark: '18181B',
    textMuted: '52525B',
  },
};

export interface ContainRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Computes centered aspect-ratio-preserving bounds inside a target slide frame.
 */
export function computeContainRect(
  imgW: number,
  imgH: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): ContainRect {
  const safeW = imgW > 0 ? imgW : 1600;
  const safeH = imgH > 0 ? imgH : 900;
  const scale = Math.min(boxW / safeW, boxH / safeH);
  const w = Number((safeW * scale).toFixed(3));
  const h = Number((safeH * scale).toFixed(3));
  const x = Number((boxX + (boxW - w) / 2).toFixed(3));
  const y = Number((boxY + (boxH - h) / 2).toFixed(3));
  return { x, y, w, h };
}

/**
 * Normalizes any remote URL or image DataURL (e.g., WebP/AVIF/JPEG/SVG) into
 * standard PNG data URL via Canvas in browser so PowerPoint & WPS never fail to decode.
 */
export async function normalizeImageToPngDataUrl(
  rawUrlOrDataUrl: string,
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (!rawUrlOrDataUrl || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  let srcDataUrl = rawUrlOrDataUrl.trim();
  if (!srcDataUrl.startsWith('data:')) {
    const fetched = await fetchImageAsDataUrl(srcDataUrl);
    if (!fetched) return null;
    srcDataUrl = fetched;
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = srcDataUrl;
    });

    const natW = img.naturalWidth || img.width || 1200;
    const natH = img.naturalHeight || img.height || 800;
    const maxDim = 2000;
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const pngDataUrl = canvas.toDataURL('image/png');
    return { dataUrl: pngDataUrl, width: targetW, height: targetH };
  } catch {
    return null;
  }
}

function safeParseJsonObject<T>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('模型返回内容不是有效的 JSON 结构，请重试生成。');
  }
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

function clampBullets(raw: unknown, maxCount = 4): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => String(x || '').replace(/^[-•*\d.)\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, maxCount);
}

const ALLOWED_GLYPHS = new Set([
  'cell_membrane',
  'nucleus',
  'gene_dna',
  'protein_complex',
  'receptor_channel',
  'mitochondria',
  'vesicle_exosome',
  'microbe_virus',
  'small_molecule',
  'pathway_arrow_cycle',
]);

function sanitizeDiagramSpec(
  raw: Partial<MechanismDiagramSpec> | undefined,
  diagramKind: 'background_hypothesis' | 'final_working_model',
  fallbackTitle: string,
): MechanismDiagramSpec {
  const rawStages = Array.isArray(raw?.stages) ? raw.stages.slice(0, 5) : [];
  const stages =
    rawStages.length >= 2
      ? rawStages.map((s, idx) => ({
          stepNumber: Number(s?.stepNumber) || idx + 1,
          title: String(s?.title || `调控节点 ${idx + 1}`).trim(),
          subtitle: String(s?.subtitle || '').trim(),
          glyph: (ALLOWED_GLYPHS.has(String(s?.glyph))
            ? s.glyph
            : 'protein_complex') as MechanismDiagramSpec['stages'][number]['glyph'],
          highlightColor:
            typeof s?.highlightColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(s.highlightColor)
              ? s.highlightColor
              : undefined,
          keyEntities: Array.isArray(s?.keyEntities)
            ? s.keyEntities.map((e) => String(e || '').trim()).filter(Boolean).slice(0, 3)
            : [],
          outcomeBadge: String(s?.outcomeBadge || '关键调控').trim(),
        }))
      : [
          {
            stepNumber: 1,
            title: '上游信号输入',
            subtitle: 'Upstream Trigger',
            glyph: 'receptor_channel' as const,
            keyEntities: ['Stimulus', 'Sensor'],
            outcomeBadge: '信号识别',
          },
          {
            stepNumber: 2,
            title: '核心机制传导',
            subtitle: 'Core Pathway',
            glyph: 'protein_complex' as const,
            keyEntities: ['Complex', 'Target'],
            outcomeBadge: '级联调控',
          },
          {
            stepNumber: 3,
            title: '表型功能重塑',
            subtitle: 'Functional Output',
            glyph: 'pathway_arrow_cycle' as const,
            keyEntities: ['Gene', 'Phenotype'],
            outcomeBadge: '生物学效应',
          },
        ];

  return {
    diagramKind,
    title: String(raw?.title || fallbackTitle).trim(),
    subtitle: String(raw?.subtitle || '由 PaperMentor 根据论文证据链自动绘制').trim(),
    stages,
    bottomTakeaway: String(
      raw?.bottomTakeaway || '通过核心信号轴协同调控，揭示关键分子机制与潜在干预窗口。',
    ).trim(),
  };
}

function collectFigureParagraphMentions(
  paper: ExtractedPaper,
  label: string,
): string {
  const numMatch = label.match(/(\d+)/);
  if (!numMatch) return '';
  const num = numMatch[1];
  const isSupp = /supp|extended/i.test(label);
  const re = isSupp
    ? new RegExp(`(?:Extended\\s+Data|Supplementary)\\s+Fig(?:ure)?\\.?\\s*${num}\\b|Fig\\.?\\s*S${num}\\b`, 'i')
    : new RegExp(`\\bFig(?:ure)?\\.?\\s*${num}[a-zA-Z]?\\b`, 'i');

  const hits = (paper.paragraphs || [])
    .filter((p) => re.test(p.text))
    .slice(0, 3)
    .map((p) => `[${p.sectionTitle}] ${p.text.slice(0, 320)}`);

  return hits.join('\n');
}

export interface GeneratePptOptions {
  paper: ExtractedPaper;
  settings: LlmSettings;
  overviewMarkdown?: string;
  paragraphs?: Record<string, ParagraphAnalysis>;
  figures?: Record<string, string>;
  attachmentsDigest?: string;
  theme?: PptThemeId;
  tabId?: number | null;
  signal?: AbortSignal;
  onProgress?: (stage: string, pct: number) => void;
}

interface Stage1JsonResponse {
  coverSubtitle?: string;
  coverTakeaway?: string;
  coverSpeakerNotes?: string;
  backgroundLiteratureSlide?: {
    actionTitle?: string;
    subtitle?: string;
    bullets?: string[];
    literaturePoints?: Array<{
      litIndex?: number;
      point?: string;
      evidenceSummary?: string;
    }>;
    highlightCallout?: string;
    speakerNotes?: string;
  };
  backgroundCartoonSlide?: {
    actionTitle?: string;
    subtitle?: string;
    bullets?: string[];
    diagramSpec?: Partial<MechanismDiagramSpec>;
    speakerNotes?: string;
  };
  researchDesignSlide?: {
    actionTitle?: string;
    subtitle?: string;
    bullets?: string[];
    highlightCallout?: string;
    speakerNotes?: string;
  };
  workingModelCartoonSlide?: {
    actionTitle?: string;
    subtitle?: string;
    bullets?: string[];
    diagramSpec?: Partial<MechanismDiagramSpec>;
    speakerNotes?: string;
  };
  limitationsSlide?: {
    actionTitle?: string;
    subtitle?: string;
    bullets?: string[];
    highlightCallout?: string;
    speakerNotes?: string;
  };
}

interface Stage2BatchJsonResponse {
  slides?: Array<{
    figureId?: string;
    sectionTag?: string;
    actionTitle?: string;
    subtitle?: string;
    bullets?: string[];
    highlightCallout?: string;
    speakerNotes?: string;
  }>;
}

export async function generateAcademicPptDeck(
  opts: GeneratePptOptions,
): Promise<PptDeckSpec> {
  const {
    paper,
    settings,
    overviewMarkdown,
    figures = {},
    attachmentsDigest,
    theme = 'navy',
    tabId = null,
    signal,
    onProgress,
  } = opts;

  onProgress?.('正在检索原文引文与 PubMed 关联背景文献...', 10);
  const relatedLiterature = await fetchRelatedBackgroundLiterature(
    paper,
    overviewMarkdown,
    signal,
  );

  onProgress?.('正在梳理主图并筛选正文高频关联附图...', 22);
  const mainFigures = (paper.figures || []).filter(
    (f) => !isSupplementaryFigureLabel(f.label, f.caption),
  );
  const suppFigures: ExtractedSuppFigure[] = await extractKeySupplementaryFigures(
    paper,
    tabId,
    signal,
    5,
  );

  // Build Stage 1 LLM Call: Cover + Background Literature Synthesis + 2 Mechanism Cartoons + Design + Limitations
  onProgress?.('AI 正在策划学术 PPT 逻辑骨架、背景文献综述与机制卡通图...', 35);

  const litBlock = relatedLiterature.length
    ? relatedLiterature
        .map(
          (item, i) =>
            `[LIT-${i + 1}] (${item.relevanceTag || item.source}) ${item.title} | ${item.journal || 'Journal'} (${item.year || 'N/A'}) | ${item.doi ? `DOI:${item.doi}` : item.url || ''}\n摘要/引文片段: ${item.abstractSnippet || item.title}`,
        )
        .join('\n\n')
    : '（当前页面未检索到外部关联文献列表，请严格基于本文 Abstract 与 Introduction 进行背景总结，不得编造任何文献编号或虚构 DOI。）';

  const overviewSummary = overviewMarkdown
    ? `\n【已解析全局骨架导读】\n${overviewMarkdown.slice(0, 2200)}\n`
    : '';

  const stage1SystemPrompt = `你是一位在 Nature/Cell 顶刊组会汇报中极具水准的生命科学博导，擅长制作高级、简洁、逻辑严密、数据零编造的学术 Presentation PPT 与每页演讲稿。
请输出严格合法的 JSON 对象（不要使用 markdown 代码块以外的多余文字）。

关键约束：
1. 每页 actionTitle 必须是一句有观点、高度凝练的中文结论句（14~26字），绝不能只写“背景”或“结果1”。
2. 每页 bullets 最多 4 条，每条简明扼要（15~32字），保留精确英文基因名/通路名/关键数值。
3. **绝对真实引用约束**：backgroundLiteratureSlide.literaturePoints 只能引用下方提供的真实文献 [LIT-1], [LIT-2]...（用 litIndex 指定 1-based 编号）。严禁自己编造任何参考文献、作者或 DOI！如果没有 [LIT-N]，literaturePoints 留空数组 []。
4. 两张机制模式图（backgroundCartoonSlide 与 workingModelCartoonSlide）的 diagramSpec.stages 包含 3~4 个递增阶段，每个 stage 必须选择以下 glyph 之一：
   "cell_membrane" | "nucleus" | "gene_dna" | "protein_complex" | "receptor_channel" | "mitochondria" | "vesicle_exosome" | "microbe_virus" | "small_molecule" | "pathway_arrow_cycle"
   keyEntities 每阶段最多 3 个短词（<=16字符），outcomeBadge 4~10字。
5. **每一页必须生成 speakerNotes（200~320字自然流利中文演讲口播备注）**：像你在组会上边翻页边口头讲解一样，包含承上启下过渡语、核心机制/数据阐释和提问亮点提示。`;

  const stage1UserPrompt = `【目标论文原文上下文】
${buildCondensedPaperContext(paper, 8800)}
${overviewSummary}
${attachmentsDigest ? `\n【审稿/附属材料补充信息】\n${attachmentsDigest.slice(0, 2000)}\n` : ''}
【已真实抓取的相关背景文献池（仅限从中引用）】
${litBlock}

请生成以下 JSON Schema：
{
  "coverSubtitle": "中文副标题（研究核心定位与期刊年份）",
  "coverTakeaway": "一句话概括本文突破（25~45字）",
  "coverSpeakerNotes": "封面页200~300字演讲开场白备注",
  "backgroundLiteratureSlide": {
    "actionTitle": "背景文献综述结论式标题",
    "subtitle": "从已知到未知：领域现状与尚未解决的关键科学痛点",
    "bullets": ["核心背景痛点1", "痛点2", "本文切入点"],
    "literaturePoints": [
      { "litIndex": 1, "point": "该背景要点提炼(12~20字)", "evidenceSummary": "该文献揭示的支撑依据(20~42字)" }
    ],
    "highlightCallout": "领域知识缺口一句话总结",
    "speakerNotes": "背景文献页200~320字口播备注"
  },
  "backgroundCartoonSlide": {
    "actionTitle": "背景机制推演与本文核心科学假设",
    "subtitle": "上游线索 -> 待解黑箱 -> 本文假设",
    "bullets": ["假设要点1", "假设要点2"],
    "diagramSpec": {
      "diagramKind": "background_hypothesis",
      "title": "背景脉络与待解科学问题模式图",
      "subtitle": "基于既往文献构建的假说推演链条",
      "stages": [
        { "stepNumber": 1, "title": "阶段标题", "subtitle": "英文副标", "glyph": "cell_membrane", "keyEntities": ["Entity1", "Entity2"], "outcomeBadge": "已知基础" }
      ],
      "bottomTakeaway": "待验证的核心科学假说总结"
    },
    "speakerNotes": "背景卡通机制图200~320字口播备注"
  },
  "researchDesignSlide": {
    "actionTitle": "多维度研究思路与核心实验设计",
    "subtitle": "从表型筛选、分子机制到功能验证的闭环架构",
    "bullets": ["研究体系/模型", "核心筛选或组学技术", "关键功能增益/缺失验证", "临床或体内转化验证"],
    "highlightCallout": "研究策略逻辑亮点",
    "speakerNotes": "研究设计页200~320字口播备注"
  },
  "workingModelCartoonSlide": {
    "actionTitle": "本研究揭示的全新分子作用机制全景模型",
    "subtitle": "Full Working Model",
    "bullets": ["机制核心枢纽", "关键调控因果链与生物学表型重塑"],
    "diagramSpec": {
      "diagramKind": "final_working_model",
      "title": "本研究作用机制模式图 (Working Model)",
      "subtitle": "分子相互作用与下游信号通路因果链",
      "stages": [
        { "stepNumber": 1, "title": "触发/分子事件", "subtitle": "Molecular Event", "glyph": "protein_complex", "keyEntities": ["MolA", "MolB"], "outcomeBadge": "核心发现" }
      ],
      "bottomTakeaway": "全文工作模型总结论"
    },
    "speakerNotes": "机制全景图220~340字详细口播备注"
  },
  "limitationsSlide": {
    "actionTitle": "研究局限性、审稿焦点与未来研究展望",
    "subtitle": "批判性思考与组会 Q&A 应对建议",
    "bullets": ["科学严谨性与关键验证亮点", "潜在局限性1", "潜在局限性2", "后续延展方向或转化潜力"],
    "highlightCallout": "组会答辩高频提问预判",
    "speakerNotes": "总结与局限性页200~320字收尾口播备注"
  }
}`;

  const stage1Raw = await streamLlmCompletion({
    settings,
    messages: [
      { role: 'system', content: stage1SystemPrompt },
      { role: 'user', content: stage1UserPrompt },
    ],
    jsonMode: true,
    temperature: 0.25,
    signal,
  });

  const s1 = safeParseJsonObject<Stage1JsonResponse>(stage1Raw);

  // Build Stage 2 Batched Calls for ALL Main Figures + Key Supplementary Figures (max 5 per batch)
  interface FigBatchInput {
    id: string;
    kind: 'main_figure' | 'supp_figure';
    label: string;
    caption: string;
    imageUrl?: string;
    dataUrl?: string;
    suppSourceTitle?: string;
    cachedExplanation?: string;
    mentions: string;
  }

  const allFigureInputs: FigBatchInput[] = [
    ...mainFigures.map((fig) => ({
      id: fig.id,
      kind: 'main_figure' as const,
      label: fig.label,
      caption: fig.caption,
      imageUrl: fig.highResUrl || fig.thumbUrl,
      cachedExplanation: figures[fig.id],
      mentions: collectFigureParagraphMentions(paper, fig.label),
    })),
    ...suppFigures.map((sf) => ({
      id: sf.id,
      kind: 'supp_figure' as const,
      label: sf.label,
      caption: sf.caption,
      imageUrl: sf.imageUrl,
      dataUrl: sf.dataUrl,
      suppSourceTitle: sf.sourceTitle,
      mentions: collectFigureParagraphMentions(paper, sf.label),
    })),
  ];

  const figureBatches = chunkArray(allFigureInputs, 5);
  const generatedFigureSlides = new Map<
    string,
    NonNullable<Stage2BatchJsonResponse['slides']>[number]
  >();

  const overviewHintText = (overviewMarkdown || '').slice(0, 350) || paper.abstractText.slice(0, 350);

  for (let bIdx = 0; bIdx < figureBatches.length; bIdx++) {
    if (signal?.aborted) break;
    const batch = figureBatches[bIdx];
    const pct = Math.min(90, 56 + Math.round(((bIdx + 1) / Math.max(1, figureBatches.length)) * 32));
    onProgress?.(
      `AI 正在提炼第 ${bIdx + 1}/${figureBatches.length} 批图表亮点（共 ${allFigureInputs.length} 张主/附图）...`,
      pct,
    );

    const figBatchPrompt = batch
      .map(
        (item, idx) => `### 图表 ${idx + 1} (figureId: "${item.id}")
- 类型: ${item.kind === 'main_figure' ? '主图 (Main Figure)' : `重要附图 (Supplementary / Extended Data · ${item.suppSourceTitle || ''})`}
- 标签: ${item.label}
- 图注 Caption: ${item.caption.slice(0, 750)}
${item.cachedExplanation ? `- 已有图表精讲摘要:\n${item.cachedExplanation.slice(0, 550)}` : ''}
${item.mentions ? `- 正文引用上下文:\n${item.mentions}` : ''}`,
      )
      .join('\n\n');

    try {
      const batchRaw = await streamLlmCompletion({
        settings,
        messages: [
          {
            role: 'system',
            content: `你是生命科学顶刊组会汇报专家。请为提供的每张图表分别生成一页结构严谨、结论准确无误的 PPT 页面规格（严禁遗漏任何 figureId，严禁编造原文不存在的统计学数值或对照条件）。
输出合法 JSON:
{
  "slides": [
    {
      "figureId": "与输入一致的 figureId",
      "sectionTag": "例如 核心结果 · Fig. 1 或 关键验证 · Extended Data Fig. 2",
      "actionTitle": "一句高度凝练的结论句(14~26字)",
      "subtitle": "实验体系与关键对照组说明(12~26字)",
      "bullets": ["子图关键发现1(16~34字)", "定量变化与统计显著性2", "直接推导的机制结论3"],
      "highlightCallout": "本图 Take-home Message (16~32字)",
      "speakerNotes": "200~320字自然连贯中文演讲备注：讲清为什么要做这组实验 -> 怎么看懂子图坐标和组间差异 -> 得出什么承上启下的结论"
    }
  ]
}`,
          },
          {
            role: 'user',
            content: `论文标题: ${paper.title}\n研究背景与问题概览: ${overviewHintText}\n\n请为以下图表生成 PPT 页面：\n\n${figBatchPrompt}`,
          },
        ],
        jsonMode: true,
        temperature: 0.25,
        signal,
      });

      const parsedBatch = safeParseJsonObject<Stage2BatchJsonResponse>(batchRaw);
      for (const s of parsedBatch?.slides || []) {
        if (s?.figureId) generatedFigureSlides.set(s.figureId, s);
      }
    } catch {
      // Non-fatal: fallback builder below handles any missing item cleanly
    }
  }

  onProgress?.('正在装配幻灯片预览与高质量矢量机制图...', 95);

  const slides: PptSlideSpec[] = [];
  let slideIdx = 1;

  const fallbackLeadSummary =
    s1.coverTakeaway ||
    paper.abstractText.slice(0, 120) ||
    '围绕关键分子靶点与生理表型揭示全新调控机理。';

  // 1. Cover
  slides.push({
    slideId: 'slide-cover',
    slideIndex: slideIdx++,
    kind: 'cover',
    sectionTag: '学术精读组会汇报',
    actionTitle: paper.title || '学术论文汇报',
    subtitle:
      s1.coverSubtitle ||
      `${paper.journal || '顶刊文献'} ${paper.publishedDate ? `· ${paper.publishedDate}` : ''}`.trim(),
    bullets: [
      fallbackLeadSummary,
      ...(paper.authors.length ? [`作者团队：${paper.authors.slice(0, 4).join(', ')}${paper.authors.length > 4 ? ' et al.' : ''}`] : []),
      ...(paper.doi ? [`DOI: ${paper.doi}`] : []),
    ],
    highlightCallout: s1.coverTakeaway || '',
    speakerNotes:
      s1.coverSpeakerNotes ||
      `各位老师、同学大家好，今天我为大家汇报发表在 ${paper.journal || '本期刊'} 上的研究文章《${paper.title}》。接下来我将从研究背景与相关文献脉络、核心科学假设、主要实验证据链以及作用机制模型四个方面展开分享。`,
  });

  // 2. Background Literature Synthesis (Strictly grounded in real retrieved items!)
  const rawLitPts = s1.backgroundLiteratureSlide?.literaturePoints || [];
  const groundedLitPoints: PptLiteraturePoint[] = [];
  for (const pt of rawLitPts) {
    const idx = Number(pt?.litIndex);
    if (!Number.isFinite(idx) || idx < 1 || idx > relatedLiterature.length) continue;
    const item = relatedLiterature[idx - 1];
    const citeShort = `${item.journal || (item.source === 'paper_ref' ? 'Ref' : 'PubMed')}${item.year ? ` (${item.year})` : ''}`;
    groundedLitPoints.push({
      point: String(pt.point || item.title.slice(0, 36)).trim(),
      evidenceSummary: String(pt.evidenceSummary || item.abstractSnippet || item.title).slice(0, 110),
      citationLabel: `[LIT-${idx}] ${citeShort}`,
      doiOrUrl: item.doi ? `https://doi.org/${item.doi}` : item.url,
    });
    if (groundedLitPoints.length >= 4) break;
  }
  if (groundedLitPoints.length === 0 && relatedLiterature.length > 0) {
    for (let i = 0; i < Math.min(4, relatedLiterature.length); i++) {
      const item = relatedLiterature[i];
      groundedLitPoints.push({
        point: item.title.slice(0, 48),
        evidenceSummary: (item.abstractSnippet || item.relevanceTag || '相关背景支持文献').slice(0, 95),
        citationLabel: `[LIT-${i + 1}] ${item.journal || 'Ref'}${item.year ? ` (${item.year})` : ''}`,
        doiOrUrl: item.doi ? `https://doi.org/${item.doi}` : item.url,
      });
    }
  }

  slides.push({
    slideId: 'slide-bg-lit',
    slideIndex: slideIdx++,
    kind: 'background_literature',
    sectionTag: '研究背景 · 相关文献综述',
    actionTitle:
      s1.backgroundLiteratureSlide?.actionTitle || '领域研究现状与亟待突破的核心科学痛点',
    subtitle:
      s1.backgroundLiteratureSlide?.subtitle || '综合本文引言引文与 PubMed 关联文献',
    bullets: clampBullets(s1.backgroundLiteratureSlide?.bullets, 4).length
      ? clampBullets(s1.backgroundLiteratureSlide?.bullets, 4)
      : [
          '既往研究已初步揭示相关表型，但精细分子机制尚未完全阐明。',
          '核心科学问题：调控因果链中的关键枢纽分子及作用方式是什么？',
        ],
    literaturePoints: groundedLitPoints,
    highlightCallout:
      s1.backgroundLiteratureSlide?.highlightCallout ||
      '前期研究留下的因果断层正是本研究切入的突破口。',
    speakerNotes:
      s1.backgroundLiteratureSlide?.speakerNotes ||
      `在正式进入本文实验之前，我们先结合原文引言引文与 PubMed 检索到的关联文献梳理一下领域背景。现有研究虽然确立了宏观表型关联，但在微观分子因果机制层面仍存在关键盲区，这也直接引出了作者接下来要回答的核心科学问题。`,
  });

  // 3. Background Hypothesis Cartoon
  slides.push({
    slideId: 'slide-bg-cartoon',
    slideIndex: slideIdx++,
    kind: 'background_cartoon',
    sectionTag: '科学假设 · 机制推演模式图',
    actionTitle:
      s1.backgroundCartoonSlide?.actionTitle || '基于前期证据链构建的核心科学假设',
    subtitle: s1.backgroundCartoonSlide?.subtitle || '已知信号 -> 关键盲区 -> 研究假说',
    bullets: clampBullets(s1.backgroundCartoonSlide?.bullets, 3),
    diagramSpec: sanitizeDiagramSpec(
      s1.backgroundCartoonSlide?.diagramSpec,
      'background_hypothesis',
      '研究背景与科学假说机制示意图',
    ),
    speakerNotes:
      s1.backgroundCartoonSlide?.speakerNotes ||
      `这张概念示意卡通图浓缩了作者在课题起点处的逻辑推演：从左侧既有的上游背景信号出发，经过中间尚未解析的分子调控环节，最终假设该关键轴驱动了右侧观察到的核心生物学表型。`,
  });

  // 4. Research Design
  slides.push({
    slideId: 'slide-design',
    slideIndex: slideIdx++,
    kind: 'research_design',
    sectionTag: '研究思路 · 实验体系与技术路线',
    actionTitle: s1.researchDesignSlide?.actionTitle || '递进式实验体系验证完整因果链',
    subtitle: s1.researchDesignSlide?.subtitle || '多层次模型与组学/生化手段整合',
    bullets: clampBullets(s1.researchDesignSlide?.bullets, 4).length
      ? clampBullets(s1.researchDesignSlide?.bullets, 4)
      : ['多组学/筛选发现核心分子靶点', '生化互作与机制通路解析', '体内外功能缺失与回复验证'],
    highlightCallout:
      s1.researchDesignSlide?.highlightCallout || '研究路线兼具相关性、充分性与必要性三重证据保障。',
    speakerNotes:
      s1.researchDesignSlide?.speakerNotes ||
      `为了检验上述假说，作者设计了一套层层递进的实验路线：首先利用高通量手段锁定关键分子，随后在体外和体内模型中结合功能缺失与增益实验，一步步排除混杂因素并确认因果关系。`,
  });

  // 5. ALL Main Figures + Key Supplementary Figures
  for (const figInput of allFigureInputs) {
    const gen = generatedFigureSlides.get(figInput.id);
    const cached = figInput.cachedExplanation || '';
    const isMain = figInput.kind === 'main_figure';

    const cachedLines = cached
      ? cached
          .split(/\n+/)
          .map((l) => l.replace(/^[-*#\d.)\s]+/, '').trim())
          .filter((l) => l.length > 8)
          .slice(0, 4)
      : [];

    const fallbackBullets = cachedLines.length
      ? cachedLines
      : [
          `展示 ${figInput.label} 关键实验结果与对照设置`,
          figInput.caption.slice(0, 120) || '请对照左侧原图坐标与组间趋势解读。',
        ];

    slides.push({
      slideId: `slide-${figInput.id}`,
      slideIndex: slideIdx++,
      kind: figInput.kind,
      sectionTag:
        gen?.sectionTag ||
        (isMain ? `核心主图 · ${figInput.label}` : `关键附图 · ${figInput.label}`),
      actionTitle:
        gen?.actionTitle ||
        `${figInput.label}：关键实验验证与核心结果`,
      subtitle:
        gen?.subtitle ||
        (figInput.suppSourceTitle ? `来源：${figInput.suppSourceTitle}` : figInput.label),
      bullets: clampBullets(gen?.bullets, 4).length
        ? clampBullets(gen?.bullets, 4)
        : fallbackBullets,
      highlightCallout:
        gen?.highlightCallout ||
        `${figInput.label} 为全文核心机制提供了关键实验支撑。`,
      figureId: figInput.id,
      figureLabel: figInput.label,
      figureImageUrl: figInput.imageUrl,
      figureDataUrl: figInput.dataUrl,
      suppSourceTitle: figInput.suppSourceTitle,
      speakerNotes:
        gen?.speakerNotes ||
        (cached ? cached.slice(0, 300) : '') ||
        `这一页我们看 ${figInput.label}。${figInput.caption.slice(0, 220)}。请大家重点关注图中各实验组与对照组的定量变化趋势，这直接支撑了该部分的核心结论。`,
    });
  }

  // 6. Final Working Model Cartoon
  slides.push({
    slideId: 'slide-working-model',
    slideIndex: slideIdx++,
    kind: 'working_model_cartoon',
    sectionTag: '机制总结 · Working Model',
    actionTitle:
      s1.workingModelCartoonSlide?.actionTitle || '本研究最终确立的分子调控工作模型',
    subtitle: s1.workingModelCartoonSlide?.subtitle || '全文所有关键证据的机制闭环汇总',
    bullets: clampBullets(s1.workingModelCartoonSlide?.bullets, 3),
    diagramSpec: sanitizeDiagramSpec(
      s1.workingModelCartoonSlide?.diagramSpec,
      'final_working_model',
      '核心作用机制全景模式图 (Working Model)',
    ),
    speakerNotes:
      s1.workingModelCartoonSlide?.speakerNotes ||
      `汇总前面所有主图和重要附图的证据，我们用这张 Working Model 机制图总结全文核心贡献：清晰串起上游触发因素、核心分子事件与下游生物学表型改变，形成了完整的科学逻辑闭环。`,
  });

  // 7. Limitations & Future Q&A
  slides.push({
    slideId: 'slide-limitations',
    slideIndex: slideIdx++,
    kind: 'limitations_future',
    sectionTag: '总结与讨论 · 局限性与展望',
    actionTitle:
      s1.limitationsSlide?.actionTitle || '研究亮点总结、实验局限性及未来延展方向',
    subtitle: s1.limitationsSlide?.subtitle || '批判性评估与组会 Q&A 备考要点',
    bullets: clampBullets(s1.limitationsSlide?.bullets, 4).length
      ? clampBullets(s1.limitationsSlide?.bullets, 4)
      : [
          '多维度证实核心通路因果性，实验设计互为印证。',
          '潜在后续课题：探索更大样本队列外推性及靶向干预转化窗口。',
        ],
    highlightCallout:
      s1.limitationsSlide?.highlightCallout ||
      '组会高频追问方向：生理相关性、脱靶特异性验证及跨物种保守性。',
    speakerNotes:
      s1.limitationsSlide?.speakerNotes ||
      `最后，我们来客观评价一下这篇工作的学术贡献与潜在局限性。整体而言机制证据扎实，但在模型外推性与转化条件上仍有值得进一步深挖的问题。汇报到此结束，欢迎各位老师和同学批评指正并提问交流！`,
  });

  const totalWordCount = slides.reduce(
    (sum, s) =>
      sum +
      s.actionTitle.length +
      s.bullets.join('').length +
      (s.speakerNotes || '').length,
    0,
  );

  onProgress?.('学术 PPT 生成完毕！', 100);

  return {
    deckTitle: paper.title || 'PaperMentor 学术汇报',
    subtitle: `${paper.journal || '学术文献'} · 共 ${slides.length} 页（含全主图、核心附图、背景文献综述与机制卡通图）`,
    theme,
    generatedAt: Date.now(),
    relatedLiterature,
    slides,
    totalWordCount,
  };
}

function addHeaderFooterChrome(
  slide: PptxGenJSType.Slide,
  pptx: PptxGenJSType,
  palette: PptThemePalette,
  s: PptSlideSpec,
  totalSlides: number,
  paperTitle: string,
) {
  slide.background = { color: palette.pageBg };
  // Top thin accent bar
  slide.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: 13.33,
    h: 0.08,
    fill: { color: palette.accent },
    line: { color: palette.accent, pt: 0 },
  });

  // Section badge pill
  slide.addShape(pptx.ShapeType.roundRect, {
    x: 0.55,
    y: 0.22,
    w: 3.1,
    h: 0.28,
    rectRadius: 0.14,
    fill: { color: palette.softBg },
    line: { color: palette.border, pt: 0.75 },
  });
  slide.addText(s.sectionTag || '学术汇报', {
    x: 0.62,
    y: 0.23,
    w: 2.96,
    h: 0.26,
    fontSize: 9.5,
    bold: true,
    color: palette.accent,
    valign: 'middle',
    fontFace: 'Microsoft YaHei',
  });

  // Action title
  slide.addText(s.actionTitle, {
    x: 0.55,
    y: 0.54,
    w: 12.23,
    h: 0.52,
    fontSize: 20,
    bold: true,
    color: palette.primary,
    valign: 'middle',
    fontFace: 'Microsoft YaHei',
  });

  if (s.subtitle) {
    slide.addText(s.subtitle, {
      x: 0.55,
      y: 1.04,
      w: 12.23,
      h: 0.26,
      fontSize: 11,
      color: palette.textMuted,
      valign: 'top',
      fontFace: 'Microsoft YaHei',
    });
  }

  // Hairline divider
  slide.addShape(pptx.ShapeType.rect, {
    x: 0.55,
    y: 1.32,
    w: 12.23,
    h: 0.015,
    fill: { color: palette.border },
    line: { color: palette.border, pt: 0 },
  });

  // Clean minimal footer
  const footerLeft = paperTitle.length > 68 ? `${paperTitle.slice(0, 65)}...` : paperTitle;
  slide.addText(`PaperMentor 学术精读汇报  |  ${footerLeft}`, {
    x: 0.55,
    y: 7.12,
    w: 9.8,
    h: 0.26,
    fontSize: 8.5,
    color: palette.textMuted,
    fontFace: 'Microsoft YaHei',
  });
  slide.addText(`${s.slideIndex} / ${totalSlides}`, {
    x: 11.4,
    y: 7.12,
    w: 1.38,
    h: 0.26,
    align: 'right',
    fontSize: 9,
    bold: true,
    color: palette.primary,
    fontFace: 'Microsoft YaHei',
  });
}

function drawNodeFallbackDiagramShapes(
  slide: PptxGenJSType.Slide,
  pptx: PptxGenJSType,
  palette: PptThemePalette,
  spec: MechanismDiagramSpec,
  boxY: number,
) {
  const stages = (spec.stages || []).slice(0, 5);
  const count = Math.max(1, stages.length);
  const gap = 0.32;
  const totalW = 12.23;
  const cardW = (totalW - gap * (count - 1)) / count;
  const cardH = 3.55;

  stages.forEach((st, idx) => {
    const x = 0.55 + idx * (cardW + gap);
    slide.addShape(pptx.ShapeType.roundRect, {
      x,
      y: boxY,
      w: cardW,
      h: cardH,
      rectRadius: 0.14,
      fill: { color: palette.cardBg },
      line: { color: palette.border, pt: 1.2 },
    });
    slide.addShape(pptx.ShapeType.roundRect, {
      x: x + 0.18,
      y: boxY + 0.16,
      w: cardW - 0.36,
      h: 0.38,
      rectRadius: 0.08,
      fill: { color: palette.softBg },
      line: { color: palette.border, pt: 0.5 },
    });
    slide.addText(`STAGE ${st.stepNumber || idx + 1} · ${st.glyph}`, {
      x: x + 0.22,
      y: boxY + 0.18,
      w: cardW - 0.44,
      h: 0.34,
      align: 'center',
      valign: 'middle',
      fontSize: 10,
      bold: true,
      color: palette.accent,
      fontFace: 'Microsoft YaHei',
    });
    slide.addText(st.title, {
      x: x + 0.16,
      y: boxY + 0.72,
      w: cardW - 0.32,
      h: 0.65,
      align: 'center',
      valign: 'top',
      fontSize: 14,
      bold: true,
      color: palette.textDark,
      fontFace: 'Microsoft YaHei',
    });
    slide.addText(
      [st.subtitle, ...(st.keyEntities || [])].filter(Boolean).join(' • '),
      {
        x: x + 0.16,
        y: boxY + 1.48,
        w: cardW - 0.32,
        h: 1.05,
        align: 'center',
        valign: 'top',
        fontSize: 10.5,
        color: palette.textMuted,
        fontFace: 'Microsoft YaHei',
      },
    );
    slide.addShape(pptx.ShapeType.roundRect, {
      x: x + 0.22,
      y: boxY + cardH - 0.56,
      w: cardW - 0.44,
      h: 0.38,
      rectRadius: 0.08,
      fill: { color: palette.accent },
      line: { color: palette.accent, pt: 0 },
    });
    slide.addText(st.outcomeBadge || '机制节点', {
      x: x + 0.25,
      y: boxY + cardH - 0.55,
      w: cardW - 0.5,
      h: 0.36,
      align: 'center',
      valign: 'middle',
      fontSize: 10.5,
      bold: true,
      color: 'FFFFFF',
      fontFace: 'Microsoft YaHei',
    });

    if (idx < count - 1) {
      slide.addShape(pptx.ShapeType.rightArrow, {
        x: x + cardW + 0.04,
        y: boxY + 1.6,
        w: gap - 0.08,
        h: 0.24,
        fill: { color: palette.accent },
        line: { color: palette.accent, pt: 0 },
      });
    }
  });

  if (spec.bottomTakeaway) {
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55,
      y: boxY + cardH + 0.2,
      w: 12.23,
      h: 0.62,
      rectRadius: 0.1,
      fill: { color: palette.softBg },
      line: { color: palette.accent, pt: 1.2 },
    });
    slide.addText(`核心总结：${spec.bottomTakeaway}`, {
      x: 0.72,
      y: boxY + cardH + 0.24,
      w: 11.88,
      h: 0.54,
      fontSize: 11.5,
      bold: true,
      color: palette.primary,
      valign: 'middle',
      fontFace: 'Microsoft YaHei',
    });
  }
}

export async function buildPptxBinary(
  deck: PptDeckSpec,
  paper?: ExtractedPaper | null,
): Promise<Uint8Array> {
  const palette = PPT_THEMES[deck.theme] || PPT_THEMES.navy;
  const pptx = new PptxGenCtor();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = deck.deckTitle || 'PaperMentor Academic Deck';
  pptx.subject = deck.subtitle || 'Generated by PaperMentor v0.4';
  pptx.author = 'PaperMentor AI';

  const totalSlides = deck.slides.length;
  const paperTitle = paper?.title || deck.deckTitle || 'PaperMentor Academic Deck';

  for (const s of deck.slides) {
    const slide = pptx.addSlide();

    if (s.kind === 'cover') {
      slide.background = { color: palette.pageBg };
      // Left dark brand band
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: 0.42,
        h: 7.5,
        fill: { color: palette.primary },
        line: { color: palette.primary, pt: 0 },
      });
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.9,
        y: 0.85,
        w: 2.75,
        h: 0.38,
        rectRadius: 0.19,
        fill: { color: palette.softBg },
        line: { color: palette.accent, pt: 1 },
      });
      slide.addText('PaperMentor v0.4 · 学术精读PPT', {
        x: 0.96,
        y: 0.87,
        w: 2.63,
        h: 0.34,
        align: 'center',
        valign: 'middle',
        fontSize: 10.5,
        bold: true,
        color: palette.accent,
        fontFace: 'Microsoft YaHei',
      });

      slide.addText(s.actionTitle, {
        x: 0.9,
        y: 1.5,
        w: 11.4,
        h: 1.8,
        fontSize: 27,
        bold: true,
        color: palette.primary,
        valign: 'top',
        fontFace: 'Microsoft YaHei',
      });

      if (s.subtitle) {
        slide.addText(s.subtitle, {
          x: 0.9,
          y: 3.38,
          w: 11.4,
          h: 0.5,
          fontSize: 14,
          bold: true,
          color: palette.accent,
          fontFace: 'Microsoft YaHei',
        });
      }

      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.9,
        y: 4.15,
        w: 11.4,
        h: 2.35,
        rectRadius: 0.14,
        fill: { color: palette.cardBg },
        line: { color: palette.border, pt: 1.2 },
      });
      const coverBodyLines = (s.bullets || []).map((b) => ({
        text: `• ${b}`,
        options: { fontSize: 13, color: palette.textDark, breakLine: true, paraSpaceAfter: 8 },
      }));
      if (coverBodyLines.length > 0) {
        slide.addText(coverBodyLines, {
          x: 1.18,
          y: 4.35,
          w: 10.85,
          h: 1.95,
          valign: 'top',
          fontFace: 'Microsoft YaHei',
        });
      }

      slide.addNotes(s.speakerNotes || '');
      continue;
    }

    addHeaderFooterChrome(slide, pptx, palette, s, totalSlides, paperTitle);

    if (s.kind === 'background_literature') {
      // Left bullets column
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.55,
        y: 1.5,
        w: 4.5,
        h: 5.38,
        rectRadius: 0.12,
        fill: { color: palette.cardBg },
        line: { color: palette.border, pt: 1 },
      });
      slide.addText('核心研究背景脉络', {
        x: 0.78,
        y: 1.66,
        w: 4.05,
        h: 0.34,
        fontSize: 13,
        bold: true,
        color: palette.primary,
        fontFace: 'Microsoft YaHei',
      });
      const leftLines = (s.bullets || []).map((b) => ({
        text: `▪ ${b}`,
        options: { fontSize: 12, color: palette.textDark, breakLine: true, paraSpaceAfter: 10 },
      }));
      if (leftLines.length) {
        slide.addText(leftLines, {
          x: 0.78,
          y: 2.1,
          w: 4.05,
          h: 3.4,
          valign: 'top',
          fontFace: 'Microsoft YaHei',
        });
      }

      if (s.highlightCallout) {
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 0.74,
          y: 5.65,
          w: 4.12,
          h: 1.05,
          rectRadius: 0.1,
          fill: { color: palette.softBg },
          line: { color: palette.accent, pt: 1 },
        });
        slide.addText(`知识缺口：${s.highlightCallout}`, {
          x: 0.88,
          y: 5.73,
          w: 3.84,
          h: 0.9,
          fontSize: 10.5,
          bold: true,
          color: palette.primary,
          valign: 'middle',
          fontFace: 'Microsoft YaHei',
        });
      }

      // Right literature evidence cards
      const litPts = (s.literaturePoints || []).slice(0, 4);
      const cardCount = Math.max(1, litPts.length);
      const cardGap = 0.14;
      const cardH = Math.min(1.26, (5.38 - cardGap * (cardCount - 1)) / cardCount);

      if (litPts.length === 0) {
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 5.28,
          y: 1.5,
          w: 7.5,
          h: 2.4,
          rectRadius: 0.12,
          fill: { color: palette.cardBg },
          line: { color: palette.border, pt: 1 },
        });
        slide.addText('未附加外部 PubMed / 引文条目（仅展示本文引言核心梳理）', {
          x: 5.5,
          y: 2.3,
          w: 7.05,
          h: 0.6,
          align: 'center',
          fontSize: 12,
          color: palette.textMuted,
          fontFace: 'Microsoft YaHei',
        });
      } else {
        litPts.forEach((lp, li) => {
          const cy = 1.5 + li * (cardH + cardGap);
          slide.addShape(pptx.ShapeType.roundRect, {
            x: 5.28,
            y: cy,
            w: 7.5,
            h: cardH,
            rectRadius: 0.1,
            fill: { color: palette.cardBg },
            line: { color: palette.border, pt: 1 },
          });
          slide.addShape(pptx.ShapeType.rect, {
            x: 5.28,
            y: cy + 0.1,
            w: 0.08,
            h: cardH - 0.2,
            fill: { color: palette.accent },
            line: { color: palette.accent, pt: 0 },
          });
          slide.addText(`${lp.citationLabel}   ${lp.point}`, {
            x: 5.48,
            y: cy + 0.1,
            w: 7.12,
            h: 0.34,
            fontSize: 11.5,
            bold: true,
            color: palette.primary,
            valign: 'middle',
            fontFace: 'Microsoft YaHei',
          });
          slide.addText(lp.evidenceSummary, {
            x: 5.48,
            y: cy + 0.44,
            w: 7.12,
            h: Math.max(0.45, cardH - 0.52),
            fontSize: 10.5,
            color: palette.textMuted,
            valign: 'top',
            fontFace: 'Microsoft YaHei',
          });
        });
      }

      slide.addNotes(s.speakerNotes || '');
      continue;
    }

    if (s.kind === 'background_cartoon' || s.kind === 'working_model_cartoon') {
      const spec = s.diagramSpec;
      if (spec) {
        let embeddedCartoonPng = false;
        if (typeof document !== 'undefined') {
          try {
            const svg = renderMechanismCartoonSvg(spec, deck.theme);
            const pngDataUrl = await svgToPngDataUrl(svg, 2000, 950);
            const rect = computeContainRect(2000, 950, 0.55, 1.46, 12.23, 5.42);
            slide.addImage({
              data: pngDataUrl,
              x: rect.x,
              y: rect.y,
              w: rect.w,
              h: rect.h,
            });
            embeddedCartoonPng = true;
          } catch {
            embeddedCartoonPng = false;
          }
        }
        if (!embeddedCartoonPng) {
          drawNodeFallbackDiagramShapes(slide, pptx, palette, spec, 1.54);
        }
      }

      slide.addNotes(s.speakerNotes || '');
      continue;
    }

    if (s.kind === 'main_figure' || s.kind === 'supp_figure') {
      // Left high-res figure frame
      const frameX = 0.55;
      const frameY = 1.48;
      const frameW = 7.05;
      const frameH = 5.4;

      slide.addShape(pptx.ShapeType.roundRect, {
        x: frameX,
        y: frameY,
        w: frameW,
        h: frameH,
        rectRadius: 0.12,
        fill: { color: 'FFFFFF' },
        line: { color: palette.border, pt: 1.2 },
      });

      let placedImg = false;
      const srcCandidate = s.figureDataUrl || s.figureImageUrl || '';
      if (srcCandidate && typeof document !== 'undefined') {
        const normalized = await normalizeImageToPngDataUrl(srcCandidate);
        if (normalized) {
          const rect = computeContainRect(
            normalized.width,
            normalized.height,
            frameX + 0.12,
            frameY + 0.12,
            frameW - 0.24,
            frameH - 0.24,
          );
          slide.addImage({
            data: normalized.dataUrl,
            x: rect.x,
            y: rect.y,
            w: rect.w,
            h: rect.h,
          });
          placedImg = true;
        }
      } else if (srcCandidate.startsWith('data:image/')) {
        // Node fallback if a valid PNG/JPEG dataUrl is already pre-embedded in deck spec
        const rect = computeContainRect(
          1200,
          800,
          frameX + 0.12,
          frameY + 0.12,
          frameW - 0.24,
          frameH - 0.24,
        );
        slide.addImage({
          data: srcCandidate,
          x: rect.x,
          y: rect.y,
          w: rect.w,
          h: rect.h,
        });
        placedImg = true;
      }

      if (!placedImg) {
        slide.addText(
          `${s.figureLabel || '实验图表'}\n\n${s.figureImageUrl ? `原图地址：\n${s.figureImageUrl}` : '当前环境无法直接拉取跨域原图，可在浏览器中右键保存原图后替换此占位框。'}`,
          {
            x: frameX + 0.4,
            y: frameY + 0.6,
            w: frameW - 0.8,
            h: frameH - 1.2,
            align: 'center',
            valign: 'middle',
            fontSize: 11.5,
            color: palette.textMuted,
            fontFace: 'Microsoft YaHei',
          },
        );
      }

      // Right key points column
      const rightX = 7.82;
      const rightW = 4.96;
      slide.addShape(pptx.ShapeType.roundRect, {
        x: rightX,
        y: 1.48,
        w: rightW,
        h: 4.18,
        rectRadius: 0.12,
        fill: { color: palette.cardBg },
        line: { color: palette.border, pt: 1 },
      });
      slide.addText(`${s.figureLabel || '关键结果解读'}`, {
        x: rightX + 0.2,
        y: 1.62,
        w: rightW - 0.4,
        h: 0.34,
        fontSize: 13.5,
        bold: true,
        color: palette.primary,
        fontFace: 'Microsoft YaHei',
      });
      const figBulletRuns = (s.bullets || []).map((b) => ({
        text: `▪ ${b}`,
        options: { fontSize: 11.5, color: palette.textDark, breakLine: true, paraSpaceAfter: 9 },
      }));
      if (figBulletRuns.length) {
        slide.addText(figBulletRuns, {
          x: rightX + 0.2,
          y: 2.04,
          w: rightW - 0.4,
          h: 3.45,
          valign: 'top',
          fontFace: 'Microsoft YaHei',
        });
      }

      if (s.highlightCallout) {
        slide.addShape(pptx.ShapeType.roundRect, {
          x: rightX,
          y: 5.8,
          w: rightW,
          h: 1.08,
          rectRadius: 0.12,
          fill: { color: palette.softBg },
          line: { color: palette.accent, pt: 1.2 },
        });
        slide.addText(`核心结论：${s.highlightCallout}`, {
          x: rightX + 0.2,
          y: 5.88,
          w: rightW - 0.4,
          h: 0.92,
          fontSize: 11,
          bold: true,
          color: palette.primary,
          valign: 'middle',
          fontFace: 'Microsoft YaHei',
        });
      }

      slide.addNotes(s.speakerNotes || '');
      continue;
    }

    // Default clean structured layout for research_design / limitations_future
    const items = (s.bullets || []).slice(0, 4);
    const cols = items.length > 2 ? 2 : 1;
    const rows = Math.ceil(Math.max(1, items.length) / cols);
    const areaY = 1.52;
    const areaH = s.highlightCallout ? 4.2 : 5.3;
    const gapX = 0.26;
    const gapY = 0.22;
    const boxW = cols === 2 ? (12.23 - gapX) / 2 : 12.23;
    const boxH = (areaH - gapY * (rows - 1)) / rows;

    items.forEach((txt, idx) => {
      const colIdx = cols === 2 ? idx % 2 : 0;
      const rowIdx = cols === 2 ? Math.floor(idx / 2) : idx;
      const bx = 0.55 + colIdx * (boxW + gapX);
      const by = areaY + rowIdx * (boxH + gapY);

      slide.addShape(pptx.ShapeType.roundRect, {
        x: bx,
        y: by,
        w: boxW,
        h: boxH,
        rectRadius: 0.12,
        fill: { color: palette.cardBg },
        line: { color: palette.border, pt: 1 },
      });
      slide.addShape(pptx.ShapeType.ellipse, {
        x: bx + 0.22,
        y: by + 0.22,
        w: 0.38,
        h: 0.38,
        fill: { color: palette.accent },
        line: { color: palette.accent, pt: 0 },
      });
      slide.addText(String(idx + 1), {
        x: bx + 0.22,
        y: by + 0.22,
        w: 0.38,
        h: 0.38,
        align: 'center',
        valign: 'middle',
        fontSize: 12,
        bold: true,
        color: 'FFFFFF',
        fontFace: 'Microsoft YaHei',
      });
      slide.addText(txt, {
        x: bx + 0.72,
        y: by + 0.2,
        w: boxW - 0.92,
        h: boxH - 0.4,
        fontSize: 13,
        color: palette.textDark,
        valign: 'middle',
        fontFace: 'Microsoft YaHei',
      });
    });

    if (s.highlightCallout) {
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.55,
        y: 5.92,
        w: 12.23,
        h: 0.94,
        rectRadius: 0.12,
        fill: { color: palette.softBg },
        line: { color: palette.accent, pt: 1.2 },
      });
      slide.addText(`核心提示：${s.highlightCallout}`, {
        x: 0.8,
        y: 5.98,
        w: 11.73,
        h: 0.82,
        fontSize: 12,
        bold: true,
        color: palette.primary,
        valign: 'middle',
        fontFace: 'Microsoft YaHei',
      });
    }

    slide.addNotes(s.speakerNotes || '');
  }

  const rawOut = await pptx.write({ outputType: 'uint8array' });
  if (rawOut instanceof Uint8Array) return rawOut;
  if (rawOut instanceof ArrayBuffer) return new Uint8Array(rawOut);
  if (typeof Blob !== 'undefined' && rawOut instanceof Blob) {
    return new Uint8Array(await rawOut.arrayBuffer());
  }
  return new Uint8Array(rawOut as unknown as ArrayBuffer);
}

export function downloadPptxFile(bytes: Uint8Array, baseFileName: string) {
  const safeName =
    baseFileName
      .replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]+/g, '_')
      .slice(0, 72) || 'PaperMentor_Presentation';
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName.endsWith('.pptx') ? safeName : `${safeName}.pptx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
