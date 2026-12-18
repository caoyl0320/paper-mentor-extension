import type {
  ExtractedPaper,
  PaperReference,
  RelatedLiteratureItem,
} from '../types/paper';

const PUBMED_STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'by',
  'with',
  'from',
  'via',
  'into',
  'onto',
  'upon',
  'using',
  'through',
  'during',
  'between',
  'among',
  'across',
  'within',
  'without',
  'under',
  'over',
  'after',
  'before',
  'that',
  'this',
  'these',
  'those',
  'role',
  'roles',
  'study',
  'studies',
  'analysis',
  'analyses',
  'mechanism',
  'mechanisms',
  'regulation',
  'regulates',
  'regulate',
  'regulated',
  'mediates',
  'mediate',
  'mediated',
  'drives',
  'drive',
  'driven',
  'reveals',
  'reveal',
  'revealed',
  'identifies',
  'identify',
  'identified',
  'promotes',
  'promote',
  'inhibits',
  'inhibit',
  'suppresses',
  'controls',
  'control',
  'dependent',
  'independent',
  'novel',
  'distinct',
  'essential',
  'required',
  'associated',
  'human',
  'humans',
  'mouse',
  'mice',
  'cell',
  'cells',
  'cellular',
  'pathway',
  'pathways',
  'function',
  'functional',
  'expression',
  'induced',
  'induces',
  'response',
  'responses',
  'activity',
  'development',
  'characterization',
  'insights',
  'comprehensive',
  'integrated',
  'single',
  'multi',
  'high',
  'low',
  'new',
  'based',
  'model',
  'models',
  'evidence',
  'potential',
  'target',
  'targets',
  'therapeutic',
]);

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTagValue(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s+[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]) : '';
}

