import PptxGenJSImport from 'pptxgenjs';
import type PptxGenJSType from 'pptxgenjs';
import {
  CorrespondingAuthorProfile,
  ExtractedPaper,
  LlmSettings,
  MechanismDiagramSpec,
  PaperFigure,
  PaperParagraph,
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
import {
  fetchCorrespondingAuthorProfile,
  generateAuthorMonogramSvgDataUrl,
} from './authorProfile';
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

export interface OrderedFigureEntry {
  kind: "main_figure" | "supp_figure";
  id: string;
  label: string;
  caption: string;
  imageUrl?: string;
  dataUrl?: string;
  sourceTitle?: string;
  linkedMainFigureLabel?: string;
}

/**
 * Pure ordering helper for v0.5 dynamic PPT template:
 * Every main figure is followed immediately by supplementary figures linked to it;
 * any remaining unlinked supplementary figures follow after the last main figure.
 * Guarantees 100% of extracted figures are included without omission.
 */
export function buildOrderedFigureSequence(
  mainFigures: PaperFigure[],
  suppFigures: ExtractedSuppFigure[],
  paragraphs: PaperParagraph[] = [],
): OrderedFigureEntry[] {
  const normFig = (label?: string): string => {
    const m = String(label || "").match(/fig(?:ure)?\.?\s*(\d+)/i);
    return m ? "fig" + m[1] : "";
  };

  const inferLinked = (sf: ExtractedSuppFigure): string => {
    if (sf.linkedMainFigureLabel) return normFig(sf.linkedMainFigureLabel);
    const shortLabel = sf.label.replace(/\s+/g, "\\s+");
    const re = new RegExp(shortLabel, "i");
    for (const p of paragraphs) {
      if (re.test(p.text || "")) {
        const mm = p.text.match(/\bFig(?:ure)?\.?\s*(\d+)/i);
        if (mm?.[1]) return "fig" + mm[1];
      }
    }
    return "";
  };

  const buckets = new Map<string, ExtractedSuppFigure[]>();
  const unlinked: ExtractedSuppFigure[] = [];
  const mainKeys = new Set(mainFigures.map((m) => normFig(m.label || "Fig. " + m.number)));

  for (const sf of suppFigures) {
    const key = inferLinked(sf);
    if (key && mainKeys.has(key)) {
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key)!.push(sf);
    } else {
      unlinked.push(sf);
    }
  }

  const ordered: OrderedFigureEntry[] = [];
  for (const mf of mainFigures) {
    const key = normFig(mf.label || "Fig. " + mf.number);
    ordered.push({
      kind: "main_figure",
      id: mf.id,
      label: mf.label || "Fig. " + mf.number,
      caption: mf.caption || mf.title || mf.label,
      imageUrl: mf.highResUrl || mf.thumbUrl,
    });
    for (const sf of buckets.get(key) || []) {
      ordered.push({
        kind: "supp_figure",
        id: sf.id,
        label: sf.label,
        caption: sf.caption || sf.label,
        imageUrl: sf.imageUrl,
        dataUrl: sf.dataUrl,
        sourceTitle: sf.sourceTitle,
        linkedMainFigureLabel: mf.label,
      });
    }
  }

  for (const sf of unlinked) {
    ordered.push({
      kind: "supp_figure",
      id: sf.id,
      label: sf.label,
      caption: sf.caption || sf.label,
      imageUrl: sf.imageUrl,
      dataUrl: sf.dataUrl,
      sourceTitle: sf.sourceTitle,
      linkedMainFigureLabel: sf.linkedMainFigureLabel,
    });
  }

  return ordered;
}

function safeJsonParse<T>(raw: string): T {
  const s = raw.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence?.[1]
    ? fence[1].trim()
    : (() => {
        const start = s.indexOf("{");
        const end = s.lastIndexOf("}");
        return start >= 0 && end > start ? s.slice(start, end + 1) : s;
      })();
  return JSON.parse(body) as T;
}

function fallbackLegendPoints(caption: string): string[] {
  const clean = String(caption || "").replace(/\s+/g, " ").trim();
  if (!clean) return ["结合左侧高清图表与正文结果进行实验逻辑解读。"];
  const sentences = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 18);
  return sentences.slice(0, 4).map((s) => (s.length > 110 ? s.slice(0, 107) + "…" : s));
}

