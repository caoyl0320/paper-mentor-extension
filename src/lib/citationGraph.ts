import { CitationGraphData, CitationGraphEdge, CitationGraphNode, PaperReference } from '../types/paper';
import { cleanDoi } from './metrics';
import { loadCachedCitationGraph, saveCachedCitationGraph } from './storage';

const MAX_REF_NODES = 14;
const MAX_CITE_NODES = 14;

export interface LayoutNode extends CitationGraphNode {
  x: number;
  y: number;
  r: number;
}

export interface LayoutEdge {
  source: string;
  target: string;
  path: string;
  kind: 'primary_ref' | 'primary_cite' | 'cross';
}

export interface NeuralGraphLayout {
  width: number;
  height: number;
  nodes: LayoutNode[];
  edges: LayoutEdge[];
}

function shortOpenAlexId(idUrl: string): string {
  const m = String(idUrl || '').match(/W\d+/);
  return m ? m[0] : idUrl;
}

function buildUrlForNode(n: { doi?: string; pmid?: string; landingUrl?: string; openAlexId?: string }): string {
  if (n.doi) return `https://doi.org/${cleanDoi(n.doi)}`;
  if (n.pmid) return `https://pubmed.ncbi.nlm.nih.gov/${n.pmid}/`;
  if (n.landingUrl && /^https?:\/\//i.test(n.landingUrl)) return n.landingUrl;
  if (n.openAlexId && /^https?:\/\//i.test(n.openAlexId)) return n.openAlexId;
  return 'https://openalex.org';
}

function mapOpenAlexWorkToNode(w: any, role: CitationGraphNode['role']): CitationGraphNode {
  const doi = cleanDoi(w.doi || '');
  const authorsArr: string[] = Array.isArray(w.authorships)
    ? w.authorships
        .slice(0, 3)
        .map((a: any) => a?.author?.display_name)
        .filter(Boolean)
    : [];
  const authors = authorsArr.length > 0 ? authorsArr.join(', ') + (w.authorships.length > 3 ? ' et al.' : '') : undefined;
  const journal = w?.primary_location?.source?.display_name || undefined;
  const landingUrl = w?.primary_location?.landing_page_url || undefined;
  const id = shortOpenAlexId(w.id || doi || w.title || Math.random().toString(36).slice(2));

  return {
    id,
    title: String(w.title || w.display_name || 'Untitled paper').trim(),
    authors,
    journal,
    year: w.publication_year ? String(w.publication_year) : undefined,
    doi: doi || undefined,
    url: buildUrlForNode({ doi, landingUrl, openAlexId: w.id }),
    citedByCount: typeof w.cited_by_count === 'number' ? w.cited_by_count : 0,
    role,
  };
}

async function fetchJson(url: string, timeoutMs = 10000): Promise<any | null> {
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

export async function fetchCitationGraph(params: {
  cacheKey: string;
  title: string;
  doi?: string;
  url?: string;
  journal?: string;
  year?: string;
  references?: PaperReference[];
  forceRefresh?: boolean;
}): Promise<CitationGraphData> {
  const cleanedDoi = cleanDoi(params.doi || '');
  const storageKey = cleanedDoi || params.cacheKey || params.title;

  if (!params.forceRefresh && storageKey) {
    try {
      const cached = await loadCachedCitationGraph(storageKey);
      if (cached && cached.nodes.length > 1) return cached;
    } catch {
      // Ignore outside extension context
    }
  }

  const sourcesUsed: string[] = [];
  const nodeMap = new Map<string, CitationGraphNode>();
  const edgeSet = new Set<string>();
  const edges: CitationGraphEdge[] = [];
  const addEdge = (source: string, target: string) => {
    if (source === target) return;
    const key = `${source}->${target}`;
    if (!edgeSet.has(key)) {
      edgeSet.add(key);
      edges.push({ source, target });
    }
  };

  let centerNode: CitationGraphNode = {
    id: 'center',
    title: params.title || 'Current Paper',
    journal: params.journal,
    year: params.year,
    doi: cleanedDoi || undefined,
    url: params.url || (cleanedDoi ? `https://doi.org/${cleanedDoi}` : 'https://openalex.org'),
    citedByCount: 0,
    role: 'center',
  };
  let totalReferences = params.references?.length || 0;
  let totalCitations = 0;

  // 1. Primary source: OpenAlex Works API
  let centerWork: any = null;
  const selectFields =
    'id,doi,title,publication_year,cited_by_count,authorships,primary_location,referenced_works';

  if (cleanedDoi) {
    centerWork = await fetchJson(
      `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(cleanedDoi)}?select=${selectFields}&mailto=papermentor@example.org`
    );
  }
  if (!centerWork && params.title && params.title.length > 8) {
    const searchRes = await fetchJson(
      `https://api.openalex.org/works?search=${encodeURIComponent(params.title.slice(0, 140))}&per-page=1&select=${selectFields}&mailto=papermentor@example.org`
    );
    const first = searchRes?.results?.[0];
    if (first?.title) {
      const targetWords = params.title.toLowerCase().split(/\W+/).filter((w) => w.length > 4);
      const hit = targetWords.filter((w) => String(first.title).toLowerCase().includes(w)).length;
      if (targetWords.length > 0 && hit / targetWords.length >= 0.55) {
        centerWork = first;
      }
    }
  }

  const refWorksById = new Map<string, string[]>();

  if (centerWork?.id) {
    sourcesUsed.push('OpenAlex');
    centerNode = mapOpenAlexWorkToNode(centerWork, 'center');
    centerNode.url = params.url || centerNode.url;
    nodeMap.set(centerNode.id, centerNode);

    const rawRefIds: string[] = Array.isArray(centerWork.referenced_works)
      ? centerWork.referenced_works.map(shortOpenAlexId).filter((s: string) => /^W\d+$/.test(s))
      : [];
    totalReferences = Math.max(totalReferences, rawRefIds.length);
    totalCitations = typeof centerWork.cited_by_count === 'number' ? centerWork.cited_by_count : 0;

    const batchRefIds = rawRefIds.slice(0, 28);
    const [refRes, citeRes] = await Promise.all([
      batchRefIds.length > 0
        ? fetchJson(
            `https://api.openalex.org/works?filter=openalex:${batchRefIds.join('|')}&per-page=30&sort=cited_by_count:desc&select=${selectFields}&mailto=papermentor@example.org`
          )
        : Promise.resolve(null),
      fetchJson(
        `https://api.openalex.org/works?filter=cites:${encodeURIComponent(centerNode.id)}&per-page=20&sort=cited_by_count:desc&select=${selectFields}&mailto=papermentor@example.org`
      ),
    ]);

    const refList = (refRes?.results || []).slice(0, MAX_REF_NODES);
    for (const rw of refList) {
      const n = mapOpenAlexWorkToNode(rw, 'reference');
      if (!nodeMap.has(n.id)) {
        nodeMap.set(n.id, n);
        refWorksById.set(
          n.id,
          Array.isArray(rw.referenced_works) ? rw.referenced_works.map(shortOpenAlexId) : []
        );
        addEdge(centerNode.id, n.id);
      }
    }

    const citeList = (citeRes?.results || []).slice(0, MAX_CITE_NODES);
    for (const cw of citeList) {
      const n = mapOpenAlexWorkToNode(cw, 'citation');
      if (!nodeMap.has(n.id)) {
        nodeMap.set(n.id, n);
        refWorksById.set(
          n.id,
          Array.isArray(cw.referenced_works) ? cw.referenced_works.map(shortOpenAlexId) : []
        );
        addEdge(n.id, centerNode.id);
      }
    }

    // Build cross-citation edges between displayed nodes to form a true citation neural graph
    for (const [srcId, refIds] of refWorksById.entries()) {
      for (const targetId of refIds) {
        if (targetId !== centerNode.id && targetId !== srcId && nodeMap.has(targetId)) {
          addEdge(srcId, targetId);
        }
      }
    }
  } else {
    nodeMap.set(centerNode.id, centerNode);
  }

  // 2. Supplementary source: Europe PMC (biomedical) when refs or citations are thin
  const curRefCount = Array.from(nodeMap.values()).filter((n) => n.role === 'reference').length;
  const curCiteCount = Array.from(nodeMap.values()).filter((n) => n.role === 'citation').length;

  if ((curRefCount < 3 || curCiteCount < 3) && cleanedDoi) {
    const epmcSearch = await fetchJson(
      `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:${encodeURIComponent(cleanedDoi)}&format=json&pageSize=1`
    );
    const epmcHit = epmcSearch?.resultList?.result?.[0];
    if (epmcHit?.id && epmcHit?.source) {
      sourcesUsed.push('Europe PMC');
      if (!centerNode.pmid && epmcHit.pmid) centerNode.pmid = String(epmcHit.pmid);
      const [epmcRefs, epmcCites] = await Promise.all([
        curRefCount < 3
          ? fetchJson(
              `https://www.ebi.ac.uk/europepmc/webservices/rest/${epmcHit.source}/${epmcHit.id}/references?format=json&page=1&pageSize=${MAX_REF_NODES}`
            )
          : Promise.resolve(null),
        curCiteCount < 3
          ? fetchJson(
              `https://www.ebi.ac.uk/europepmc/webservices/rest/${epmcHit.source}/${epmcHit.id}/citations?format=json&page=1&pageSize=${MAX_CITE_NODES}`
            )
          : Promise.resolve(null),
      ]);

      if (epmcRefs?.hitCount) totalReferences = Math.max(totalReferences, Number(epmcRefs.hitCount));
      if (epmcCites?.hitCount) totalCitations = Math.max(totalCitations, Number(epmcCites.hitCount));

      for (const r of (epmcRefs?.referenceList?.reference || []).slice(0, MAX_REF_NODES)) {
        const id = `epmc-ref-${r.id || Math.random().toString(36).slice(2, 8)}`;
        const pmid = r.source === 'MED' && r.id ? String(r.id) : undefined;
        if (!nodeMap.has(id) && r.title) {
          nodeMap.set(id, {
            id,
            title: String(r.title).trim(),
            authors: r.authorString || undefined,
            journal: r.journalAbbreviation || undefined,
            year: r.pubYear ? String(r.pubYear) : undefined,
            doi: cleanDoi(r.doi || '') || undefined,
            pmid,
            url: buildUrlForNode({ doi: r.doi, pmid }),
            citedByCount: Number(r.citedByCount || 0),
            role: 'reference',
          });
          addEdge(centerNode.id, id);
        }
      }

      for (const c of (epmcCites?.citationList?.citation || []).slice(0, MAX_CITE_NODES)) {
        const id = `epmc-cite-${c.id || Math.random().toString(36).slice(2, 8)}`;
        const pmid = c.source === 'MED' && c.id ? String(c.id) : undefined;
        if (!nodeMap.has(id) && c.title) {
          nodeMap.set(id, {
            id,
            title: String(c.title).trim(),
            authors: c.authorString || undefined,
            journal: c.journalAbbreviation || undefined,
            year: c.pubYear ? String(c.pubYear) : undefined,
            doi: cleanDoi(c.doi || '') || undefined,
            pmid,
            url: buildUrlForNode({ doi: c.doi, pmid }),
            citedByCount: Number(c.citedByCount || 0),
            role: 'citation',
          });
          addEdge(id, centerNode.id);
        }
      }
    }
  }

  // 3. Fallback: references parsed directly from the article HTML (ensures brand-new papers always render a graph)
  const finalRefCount = Array.from(nodeMap.values()).filter((n) => n.role === 'reference').length;
  if (finalRefCount === 0 && Array.isArray(params.references) && params.references.length > 0) {
    sourcesUsed.push('原文参考文献');
    const prioritized = params.references
      .slice()
      .sort((a, b) => Number(Boolean(b.citedInIntro)) - Number(Boolean(a.citedInIntro)))
      .slice(0, MAX_REF_NODES);
    for (const ref of prioritized) {
      const id = `pref-${ref.index}`;
      const doi = cleanDoi(ref.doi || '');
      nodeMap.set(id, {
        id,
        title: ref.title || ref.rawText.slice(0, 120),
        authors: ref.firstAuthor,
        journal: ref.journal,
        year: ref.year,
        doi: doi || undefined,
        pmid: ref.pmid,
        url: ref.url || buildUrlForNode({ doi, pmid: ref.pmid }),
        citedByCount: 0,
        role: 'reference',
      });
      addEdge(centerNode.id, id);
    }
    totalReferences = Math.max(totalReferences, params.references.length);
  }

  const graph: CitationGraphData = {
    centerId: centerNode.id,
    nodes: Array.from(nodeMap.values()),
    edges,
    totalReferences,
    totalCitations,
    sourcesUsed: Array.from(new Set(sourcesUsed)),
    fetchedAt: Date.now(),
  };

  if (storageKey && graph.nodes.length > 1) {
    try {
      await saveCachedCitationGraph(storageKey, graph);
    } catch {
      // Ignore outside extension context
    }
  }

  return graph;
}

/**
 * Pure deterministic layout algorithm for the citation neural graph:
 * - Center paper at (width/2, height/2)
 * - References (upstream) arrayed in two neat arcs on the left (blue theme)
 * - Citations (downstream) arrayed in two neat arcs on the right (emerald/amber theme)
 * - Lightweight repulsion pass prevents label/node overlap
 */
export function computeNeuralGraphLayout(
  graph: CitationGraphData,
  width = 760,
  height = 460
): NeuralGraphLayout {
  const cx = width / 2;
  const cy = height / 2;

  const centerRaw = graph.nodes.find((n) => n.id === graph.centerId) || graph.nodes[0];
  const refs = graph.nodes.filter((n) => n.role === 'reference' && n.id !== centerRaw?.id);
  const cites = graph.nodes.filter((n) => n.role === 'citation' && n.id !== centerRaw?.id);

  const layoutNodes: LayoutNode[] = [];
  const nodeById = new Map<string, LayoutNode>();

  const radiusFor = (n: CitationGraphNode): number => {
    if (n.role === 'center') return 20;
    const score = Math.log10(Math.max(0, n.citedByCount) + 1);
    return Math.round(Math.min(16, Math.max(7.5, 7.5 + score * 2.1)) * 10) / 10;
  };

  if (centerRaw) {
    const cn: LayoutNode = { ...centerRaw, x: cx, y: cy, r: radiusFor(centerRaw) };
    layoutNodes.push(cn);
    nodeById.set(cn.id, cn);
  }

  const placeSideArcs = (list: CitationGraphNode[], direction: -1 | 1) => {
    if (list.length === 0) return;
    const innerCount = Math.min(list.length, 6);
    const rxInner = width * 0.25;
    const ryInner = height * 0.34;
    const rxOuter = width * 0.42;
    const ryOuter = height * 0.43;

    list.forEach((n, idx) => {
      const isInner = idx < innerCount;
      const layerIdx = isInner ? idx : idx - innerCount;
      const layerTotal = isInner ? innerCount : list.length - innerCount;
      const span = isInner ? Math.PI * 0.72 : Math.PI * 0.84;
      const t = layerTotal <= 1 ? 0.5 : layerIdx / (layerTotal - 1);
      const angle = -span / 2 + t * span;
      const rx = isInner ? rxInner : rxOuter;
      const ry = isInner ? ryInner : ryOuter;

      const x = cx + direction * Math.cos(angle) * rx;
      const y = cy + Math.sin(angle) * ry;
      const ln: LayoutNode = { ...n, x, y, r: radiusFor(n) };
      layoutNodes.push(ln);
      nodeById.set(ln.id, ln);
    });
  };

  placeSideArcs(refs, -1);
  placeSideArcs(cites, 1);

  // Gentle repulsion pass to eliminate collisions while keeping bounds
  const pad = 34;
  for (let iter = 0; iter < 24; iter++) {
    for (let i = 0; i < layoutNodes.length; i++) {
      const a = layoutNodes[i];
      if (a.role === 'center') continue;
      for (let j = 0; j < layoutNodes.length; j++) {
        if (i === j) continue;
        const b = layoutNodes[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const minDist = a.r + b.r + 22;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.35;
          a.x += (dx / dist) * push;
          a.y += (dy / dist) * push;
        }
      }
      a.x = Math.min(width - pad, Math.max(pad, a.x));
      a.y = Math.min(height - pad, Math.max(pad, a.y));
    }
  }

  const layoutEdges: LayoutEdge[] = [];
  for (const e of graph.edges) {
    const src = nodeById.get(e.source);
    const tgt = nodeById.get(e.target);
    if (!src || !tgt) continue;
    const isPrimaryRef = src.id === centerRaw?.id && tgt.role === 'reference';
    const isPrimaryCite = tgt.id === centerRaw?.id && src.role === 'citation';
    const mx = (src.x + tgt.x) / 2;
    const my = (src.y + tgt.y) / 2;
    const curveOffset = isPrimaryRef || isPrimaryCite ? 18 : 26;
    const dx = tgt.x - src.x;
    const dy = tgt.y - src.y;
    const len = Math.hypot(dx, dy) || 1;
    const qx = mx - (dy / len) * curveOffset * 0.5;
    const qy = my + (dx / len) * curveOffset * 0.5;

    layoutEdges.push({
      source: e.source,
      target: e.target,
      path: `M ${src.x.toFixed(1)} ${src.y.toFixed(1)} Q ${qx.toFixed(1)} ${qy.toFixed(1)} ${tgt.x.toFixed(1)} ${tgt.y.toFixed(1)}`,
      kind: isPrimaryRef ? 'primary_ref' : isPrimaryCite ? 'primary_cite' : 'cross',
    });
  }

  return { width, height, nodes: layoutNodes, edges: layoutEdges };
}
