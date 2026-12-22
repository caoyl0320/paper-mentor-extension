import {
  ExtractedPaper,
  PaperAnalysisCache,
  PaperHighlightNote,
  SocraticFocusArea,
  ZoteroNoteModuleKey,
} from '../types/paper';

export const ZOTERO_CONNECTOR_BASE = 'http://127.0.0.1:23119/connector';

export const ZOTERO_API_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'X-Zotero-Connector-API-Version': '3',
};

export interface ZoteroTargetCollection {
  id: string;
  name: string;
  level: number;
}

export interface ZoteroChildNote {
  note: string;
  tags: Array<{ tag: string }>;
}

export interface ZoteroSaveResult {
  ok: boolean;
  sessionID?: string;
  collectionName?: string;
  libraryName?: string;
  targets?: ZoteroTargetCollection[];
  noteCount: number;
  error?: string;
}

function escapeHtmlBasic(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function markdownToSimpleZoteroHtml(md: string): string {
  const lines = String(md || '').split(/\r?\n/);
  const out: string[] = [];
  let inList = false;

  const formatInline = (text: string) =>
    escapeHtmlBasic(text)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      continue;
    }
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      const lvl = Math.min(4, Math.max(2, hMatch[1].length + 1));
      out.push(`<h${lvl}>${formatInline(hMatch[2])}</h${lvl}>`);
      continue;
    }
    if (/^[-*•]\s+/.test(line)) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${formatInline(line.replace(/^[-*•]\s+/, ''))}</li>`);
      continue;
    }
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
    out.push(`<p>${formatInline(line)}</p>`);
  }
  if (inList) out.push('</ul>');
  return out.join('\n');
}

function parseCreatorName(rawName: string): { creatorType: 'author'; firstName: string; lastName: string } {
  const name = rawName.trim();
  if (name.includes(',')) {
    const [last, ...rest] = name.split(',');
    return {
      creatorType: 'author',
      lastName: last.trim(),
      firstName: rest.join(',').trim(),
    };
  }
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) {
    return { creatorType: 'author', firstName: '', lastName: name };
  }
  return {
    creatorType: 'author',
    lastName: parts[parts.length - 1],
    firstName: parts.slice(0, -1).join(' '),
  };
}

/**
 * Converts selected PaperMentor analysis modules into clean HTML child notes for Zotero.
 */
export function buildZoteroChildNotesHtml(
  paper: ExtractedPaper,
  cache: PaperAnalysisCache,
  annotations: PaperHighlightNote[],
  modules: ZoteroNoteModuleKey[]
): ZoteroChildNote[] {
  const selected = new Set(modules);
  const notes: ZoteroChildNote[] = [];
  const headerMeta = `<p><em>来源：PaperMentor v0.7 · ${escapeHtmlBasic(paper.journal || paper.publisher)}${
    paper.doi ? ` · DOI: ${escapeHtmlBasic(paper.doi)}` : ''
  }</em></p>`;

  // 1. Overview
  if (selected.has('overview') && cache.overviewMarkdown?.trim()) {
    notes.push({
      note: `<div><h2>【PaperMentor】全文概览</h2>${headerMeta}${markdownToSimpleZoteroHtml(cache.overviewMarkdown)}</div>`,
      tags: [{ tag: 'PaperMentor' }, { tag: '全文概览' }],
    });
  }

  // 2. Paragraph-by-paragraph breakdown
  if (selected.has('paragraphs')) {
    const analyzedParas = (paper.paragraphs || []).filter((p) => cache.paragraphs?.[p.id]);
    if (analyzedParas.length > 0) {
      const blocks = analyzedParas.map((p) => {
        const a = cache.paragraphs[p.id];
        const terms = (a.keyTerms || [])
          .map((t) => `<li><strong>${escapeHtmlBasic(t.term)}</strong>：${escapeHtmlBasic(t.meaning)}</li>`)
          .join('');
        return `<div style="margin-bottom:10px;">
          <h3>P${p.index} · ${escapeHtmlBasic(p.sectionTitle)} — ${escapeHtmlBasic(a.role)}</h3>
          <p><strong>核心记忆点：</strong>${escapeHtmlBasic(a.takeaway)}</p>
          <p>${escapeHtmlBasic(a.plainExplanation)}</p>
          ${a.logicChain ? `<p><strong>逻辑推进：</strong>${escapeHtmlBasic(a.logicChain)}</p>` : ''}
          ${terms ? `<ul>${terms}</ul>` : ''}
        </div>`;
      });
      notes.push({
        note: `<div><h2>【PaperMentor】逐段精讲（${analyzedParas.length} 段）</h2>${headerMeta}${blocks.join('\n')}</div>`,
        tags: [{ tag: 'PaperMentor' }, { tag: '逐段精讲' }],
      });
    }
  }

  // 3. Figures breakdown
  if (selected.has('figures')) {
    const explainedFigs = (paper.figures || []).filter((f) => cache.figures?.[f.id]?.trim());
    if (explainedFigs.length > 0) {
      const blocks = explainedFigs.map(
        (f) =>
          `<div style="margin-bottom:12px;"><h3>${escapeHtmlBasic(f.label)}：${escapeHtmlBasic(f.title)}</h3>${markdownToSimpleZoteroHtml(cache.figures[f.id])}</div>`
      );
      notes.push({
        note: `<div><h2>【PaperMentor】图表解析（${explainedFigs.length} 图）</h2>${headerMeta}${blocks.join('\n')}</div>`,
        tags: [{ tag: 'PaperMentor' }, { tag: '图表解析' }],
      });
    }
  }

  // 4. Methods breakdown + clickable data availability accessions
  if (selected.has('methods')) {
    const mb = cache.methodsBreakdown;
    const parts: string[] = [];
    if (mb?.summary) {
      parts.push(`<h3>核心技术路线</h3><p>${escapeHtmlBasic(mb.summary)}</p>`);
    }
    const accItems = mb?.dataAvailability?.length
      ? mb.dataAvailability
      : (paper.accessions || []).map((a) => ({
          database: a.database,
          accession: a.accession,
          description: a.context || '原文数据库编号',
          url: a.url,
        }));
    if (accItems.length > 0) {
      const rows = accItems
        .map(
          (a) =>
            `<li><strong>${escapeHtmlBasic(a.database)}</strong>: <a href="${escapeHtmlBasic(a.url)}">${escapeHtmlBasic(a.accession)}</a> — ${escapeHtmlBasic(a.description || '')}</li>`
        )
        .join('');
      parts.push(`<h3>数据与代码可用性</h3><ul>${rows}</ul>`);
    }
    if (mb?.reagents?.length) {
      const rRows = mb.reagents
        .map((r) => {
          const nameHtml = r.productUrl
            ? `<a href="${escapeHtmlBasic(r.productUrl)}">${escapeHtmlBasic(r.name)}</a>`
            : escapeHtmlBasic(r.name);
          return `<li>[${escapeHtmlBasic(r.category)}] <strong>${nameHtml}</strong> (${escapeHtmlBasic(r.sourceOrCatalog || '-')}) — ${escapeHtmlBasic(r.usage || '')}</li>`;
        })
        .join('');
      parts.push(`<h3>关键试剂清单（${mb.reagents.length} 项）</h3><ul>${rRows}</ul>`);
    }
    if (mb?.sopSteps?.length) {
      const sRows = mb.sopSteps
        .map((s) => {
          const st = (s.steps || []).map((x) => `<li>${escapeHtmlBasic(x)}</li>`).join('');
          return `<h4>${escapeHtmlBasic(s.moduleName)}</h4><ol>${st}</ol>`;
        })
        .join('');
      parts.push(`<h3>可执行实验 SOP</h3>${sRows}`);
    }
    if (parts.length > 0) {
      notes.push({
        note: `<div><h2>【PaperMentor】方法拆解与数据直链</h2>${headerMeta}${parts.join('\n')}</div>`,
        tags: [{ tag: 'PaperMentor' }, { tag: '方法拆解' }],
      });
    }
  }

  // 5. Socratic Critical Thinking Q&A
  if (selected.has('socratic') && cache.socraticQaByFocus) {
    const focusLabels: Record<SocraticFocusArea, string> = {
      all: '全文综合答辩',
      body: '正文与逻辑',
      figures: '图表与证据',
      methods: '实验方法与对照',
      attachments: '审稿与附件',
    };
    const blocks: string[] = [];
    for (const [focus, entry] of Object.entries(cache.socraticQaByFocus) as Array<
      [SocraticFocusArea, { items?: Array<{ tag: string; question: string; socraticHint: string; suggestedAnswer: string; relatedRef?: string }> }]
    >) {
      if (!entry?.items?.length) continue;
      const itemsHtml = entry.items
        .map(
          (it, idx) => `<div style="margin-bottom:8px;">
            <p><strong>Q${idx + 1} [${escapeHtmlBasic(it.tag)}]${it.relatedRef ? ` (${escapeHtmlBasic(it.relatedRef)})` : ''}：</strong>${escapeHtmlBasic(it.question)}</p>
            <p><em>引导思考：</em>${escapeHtmlBasic(it.socraticHint)}</p>
            <p><strong>参考答辩：</strong>${escapeHtmlBasic(it.suggestedAnswer)}</p>
          </div>`
        )
        .join('');
      blocks.push(`<h3>${escapeHtmlBasic(focusLabels[focus] || focus)}</h3>${itemsHtml}`);
    }
    if (blocks.length > 0) {
      notes.push({
        note: `<div><h2>【PaperMentor】批判思考与答辩 Q&A</h2>${headerMeta}${blocks.join('\n')}</div>`,
        tags: [{ tag: 'PaperMentor' }, { tag: '批判思考' }],
      });
    }
  }

  // 6. Personal highlights & notes
  if (selected.has('annotations') && annotations.length > 0) {
    const rows = annotations
      .map(
        (n) =>
          `<li><blockquote>${escapeHtmlBasic(n.exact)}</blockquote>${
            n.note ? `<p><strong>批注：</strong>${escapeHtmlBasic(n.note)}</p>` : ''
          }</li>`
      )
      .join('');
    notes.push({
      note: `<div><h2>【PaperMentor】个人划线与批注（${annotations.length} 条）</h2>${headerMeta}<ul>${rows}</ul></div>`,
      tags: [{ tag: 'PaperMentor' }, { tag: '个人批注' }],
    });
  }

  return notes;
}

/**
 * Builds a Zotero Connector API v3 `saveItems` request payload.
 */
export function buildZoteroSaveItemsPayload(
  paper: ExtractedPaper,
  opts: {
    sessionID: string;
    oaPdfUrl?: string;
    notes?: ZoteroChildNote[];
  }
) {
  const yearMatch = String(paper.publishedDate || '').match(/\b(19|20)\d{2}\b/);
  const dateStr = paper.publishedDate || (yearMatch ? yearMatch[0] : '');

  const attachments: Array<{ title: string; url: string; mimeType: string }> = [];
  if (opts.oaPdfUrl && /^https?:\/\//i.test(opts.oaPdfUrl)) {
    attachments.push({
      title: 'Full Text PDF',
      url: opts.oaPdfUrl.trim(),
      mimeType: 'application/pdf',
    });
  }

  const tags: Array<{ tag: string }> = [{ tag: 'PaperMentor' }];
  if (paper.journal) {
    tags.push({ tag: paper.journal.trim() });
  }

  const item = {
    itemType: 'journalArticle',
    title: (paper.title || 'Untitled Paper').trim(),
    creators: (paper.authors || []).filter((a) => a.trim()).map(parseCreatorName),
    publicationTitle: (paper.journal || '').trim(),
    date: dateStr,
    DOI: (paper.doi || '').trim(),
    url: (paper.url || '').trim(),
    abstractNote: (paper.abstractText || '').replace(/\s+/g, ' ').trim().slice(0, 4000),
    attachments,
    notes: opts.notes || [],
    tags,
  };

  return {
    sessionID: opts.sessionID,
    uri: paper.url || (paper.doi ? `https://doi.org/${paper.doi}` : 'https://papermentor.app'),
    items: [item],
  };
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function pingZoteroDesktop(timeoutMs = 900): Promise<boolean> {
  try {
    const resp = await fetchWithTimeout(`${ZOTERO_CONNECTOR_BASE}/ping`, { method: 'GET' }, timeoutMs);
    return resp.ok;
  } catch {
    return false;
  }
}