export function buildPubMedQueryFromPaper(
  paper: ExtractedPaper,
  overviewMarkdown?: string,
): string {
  const englishHint = (overviewMarkdown || '').replace(/[^\x20-\x7E]+/g, ' ').slice(0, 120);
  const sourceText = [paper.title, englishHint]
    .join(' ')
    .replace(/[()[\]{}"“”'’,.;:!?/\\]/g, ' ');

  const rawTokens = sourceText.split(/\s+/).filter(Boolean);
  const terms: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawTokens) {
    const clean = raw.replace(/^[^A-Za-z0-9-]+|[^A-Za-z0-9-]+$/g, '');
    if (clean.length < 3) continue;
    const lower = clean.toLowerCase();
    if (PUBMED_STOP_WORDS.has(lower)) continue;
    if (/^\d+$/.test(clean)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    terms.push(clean);
    if (terms.length >= 4) break;
  }

  if (terms.length === 0) {
    const fallbackWords = (paper.title || 'biology review')
      .replace(/[^\w\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4)
      .slice(0, 3);
    return fallbackWords.join(' AND ') || 'molecular biology';
  }

  if (terms.length === 1) return terms[0];
  if (terms.length <= 3) return terms.join(' AND ');
  // Use top 3 terms in AND to maximize high-relevance precision without returning 0 hits
  return terms.slice(0, 3).join(' AND ');
}

export function parsePubMedXmlArticles(xmlText: string): RelatedLiteratureItem[] {
  if (!xmlText || !/<PubmedArticle/i.test(xmlText)) return [];
  const articleBlocks = xmlText.match(/<PubmedArticle\b[\s\S]*?<\/PubmedArticle>/gi) || [];
  const items: RelatedLiteratureItem[] = [];

  for (const block of articleBlocks) {
    const medlineBlock = block.match(/<MedlineCitation\b[\s\S]*?<\/MedlineCitation>/i)?.[0] || block;
    const pmid = extractTagValue(medlineBlock, 'PMID');
    const title = extractTagValue(medlineBlock, 'ArticleTitle').replace(/\.$/, '').trim();
    if (!pmid || !title) continue;

    // Abstract segments
    const absMatches = Array.from(
      medlineBlock.matchAll(/<AbstractText(?:\s+[^>]*)?>([\s\S]*?)<\/AbstractText>/gi),
    );
    const abstractText = absMatches
      .map((m) => decodeXmlEntities(m[1]))
      .filter(Boolean)
      .join(' ')
      .trim();
    const abstractSnippet =
      abstractText.length > 360 ? `${abstractText.slice(0, 357)}...` : abstractText;

    // Journal name
    const journalBlock =
      medlineBlock.match(/<Journal\b[\s\S]*?<\/Journal>/i)?.[0] || '';
    const journal =
      extractTagValue(journalBlock, 'ISOAbbreviation') ||
      extractTagValue(journalBlock, 'Title') ||
      extractTagValue(medlineBlock, 'MedlineTA');

    // Year
    const pubDateBlock =
      journalBlock.match(/<PubDate\b[\s\S]*?<\/PubDate>/i)?.[0] || '';
    const yearMatch =
      extractTagValue(pubDateBlock, 'Year') ||
      extractTagValue(pubDateBlock, 'MedlineDate').match(/\b(19\d{2}|20\d{2})\b/)?.[1] ||
      '';

    // DOI from PubmedData ArticleIdList or ELocationID
    let doi = '';
    const doiArticleId = block.match(/<ArticleId\s+IdType=["']doi["'][^>]*>([^<]+)<\/ArticleId>/i);
    const doiEloc = medlineBlock.match(
      /<ELocationID\s+EIdType=["']doi["'][^>]*>([^<]+)<\/ELocationID>/i,
    );
    if (doiArticleId?.[1]) doi = decodeXmlEntities(doiArticleId[1]);
    else if (doiEloc?.[1]) doi = decodeXmlEntities(doiEloc[1]);

    // First author
    const authorMatches = Array.from(
      medlineBlock.matchAll(/<Author\b[\s\S]*?<\/Author>/gi),
    );
    let authors = '';
    if (authorMatches.length > 0) {
      const firstBlock = authorMatches[0][0];
      const lastName = extractTagValue(firstBlock, 'LastName');
      const initials = extractTagValue(firstBlock, 'Initials');
      const collective = extractTagValue(firstBlock, 'CollectiveName');
      const baseName = lastName
        ? `${lastName}${initials ? ` ${initials}` : ''}`
        : collective;
      if (baseName) {
        authors = authorMatches.length > 1 ? `${baseName} et al.` : baseName;
      }
    }

    items.push({
      id: `pmid:${pmid}`,
      source: 'pubmed_search',
      title,
      authors: authors || undefined,
      journal: journal || undefined,
      year: yearMatch || undefined,
      doi: doi || undefined,
      pmid,
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      abstractSnippet: abstractSnippet || undefined,
      relevanceTag: 'PubMed 关联背景文献',
    });
  }

  return items;
}

function mapReferenceToLiteratureItem(ref: PaperReference): RelatedLiteratureItem {
  return {
    id: `ref:${ref.index}`,
    source: 'paper_ref',
    title: ref.title,
    authors: ref.firstAuthor ? `${ref.firstAuthor} et al.` : undefined,
    journal: ref.journal,
    year: ref.year,
    doi: ref.doi,
    pmid: ref.pmid,
    url: ref.url || (ref.doi ? `https://doi.org/${ref.doi}` : undefined),
    abstractSnippet: ref.rawText.length > 220 ? `${ref.rawText.slice(0, 217)}...` : ref.rawText,
    citedInIntro: ref.citedInIntro,
    relevanceTag: ref.citedInIntro ? '原文引言核心引用' : '本文参考文献',
  };
}

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')
    .slice(0, 48);
}

export async function fetchRelatedBackgroundLiterature(
  paper: ExtractedPaper,
  overviewMarkdown?: string,
  externalSignal?: AbortSignal,
): Promise<RelatedLiteratureItem[]> {
  const results: RelatedLiteratureItem[] = [];
  const seenKeys = new Set<string>();
  const currentTitleKey = normalizeTitleKey(paper.title || '');
  const currentDoi = (paper.doi || '').trim().toLowerCase();

  const tryPush = (item: RelatedLiteratureItem) => {
    const titleKey = normalizeTitleKey(item.title);
    const doiKey = (item.doi || '').trim().toLowerCase();
    if (!titleKey) return;
    if (titleKey === currentTitleKey) return;
    if (currentDoi && doiKey && doiKey === currentDoi) return;
    if (seenKeys.has(titleKey) || (doiKey && seenKeys.has(`doi:${doiKey}`))) return;
    seenKeys.add(titleKey);
    if (doiKey) seenKeys.add(`doi:${doiKey}`);
    results.push(item);
  };

  // 1) Collect key citations extracted directly from this paper's DOM (Intro refs prioritized)
  const refs = Array.isArray(paper.references) ? paper.references : [];
  const introRefs = refs.filter((r) => r.citedInIntro).slice(0, 6);
  const fallbackRefs = refs.slice(0, 5);
  const selectedRefs = introRefs.length >= 2 ? introRefs : [...introRefs, ...fallbackRefs];
  for (const r of selectedRefs) {
    if (results.length >= 6) break;
    tryPush(mapReferenceToLiteratureItem(r));
  }

  // 2) Live query NCBI PubMed E-utilities with strict 5.5s timeout
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5500);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const query = buildPubMedQueryFromPaper(paper, overviewMarkdown);
    const searchUrl =
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi` +
      `?db=pubmed&retmode=json&retmax=6&sort=relevance&term=${encodeURIComponent(query)}`;

    const searchResp = await fetch(searchUrl, { signal: controller.signal });
    if (searchResp.ok) {
      const searchJson = (await searchResp.json()) as {
        esearchresult?: { idlist?: string[] };
      };
      const idList = (searchJson?.esearchresult?.idlist || []).slice(0, 6);
      if (idList.length > 0) {
        const fetchUrl =
          `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi` +
          `?db=pubmed&retmode=xml&id=${encodeURIComponent(idList.join(','))}`;
        const fetchResp = await fetch(fetchUrl, { signal: controller.signal });
        if (fetchResp.ok) {
          const xmlText = await fetchResp.text();
          const pubmedItems = parsePubMedXmlArticles(xmlText);
          let addedPubMed = 0;
          for (const item of pubmedItems) {
            if (addedPubMed >= 5) break;
            const before = results.length;
            tryPush(item);
            if (results.length > before) addedPubMed++;
          }
        }
      }
    }
  } catch {
    // Gracefully fall back to paper's own references on network timeout / offline
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  return results;
}