function clampList(arr: unknown, maxLen: number): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((x) => String(x || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, maxLen);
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
    theme = "navy",
    tabId = null,
    signal,
    onProgress,
  } = opts;
  const palette = PPT_THEMES[theme] || PPT_THEMES.navy;

  onProgress?.("正在识别通讯作者履历、照片与全部主/附图...", 10);
  const [relatedLiterature, authorProfile, suppFigures] = await Promise.all([
    fetchRelatedBackgroundLiterature(paper, overviewMarkdown, signal).catch(() => []),
    fetchCorrespondingAuthorProfile(paper, palette.accent, palette.primary),
    extractKeySupplementaryFigures(paper, tabId, signal, 16).catch(() => []),
  ]);

  const mainFigures = (paper.figures || []).filter(
    (f) => !isSupplementaryFigureLabel(f.label, f.caption),
  );
  const orderedFigures = buildOrderedFigureSequence(
    mainFigures,
    suppFigures,
    paper.paragraphs || [],
  );

  onProgress?.("AI 正在生成封面、通讯作者简介、内容总览四象限与致谢页...", 30);

  interface V5Stage1Resp {
    coverSubtitle?: string;
    coverSpeakerNotes?: string;
    authorBioTitle?: string;
    authorBioHighlights?: string[];
    authorSpeakerNotes?: string;
    overviewTitle?: string;
    overviewQuadrants?: {
      progress?: string[];
      conclusions?: string[];
      methods?: string[];
      limitations?: string[];
    };
    overviewSpeakerNotes?: string;
    closingPrompts?: string[];
    closingSpeakerNotes?: string;
  }

  let s1: V5Stage1Resp = {};
  try {
    const rawS1 = await streamLlmCompletion({
      settings,
      signal,
      paperKey: paper.cacheKey,
      temperature: 0.25,
      jsonMode: true,
      messages: [
        {
          role: "system",
          content: `你是资深生命科学顶刊组会导师。请严格基于真实论文与作者数据输出合法 JSON（不要多余文字）：
{
  "coverSubtitle": "一句凝练中文副标题（16-28字）",
  "coverSpeakerNotes": "第1页开场白话术（120-200字）",
  "authorBioTitle": "通讯作者简介页标题（如：通讯作者及课题组研究方向）",
  "authorBioHighlights": ["精炼中文履历要点1（绝不编造未给出的经历）", "要点2", "要点3"],
  "authorSpeakerNotes": "第2页介绍通讯作者与研究背景的口述话术（120-200字）",
  "overviewTitle": "第3页内容总览标题（凝练总结本研究定位）",
  "overviewQuadrants": {
    "progress": ["当前领域研究进展/痛点1", "要点2", "要点3"],
    "conclusions": ["本文核心结论1", "要点2", "要点3"],
    "methods": ["主要研究方法与技术1", "要点2", "要点3"],
    "limitations": ["本文局限性/未解问题1", "要点2"]
  },
  "overviewSpeakerNotes": "第3页串讲研究进展、方法、结论与局限的讲稿（180-260字）",
  "closingPrompts": ["延伸讨论问题1", "延伸讨论问题2", "延伸讨论问题3"],
  "closingSpeakerNotes": "最后一页致谢与引导提问话术（100-160字）"
}`,
        },
        {
          role: "user",
          content: `【论文原文】\n${buildCondensedPaperContext(paper, 8500)}\n${overviewMarkdown ? "\n【已解析导读】\n" + overviewMarkdown.slice(0, 1800) : ""}\n${attachmentsDigest ? "\n【附属材料摘要】\n" + attachmentsDigest.slice(0, 1200) : ""}\n\n【已采集的通讯作者真实信息】\n姓名: ${authorProfile.name}\n机构: ${authorProfile.affiliation || "未知"}\nh-index: ${authorProfile.hIndex ?? "未知"} | 被引: ${authorProfile.citedByCount ?? "未知"}\n方向: ${authorProfile.researchTopics.join(", ") || "未知"}\n履历原文: ${authorProfile.bioHighlights.join(" | ")}`,
        },
      ],
    });
    s1 = safeJsonParse<V5Stage1Resp>(rawS1);
  } catch {
    s1 = {};
  }

  const finalAuthorProfile: CorrespondingAuthorProfile = {
    ...authorProfile,
    bioHighlights:
      clampList(s1.authorBioHighlights, 5).length > 0
        ? clampList(s1.authorBioHighlights, 5)
        : authorProfile.bioHighlights,
    photoDataUrl:
      authorProfile.photoDataUrl ||
      generateAuthorMonogramSvgDataUrl(authorProfile.name, palette.accent, palette.primary),
  };

  const slides: PptSlideSpec[] = [];
  let slideIdx = 1;

  slides.push({
    slideId: "slide-cover",
    slideIndex: slideIdx++,
    kind: "cover",
    sectionTag: `${paper.journal || "顶刊文献"} · ${paper.publishedDate || new Date().getFullYear()}`,
    actionTitle: paper.title || "PaperMentor 学术汇报",
    subtitle: s1.coverSubtitle || "英文顶刊深度精读与全图表组会汇报",
    bullets: [
      paper.authors?.length
        ? `作者：${paper.authors.slice(0, 6).join(", ")}${paper.authors.length > 6 ? " et al." : ""}`
        : "",
      paper.doi ? `DOI: ${paper.doi}` : "",
    ].filter(Boolean),
    speakerNotes:
      s1.coverSpeakerNotes ||
      `各位老师、同学好！今天和大家分享发表在 ${paper.journal || "该期刊"} 上的最新研究《${paper.title}》。接下来我将从通讯作者背景、研究进展与核心结论、全部主图和附图逐页解析以及局限性讨论几个部分展开汇报。`,
  });

  slides.push({
    slideId: "slide-author",
    slideIndex: slideIdx++,
    kind: "author_background",
    sectionTag: "背景介绍 · 通讯作者简介",
    actionTitle: s1.authorBioTitle || `通讯作者：${finalAuthorProfile.name}`,
    subtitle: finalAuthorProfile.affiliation || paper.journal || "研究团队背景",
    bullets: finalAuthorProfile.bioHighlights,
    authorProfile: finalAuthorProfile,
    speakerNotes:
      s1.authorSpeakerNotes ||
      `首先介绍一下本篇论文的通讯作者 ${finalAuthorProfile.name}${finalAuthorProfile.affiliation ? "（" + finalAuthorProfile.affiliation + "）" : ""}。页面右侧展示了团队主要研究方向与可点击学术履历链接，方便大家会后进一步查阅该课题组的系列工作。`,
  });

  const q = s1.overviewQuadrants || {};
  const overviewQuadrants = {
    progress:
      clampList(q.progress, 4).length > 0
        ? clampList(q.progress, 4)
        : ["基于本文 Introduction 总结当前领域进展与关键科学问题。"],
    conclusions:
      clampList(q.conclusions, 4).length > 0
        ? clampList(q.conclusions, 4)
        : ["请结合后续各主图页面查看定量证据支撑的核心结论。"],
    methods:
      clampList(q.methods, 4).length > 0
        ? clampList(q.methods, 4)
        : ["详细实验方法、试剂与可执行步骤可参见插件「方法拆解」页签。"],
    limitations:
      clampList(q.limitations, 3).length > 0
        ? clampList(q.limitations, 3)
        : ["需关注实验体系的生理相关性与跨模型外推验证。"],
  };

  slides.push({
    slideId: "slide-overview",
    slideIndex: slideIdx++,
    kind: "paper_overview",
    sectionTag: "论文内容分享 · 全文逻辑总览",
    actionTitle: s1.overviewTitle || "领域进展、核心结论、技术路线与研究局限",
    subtitle: "一页掌握整篇论文的科研定位与方法框架",
    bullets: overviewQuadrants.conclusions,
    overviewQuadrants,
    speakerNotes:
      s1.overviewSpeakerNotes ||
      "正式进入图表前，先用这一页快速梳理全文四大核心维度：左上角是领域现有进展与痛点，右上角是本文取得的核心结论，左下角列出本文关键技术路线，右下角则是作者及我们视角下的局限性。下面我们按主图与对应附图的顺序逐张拆解。",
  });

  const batchSize = 3;
  for (let i = 0; i < orderedFigures.length; i += batchSize) {
    const chunk = orderedFigures.slice(i, i + batchSize);
    const pct = Math.min(92, Math.round(45 + ((i + chunk.length) / Math.max(1, orderedFigures.length)) * 45));
    onProgress?.(
      `正在制作图表页 ${i + 1}-${i + chunk.length} / ${orderedFigures.length}（含 Legend 总结与口述话术）...`,
      pct,
    );

    const chunkPrompt = chunk
      .map((item) => {
        const preBreakdown = figures[item.id] ? `\n已有AI精讲：${figures[item.id].slice(0, 700)}` : "";
        return `[FIG_ID: ${item.id}] | 类型: ${item.kind === "main_figure" ? "主图" : "附图"} | 标签: ${item.label}${item.linkedMainFigureLabel ? " (关联主图: " + item.linkedMainFigureLabel + ")" : ""}\n图注 Legend: ${item.caption.slice(0, 1400)}${preBreakdown}`;
      })
      .join("\n\n---\n\n");

    let parsedChunk: Stage2BatchJsonResponse["slides"] = [];
    try {
      const rawChunk = await streamLlmCompletion({
        settings,
        signal,
        paperKey: paper.cacheKey,
        temperature: 0.2,
        jsonMode: true,
        messages: [
          {
            role: "system",
            content: `你是顶刊组会PPT策划专家。请为提供的每张 Figure（主图或附图）制作一页 PPT 的右侧 Legend 总结与演讲备注。
只输出严格 JSON：
{
  "slides": [
    {
      "figureId": "与输入 FIG_ID 完全一致",
      "actionTitle": "14-26字中文结论式标题（点出这张图证明了什么）",
      "bullets": ["子图/Legend 核心要点1（保留 a/b/c 与精确数值）", "要点2", "要点3", "要点4"],
      "highlightCallout": "一句话核心结论（<=34字）",
      "speakerNotes": "【讲解思路】先说明实验目的 -> 按子图依次读出对照、坐标与趋势 -> 最后落到本图结论。\n【口述话术】180-280字自然流利中文讲稿。"
    }
  ]
}`,
          },
          {
            role: "user",
            content: `论文标题：${paper.title}\n\n请处理以下 ${chunk.length} 张图表：\n\n${chunkPrompt}`,
          },
        ],
      });
      const parsedObj = safeJsonParse<Stage2BatchJsonResponse>(rawChunk);
      if (Array.isArray(parsedObj?.slides)) parsedChunk = parsedObj.slides;
    } catch {
      parsedChunk = [];
    }

    for (const figItem of chunk) {
      const ai = parsedChunk?.find((c) => c?.figureId === figItem.id) || {};
      const legendPts =
        clampList(ai.bullets, 5).length > 0
          ? clampList(ai.bullets, 5)
          : fallbackLegendPoints(figItem.caption);

      slides.push({
        slideId: `slide-fig-${figItem.id}-${slideIdx}`,
        slideIndex: slideIdx++,
        kind: figItem.kind,
        sectionTag:
          figItem.kind === "main_figure"
            ? `核心结果 · 主图 ${figItem.label}`
            : `补充证据 · ${figItem.linkedMainFigureLabel ? figItem.linkedMainFigureLabel + " 关联附图" : "附图"} ${figItem.label}`,
        actionTitle: ai.actionTitle || `${figItem.label} 核心实验结果与图注解析`,
        bullets: legendPts,
        legendSummaryPoints: legendPts,
        highlightCallout: ai.highlightCallout || `围绕 ${figItem.label} 验证该实验模块的关键结论。`,
        figureId: figItem.id,
        figureLabel: figItem.label,
        figureImageUrl: figItem.imageUrl,
        figureDataUrl: figItem.dataUrl,
        suppSourceTitle: figItem.sourceTitle,
        linkedMainFigureLabel: figItem.linkedMainFigureLabel,
        speakerNotes:
          ai.speakerNotes ||
          `【讲解思路】先介绍 ${figItem.label} 回答什么科学问题，再按子图顺序指出实验组/对照组与趋势变化，最后概括核心结论。\n【原文图注参考】${figItem.caption.slice(0, 320)}`,
      });
    }
  }

  slides.push({
    slideId: "slide-closing-qa",
    slideIndex: slideIdx++,
    kind: "closing_qa",
    sectionTag: "致谢与交流 · Q&A",
    actionTitle: "感谢聆听 · 欢迎提问与讨论",
    subtitle: `${paper.title || ""}${paper.doi ? " · DOI: " + paper.doi : ""}`,
    bullets:
      clampList(s1.closingPrompts, 3).length > 0
        ? clampList(s1.closingPrompts, 3)
        : [
            "本研究核心发现是否适用于更广泛的生理/病理模型？",
            "关键对照实验是否存在潜在替代解释？",
            "对我们课题组后续实验设计有哪些直接借鉴意义？",
          ],
    speakerNotes:
      s1.closingSpeakerNotes ||
      `以上就是《${paper.title}》全部主图、附图及核心逻辑的分享内容。非常感谢各位老师和同学的耐心聆听，接下来欢迎大家提出问题与建议，我们一起探讨交流！`,
  });

  const totalWordCount = slides.reduce(
    (sum, s) =>
      sum + s.actionTitle.length + s.bullets.join("").length + (s.speakerNotes || "").length,
    0,
  );

  onProgress?.(`动态学术 PPT 生成完毕（共 ${slides.length} 页，覆盖全部 ${orderedFigures.length} 张图）！`, 100);

  return {
    deckTitle: paper.title || "PaperMentor 学术汇报",
    subtitle: `${paper.journal || "学术文献"} · 共 ${slides.length} 页（含通讯作者页、内容总览、${mainFigures.length} 主图 + ${suppFigures.length} 附图）`,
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
  pptx.subject = deck.subtitle || 'Generated by PaperMentor v0.5';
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
      slide.addText('PaperMentor v0.5 · 学术汇报PPT', {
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

    if (s.kind === 'author_background') {
      const ap = s.authorProfile;
      // Left profile card
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.55,
        y: 1.5,
        w: 3.7,
        h: 5.35,
        rectRadius: 0.16,
        fill: { color: palette.cardBg },
        line: { color: palette.border, pt: 1.2 },
      });

      const avatarSrc = ap?.photoDataUrl || '';
      let placedAvatar = false;
      if (avatarSrc) {
        try {
          if (avatarSrc.startsWith('data:image/svg+xml') && typeof document !== 'undefined') {
            const svgText = decodeURIComponent(avatarSrc.split(',')[1] || '');
            const pngUrl = await svgToPngDataUrl(svgText, 360, 360);
            if (pngUrl) {
              slide.addImage({ data: pngUrl, x: 1.35, y: 1.85, w: 2.1, h: 2.1 });
              placedAvatar = true;
            }
          } else if (avatarSrc.startsWith('data:image/png') || avatarSrc.startsWith('data:image/jpeg')) {
            slide.addImage({ data: avatarSrc, x: 1.35, y: 1.85, w: 2.1, h: 2.1, rounding: true });
            placedAvatar = true;
          } else if (typeof document !== 'undefined') {
            const norm = await normalizeImageToPngDataUrl(avatarSrc);
            if (norm) {
              const r = computeContainRect(norm.width, norm.height, 1.35, 1.85, 2.1, 2.1);
              slide.addImage({ data: norm.dataUrl, x: r.x, y: r.y, w: r.w, h: r.h, rounding: true });
              placedAvatar = true;
            }
          }
        } catch {
          placedAvatar = false;
        }
      }

      if (!placedAvatar) {
        slide.addShape(pptx.ShapeType.ellipse, {
          x: 1.45,
          y: 1.9,
          w: 1.9,
          h: 1.9,
          fill: { color: palette.primary },
          line: { color: palette.accent, pt: 2 },
        });
        const initials = (ap?.name || 'PI')
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0]?.toUpperCase() || '')
          .join('');
        slide.addText(initials || 'PI', {
          x: 1.45,
          y: 1.9,
          w: 1.9,
          h: 1.9,
          align: 'center',
          valign: 'middle',
          fontSize: 38,
          bold: true,
          color: 'FFFFFF',
          fontFace: 'Segoe UI',
        });
      }

      slide.addText(ap?.name || 'Corresponding Author', {
        x: 0.72,
        y: 4.18,
        w: 3.36,
        h: 0.48,
        align: 'center',
        fontSize: 16,
        bold: true,
        color: palette.primary,
        fontFace: 'Microsoft YaHei',
      });
      if (ap?.affiliation) {
        slide.addText(ap.affiliation, {
          x: 0.75,
          y: 4.68,
          w: 3.3,
          h: 0.65,
          align: 'center',
          fontSize: 11,
          color: palette.textMuted,
          fontFace: 'Microsoft YaHei',
        });
      }
      const statLine = [
        ap?.hIndex !== undefined ? `h-index: ${ap.hIndex}` : '',
        ap?.citedByCount !== undefined ? `被引: ${ap.citedByCount}` : '',
        ap?.worksCount !== undefined ? `论著: ${ap.worksCount}` : '',
      ]
        .filter(Boolean)
        .join('  |  ');
      if (statLine) {
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 0.8,
          y: 5.42,
          w: 3.2,
          h: 0.42,
          rectRadius: 0.12,
          fill: { color: palette.softBg },
          line: { color: palette.accent, pt: 0.8 },
        });
        slide.addText(statLine, {
          x: 0.84,
          y: 5.44,
          w: 3.12,
          h: 0.38,
          align: 'center',
          valign: 'middle',
          fontSize: 9.5,
          bold: true,
          color: palette.primary,
          fontFace: 'Microsoft YaHei',
        });
      }
      if (ap?.email) {
        slide.addText(`邮箱：${ap.email}`, {
          x: 0.72,
          y: 6.02,
          w: 3.36,
          h: 0.35,
          align: 'center',
          fontSize: 9.5,
          color: palette.textMuted,
          fontFace: 'Microsoft YaHei',
        });
      }

      // Right bio highlights card
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 4.5,
        y: 1.5,
        w: 8.28,
        h: 3.55,
        rectRadius: 0.16,
        fill: { color: palette.cardBg },
        line: { color: palette.border, pt: 1.2 },
      });
      slide.addText('学术履历与研究方向', {
        x: 4.78,
        y: 1.68,
        w: 7.7,
        h: 0.36,
        fontSize: 13.5,
        bold: true,
        color: palette.primary,
        fontFace: 'Microsoft YaHei',
      });
      const bioLines = (ap?.bioHighlights?.length ? ap.bioHighlights : s.bullets).slice(0, 5);
      slide.addText(
        bioLines.map((b) => ({
          text: `${b}\n`,
          options: { bullet: { code: '2022' }, breakLine: true, fontSize: 12, color: palette.textDark },
        })),
        {
          x: 4.82,
          y: 2.12,
          w: 7.65,
          h: 2.15,
          valign: 'top',
          paraSpaceAfter: 8,
          fontFace: 'Microsoft YaHei',
        },
      );
      if (ap?.researchTopics?.length) {
        slide.addText(`核心研究方向：${ap.researchTopics.join(' · ')}`, {
          x: 4.82,
          y: 4.35,
          w: 7.65,
          h: 0.48,
          fontSize: 11,
          bold: true,
          color: palette.accent,
          fontFace: 'Microsoft YaHei',
        });
      }

      // Right bottom clickable CV links card
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 4.5,
        y: 5.22,
        w: 8.28,
        h: 1.63,
        rectRadius: 0.16,
        fill: { color: palette.softBg },
        line: { color: palette.accent, pt: 1 },
      });
      slide.addText('通讯作者履历与主页链接（点击直达）', {
        x: 4.78,
        y: 5.36,
        w: 7.7,
        h: 0.3,
        fontSize: 11.5,
        bold: true,
        color: palette.primary,
        fontFace: 'Microsoft YaHei',
      });
      const links = ap?.profileLinks || [];
      if (links.length > 0) {
        slide.addText(
          links.slice(0, 4).map((l) => ({
            text: `▸ ${l.label}：${l.url}\n`,
            options: {
              hyperlink: { url: l.url, tooltip: l.label },
              fontSize: 9.8,
              color: palette.accent,
              breakLine: true,
            },
          })),
          {
            x: 4.82,
            y: 5.7,
            w: 7.65,
            h: 1.05,
            valign: 'top',
            paraSpaceAfter: 3,
            fontFace: 'Microsoft YaHei',
          },
        );
      }

      slide.addNotes(s.speakerNotes || '');
      continue;
    }

    if (s.kind === 'paper_overview') {
      const ov = s.overviewQuadrants || {
        progress: s.bullets.slice(0, 2),
        conclusions: s.bullets.slice(0, 2),
        methods: ['参见论文 Methods 与插件「方法拆解」页签'],
        limitations: ['需进一步体内外实验与跨模型验证'],
      };
      const quads = [
        { x: 0.55, y: 1.5, title: '01 · 当前领域研究进展与痛点', color: '2563EB', items: ov.progress },
        { x: 6.78, y: 1.5, title: '02 · 本文主要研究结论', color: palette.accent, items: ov.conclusions },
        { x: 0.55, y: 4.24, title: '03 · 主要研究方法与技术', color: palette.primary, items: ov.methods },
        { x: 6.78, y: 4.24, title: '04 · 本研究的局限性', color: 'D97706', items: ov.limitations },
      ];
      for (const qd of quads) {
        slide.addShape(pptx.ShapeType.roundRect, {
          x: qd.x,
          y: qd.y,
          w: 6.0,
          h: 2.52,
          rectRadius: 0.14,
          fill: { color: palette.cardBg },
          line: { color: palette.border, pt: 1.1 },
        });
        slide.addShape(pptx.ShapeType.rect, {
          x: qd.x,
          y: qd.y,
          w: 0.12,
          h: 2.52,
          fill: { color: qd.color },
          line: { color: qd.color, pt: 0 },
        });
        slide.addText(qd.title, {
          x: qd.x + 0.28,
          y: qd.y + 0.16,
          w: 5.5,
          h: 0.36,
          fontSize: 13,
          bold: true,
          color: qd.color,
          fontFace: 'Microsoft YaHei',
        });
        slide.addText(
          (qd.items.length ? qd.items : ['详见后续各页图表解析。']).slice(0, 4).map((t) => ({
            text: `${t}\n`,
            options: { bullet: { code: '2022' }, fontSize: 11.2, color: palette.textDark, breakLine: true },
          })),
          {
            x: qd.x + 0.3,
            y: qd.y + 0.58,
            w: 5.45,
            h: 1.78,
            valign: 'top',
            paraSpaceAfter: 6,
            fontFace: 'Microsoft YaHei',
          },
        );
      }

      slide.addNotes(s.speakerNotes || '');
      continue;
    }

    if (s.kind === 'closing_qa') {
      slide.background = { color: palette.primary };
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 6.85,
        w: 13.33,
        h: 0.65,
        fill: { color: palette.accent },
        line: { color: palette.accent, pt: 0 },
      });
      slide.addText('THANK YOU & Q&A', {
        x: 0.9,
        y: 1.35,
        w: 11.5,
        h: 0.9,
        align: 'center',
        fontSize: 40,
        bold: true,
        color: 'FFFFFF',
        fontFace: 'Segoe UI',
      });
      slide.addText(s.actionTitle || '感谢聆听 · 欢迎提问与讨论', {
        x: 0.9,
        y: 2.35,
        w: 11.5,
        h: 0.6,
        align: 'center',
        fontSize: 22,
        bold: true,
        color: 'CCFBF1',
        fontFace: 'Microsoft YaHei',
      });
      if (s.subtitle) {
        slide.addText(s.subtitle, {
          x: 1.2,
          y: 3.1,
          w: 10.9,
          h: 0.65,
          align: 'center',
          fontSize: 12,
          color: 'CBD5E1',
          fontFace: 'Microsoft YaHei',
        });
      }
      if (s.bullets.length > 0) {
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 2.1,
          y: 4.0,
          w: 9.13,
          h: 2.2,
          rectRadius: 0.16,
          fill: { color: '1E293B' },
          line: { color: palette.accent, pt: 1 },
        });
        slide.addText('延伸讨论方向', {
          x: 2.4,
          y: 4.18,
          w: 8.5,
          h: 0.34,
          fontSize: 12.5,
          bold: true,
          color: '5EEAD4',
          fontFace: 'Microsoft YaHei',
        });
        slide.addText(
          s.bullets.slice(0, 3).map((b) => ({
            text: `${b}\n`,
            options: { bullet: { code: '2022' }, fontSize: 12, color: 'F1F5F9', breakLine: true },
          })),
          {
            x: 2.45,
            y: 4.6,
            w: 8.4,
            h: 1.4,
            paraSpaceAfter: 7,
            fontFace: 'Microsoft YaHei',
          },
        );
      }
      slide.addNotes(s.speakerNotes || '');
      continue;
    }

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