export async function getZoteroSelectedCollection(
  timeoutMs = 1500
): Promise<{ name: string; libraryName?: string; targets: ZoteroTargetCollection[] } | null> {
  try {
    const resp = await fetchWithTimeout(
      `${ZOTERO_CONNECTOR_BASE}/getSelectedCollection`,
      {
        method: 'POST',
        headers: ZOTERO_API_HEADERS,
        body: JSON.stringify({}),
      },
      timeoutMs
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      name?: string;
      libraryName?: string;
      targets?: Array<{ id?: string; name?: string; level?: number }>;
    };
    const targets: ZoteroTargetCollection[] = Array.isArray(data?.targets)
      ? data.targets
          .filter((t) => t?.id && t?.name)
          .map((t) => ({
            id: String(t.id),
            name: String(t.name),
            level: Number(t.level || 0),
          }))
      : [];
    return {
      name: String(data?.name || data?.libraryName || '我的文库'),
      libraryName: data?.libraryName ? String(data.libraryName) : undefined,
      targets,
    };
  } catch {
    return null;
  }
}

export async function savePaperToZoteroDesktop(
  paper: ExtractedPaper,
  opts: {
    oaPdfUrl?: string;
    notes?: ZoteroChildNote[];
  }
): Promise<ZoteroSaveResult> {
  const alive = await pingZoteroDesktop(900);
  if (!alive) {
    return {
      ok: false,
      noteCount: 0,
      error: 'ZOTERO_NOT_RUNNING',
    };
  }

  const col = await getZoteroSelectedCollection(1500);
  const sessionID = `pm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const payload = buildZoteroSaveItemsPayload(paper, {
    sessionID,
    oaPdfUrl: opts.oaPdfUrl,
    notes: opts.notes,
  });

  try {
    const resp = await fetchWithTimeout(
      `${ZOTERO_CONNECTOR_BASE}/saveItems`,
      {
        method: 'POST',
        headers: ZOTERO_API_HEADERS,
        body: JSON.stringify(payload),
      },
      8000
    );
    if (!resp.ok && resp.status !== 201) {
      const errText = await resp.text().catch(() => '');
      return {
        ok: false,
        noteCount: 0,
        error: `Zotero 返回异常 (${resp.status}): ${errText.slice(0, 160)}`,
      };
    }
    return {
      ok: true,
      sessionID,
      collectionName: col?.name || '我的文库',
      libraryName: col?.libraryName,
      targets: col?.targets || [],
      noteCount: (opts.notes || []).length,
    };
  } catch (err) {
    return {
      ok: false,
      noteCount: 0,
      error: (err as Error)?.message || String(err),
    };
  }
}

export async function updateZoteroSessionTarget(sessionID: string, target: string): Promise<boolean> {
  try {
    const resp = await fetchWithTimeout(
      `${ZOTERO_CONNECTOR_BASE}/updateSession`,
      {
        method: 'POST',
        headers: ZOTERO_API_HEADERS,
        body: JSON.stringify({ sessionID, target }),
      },
      2500
    );
    return resp.ok;
  } catch {
    return false;
  }
}
