import {
  DatabaseAccession,
  ExtractedPaper,
  MethodsBreakdownSpec,
  MethodsDataItem,
} from '../types/paper';
import { ChatMessage } from './llm';

/**
 * Resolves a biological/scientific database accession into a canonical official URL.
 */
export function buildAccessionUrl(
  database: string,
  accession: string,
  existingUrl?: string
): string {
  if (existingUrl && /^https?:\/\//i.test(existingUrl.trim())) {
    return existingUrl.trim();
  }
  const db = (database || '').trim().toUpperCase();
  const acc = (accession || '').trim();
  if (!acc) return '';

  const enc = encodeURIComponent(acc);
  if (db.includes('PDB') || /^[1-9][A-Za-z0-9]{3}$/.test(acc)) {
    return `https://www.rcsb.org/structure/${acc.toUpperCase()}`;
  }
  if (db.includes('EMDB') || /^EMD-\d+$/i.test(acc)) {
    const id = /^EMD-/i.test(acc) ? acc.toUpperCase() : `EMD-${acc}`;
    return `https://www.ebi.ac.uk/emdb/${id}`;
  }
  if (db.includes('EMPIAR') || /^EMPIAR-\d+$/i.test(acc)) {
    const id = /^EMPIAR-/i.test(acc) ? acc.toUpperCase() : `EMPIAR-${acc}`;
    return `https://www.ebi.ac.uk/empiar/${id}/`;
  }
  if (db.includes('GEO') || /^GS[EM]\d+$/i.test(acc)) {
    return `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${enc}`;
  }
  if (db.includes('SRA') || db.includes('BIOPROJECT') || /^PRJ[DEN][A-Z]\d+$/i.test(acc)) {
    return `https://www.ncbi.nlm.nih.gov/bioproject/${enc}`;
  }
  if (db.includes('PRIDE') || /^PXD\d+$/i.test(acc)) {
    return `https://www.ebi.ac.uk/pride/archive/projects/${enc}`;
  }
  if (db.includes('UNIPROT')) {
    return `https://www.uniprot.org/uniprotkb/${enc}`;
  }
  if (db.includes('SIMPLE') && db.includes('SCATTER')) {
    return `https://simplescattering.com/dataset/${enc}`;
  }
  if (db.includes('ADDGENE')) {
    const num = acc.match(/\d{4,7}/)?.[0];
    if (num) return `https://www.addgene.org/${num}/`;
  }
  if (db.includes('GENBANK') || db.includes('ENA')) {
    return `https://www.ncbi.nlm.nih.gov/nuccore/${enc}`;
  }
  if (db.includes('ZENODO')) {
    const num = acc.match(/\d+/)?.[0];
    if (num) return `https://zenodo.org/records/${num}`;
  }
  if (db.includes('GITHUB')) {
    return `https://github.com/${acc.replace(/^github:/i, '').trim()}`;
  }
  return `https://www.ncbi.nlm.nih.gov/search/all/?term=${encodeURIComponent(`${database} ${acc}`.trim())}`;
}

/**
 * Generates an official vendor product page or exact catalog search URL for reagents
 * that carry a definite commercial brand or catalog number. Returns null for in-house/unbranded items.
 */
