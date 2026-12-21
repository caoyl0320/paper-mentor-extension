import { ExtractedPaper, MethodsBreakdownSpec } from '../types/paper';
import { ChatMessage } from './llm';

export function buildMethodsBreakdownMessages(
  paper: ExtractedPaper,
  attachmentsDigest?: string
): ChatMessage[] {
  const methodsParas = paper.paragraphs.filter((p) => p.sectionCategory === 'methods');
  const sourceParas =
    methodsParas.length >= 2
      ? methodsParas
      : paper.paragraphs.filter((p) =>
          /method|material|protocol|purif|express|assay|microscop|buffer|antibod|cell|strain|plasmid|primer|sequenc/i.test(
            `${p.sectionTitle} ${p.subHeading || ''} ${p.text}`
          )
        );

  const bodyText = (sourceParas.length > 0 ? sourceParas : paper.paragraphs.slice(0, 12))
    .map((p) => `[P${p.index} · ${p.subHeading || p.sectionTitle}] ${p.text}`)
    .join('\n\n')
    .slice(0, 26000);

  const siPart = attachmentsDigest ? `\n\n【已解析附属材料参考】\n${attachmentsDigest.slice(0, 5000)}` : '';

  return [
    {
      role: 'system',
      content: `你是一位资深生命科学实验导师。请严格基于提供的论文 Methods 文本，输出可复现实验拆解结果。
要求：只输出一个合法 JSON 对象（不要输出 Markdown 代码块之外的多余文字），格式如下：
{
  "summary": "用 2-3 句话概括本研究最核心的实验技术路线",
  "reagents": [
    { "category": "抗体|蛋白/酶|细胞系/菌株|质粒/引物|化学试剂|耗材", "name": "名称", "sourceOrCatalog": "品牌/货号/构建信息（原文未写则留空）", "usage": "用途或浓度" }
  ],
  "instrumentsAndSoftware": [
    { "name": "仪器或软件名称", "versionOrModel": "型号/版本", "purpose": "在本文中的用途" }
  ],
  "sopSteps": [
    {
      "moduleName": "实验模块名（如：蛋白表达纯化 / 冷冻电镜制样 / 活性检测）",
      "steps": ["步骤1（带具体温度、时间、转速或浓度）", "步骤2"],
      "keyParameters": ["关键参数1（例如：4 °C, 30 min）"],
      "pitfalls": "原文提及的对照要点或易错注意事项"
    }
  ]
}
严禁编造原文中不存在的货号或数值！若原文未给出某信息请填""或省略。`,
    },
    {
      role: 'user',
      content: `论文标题：${paper.title}\n期刊：${paper.journal}\n\n【Methods 正文】\n${bodyText}${siPart}`,
    },
  ];
}

function stripJsonFences(raw: string): string {
  const s = raw.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) return fence[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) return s.slice(start, end + 1);
  return s;
}

export function parseMethodsBreakdownResponse(raw: string): MethodsBreakdownSpec {
  const cleaned = stripJsonFences(raw);
  const parsed = JSON.parse(cleaned) as Partial<MethodsBreakdownSpec>;

  const reagents = Array.isArray(parsed.reagents)
    ? parsed.reagents
        .filter((r) => r && (r.name || r.usage))
        .map((r) => ({
          category: String(r.category || '试剂/材料').trim(),
          name: String(r.name || '').trim(),
          sourceOrCatalog: r.sourceOrCatalog ? String(r.sourceOrCatalog).trim() : '',
          usage: String(r.usage || '').trim(),
        }))
    : [];

  const instrumentsAndSoftware = Array.isArray(parsed.instrumentsAndSoftware)
    ? parsed.instrumentsAndSoftware
        .filter((i) => i && i.name)
        .map((i) => ({
          name: String(i.name || '').trim(),
          versionOrModel: i.versionOrModel ? String(i.versionOrModel).trim() : '',
          purpose: String(i.purpose || '').trim(),
        }))
    : [];

  const sopSteps = Array.isArray(parsed.sopSteps)
    ? parsed.sopSteps
        .filter((m) => m && m.moduleName && Array.isArray(m.steps))
        .map((m) => ({
          moduleName: String(m.moduleName || '实验步骤').trim(),
          steps: m.steps.map((st) => String(st).trim()).filter(Boolean),
          keyParameters: Array.isArray(m.keyParameters)
            ? m.keyParameters.map((k) => String(k).trim()).filter(Boolean)
            : [],
          pitfalls: m.pitfalls ? String(m.pitfalls).trim() : '',
        }))
    : [];

  return {
    generatedAt: Date.now(),
    summary: String(parsed.summary || '').trim(),
    reagents,
    instrumentsAndSoftware,
    sopSteps,
  };
}

function csvCell(val: string): string {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  return `"${s.replace(/"/g, '""')}"`;
}

/**
 * Exports reagents table to UTF-8 BOM CSV (opens cleanly in Excel with Chinese characters).
 */
export function exportReagentsToCsv(spec: MethodsBreakdownSpec): string {
  const header = ['类别', '名称', '来源/货号', '用途与浓度'].map(csvCell).join(',');
  const rows = spec.reagents.map((r) =>
    [r.category, r.name, r.sourceOrCatalog || '', r.usage].map(csvCell).join(',')
  );
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function exportReagentsToMarkdownTable(spec: MethodsBreakdownSpec): string {
  const lines = [
    '| 类别 | 名称 | 来源/货号 | 用途与浓度 |',
    '| :--- | :--- | :--- | :--- |',
    ...spec.reagents.map(
      (r) => `| ${r.category} | ${r.name} | ${r.sourceOrCatalog || '-'} | ${r.usage} |`
    ),
  ];
  return lines.join('\n');
}
