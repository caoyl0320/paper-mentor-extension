import { ExtractedPaper, PaperReference } from '../types/paper';
import { ChatMessage } from './llm';

/**
 * Resolve the best clickable external URL for a paper reference.
 * Priority: valid http(s) URL -> DOI -> PubMed -> Google Scholar title search.
 */
export function buildReferenceExternalUrl(ref: PaperReference): string {
  const rawUrl = (ref.url || '').trim();
  if (/^https?:\/\//i.test(rawUrl)) {
    return rawUrl;
  }

  const doi = (ref.doi || '').trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  if (doi && /^10\.\d{4,9}\//i.test(doi)) {
    return `https://doi.org/${doi}`;
  }

  const pmid = (ref.pmid || '').trim().replace(/\D+/g, '');
  if (pmid) {
    return `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
  }

  const q = (ref.title || ref.rawText || '').trim().slice(0, 120);
  return `https://scholar.google.com/scholar?q=${encodeURIComponent(q)}`;
}

/**
 * Reconstruct plain text abstract from OpenAlex `abstract_inverted_index`.
 */
export function reconstructOpenAlexAbstract(
  invertedIndex?: Record<string, number[]> | null
): string {
  if (!invertedIndex || typeof invertedIndex !== 'object') return '';
  const slots: Array<{ pos: number; word: string }> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === 'number' && Number.isFinite(pos) && pos >= 0) {
        slots.push({ pos, word });
      }
    }
  }
  if (slots.length === 0) return '';
  slots.sort((a, b) => a.pos - b.pos);
  return slots.map((s) => s.word).join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Extract up to 3 sentences in the current paper that cite `[refIndex]`,
 * handling bracketed `[15]`, parenthetical `(15)`, and Nature-style inline/superscript `word15.` / `,15,`.
 */
export function findCitingSentencesInPaper(
  paper: ExtractedPaper,
  refIndex: number,
  maxSentences = 3
): string[] {
  if (!Number.isFinite(refIndex) || refIndex <= 0) return [];
  const n = String(Math.floor(refIndex));

  const bracketRe = new RegExp(`\\[[^\\]]*\\b${n}\\b[^\\]]*\\]`);
  const parenRe = new RegExp(`\\(\\s*(?:ref\\.?\\s*)?${n}(?:\\s*[,–-]\\s*\\d+)*\\s*\\)`, 'i');
  const natureSuperscriptRe = new RegExp(
    `(?:[a-zA-Z\\)\\]]|et\\s+al\\.)(?:\\d+[,–-])*${n}(?:[,–-]\\d+)*(?=[.,;:\\s]|$)`
  );

  const hits: string[] = [];
  const seen = new Set<string>();

  for (const para of paper.paragraphs || []) {
    if (para.sectionCategory === 'methods') continue;
    const text = para.text || '';
    const sentences = text.split(/(?<=[.?!])\s+/);
    for (const rawSentence of sentences) {
      const s = rawSentence.trim();
      if (s.length < 25) continue;
      if (bracketRe.test(s) || parenRe.test(s) || natureSuperscriptRe.test(s)) {
        const key = s.slice(0, 80);
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push(`[P${para.index} · ${para.sectionTitle}] ${s.slice(0, 320)}`);
        if (hits.length >= maxSentences) return hits;
      }
    }
  }
  return hits;
}

function stripXmlTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Fetch a reference's real abstract and citation count via OpenAlex or PubMed.
 * Never throws on network errors; returns `{ abstract: '', source: 'Context' }` gracefully.
 */
