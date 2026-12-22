import {
  ExtractedPaper,
  PaperAnalysisCache,
  SocraticFocusArea,
  SocraticQaItem,
} from '../types/paper';
import { ChatMessage } from './llm';

export const SOCRATIC_FOCUS_OPTIONS: Array<{
  id: SocraticFocusArea;
  label: string;
  desc: string;
}> = [
  { id: 'all', label: '🎯 全文综合答辩', desc: '覆盖立意、证据链、对照设计与局限外推' },
  { id: 'body', label: '📄 正文与逻辑', desc: '追问研究空白、因果假设与逻辑跳跃' },
  { id: 'figures', label: '📊 图表与证据', desc: '逐图核查对照、误差棒、显著性与替代解释' },
  { id: 'methods', label: '🧪 实验方法与对照', desc: '质询技术边界、试剂/条件选择与可复现性' },
  { id: 'attachments', label: '📎 审稿与附件', desc: '结合透明审稿意见、SI 与原始数据挖深坑' },
];

export function buildSocraticQaMessages(
  paper: ExtractedPaper,
  cache: PaperAnalysisCache,
  focus: SocraticFocusArea
): ChatMessage[] {
  const chunks: string[] = [
    `论文标题：${paper.title}`,
    `期刊：${paper.journal || paper.publisher} | DOI：${paper.doi || 'N/A'}`,
  ];

  if (paper.abstractText) {
    chunks.push(`【摘要】\n${paper.abstractText.slice(0, 1400)}`);
  }

  if (focus === 'all' || focus === 'body') {
    const coreParas = (paper.paragraphs || [])
      .filter((p) => p.sectionCategory === 'intro' || p.sectionCategory === 'results' || p.sectionCategory === 'discussion')
      .slice(0, 10)
      .map((p) => `[P${p.index} · ${p.sectionTitle}] ${p.text.slice(0, 320)}`);
    if (coreParas.length > 0) {
      chunks.push(`【正文核心段落节选】\n${coreParas.join('\n')}`);
    }
    if (cache.overviewMarkdown) {
      chunks.push(`【全文概览摘要】\n${cache.overviewMarkdown.slice(0, 900)}`);
    }
  }

  if (focus === 'all' || focus === 'figures') {
    const figBlocks = (paper.figures || [])
      .slice(0, 7)
      .map((f) => `[${f.label}] ${f.title}\n图注：${f.caption.slice(0, 460)}`);
    if (figBlocks.length > 0) {
      chunks.push(`【主图与图注】\n${figBlocks.join('\n---\n')}`);
    }
  }

  if (focus === 'all' || focus === 'methods') {
    const methodParas = (paper.paragraphs || [])
      .filter((p) => p.sectionCategory === 'methods')
      .slice(0, 8)
      .map((p) => `[P${p.index} · Methods] ${p.text.slice(0, 300)}`);
    if (methodParas.length > 0) {
      chunks.push(`【方法学原文节选】\n${methodParas.join('\n')}`);
    }
    if (cache.methodsBreakdown?.summary) {
      chunks.push(`【已拆解技术路线】\n${cache.methodsBreakdown.summary}`);
    }
    if (paper.dataAvailabilityText) {
      chunks.push(`【Data Availability】\n${paper.dataAvailabilityText.slice(0, 400)}`);
    }
  }

  if (focus === 'all' || focus === 'attachments') {
    const parsedAtts = Object.values(cache.parsedAttachments || {});
    if (parsedAtts.length > 0) {
      const attDigest = parsedAtts
        .slice(0, 4)
        .map(
          (a) =>
            `[${a.category}] ${a.title}\n${(a.aiAnalysisMarkdown || a.extractedText || '').slice(0, 700)}`
        )
        .join('\n---\n');
      chunks.push(`【已解析审稿意见 / 附属材料 / 原始数据摘要】\n${attDigest}`);
    } else if (paper.peerReviewHtmlText) {
      chunks.push(`【Peer Review 说明】\n${paper.peerReviewHtmlText.slice(0, 600)}`);
    } else if (focus === 'attachments') {
      chunks.push('【提示】暂未解析附属 PDF/XLSX，请结合正文与图表中的补充引用及可能存在的审稿质询点进行推演。');
    }
  }

  const focusName = SOCRATIC_FOCUS_OPTIONS.find((o) => o.id === focus)?.label || '全文综合答辩';

  return [
    {
      role: 'system',
      content: `你是严厉但循循善诱的顶刊 PI（课题组导师），擅长用「苏格拉底式提问法」训练研究生批判性阅读与组会答辩能力。
请围绕用户选择的聚焦维度，提出 **5~6 个由浅入深、最容易在组会/审稿中被追问的尖锐问题**。
只输出严格合法的 JSON（不要 markdown 代码块或多余解释），格式如下：
{
  "items": [
    {
      "tag": "简短标签（2-6字，如：对照严谨性 / 替代解释 / 统计外推 / 技术边界 / 生理相关性 / 审稿争议）",
      "question": "像导师当面发问一样的锐利中文问题（具体指涉本文的实验/蛋白/图表）",
      "socraticHint": "1-2句苏格拉底引导提示：先不直接给答案，而是反问读者应该去回看哪个对照、哪张子图或哪条前提条件来自己推出答案",
      "suggestedAnswer": "高分答辩参考回答（3-4句，紧密结合本文已有证据，如证据不足则坦诚给出合理的后续补实验思路，绝不编造未给出的数字）",
      "relatedRef": "关联位置（如：Fig. 1e / P12 / Methods / Peer Review）"
    }
  ]
}`,
    },
    {
      role: 'user',
      content: `聚焦维度：${focusName}\n\n${chunks.join('\n\n')}`.slice(0, 18000),
    },
  ];
}

export function parseSocraticQaResponse(raw: string): SocraticQaItem[] {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: { items?: Array<Record<string, unknown>> } | Array<Record<string, unknown>> | null = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        parsed = null;
      }
    }
  }

  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.items)
      ? parsed.items
      : [];

  return list
    .map((item, idx) => ({
      id: `soc-${Date.now().toString(36)}-${idx}`,
      tag: String(item?.tag || '批判思考').trim().slice(0, 16),
      question: String(item?.question || '').trim(),
      socraticHint: String(item?.socraticHint || '').trim(),
      suggestedAnswer: String(item?.suggestedAnswer || '').trim(),
      relatedRef: item?.relatedRef ? String(item.relatedRef).trim().slice(0, 48) : undefined,
    }))
    .filter((it) => it.question.length > 0);
}