export function buildReagentProductUrl(name: string, sourceOrCatalog?: string): string | null {
  const src = String(sourceOrCatalog || '').trim();
  if (!src || src === '-' || src === '—' || src === '无') return null;

  const isPureInHouse =
    /(?:自制|自备|实验室|重组纯化|本研究|in-house|homemade|home-made|gift\s+from|this\s+study|kind\s+gift)/i.test(
      src
    );

  // Extract explicit catalog token if present
  const addgeneId = src.match(/addgene\s*(?:#|no\.?|cat\.?\s*#?)?\s*(\d{4,7})/i)?.[1];
  if (addgeneId) return `https://www.addgene.org/${addgeneId}/`;

  const abcamId = src.match(/\b(ab\d{4,7})\b/i)?.[1];
  if (abcamId) return `https://www.abcam.com/en-us/search?keywords=${encodeURIComponent(abcamId)}`;

  const santaCruzId = src.match(/\b(sc-\d{3,7})\b/i)?.[1];
  if (santaCruzId) {
    return `https://www.scbt.com/p/${encodeURIComponent(santaCruzId.toLowerCase())}`;
  }

  const mceId = src.match(/\b(HY-[A-Za-z0-9\-]{3,12})\b/i)?.[1];
  if (mceId) {
    return `https://www.medchemexpress.com/search.html?q=${encodeURIComponent(mceId)}`;
  }

  const selleckId = src.match(/\b(S\d{4,5})\b/)?.[1];
  if (selleckId && /selleck/i.test(src)) {
    return `https://www.selleckchem.com/search.html?searchDTO.searchParam=${encodeURIComponent(selleckId)}`;
  }

  const catToken =
    src.match(/(?:cat(?:alog)?\.?\s*(?:no\.?|#|number)?[:\s]*|#)\s*([A-Za-z0-9][A-Za-z0-9\-_.]{2,20})/i)?.[1] ||
    src.match(/\b([A-Z]{1,4}[-]?\d{3,7}[A-Za-z0-9\-]*)\b/)?.[1] ||
    '';

  const queryTerm = catToken || `${name} ${src}`.trim();
  const encQuery = encodeURIComponent(queryTerm);

  const vendorRules: Array<{ test: RegExp; url: (q: string) => string }> = [
    { test: /abcam/i, url: (q) => `https://www.abcam.com/en-us/search?keywords=${q}` },
    { test: /cell\s*signaling|\bcst\b/i, url: (q) => `https://www.cellsignal.com/search?Ntt=${q}` },
    { test: /sigma|merck|millipore/i, url: (q) => `https://www.sigmaaldrich.com/US/en/search/${q}` },
    {
      test: /thermo\s*fisher|invitrogen|gibco|pierce|applied\s*biosystems/i,
      url: (q) => `https://www.thermofisher.com/search/results?query=${q}`,
    },
    { test: /new\s*england\s*biolabs|\bneb\b/i, url: (q) => `https://www.neb.com/en-us/search?q=${q}` },
    { test: /qiagen/i, url: (q) => `https://www.qiagen.com/us/search-results?q=${q}` },
    { test: /bio-?rad/i, url: (q) => `https://www.bio-rad.com/en-us/search?q=${q}` },
    { test: /proteintech/i, url: (q) => `https://www.ptglab.com/search/?search=${q}` },
    { test: /santa\s*cruz/i, url: (q) => `https://www.scbt.com/search?searchTerm=${q}` },
    { test: /takara|clontech/i, url: (q) => `https://www.takarabio.com/search-results?q=${q}` },
    { test: /promega/i, url: (q) => `https://www.promega.com/search/?q=${q}` },
    { test: /roche/i, url: (q) => `https://www.sigmaaldrich.com/US/en/search/${q}` },
    { test: /cytiva|ge\s*healthcare/i, url: (q) => `https://www.cytivalifesciences.com/en/us/search?q=${q}` },
    { test: /\bidt\b|integrated\s*dna/i, url: (q) => `https://www.idtdna.com/pages/results?searchTerm=${q}` },
    { test: /medchemexpress|\bmce\b/i, url: (q) => `https://www.medchemexpress.com/search.html?q=${q}` },
    { test: /selleck/i, url: (q) => `https://www.selleckchem.com/search.html?searchDTO.searchParam=${q}` },
    { test: /corning/i, url: (q) => `https://ecatalog.corning.com/life-sciences/b2c/US/en/search/${q}` },
    { test: /vazyme|诺唯赞/i, url: (q) => `https://www.vazyme.com/search?q=${q}` },
    { test: /biolegend/i, url: (q) => `https://www.biolegend.com/en-us/search-results?Keywords=${q}` },
    { test: /bd\s*biosciences/i, url: (q) => `https://www.bdbiosciences.com/en-us/search-results?searchKey=${q}` },
    { test: /jackson\s*immuno/i, url: (q) => `https://www.jacksonimmuno.com/catalog/search?q=${q}` },
    { test: /addgene/i, url: (q) => `https://www.addgene.org/search/catalog/all/?q=${q}` },
    { test: /atcc/i, url: (q) => `https://www.atcc.org/search#q=${q}` },
    { test: /genscript|金斯瑞/i, url: (q) => `https://www.genscript.com/search.html?q=${q}` },
    { test: /solarbio|索莱宝/i, url: (q) => `https://www.solarbio.com/search?q=${q}` },
    { test: /beyotime|碧云天/i, url: (q) => `https://www.beyotime.com/search.do?q=${q}` },
  ];

  for (const rule of vendorRules) {
    if (rule.test.test(src)) {
      return rule.url(encQuery);
    }
  }

  // If a definite catalog number exists even for a lesser-known brand, offer exact search link
  if (catToken && !isPureInHouse) {
    return `https://www.google.com/search?q=${encodeURIComponent(`${src} ${name}`.trim())}`;
  }

  return null;
}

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
    .slice(0, 24000);

  const dataAvailParts: string[] = [];
  if (paper.dataAvailabilityText) {
    dataAvailParts.push(`Data availability 原文：${paper.dataAvailabilityText.slice(0, 3500)}`);
  }
  if (paper.codeAvailabilityText) {
    dataAvailParts.push(`Code availability 原文：${paper.codeAvailabilityText.slice(0, 1200)}`);
  }
  if (paper.accessions?.length) {
    dataAvailParts.push(
      `已自动探测编号：${paper.accessions.map((a) => `${a.database}:${a.accession}`).join(', ')}`
    );
  }
  const dataAvailBlock = dataAvailParts.length
    ? `\n\n【数据与代码可用性 (Data / Code Availability)】\n${dataAvailParts.join('\n')}`
    : '';

  const siPart = attachmentsDigest ? `\n\n【已解析附属材料参考】\n${attachmentsDigest.slice(0, 4500)}` : '';

  return [
    {
      role: 'system',
      content: `你是一位资深生命科学实验导师。请严格基于提供的论文 Methods 与 Data availability 文本，输出可复现实验拆解结果。
要求：只输出一个合法 JSON 对象（不要输出 Markdown 代码块之外的多余文字），格式如下：
{
  "summary": "用 2-3 句话概括本研究最核心的实验技术路线",
  "dataAvailability": [
    { "database": "EMPIAR|EMDB|PDB|GEO|SRA|PRIDE|UniProt|Simple Scattering|Zenodo|GitHub|其他", "accession": "精确编号（如 EMD-48285 / 9MI8 / EMPIAR-12081）", "description": "该条数据的中文简要说明（如 PARP1 NTD/DNA 原子模型）", "url": "如有精确直链可填，否则留空" }
  ],
  "reagents": [
    { "category": "抗体|蛋白/酶|细胞系/菌株|质粒/引物|化学试剂|耗材", "name": "名称", "sourceOrCatalog": "原文品牌与货号（务必完整保留厂商名+货号以便生成链接；未写则留空）", "usage": "用途或浓度" }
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
严禁编造原文中不存在的编号、货号或数值！若原文未给出某信息请填""。`,
    },
    {
      role: 'user',
      content: `论文标题：${paper.title}\n期刊：${paper.journal}\n\n【Methods 正文】\n${bodyText}${dataAvailBlock}${siPart}`,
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

export function parseMethodsBreakdownResponse(
  raw: string,
  fallbackAccessions: DatabaseAccession[] = []
): MethodsBreakdownSpec {
  const cleaned = stripJsonFences(raw);
  const parsed = JSON.parse(cleaned) as Partial<MethodsBreakdownSpec>;

  const reagents = Array.isArray(parsed.reagents)
    ? parsed.reagents
        .filter((r) => r && (r.name || r.usage))
        .map((r) => {
          const name = String(r.name || '').trim();
          const sourceOrCatalog = r.sourceOrCatalog ? String(r.sourceOrCatalog).trim() : '';
          const explicitUrl =
            r.productUrl && /^https?:\/\//i.test(String(r.productUrl)) ? String(r.productUrl).trim() : '';
          const productUrl = explicitUrl || buildReagentProductUrl(name, sourceOrCatalog) || undefined;
          return {
            category: String(r.category || '试剂/材料').trim(),
            name,
            sourceOrCatalog,
            productUrl,
            usage: String(r.usage || '').trim(),
          };
        })
    : [];

  // Merge AI-parsed dataAvailability items with DOM-extracted fallbackAccessions (deduplicated by accession)
  const dataMap = new Map<string, MethodsDataItem>();
  if (Array.isArray(parsed.dataAvailability)) {
    for (const d of parsed.dataAvailability) {
      if (!d || !d.accession) continue;
      const acc = String(d.accession).trim();
      const db = String(d.database || 'Database').trim();
      const key = acc.toLowerCase();
      if (!dataMap.has(key)) {
        dataMap.set(key, {
          database: db,
          accession: acc,
          description: String(d.description || '').trim(),
          url: buildAccessionUrl(db, acc, d.url),
        });
      }
    }
  }
  for (const fa of fallbackAccessions) {
    if (!fa?.accession) continue;
    const key = fa.accession.trim().toLowerCase();
    if (!dataMap.has(key)) {
      dataMap.set(key, {
        database: fa.database || 'Database',
        accession: fa.accession.trim(),
        description: fa.context ? String(fa.context).trim() : '原文 Data availability 声明编号',
        url: buildAccessionUrl(fa.database, fa.accession, fa.url),
      });
    }
  }
  const dataAvailability = Array.from(dataMap.values());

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
    dataAvailability,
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
  const header = ['类别', '名称', '来源/货号', '产品链接', '用途与浓度'].map(csvCell).join(',');
  const rows = spec.reagents.map((r) =>
    [r.category, r.name, r.sourceOrCatalog || '', r.productUrl || '', r.usage].map(csvCell).join(',')
  );
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function exportReagentsToMarkdownTable(spec: MethodsBreakdownSpec): string {
  const lines = [
    '| 类别 | 名称 | 来源/货号 | 用途与浓度 |',
    '| :--- | :--- | :--- | :--- |',
    ...spec.reagents.map((r) => {
      const srcCell = r.productUrl && r.sourceOrCatalog
        ? `[${r.sourceOrCatalog}](${r.productUrl})`
        : r.sourceOrCatalog || '-';
      return `| ${r.category} | ${r.name} | ${srcCell} | ${r.usage} |`;
    }),
  ];
  return lines.join('\n');
}
