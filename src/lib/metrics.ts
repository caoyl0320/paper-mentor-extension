import { JournalMetrics } from '../types/paper';
import { loadCachedJournalMetrics, saveCachedJournalMetrics } from './storage';

export interface CuratedJournalEntry {
  if: number;
  jcr: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  cas: string;
}

export const SCI_HUB_MIRRORS: Array<{ label: string; url: string }> = [
  { label: 'sci-hub.se (推荐主站)', url: 'https://sci-hub.se' },
  { label: 'sci-hub.st (备用镜像 1)', url: 'https://sci-hub.st' },
  { label: 'sci-hub.ru (备用镜像 2)', url: 'https://sci-hub.ru' },
  { label: 'sci-hub.ren (备用镜像 3)', url: 'https://sci-hub.ren' },
];

/**
 * Curated reference IF / JCR / CAS quartiles for ~120 core biomedical, life-science & multidisciplinary journals.
 * Serves as instant zero-latency baseline; live OpenAlex 2yr citedness & optional EasyScholar refine/fallback.
 */
export const CURATED_JOURNAL_METRICS: Record<string, CuratedJournalEntry> = {
  nature: { if: 50.5, jcr: 'Q1', cas: '中科院1区 Top' },
  science: { if: 44.7, jcr: 'Q1', cas: '中科院1区 Top' },
  cell: { if: 45.5, jcr: 'Q1', cas: '中科院1区 Top' },
  'new england journal of medicine': { if: 96.2, jcr: 'Q1', cas: '中科院1区 Top' },
  nejm: { if: 96.2, jcr: 'Q1', cas: '中科院1区 Top' },
  lancet: { if: 98.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'the lancet': { if: 98.4, jcr: 'Q1', cas: '中科院1区 Top' },
  jama: { if: 63.1, jcr: 'Q1', cas: '中科院1区 Top' },
  bmj: { if: 93.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature medicine': { if: 58.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature biotechnology': { if: 33.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature methods': { if: 36.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature genetics': { if: 31.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature cell biology': { if: 17.3, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature immunology': { if: 27.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature neuroscience': { if: 21.2, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature cancer': { if: 23.5, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature metabolism': { if: 18.9, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature chemical biology': { if: 12.9, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature structural molecular biology': { if: 12.5, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature structural & molecular biology': { if: 12.5, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature microbiology': { if: 20.5, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature communications': { if: 14.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature aging': { if: 17.0, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature biomedical engineering': { if: 26.8, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature plants': { if: 15.8, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature ecology evolution': { if: 13.9, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature ecology & evolution': { if: 13.9, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature chemistry': { if: 19.2, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature materials': { if: 37.2, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature nanotechnology': { if: 38.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature reviews molecular cell biology': { if: 81.3, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature reviews genetics': { if: 39.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature reviews immunology': { if: 67.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature reviews cancer': { if: 72.5, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature reviews neuroscience': { if: 28.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature reviews drug discovery': { if: 122.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature reviews microbiology': { if: 69.2, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature reviews bioengineering': { if: 37.0, jcr: 'Q1', cas: '中科院1区 Top' },
  'nature protocols': { if: 13.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'molecular cell': { if: 14.5, jcr: 'Q1', cas: '中科院1区 Top' },
  'developmental cell': { if: 10.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'cancer cell': { if: 48.8, jcr: 'Q1', cas: '中科院1区 Top' },
  immunity: { if: 25.5, jcr: 'Q1', cas: '中科院1区 Top' },
  neuron: { if: 14.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell metabolism': { if: 27.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell stem cell': { if: 19.8, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell host microbe': { if: 20.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell host & microbe': { if: 20.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell chemical biology': { if: 6.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell systems': { if: 9.0, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell discovery': { if: 13.0, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell research': { if: 28.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell reports': { if: 7.5, jcr: 'Q1', cas: '中科院2区 Top' },
  'cell reports medicine': { if: 11.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell genomics': { if: 11.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'current biology': { if: 8.1, jcr: 'Q1', cas: '中科院1区 Top' },
  structure: { if: 4.4, jcr: 'Q1', cas: '中科院2区' },
  'science advances': { if: 11.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'science translational medicine': { if: 15.8, jcr: 'Q1', cas: '中科院1区 Top' },
  'science immunology': { if: 17.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'science signaling': { if: 6.7, jcr: 'Q1', cas: '中科院2区' },
  pnas: { if: 9.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'proceedings of the national academy of sciences': { if: 9.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'proceedings of the national academy of sciences of the united states of america': { if: 9.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'embo journal': { if: 9.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'the embo journal': { if: 9.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'embo reports': { if: 6.5, jcr: 'Q1', cas: '中科院1区' },
  'embo molecular medicine': { if: 9.0, jcr: 'Q1', cas: '中科院1区 Top' },
  'molecular systems biology': { if: 7.7, jcr: 'Q1', cas: '中科院1区' },
  elife: { if: 6.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'nucleic acids research': { if: 16.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'genome biology': { if: 10.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'genome research': { if: 6.2, jcr: 'Q1', cas: '中科院1区' },
  'genome medicine': { if: 10.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'plos biology': { if: 7.8, jcr: 'Q1', cas: '中科院1区 Top' },
  'plos genetics': { if: 4.0, jcr: 'Q1', cas: '中科院2区' },
  'plos computational biology': { if: 3.8, jcr: 'Q1', cas: '中科院2区' },
  'plos one': { if: 2.9, jcr: 'Q1', cas: '中科院3区' },
  'journal of biological chemistry': { if: 4.0, jcr: 'Q2', cas: '中科院2区' },
  jbc: { if: 4.0, jcr: 'Q2', cas: '中科院2区' },
  'journal of cell biology': { if: 7.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'journal of experimental medicine': { if: 12.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'journal of clinical investigation': { if: 13.3, jcr: 'Q1', cas: '中科院1区 Top' },
  'genes development': { if: 7.5, jcr: 'Q1', cas: '中科院1区 Top' },
  'genes & development': { if: 7.5, jcr: 'Q1', cas: '中科院1区 Top' },
  'molecular biology and evolution': { if: 11.0, jcr: 'Q1', cas: '中科院1区 Top' },
  'trends in biochemical sciences': { if: 11.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'trends in cell biology': { if: 13.0, jcr: 'Q1', cas: '中科院1区 Top' },
  'trends in genetics': { if: 13.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'trends in immunology': { if: 13.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'trends in microbiology': { if: 14.0, jcr: 'Q1', cas: '中科院1区 Top' },
  'trends in neuroscience': { if: 14.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'trends in neurosciences': { if: 14.6, jcr: 'Q1', cas: '中科院1区 Top' },
  // Chemistry & Materials
  jacs: { if: 14.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'advanced materials': { if: 27.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'chemical reviews': { if: 51.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'chemical society reviews': { if: 40.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'energy & environmental science': { if: 32.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'acs nano': { if: 15.8, jcr: 'Q1', cas: '中科院1区 Top' },
  'nano letters': { if: 9.6, jcr: 'Q1', cas: '中科院1区 Top' },
  // Clinical Medicine
  'journal of clinical oncology': { if: 42.1, jcr: 'Q1', cas: '中科院1区 Top' },
  // Physics & CS/Engineering
  'physical review letters': { if: 8.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'physical review x': { if: 12.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'ieee transactions on pattern analysis and machine intelligence': { if: 20.8, jcr: 'Q1', cas: '中科院1区 Top' },
  'trends in biotechnology': { if: 14.3, jcr: 'Q1', cas: '中科院1区 Top' },
  'trends in plant science': { if: 17.3, jcr: 'Q1', cas: '中科院1区 Top' },
  'protein cell': { if: 13.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'protein & cell': { if: 13.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'signal transduction and targeted therapy': { if: 40.8, jcr: 'Q1', cas: '中科院1区 Top' },
  'national science review': { if: 16.3, jcr: 'Q1', cas: '中科院1区 Top' },
  'molecular plant': { if: 17.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'plant cell': { if: 10.0, jcr: 'Q1', cas: '中科院1区 Top' },
  'the plant cell': { if: 10.0, jcr: 'Q1', cas: '中科院1区 Top' },
  'new phytologist': { if: 8.3, jcr: 'Q1', cas: '中科院1区 Top' },
  bioinformatics: { if: 4.4, jcr: 'Q1', cas: '中科院2区' },
  'briefings in bioinformatics': { if: 6.8, jcr: 'Q1', cas: '中科院2区' },
  'bmc biology': { if: 4.4, jcr: 'Q1', cas: '中科院2区' },
  'bmc genomics': { if: 3.5, jcr: 'Q1', cas: '中科院2区' },
  'communications biology': { if: 5.2, jcr: 'Q1', cas: '中科院2区' },
  iscience: { if: 4.6, jcr: 'Q1', cas: '中科院2区' },
  'scientific reports': { if: 3.8, jcr: 'Q1', cas: '中科院3区' },
  'advanced science': { if: 14.3, jcr: 'Q1', cas: '中科院1区 Top' },
  'journal of the american chemical society': { if: 14.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'angewandte chemie international edition': { if: 16.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'chemical science': { if: 7.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'cancer discovery': { if: 29.7, jcr: 'Q1', cas: '中科院1区 Top' },
  blood: { if: 21.0, jcr: 'Q1', cas: '中科院1区 Top' },
  gut: { if: 23.0, jcr: 'Q1', cas: '中科院1区 Top' },
  gastroenterology: { if: 25.7, jcr: 'Q1', cas: '中科院1区 Top' },
  hepatology: { if: 12.9, jcr: 'Q1', cas: '中科院1区 Top' },
  circulation: { if: 35.5, jcr: 'Q1', cas: '中科院1区 Top' },
  'journal of hepatology': { if: 26.8, jcr: 'Q1', cas: '中科院1区 Top' },
  'science bulletin': { if: 18.8, jcr: 'Q1', cas: '中科院1区 Top' },
  'journal of molecular biology': { if: 4.7, jcr: 'Q1', cas: '中科院2区' },
  biochemistry: { if: 2.9, jcr: 'Q2', cas: '中科院3区' },
  'febs journal': { if: 4.5, jcr: 'Q1', cas: '中科院2区' },
  'febs letters': { if: 3.0, jcr: 'Q2', cas: '中科院3区' },
  'cell death differentiation': { if: 13.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell death & differentiation': { if: 13.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell death disease': { if: 8.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell death & disease': { if: 8.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'molecular therapy': { if: 12.1, jcr: 'Q1', cas: '中科院1区 Top' },
  autophagy: { if: 14.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'nucleic acids res': { if: 16.6, jcr: 'Q1', cas: '中科院1区 Top' },
  'nat commun': { if: 14.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'nat methods': { if: 36.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'nat biotechnol': { if: 33.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'nat med': { if: 58.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'nat genet': { if: 31.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'nat cell biol': { if: 17.3, jcr: 'Q1', cas: '中科院1区 Top' },
  'nat immunol': { if: 27.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'nat neurosci': { if: 21.2, jcr: 'Q1', cas: '中科院1区 Top' },
  'nat struct mol biol': { if: 12.5, jcr: 'Q1', cas: '中科院1区 Top' },
  'mol cell': { if: 14.5, jcr: 'Q1', cas: '中科院1区 Top' },
  'proc natl acad sci u s a': { if: 9.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'sci adv': { if: 11.7, jcr: 'Q1', cas: '中科院1区 Top' },
  'j biol chem': { if: 4.0, jcr: 'Q2', cas: '中科院2区' },
  'j cell biol': { if: 7.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'embo j': { if: 9.4, jcr: 'Q1', cas: '中科院1区 Top' },
  'embo rep': { if: 6.5, jcr: 'Q1', cas: '中科院1区' },
  'genome biol': { if: 10.1, jcr: 'Q1', cas: '中科院1区 Top' },
  'cell rep': { if: 7.5, jcr: 'Q1', cas: '中科院2区 Top' },
  'curr biol': { if: 8.1, jcr: 'Q1', cas: '中科院1区 Top' },
};

function normalizeJournalName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[.,:;!?'"’“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function lookupCuratedJournal(journalName: string): CuratedJournalEntry | null {
  if (!journalName) return null;
  const norm = normalizeJournalName(journalName);
  if (!norm) return null;
  if (CURATED_JOURNAL_METRICS[norm]) return CURATED_JOURNAL_METRICS[norm];

  // Try stripping leading "the "
  const noThe = norm.replace(/^the\s+/, '');
  if (CURATED_JOURNAL_METRICS[noThe]) return CURATED_JOURNAL_METRICS[noThe];

  // Try stripping "&"
  const noAmp = noThe.replace(/\s*&\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (CURATED_JOURNAL_METRICS[noAmp]) return CURATED_JOURNAL_METRICS[noAmp];

  // Try replacing "&" with "and"
  const withAnd = noThe.replace(/\s*&\s*/g, ' and ').replace(/\s+/g, ' ').trim();
  if (CURATED_JOURNAL_METRICS[withAnd]) return CURATED_JOURNAL_METRICS[withAnd];

  return null;
}

export function cleanDoi(raw: string): string {
  if (!raw) return '';
  const m = raw.match(/10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/);
  return m ? m[0].replace(/[.,;)\]]+$/, '') : '';
}

export function buildSciHubUrl(doiOrUrl: string, mirror = 'https://sci-hub.se'): string {
  const base = (mirror || 'https://sci-hub.se').trim().replace(/\/+$/, '');
  const doi = cleanDoi(doiOrUrl);
  if (doi) {
    return `${base}/${doi}`;
  }
  const cleanUrl = (doiOrUrl || '').trim();
  if (/^https?:\/\//i.test(cleanUrl)) {
    return `${base}/${cleanUrl}`;
  }
  return base;
}

async function fetchJsonSafe(url: string, timeoutMs = 8000): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJournalMetricsAndOa(params: {
  journal: string;
  doi?: string;
  title?: string;
  issn?: string;
  easyScholarKey?: string;
}): Promise<JournalMetrics | null> {
  const cleanedDoi = cleanDoi(params.doi || '');
  const cacheKey = cleanedDoi || normalizeJournalName(params.journal || params.title || '');
  if (!cacheKey) return null;

  try {
    const cached = await loadCachedJournalMetrics(cacheKey);
    if (cached && (!params.easyScholarKey || cached.ifSource === 'easyscholar')) {
      return cached;
    }
  } catch {
    // Ignore cache read error in non-extension test environments
  }

  let journalName = (params.journal || '').trim();
  let issn = (params.issn || '').trim();
  let resolvedDoi = cleanedDoi;
  let citedByCount: number | undefined;
  let oaPdfUrl: string | undefined;
  let openAlex2yr: number | undefined;
  let hIndex: number | undefined;

  // Step 1: CrossRef for exact ISSN, journal title, DOI (if missing), and cited count
  if (resolvedDoi) {
    const cr = await fetchJsonSafe(`https://api.crossref.org/works/${encodeURIComponent(resolvedDoi)}`);
    const msg = cr?.message;
    if (msg) {
      if (!issn && Array.isArray(msg.ISSN) && msg.ISSN[0]) issn = String(msg.ISSN[0]);
      if (!journalName && Array.isArray(msg['container-title']) && msg['container-title'][0]) {
        journalName = String(msg['container-title'][0]);
      }
      if (typeof msg['is-referenced-by-count'] === 'number') {
        citedByCount = msg['is-referenced-by-count'];
      }
    }
  } else if (params.title && params.title.length > 10) {
    const cr = await fetchJsonSafe(
      `https://api.crossref.org/works?query.title=${encodeURIComponent(params.title.slice(0, 140))}&rows=1`
    );
    const first = cr?.message?.items?.[0];
    if (first?.DOI) {
      const candidateTitle = String(first.title?.[0] || '').toLowerCase();
      const targetWords = params.title.toLowerCase().split(/\W+/).filter((w) => w.length > 4);
      const hitCount = targetWords.filter((w) => candidateTitle.includes(w)).length;
      if (targetWords.length > 0 && hitCount / targetWords.length >= 0.55) {
        resolvedDoi = cleanDoi(String(first.DOI));
        if (!issn && Array.isArray(first.ISSN) && first.ISSN[0]) issn = String(first.ISSN[0]);
        if (!journalName && Array.isArray(first['container-title']) && first['container-title'][0]) {
          journalName = String(first['container-title'][0]);
        }
        if (typeof first['is-referenced-by-count'] === 'number') {
          citedByCount = first['is-referenced-by-count'];
        }
      }
    }
  }

  // Step 2: Parallel OpenAlex source stats + Unpaywall OA PDF check + optional EasyScholar
  const oaPromise = resolvedDoi
    ? fetchJsonSafe(`https://api.unpaywall.org/v2/${encodeURIComponent(resolvedDoi)}?email=papermentor@example.org`)
    : Promise.resolve(null);

  const openAlexUrl = issn
    ? `https://api.openalex.org/sources/issn:${encodeURIComponent(issn)}?select=id,display_name,summary_stats,works_count,cited_by_count&mailto=papermentor@example.org`
    : journalName
      ? `https://api.openalex.org/sources?search=${encodeURIComponent(journalName)}&per-page=1&select=id,display_name,summary_stats&mailto=papermentor@example.org`
      : '';
  const openAlexPromise = openAlexUrl ? fetchJsonSafe(openAlexUrl) : Promise.resolve(null);

  const easyPromise =
    params.easyScholarKey?.trim() && journalName
      ? fetchJsonSafe(
          `https://www.easyscholar.cc/open/getPublicationRank?secretKey=${encodeURIComponent(params.easyScholarKey.trim())}&publicationName=${encodeURIComponent(journalName)}`
        )
      : Promise.resolve(null);

  const [unpaywallData, oaSourceRaw, easyData] = await Promise.all([
    oaPromise,
    openAlexPromise,
    easyPromise,
  ]);

  if (unpaywallData?.best_oa_location?.url_for_pdf) {
    oaPdfUrl = String(unpaywallData.best_oa_location.url_for_pdf);
  }

  const oaSource = oaSourceRaw?.results ? oaSourceRaw.results[0] : oaSourceRaw;
  if (oaSource?.summary_stats) {
    if (typeof oaSource.summary_stats['2yr_mean_citedness'] === 'number') {
      openAlex2yr = Math.round(oaSource.summary_stats['2yr_mean_citedness'] * 10) / 10;
    }
    if (typeof oaSource.summary_stats.h_index === 'number') {
      hIndex = oaSource.summary_stats.h_index;
    }
    if (!journalName && oaSource.display_name) {
      journalName = String(oaSource.display_name);
    }
  }

  const curated = lookupCuratedJournal(journalName);

  let impactFactor: number | undefined = curated?.if ?? openAlex2yr;
  let ifSource: JournalMetrics['ifSource'] = curated ? 'curated_jcr' : 'openalex_2yr';
  let jcrQuartile: JournalMetrics['jcrQuartile'] = curated?.jcr;
  let casQuartile: string | undefined = curated?.cas;

  // Step 3: EasyScholar override if configured & returned data
  const officialRank = easyData?.data?.officialRank?.all;
  if (officialRank && typeof officialRank === 'object') {
    const sciif = parseFloat(String(officialRank.sciif || ''));
    if (Number.isFinite(sciif) && sciif > 0) {
      impactFactor = Math.round(sciif * 10) / 10;
      ifSource = 'easyscholar';
    }
    if (typeof officialRank.sci === 'string' && /^Q[1-4]$/i.test(officialRank.sci.trim())) {
      jcrQuartile = officialRank.sci.trim().toUpperCase() as JournalMetrics['jcrQuartile'];
    }
    if (typeof officialRank.sciUp === 'string' && officialRank.sciUp.trim()) {
      casQuartile = `中科院${officialRank.sciUp.trim()}`;
    } else if (typeof officialRank.sciBase === 'string' && officialRank.sciBase.trim()) {
      casQuartile = `中科院${officialRank.sciBase.trim()}`;
    }
  }

  const metrics: JournalMetrics = {
    journal: journalName || params.journal || 'Unknown Journal',
    issn: issn || undefined,
    impactFactor,
    ifSource,
    jcrQuartile,
    casQuartile,
    hIndex,
    citedByCount,
    oaPdfUrl,
    resolvedDoi: resolvedDoi || undefined,
    updatedAt: Date.now(),
  };

  try {
    await saveCachedJournalMetrics(cacheKey, metrics);
  } catch {
    // Ignore storage errors outside extension context
  }

  return metrics;
}