export async function fetchReferenceRealAbstract(
  ref: PaperReference
): Promise<{ abstract: string; citedByCount?: number; source: string; resolvedUrl?: string }> {
  const cleanDoi = (ref.doi || '')
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '');

  // 1. OpenAlex (preferred: supports DOI exact match or title search + cited_by_count)
  try {
    let oaData: Record<string, unknown> | null = null;
    if (cleanDoi) {
      const resp = await fetch(
        `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(cleanDoi)}`,
        { headers: { Accept: 'application/json' } }
      );
      if (resp.ok) {
        oaData = (await resp.json()) as Record<string, unknown>;
      }
    } else if (ref.title && ref.title.length >= 12) {
      const resp = await fetch(
        `https://api.openalex.org/works?search=${encodeURIComponent(ref.title.slice(0, 140))}&per-page=1`,
        { headers: { Accept: 'application/json' } }
      );
      if (resp.ok) {
        const listJson = (await resp.json()) as { results?: Array<Record<string, unknown>> };
        oaData = listJson?.results?.[0] || null;
      }
    }

    if (oaData) {
      const abstract = reconstructOpenAlexAbstract(
        oaData.abstract_inverted_index as Record<string, number[]> | undefined
      );
      const citedByCount =
        typeof oaData.cited_by_count === 'number' ? oaData.cited_by_count : undefined;
      const resolvedUrl =
        typeof oaData.doi === 'string' && oaData.doi.startsWith('http') ? oaData.doi : undefined;
      if (abstract) {
        return { abstract, citedByCount, source: 'OpenAlex', resolvedUrl };
      }
      // Keep metadata if PubMed fallback finds the abstract
      if (ref.pmid) {
        const pm = await fetchPubMedAbstractByPmid(ref.pmid);
        if (pm) {
          return { abstract: pm, citedByCount, source: 'PubMed', resolvedUrl };
        }
      }
      return { abstract: '', citedByCount, source: 'Context', resolvedUrl };
    }
  } catch {
    // Fall through to PubMed
  }

  // 2. PubMed fallback via PMID
  if (ref.pmid) {
    const pm = await fetchPubMedAbstractByPmid(ref.pmid);
    if (pm) {
      return { abstract: pm, source: 'PubMed' };
    }
  }

  return { abstract: '', source: 'Context' };
}

async function fetchPubMedAbstractByPmid(pmid: string): Promise<string> {
  const cleanPmid = pmid.trim().replace(/\D+/g, '');
  if (!cleanPmid) return '';
  try {
    const resp = await fetch(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=${cleanPmid}&retmode=xml`
    );
    if (!resp.ok) return '';
    const xml = await resp.text();
    const matches = Array.from(xml.matchAll(/<AbstractText[^>]*>([\s\S]*?)<\/AbstractText>/gi));
    if (matches.length === 0) return '';
    return matches.map((m) => stripXmlTags(m[1])).filter(Boolean).join(' ');
  } catch {
    return '';
  }
}

/**
 * Build prompt messages asking the LLM for a concise 80–130 character Chinese summary
 * of a cited reference and its role in the current paper.
 */
export function buildReferenceSummaryMessages(
  paper: ExtractedPaper,
  ref: PaperReference,
  realAbstract: string,
  citingSentences: string[]
): ChatMessage[] {
  const citingBlock =
    citingSentences.length > 0
      ? citingSentences.join('\n')
      : '（未在正文中定位到明确引用句，请基于文献标题与摘要说明其主题）';

  const abstractBlock = realAbstract
    ? realAbstract.slice(0, 2600)
    : '（未抓取到开放摘要，请严格只基于标题、期刊信息和本文引用语境概括，绝不编造未给出的具体数值或实验细节！）';

  return [
    {
      role: 'system',
      content:
        '你是生命科学学术导师。请用极精炼的中文（80~130字，不分点，最多2~3句话）向读者解读某篇参考文献：① 它做了什么核心工作/结论；② 它在当前论文里起什么支撑、对比或方法来源作用。若未提供摘要原文，请坦诚说明仅基于标题与引用语境概括，绝不编造具体实验数字。',
    },
    {
      role: 'user',
      content: [
        `当前正在阅读的论文：《${paper.title}》 (${paper.journal || paper.publisher})`,
        `参考文献 [${ref.index}]：${ref.title || ref.rawText}`,
        ref.journal || ref.year ? `期刊/年份：${ref.journal || ''} ${ref.year || ''}`.trim() : '',
        `真实摘要原文：\n${abstractBlock}`,
        `当前论文引用 [${ref.index}] 的上下文原句：\n${citingBlock}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
}
