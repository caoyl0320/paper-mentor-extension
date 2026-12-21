import { extractPaperFromDocument } from './parsers';
import {
  HighlightColor,
  JournalMetrics,
  PaperFigure,
  PaperHighlightNote,
  PaperParagraph,
  ParagraphAnalysis,
  ReadingContext,
} from '../types/paper';
import {
  applyHighlightToDom,
  locateHighlightInDom,
  LocateHighlightQuery,
  removeHighlightFromDom,
  restoreAllHighlightsToDom,
  serializeRangeToHighlight,
} from './highlighter';
import {
  deletePaperAnnotation,
  getAnnotationsStorageKey,
  loadPaperAnnotations,
  loadSettings,
  saveSettings,
  upsertPaperAnnotation,
} from '../lib/storage';
import {
  applyPageTranslation,
  getPageTranslationState,
  PageTranslateMode,
  restorePageTranslation,
} from './pageTranslator';
import {
  findAbbreviationExpansionInText,
  getLanguageLabel,
  TRANSLATE_LANGUAGES,
  TranslateResult,
} from '../lib/translate';
import { buildSciHubUrl } from '../lib/metrics';

const cachedFiguresMap = new Map<string, PaperFigure>();
let currentPaperCacheKey = '';
let currentPaperParagraphs: PaperParagraph[] = [];
let currentAnnotations: PaperHighlightNote[] = [];
let pendingSelectionRange: Range | null = null;
let currentSciHubMirror = 'https://sci-hub.se';
let currentTranslateLang = 'zh-CN';
let currentTranslateMode: PageTranslateMode = 'bilingual';
let lastMetricsBarKey = '';

const ACADEMIC_HOSTS = [
  'nature.com',
  'springer.com',
  'biomedcentral.com',
  'cell.com',
  'sciencedirect.com',
  'ncbi.nlm.nih.gov',
  'pnas.org',
  'embopress.org',
  'science.org',
  'wiley.com',
  'biorxiv.org',
  'medrxiv.org',
  'elifesciences.org',
  'arxiv.org',
  'ar5iv',
  'mdpi.com',
  'frontiersin.org',
  'oup.com',
  'acs.org',
  'rsc.org',
  'tandfonline.com',
  'journals.plos.org',
  'rupress.org',
  'genesdev.cshlp.org',
  'jbc.org',
];

function isLikelyAcademicPaperPage(): boolean {
  const host = location.hostname.toLowerCase();
  const hasAcademicHost = ACADEMIC_HOSTS.some((h) => host.includes(h));
  const hasDoiMeta = Boolean(
    document.querySelector(
      'meta[name="citation_doi"], meta[name="prism.doi"], meta[name="DOI"], meta[name="dc.identifier"]'
    )
  );
  const articleParagraphs = document.querySelectorAll('article p, main p, section p').length;
  return (hasAcademicHost || hasDoiMeta) && articleParagraphs >= 4;
}

function openInPageHdLightbox(imageUrl: string, fallbackUrl: string, title: string, caption: string) {
  const existing = document.getElementById('pm-hd-lightbox-backdrop');
  if (existing) existing.remove();

  const backdrop = document.createElement('div');
  backdrop.id = 'pm-hd-lightbox-backdrop';
  backdrop.setAttribute('data-paper-mentor-injected', 'true');

  let scale = 1;
  let panX = 0;
  let panY = 0;
  let isDragging = false;
  let startX = 0;
  let startY = 0;

  backdrop.innerHTML = `
    <div class="pm-lb-container">
      <div class="pm-lb-toolbar">
        <div class="pm-lb-title" title="${escapeHtml(title)}">🖼️ 高清原图检视 · ${escapeHtml(title)}</div>
        <div class="pm-lb-controls">
          <button type="button" data-act="zoom-out">－ 缩小</button>
          <span class="pm-lb-zoom-label">100%</span>
          <button type="button" data-act="zoom-in">＋ 放大</button>
          <button type="button" data-act="reset">重置视图</button>
          <a href="${escapeHtml(imageUrl)}" target="_blank" rel="noopener" class="pm-lb-link">新标签页打开原图 ↗</a>
          <button type="button" data-act="close" class="pm-lb-close">✕ 关闭 (Esc)</button>
        </div>
      </div>
      <div class="pm-lb-stage">
        <img class="pm-lb-img" src="${escapeHtml(imageUrl)}" alt="${escapeHtml(title)}" draggable="false" />
      </div>
      <div class="pm-lb-caption">${escapeHtml(caption)}</div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const img = backdrop.querySelector('.pm-lb-img') as HTMLImageElement;
  const stage = backdrop.querySelector('.pm-lb-stage') as HTMLElement;
  const zoomLabel = backdrop.querySelector('.pm-lb-zoom-label') as HTMLElement;

  img.onerror = () => {
    if (fallbackUrl && img.src !== fallbackUrl) {
      img.src = fallbackUrl;
    }
  };

  const applyTransform = () => {
    img.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
  };

  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.18 : -0.18;
      scale = Math.min(5, Math.max(0.4, scale + delta));
      applyTransform();
    },
    { passive: false }
  );

  stage.addEventListener('mousedown', (e) => {
    isDragging = true;
    startX = e.clientX - panX;
    startY = e.clientY - panY;
    stage.style.cursor = 'grabbing';
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    panX = e.clientX - startX;
    panY = e.clientY - startY;
    applyTransform();
  });

  window.addEventListener('mouseup', () => {
    isDragging = false;
    stage.style.cursor = 'grab';
  });

  backdrop.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target === backdrop) {
      backdrop.remove();
      return;
    }
    const act = target.getAttribute('data-act');
    if (act === 'zoom-in') {
      scale = Math.min(5, scale + 0.35);
      applyTransform();
    } else if (act === 'zoom-out') {
      scale = Math.max(0.4, scale - 0.35);
      applyTransform();
    } else if (act === 'reset') {
      scale = 1;
      panX = 0;
      panY = 0;
      applyTransform();
    } else if (act === 'close') {
      backdrop.remove();
    }
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      backdrop.remove();
      window.removeEventListener('keydown', onKey);
    }
  };
  window.addEventListener('keydown', onKey);
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function syncHighlightsOnPage(cacheKey: string) {
  if (!cacheKey) return;
  try {
    currentAnnotations = await loadPaperAnnotations(cacheKey);
    restoreAllHighlightsToDom(currentAnnotations, document);
  } catch {
    // Ignore storage read errors in restricted contexts
  }
}

function enhancePageFiguresAndFloatingPill() {
  if (!isLikelyAcademicPaperPage()) return;

  const paper = extractPaperFromDocument(document, location.href);
  if (paper.paragraphs.length < 3 && paper.figures.length === 0) return;

  currentPaperCacheKey = paper.cacheKey;
  currentPaperParagraphs = paper.paragraphs;
  cachedFiguresMap.clear();
  for (const f of paper.figures) {
    cachedFiguresMap.set(f.id, f);
  }

  // Restore saved highlights & notes automatically on page open
  syncHighlightsOnPage(paper.cacheKey);

  // Inject journal IF / quartile / Sci-Hub / OA bar below article title
  injectJournalMetricsBarAsync(paper.title, paper.journal, paper.doi, paper.cacheKey);

  // 1. Floating bottom-right quick launcher dock (Translate + Voice Mentor + Main)
  if (!document.getElementById('pm-floating-dock')) {
    const dock = document.createElement('div');
    dock.id = 'pm-floating-dock';
    dock.setAttribute('data-paper-mentor-injected', 'true');

    const transBtn = document.createElement('button');
    transBtn.id = 'pm-floating-translate-btn';
    transBtn.type = 'button';
    transBtn.innerHTML = '<span>🌐 翻译网页</span>';
    transBtn.title = '一键开启/关闭整页翻译（可在侧边栏切换 40+ 全球语言与双语/仅译文模式）';
    transBtn.addEventListener('click', () => {
      toggleFloatingPageTranslation();
    });

    const voiceBtn = document.createElement('button');
    voiceBtn.id = 'pm-floating-voice-btn';
    voiceBtn.type = 'button';
    voiceBtn.innerHTML = '<span>🎙️ 语音问导师</span>';
    voiceBtn.title = '打开 PaperMentor 语音导师，看图/划词直接开口提问';
    voiceBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', targetTab: 'voice' }).catch(() => {});
    });

    const pill = document.createElement('button');
    pill.id = 'pm-floating-launcher';
    pill.type = 'button';
    const attPart = paper.attachments.length > 0 ? ` · ${paper.attachments.length} 附件` : '';
    pill.innerHTML = `<span>🧬 AI 论文导师精读</span><small>${paper.figures.length} 图 · ${paper.paragraphs.length} 段${attPart}</small>`;
    pill.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL' }).catch(() => {});
    });

    dock.appendChild(transBtn);
    dock.appendChild(voiceBtn);
    dock.appendChild(pill);
    document.body.appendChild(dock);
  }

  // 2. Inject inline HD viewer + AI Figure Explain bar onto every detected <figure>
  for (const fig of paper.figures) {
    const figEl = document.querySelector(`[data-paper-mentor-fid="${CSS.escape(fig.id)}"]`);
    if (!figEl || figEl.querySelector('.pm-fig-action-bar')) continue;

    const bar = document.createElement('div');
    bar.className = 'pm-fig-action-bar';
    bar.setAttribute('data-paper-mentor-injected', 'true');
    bar.innerHTML = `
      <span class="pm-fig-badge">PaperMentor · ${escapeHtml(fig.label)}</span>
      <button type="button" class="pm-fig-btn pm-fig-btn-hd">🔍 原地看高清大图 (滚轮缩放)</button>
      <button type="button" class="pm-fig-btn pm-fig-btn-ai">🧬 AI 逐子图精讲</button>
    `;

    bar.querySelector('.pm-fig-btn-hd')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openInPageHdLightbox(fig.highResUrl, fig.thumbUrl, fig.title, fig.caption);
    });

    bar.querySelector('.pm-fig-btn-ai')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      chrome.runtime
        .sendMessage({ type: 'OPEN_SIDE_PANEL', figureId: fig.id })
        .catch(() => {});
    });

    figEl.insertBefore(bar, figEl.firstChild);
  }
}

function renderInlineParagraphAnnotation(analysis: ParagraphAnalysis) {
  const pEl = document.querySelector(`[data-paper-mentor-pid="${CSS.escape(analysis.paragraphId)}"]`);
  if (!pEl) return;

  const existingId = `pm-inline-note-${analysis.paragraphId}`;
  const existing = document.getElementById(existingId);
  if (existing) existing.remove();

  const card = document.createElement('div');
  card.id = existingId;
  card.className = 'pm-inline-mentor-card';
  card.setAttribute('data-paper-mentor-injected', 'true');

  const termsHtml =
    analysis.keyTerms && analysis.keyTerms.length > 0
      ? `<div class="pm-inline-terms">${analysis.keyTerms
          .map((t) => `<span class="pm-inline-term"><b>${escapeHtml(t.term)}</b>：${escapeHtml(t.meaning)}</span>`)
          .join('')}</div>`
      : '';

  card.innerHTML = `
    <div class="pm-inline-header">
      <span class="pm-inline-role">${escapeHtml(analysis.role || '导师带读')}</span>
      <span class="pm-inline-takeaway">💡 ${escapeHtml(analysis.takeaway || '')}</span>
    </div>
    <div class="pm-inline-body">${escapeHtml(analysis.plainExplanation)}</div>
    ${analysis.logicChain ? `<div class="pm-inline-logic">🔗 <b>逻辑链：</b>${escapeHtml(analysis.logicChain)}</div>` : ''}
    ${termsHtml}
  `;

  pEl.insertAdjacentElement('afterend', card);
}

function clearInlineParagraphAnnotations() {
  document.querySelectorAll('.pm-inline-mentor-card').forEach((el) => el.remove());
}

function flashElement(el: HTMLElement) {
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.remove('pm-highlight-pulse', 'pm-locate-flash');
  void el.offsetWidth; // trigger reflow
  el.classList.add('pm-highlight-pulse', 'pm-locate-flash');
  setTimeout(() => el.classList.remove('pm-highlight-pulse', 'pm-locate-flash'), 3600);
}

function scrollAndHighlightElement(selector: string): boolean {
  const el = document.querySelector(selector) as HTMLElement | null;
  if (!el) return false;
  flashElement(el);
  return true;
}

function clearVoiceSpotlight() {
  document.querySelectorAll('.pm-voice-spotlight').forEach((el) => {
    el.classList.remove('pm-voice-spotlight');
  });
  document.querySelectorAll('.pm-voice-spotlight-tag').forEach((el) => el.remove());
}

function getReadingContext(): ReadingContext {
  const sel = window.getSelection();
  const selectedText = sel ? sel.toString().trim().slice(0, 1200) : '';
  let selectedParagraphId: string | undefined;
  if (sel && sel.rangeCount > 0 && selectedText) {
    const anchorEl =
      sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
    const pNode = anchorEl?.closest('[data-paper-mentor-pid]');
    const pid = pNode?.getAttribute('data-paper-mentor-pid');
    if (pid) selectedParagraphId = pid;
  }

  const vh = window.innerHeight || 800;
  const focusY = vh * 0.4;

  const pCandidates: Array<{ id: string; dist: number }> = [];
  document.querySelectorAll('[data-paper-mentor-pid]').forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.bottom > 0 && rect.top < vh && rect.height > 0) {
      const center = rect.top + rect.height / 2;
      const dist = Math.abs(center - focusY);
      const id = el.getAttribute('data-paper-mentor-pid');
      if (id) pCandidates.push({ id, dist });
    }
  });
  pCandidates.sort((a, b) => a.dist - b.dist);
  const visibleParagraphIds = pCandidates.slice(0, 3).map((c) => c.id);

  const fCandidates: Array<{ id: string; dist: number }> = [];
  document.querySelectorAll('[data-paper-mentor-fid]').forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.bottom > 0 && rect.top < vh && rect.height > 0) {
      const center = rect.top + rect.height / 2;
      const dist = Math.abs(center - focusY);
      const id = el.getAttribute('data-paper-mentor-fid');
      if (id) fCandidates.push({ id, dist });
    }
  });
  fCandidates.sort((a, b) => a.dist - b.dist);
  const visibleFigureIds = fCandidates.slice(0, 2).map((c) => c.id);

  const lightboxTitleEl = document.querySelector('#pm-hd-lightbox-backdrop .pm-lb-title');
  const activeLightboxTitle = lightboxTitleEl?.textContent?.trim() || undefined;

  return {
    selectedText,
    selectedParagraphId,
    visibleParagraphIds,
    visibleFigureIds,
    activeLightboxTitle,
  };
}

function locateAndSpotlightTargets(payload: {
  paragraphIds?: string[];
  figureIds?: string[];
  openFigureId?: string;
  label?: string;
}) {
  clearVoiceSpotlight();

  const pEls: HTMLElement[] = [];
  for (const pid of payload.paragraphIds || []) {
    const el = document.querySelector(
      `[data-paper-mentor-pid="${CSS.escape(pid)}"]`
    ) as HTMLElement | null;
    if (el) pEls.push(el);
  }

  const fEls: HTMLElement[] = [];
  for (const fid of payload.figureIds || []) {
    const el = document.querySelector(
      `[data-paper-mentor-fid="${CSS.escape(fid)}"]`
    ) as HTMLElement | null;
    if (el) fEls.push(el);
  }

  const allTargets = [...pEls, ...fEls];
  for (const el of allTargets) {
    el.classList.add('pm-voice-spotlight');
  }

  const primaryEl = pEls[0] || fEls[0];
  if (primaryEl) {
    const tag = document.createElement('div');
    tag.className = 'pm-voice-spotlight-tag';
    tag.setAttribute('data-paper-mentor-injected', 'true');
    tag.innerHTML = `<span>🎙️ ${escapeHtml(payload.label || '导师正在讲解此处')}</span><button type="button" title="清除高亮">✕</button>`;
    tag.querySelector('button')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearVoiceSpotlight();
    });
    primaryEl.insertAdjacentElement('beforebegin', tag);
    primaryEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  if (payload.openFigureId && payload.openFigureId !== 'none') {
    let fig = cachedFiguresMap.get(payload.openFigureId);
    if (!fig) {
      const fresh = extractPaperFromDocument(document, location.href);
      for (const f of fresh.figures) cachedFiguresMap.set(f.id, f);
      fig = cachedFiguresMap.get(payload.openFigureId);
    }
    if (fig) {
      openInPageHdLightbox(fig.highResUrl, fig.thumbUrl, fig.title, fig.caption);
    }
  }
}

function hideSelectionToolbar() {
  document.getElementById('pm-selection-toolbar')?.remove();
}

function closeHighlightEditor() {
  document.getElementById('pm-highlight-editor')?.remove();
}

function ensurePaperContextInitialized() {
  if (currentPaperCacheKey) return;
  const paper = extractPaperFromDocument(document, location.href);
  currentPaperCacheKey = paper.cacheKey;
  currentPaperParagraphs = paper.paragraphs;
}

async function createAndSaveHighlightFromPending(
  color: HighlightColor,
  openNoteEditor: boolean,
  initialNote = ''
): Promise<PaperHighlightNote | null> {
  if (!pendingSelectionRange) return null;
  ensurePaperContextInitialized();
  if (!currentPaperCacheKey) return null;

  const noteItem = serializeRangeToHighlight(pendingSelectionRange, document, {
    cacheKey: currentPaperCacheKey,
    color,
    note: initialNote,
    paragraphs: currentPaperParagraphs,
  });

  pendingSelectionRange = null;
  window.getSelection()?.removeAllRanges();
  hideSelectionToolbar();

  if (!noteItem) return null;

  noteItem.sourceType = 'webpage';
  noteItem.sourceUrl = location.href.split('#')[0];

  applyHighlightToDom(noteItem, document);
  currentAnnotations = await upsertPaperAnnotation(currentPaperCacheKey, noteItem);

  if (openNoteEditor) {
    const markEl = document.querySelector(
      `mark.pm-user-highlight[data-hl-id="${CSS.escape(noteItem.id)}"]`
    ) as HTMLElement | null;
    if (markEl) {
      openHighlightEditorPopover(noteItem, markEl);
    }
  }
  return noteItem;
}

function openHighlightEditorPopover(item: PaperHighlightNote, anchorEl: HTMLElement) {
  closeHighlightEditor();
  hideSelectionToolbar();

  const rect = anchorEl.getBoundingClientRect();
  const top = Math.min(window.innerHeight - 230, Math.max(12, rect.bottom + 8));
  const left = Math.min(window.innerWidth - 320, Math.max(12, rect.left));

  const editor = document.createElement('div');
  editor.id = 'pm-highlight-editor';
  editor.setAttribute('data-paper-mentor-injected', 'true');
  editor.style.top = `${top}px`;
  editor.style.left = `${left}px`;

  let selectedColor: HighlightColor = item.color;
  const colors: Array<{ key: HighlightColor; label: string; dot: string }> = [
    { key: 'yellow', label: '重点', dot: '🟡' },
    { key: 'green', label: '实验', dot: '🟢' },
    { key: 'blue', label: '机制', dot: '🔵' },
    { key: 'pink', label: '疑问', dot: '🩷' },
  ];

  editor.innerHTML = `
    <div class="pm-ed-head">
      <span class="pm-ed-title">📝 划词备注 ${item.paragraphIndex ? `· P${item.paragraphIndex}` : ''}</span>
      <div class="pm-ed-colors">
        ${colors
          .map(
            (c) =>
              `<button type="button" class="pm-ed-color-btn ${c.key === selectedColor ? 'active' : ''}" data-ed-color="${c.key}" title="${c.label}">${c.dot}</button>`
          )
          .join('')}
      </div>
      <button type="button" class="pm-ed-close" title="关闭">✕</button>
    </div>
    <div class="pm-ed-quote">“${escapeHtml(item.exact.slice(0, 110))}${item.exact.length > 110 ? '…' : ''}”</div>
    <textarea class="pm-ed-textarea" rows="3" placeholder="写下你的实验思考、思路拆解或疑问（自动持久保存，下次打开论文仍保留）...">${escapeHtml(item.note)}</textarea>
    <div class="pm-ed-actions">
      <button type="button" class="pm-ed-btn pm-ed-del">🗑️ 删除</button>
      <button type="button" class="pm-ed-btn pm-ed-ask">🎙️ 问导师</button>
      <button type="button" class="pm-ed-btn pm-ed-save">💾 保存备注</button>
    </div>
  `;

  document.body.appendChild(editor);

  const textarea = editor.querySelector('.pm-ed-textarea') as HTMLTextAreaElement;
  textarea.focus();

  editor.querySelector('.pm-ed-close')?.addEventListener('click', closeHighlightEditor);

  editor.querySelectorAll('[data-ed-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedColor = (btn.getAttribute('data-ed-color') as HighlightColor) || 'yellow';
      editor.querySelectorAll('[data-ed-color]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-ed-color') === selectedColor);
      });
    });
  });

  editor.querySelector('.pm-ed-save')?.addEventListener('click', async () => {
    const updated: PaperHighlightNote = {
      ...item,
      color: selectedColor,
      note: textarea.value.trim(),
      updatedAt: Date.now(),
    };
    applyHighlightToDom(updated, document);
    currentAnnotations = await upsertPaperAnnotation(currentPaperCacheKey || item.cacheKey, updated);
    closeHighlightEditor();
  });

  editor.querySelector('.pm-ed-del')?.addEventListener('click', async () => {
    removeHighlightFromDom(item.id, document);
    currentAnnotations = await deletePaperAnnotation(currentPaperCacheKey || item.cacheKey, item.id);
    closeHighlightEditor();
  });

  editor.querySelector('.pm-ed-ask')?.addEventListener('click', () => {
    const noteCtx = textarea.value.trim();
    const prompt = noteCtx
      ? `请帮我结合上下文解释原文这句话：“${item.exact}”（我的笔记困惑：${noteCtx}）`
      : `请帮我结合原文定位解释这句话：“${item.exact}”`;
    chrome.runtime
      .sendMessage({ type: 'OPEN_SIDE_PANEL', targetTab: 'voice', askText: prompt })
      .catch(() => {});
    closeHighlightEditor();
  });
}

function closeTranslatePopover() {
  document.getElementById('pm-translate-popover')?.remove();
}

async function requestTranslateSingle(text: string, targetLang: string): Promise<TranslateResult> {
  const resp = await chrome.runtime.sendMessage({
    type: 'TRANSLATE_TEXT',
    text,
    targetLang,
  });
  if (resp?.ok && resp.result) {
    return resp.result as TranslateResult;
  }
  throw new Error(resp?.error || '翻译服务暂时不可用');
}

async function requestTranslateBatch(texts: string[], targetLang: string): Promise<string[]> {
  const resp = await chrome.runtime.sendMessage({
    type: 'TRANSLATE_BATCH',
    texts,
    targetLang,
  });
  if (resp?.ok && Array.isArray(resp.results)) {
    return resp.results as string[];
  }
  throw new Error(resp?.error || '批量翻译失败');
}

function openTranslatePopover(sourceText: string, anchorRect: DOMRect) {
  closeTranslatePopover();
  hideSelectionToolbar();

  const top = Math.min(window.innerHeight - 280, Math.max(12, anchorRect.bottom + 8));
  const left = Math.min(window.innerWidth - 360, Math.max(12, anchorRect.left));

  const pop = document.createElement('div');
  pop.id = 'pm-translate-popover';
  pop.setAttribute('data-paper-mentor-injected', 'true');
  pop.style.top = `${top}px`;
  pop.style.left = `${left}px`;

  const optionsHtml = TRANSLATE_LANGUAGES.map(
    (l) =>
      `<option value="${escapeHtml(l.code)}" ${l.code === currentTranslateLang ? 'selected' : ''}>${escapeHtml(l.label)} (${escapeHtml(l.nativeName)})</option>`
  ).join('');

  const abbrevExpansion = findAbbreviationExpansionInText(
    sourceText,
    currentPaperParagraphs.map((p) => p.text).join(' ')
  );
  const abbrevHtml = abbrevExpansion
    ? `<div class="pm-tr-abbrev">🧬 本文缩写定义：<b>${escapeHtml(sourceText.trim())}</b> = ${escapeHtml(abbrevExpansion)}</div>`
    : '';

  pop.innerHTML = `
    <div class="pm-tr-head">
      <span class="pm-tr-title">🌐 划词翻译</span>
      <select class="pm-tr-lang-select">${optionsHtml}</select>
      <button type="button" class="pm-tr-close" title="关闭">✕</button>
    </div>
    ${abbrevHtml}
    <div class="pm-tr-source">${escapeHtml(sourceText.slice(0, 220))}${sourceText.length > 220 ? '…' : ''}</div>
    <div class="pm-tr-result">⏳ 正在翻译...</div>
    <div class="pm-tr-dict" style="display:none;"></div>
    <div class="pm-tr-actions">
      <button type="button" class="pm-ed-btn" data-tr-act="speak" title="朗读原文">🔊 朗读</button>
      <button type="button" class="pm-ed-btn" data-tr-act="copy">📋 复制</button>
      <button type="button" class="pm-ed-btn pm-ed-save" data-tr-act="note">📝 存入备注</button>
      <span class="pm-tr-meta"></span>
    </div>
  `;

  document.body.appendChild(pop);

  const selectEl = pop.querySelector('.pm-tr-lang-select') as HTMLSelectElement;
  const resultEl = pop.querySelector('.pm-tr-result') as HTMLElement;
  const dictEl = pop.querySelector('.pm-tr-dict') as HTMLElement;
  const metaEl = pop.querySelector('.pm-tr-meta') as HTMLElement;
  let lastTranslated = '';

  const runTranslate = async (lang: string) => {
    resultEl.textContent = '⏳ 正在翻译...';
    dictEl.style.display = 'none';
    dictEl.innerHTML = '';
    try {
      const res = await requestTranslateSingle(sourceText, lang);
      lastTranslated = res.translatedText;
      resultEl.textContent = res.translatedText || '（无译文）';
      const srcTag = res.detectedSourceLang ? `${res.detectedSourceLang} → ${lang}` : lang;
      metaEl.textContent = `${srcTag} · ${res.engine === 'llm' ? 'AI' : 'Gtx'}`;
      if (res.dictEntries && res.dictEntries.length > 0) {
        dictEl.innerHTML = res.dictEntries
          .map(
            (d) =>
              `<div class="pm-tr-dict-row"><span class="pm-tr-pos">${escapeHtml(d.pos)}</span>${escapeHtml(d.terms.join('；'))}</div>`
          )
          .join('');
        dictEl.style.display = 'block';
      }
    } catch (err) {
      resultEl.textContent = `❌ 翻译失败：${(err as Error).message || err}`;
    }
  };

  pop.querySelector('.pm-tr-close')?.addEventListener('click', closeTranslatePopover);

  selectEl.addEventListener('change', async () => {
    currentTranslateLang = selectEl.value;
    try {
      const s = await loadSettings();
      await saveSettings({ ...s, translateTargetLang: currentTranslateLang });
    } catch {
      // Ignore storage error
    }
    runTranslate(currentTranslateLang);
  });

  pop.querySelector('[data-tr-act="speak"]')?.addEventListener('click', () => {
    if (typeof speechSynthesis !== 'undefined') {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(sourceText.slice(0, 300));
      u.lang = 'en-US';
      speechSynthesis.speak(u);
    }
  });

  pop.querySelector('[data-tr-act="copy"]')?.addEventListener('click', async (e) => {
    if (!lastTranslated) return;
    try {
      await navigator.clipboard.writeText(lastTranslated);
      (e.target as HTMLElement).textContent = '✓ 已复制';
      setTimeout(() => {
        (e.target as HTMLElement).textContent = '📋 复制';
      }, 1400);
    } catch {
      // Ignore clipboard failure
    }
  });

  pop.querySelector('[data-tr-act="note"]')?.addEventListener('click', async () => {
    if (pendingSelectionRange) {
      await createAndSaveHighlightFromPending('blue', false, lastTranslated ? `[译] ${lastTranslated}` : '');
    }
    closeTranslatePopover();
  });

  runTranslate(currentTranslateLang);
}

function updateFloatingTranslateButtonUi() {
  const btn = document.getElementById('pm-floating-translate-btn');
  if (!btn) return;
  const st = getPageTranslationState();
  btn.classList.toggle('active', st.active);
  btn.innerHTML = st.active
    ? `<span>🌐 已译·${escapeHtml(getLanguageLabel(st.targetLang))}（点此还原）</span>`
    : '<span>🌐 翻译网页</span>';
}

async function toggleFloatingPageTranslation(forceLang?: string, forceMode?: PageTranslateMode) {
  const st = getPageTranslationState();
  if (!forceLang && !forceMode && st.active) {
    restorePageTranslation(document);
    updateFloatingTranslateButtonUi();
    return;
  }
  const targetLang = forceLang || currentTranslateLang || 'zh-CN';
  const mode = forceMode || currentTranslateMode || 'bilingual';
  currentTranslateLang = targetLang;
  currentTranslateMode = mode;

  const btn = document.getElementById('pm-floating-translate-btn');
  if (btn) btn.innerHTML = '<span>⏳ 正在翻译网页...</span>';

  try {
    await applyPageTranslation(
      document,
      targetLang,
      mode,
      requestTranslateBatch,
      (done, total) => {
        if (btn) btn.innerHTML = `<span>⏳ 翻译中 ${done}/${total}...</span>`;
      }
    );
  } catch {
    // Keep non-fatal
  }
  updateFloatingTranslateButtonUi();
}

function renderJournalMetricsBar(metrics: JournalMetrics, fallbackDoi: string) {
  const existing = document.getElementById('pm-journal-metrics-bar');
  if (existing) existing.remove();

  const h1 =
    (document.querySelector('article h1, main h1, h1.c-article-title, h1') as HTMLElement | null);
  if (!h1) return;

  const bar = document.createElement('div');
  bar.id = 'pm-journal-metrics-bar';
  bar.setAttribute('data-paper-mentor-injected', 'true');

  const doi = metrics.resolvedDoi || fallbackDoi || '';
  const ifLabel =
    metrics.impactFactor !== undefined
      ? metrics.ifSource === 'openalex_2yr'
        ? `2yr-IF ≈ ${metrics.impactFactor}`
        : `IF ${metrics.impactFactor}`
      : '';

  const sciHubUrl = buildSciHubUrl(doi || location.href, currentSciHubMirror);

  bar.innerHTML = `
    <span style="font-weight:700;color:#0f766e;">📊 ${escapeHtml(metrics.journal)}</span>
    ${ifLabel ? `<span class="pm-jm-badge pm-jm-if" title="来源: ${metrics.ifSource === 'easyscholar' ? 'EasyScholar 官方' : metrics.ifSource === 'curated_jcr' ? 'JCR 参考值' : 'OpenAlex 2年均引'}">${escapeHtml(ifLabel)}</span>` : ''}
    ${metrics.jcrQuartile ? `<span class="pm-jm-badge pm-jm-q">JCR ${escapeHtml(metrics.jcrQuartile)}</span>` : ''}
    ${metrics.casQuartile ? `<span class="pm-jm-badge pm-jm-cas">${escapeHtml(metrics.casQuartile)}</span>` : ''}
    ${metrics.hIndex ? `<span class="pm-jm-badge pm-jm-cite">h-index ${metrics.hIndex}</span>` : ''}
    ${typeof metrics.citedByCount === 'number' ? `<span class="pm-jm-badge pm-jm-cite">被引 ${metrics.citedByCount}</span>` : ''}
    <span class="pm-jm-spacer"></span>
    ${metrics.oaPdfUrl ? `<button type="button" class="pm-jm-btn pm-jm-oa" data-jm-oa="1" title="在 PaperMentor PDF 阅读器中打开官方免费 PDF（支持批注和定位）">🟢 免费OA PDF</button>` : ''}
    <a class="pm-jm-btn pm-jm-scihub" href="${escapeHtml(sciHubUrl)}" target="_blank" rel="noopener" title="新标签页打开 Sci-Hub 下载该文献">🔓 Sci-Hub 下载</a>
    <button type="button" class="pm-jm-close" title="隐藏指标栏">✕</button>
  `;

  bar.querySelector('[data-jm-oa="1"]')?.addEventListener('click', () => {
    if (!metrics.oaPdfUrl) return;
    chrome.runtime
      .sendMessage({
        type: 'OPEN_PDF_VIEWER',
        src: metrics.oaPdfUrl,
        paperKey: currentPaperCacheKey,
        title: h1.textContent?.trim() || 'OA PDF',
      })
      .catch(() => {
        window.open(metrics.oaPdfUrl, '_blank', 'noopener');
      });
  });

  bar.querySelector('.pm-jm-close')?.addEventListener('click', () => bar.remove());
  h1.insertAdjacentElement('afterend', bar);
}

async function injectJournalMetricsBarAsync(
  title: string,
  journal: string,
  doi: string,
  cacheKey: string
) {
  if (!cacheKey || cacheKey === lastMetricsBarKey) return;
  lastMetricsBarKey = cacheKey;
  try {
    const s = await loadSettings();
    if (s.sciHubMirror) currentSciHubMirror = s.sciHubMirror;
    if (s.translateTargetLang) currentTranslateLang = s.translateTargetLang;
    if (s.translateMode) currentTranslateMode = s.translateMode;
  } catch {
    // Use defaults
  }

  try {
    const resp = await chrome.runtime.sendMessage({
      type: 'FETCH_JOURNAL_METRICS',
      journal,
      doi,
      title,
    });
    if (resp?.ok && resp.metrics) {
      renderJournalMetricsBar(resp.metrics as JournalMetrics, doi);
    }
  } catch {
    // Silent non-fatal
  }
}

function showSelectionToolbar(range: Range) {
  hideSelectionToolbar();
  const rect = range.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) return;

  const top = Math.max(8, rect.top - 46);
  const left = Math.min(window.innerWidth - 335, Math.max(10, rect.left + rect.width / 2 - 165));

  const bar = document.createElement('div');
  bar.id = 'pm-selection-toolbar';
  bar.setAttribute('data-paper-mentor-injected', 'true');
  bar.style.top = `${top}px`;
  bar.style.left = `${left}px`;

  bar.innerHTML = `
    <button type="button" class="pm-sel-color" data-hl-color="yellow" title="黄色高亮（重点结论）">🟡</button>
    <button type="button" class="pm-sel-color" data-hl-color="green" title="绿色高亮（实验/数据）">🟢</button>
    <button type="button" class="pm-sel-color" data-hl-color="blue" title="蓝色高亮（机制/术语）">🔵</button>
    <button type="button" class="pm-sel-color" data-hl-color="pink" title="粉色高亮（疑问/启发）">🩷</button>
    <span class="pm-sel-sep"></span>
    <button type="button" class="pm-sel-action pm-sel-trans" data-hl-act="translate">🌐 翻译</button>
    <button type="button" class="pm-sel-action" data-hl-act="note">📝 备注</button>
    <button type="button" class="pm-sel-action pm-sel-ask" data-hl-act="ask">🎙️ 问导师</button>
  `;

  bar.addEventListener('mousedown', (e) => {
    // Prevent losing window selection before click fires
    e.preventDefault();
  });

  bar.querySelectorAll('[data-hl-color]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const color = (btn.getAttribute('data-hl-color') as HighlightColor) || 'yellow';
      createAndSaveHighlightFromPending(color, false);
    });
  });

  bar.querySelector('[data-hl-act="translate"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const txt = pendingSelectionRange?.toString().trim() || '';
    const r = pendingSelectionRange?.getBoundingClientRect() || rect;
    if (txt) {
      openTranslatePopover(txt, r);
    }
  });

  bar.querySelector('[data-hl-act="note"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    createAndSaveHighlightFromPending('yellow', true);
  });

  bar.querySelector('[data-hl-act="ask"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const txt = pendingSelectionRange?.toString().trim() || '';
    hideSelectionToolbar();
    if (txt) {
      chrome.runtime
        .sendMessage({
          type: 'OPEN_SIDE_PANEL',
          targetTab: 'voice',
          askText: `请帮我讲讲原文中这句话：“${txt.slice(0, 500)}”`,
        })
        .catch(() => {});
    }
  });

  document.body.appendChild(bar);
}

function setupHighlightInteractions() {
  document.addEventListener('mouseup', (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-paper-mentor-injected]')) return;
    if (target?.closest('input, textarea, select')) return;
    if (!isLikelyAcademicPaperPage()) return;

    window.setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        hideSelectionToolbar();
        return;
      }
      const txt = sel.toString().trim();
      if (txt.length < 2) {
        hideSelectionToolbar();
        return;
      }
      const range = sel.getRangeAt(0);
      const startEl =
        range.startContainer.nodeType === 1
          ? (range.startContainer as Element)
          : range.startContainer.parentElement;
      if (startEl?.closest('[data-paper-mentor-injected]')) return;

      pendingSelectionRange = range.cloneRange();
      showSelectionToolbar(range);
    }, 15);
  });

  document.addEventListener('mousedown', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest('#pm-selection-toolbar')) {
      hideSelectionToolbar();
    }
    if (!target?.closest('#pm-highlight-editor') && !target?.closest('.pm-user-highlight') && !target?.closest('.pm-hl-note-pill')) {
      closeHighlightEditor();
    }
    if (!target?.closest('#pm-translate-popover') && !target?.closest('[data-hl-act="translate"]')) {
      closeTranslatePopover();
    }
  });

  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    const markEl = target?.closest('.pm-user-highlight') as HTMLElement | null;
    const pillEl = target?.closest('.pm-hl-note-pill') as HTMLElement | null;
    const hlId = markEl?.getAttribute('data-hl-id') || pillEl?.getAttribute('data-hl-note-for');
    if (!hlId) return;

    // Only open popover if user isn't currently dragging a new selection
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 1) return;

    const item = currentAnnotations.find((a) => a.id === hlId);
    if (item && (markEl || pillEl)) {
      e.preventDefault();
      e.stopPropagation();
      openHighlightEditorPopover(item, (markEl || pillEl)!);
    }
  });

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !currentPaperCacheKey) return;
      const key = getAnnotationsStorageKey(currentPaperCacheKey);
      if (!changes[key]) return;
      const nextList: PaperHighlightNote[] = Array.isArray(changes[key].newValue)
        ? changes[key].newValue
        : [];
      const nextIds = new Set(nextList.map((n) => n.id));
      for (const oldItem of currentAnnotations) {
        if (!nextIds.has(oldItem.id)) {
          removeHighlightFromDom(oldItem.id, document);
        }
      }
      currentAnnotations = nextList;
      restoreAllHighlightsToDom(currentAnnotations, document);
    });
  }
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'EXTRACT_PAPER') {
    try {
      const paper = extractPaperFromDocument(document, location.href);
      currentPaperCacheKey = paper.cacheKey;
      currentPaperParagraphs = paper.paragraphs;
      cachedFiguresMap.clear();
      for (const f of paper.figures) cachedFiguresMap.set(f.id, f);
      enhancePageFiguresAndFloatingPill();
      sendResponse({ ok: true, paper });
    } catch (err) {
      sendResponse({ ok: false, error: String(err) });
    }
    return true;
  }

  if (message?.type === 'GET_READING_CONTEXT') {
    sendResponse({ ok: true, context: getReadingContext() });
    return true;
  }

  if (message?.type === 'LOCATE_TARGETS') {
    locateAndSpotlightTargets(message);
    sendResponse({ ok: true });
    return true;
  }

  if (message?.type === 'CLEAR_SPOTLIGHT') {
    clearVoiceSpotlight();
    sendResponse({ ok: true });
    return true;
  }

  if (message?.type === 'LOCATE_HIGHLIGHT' || message?.type === 'SCROLL_TO_HIGHLIGHT') {
    const query: LocateHighlightQuery = {
      highlightId: message.highlightId,
      exact: message.exact,
      prefix: message.prefix,
      suffix: message.suffix,
      paragraphId: message.paragraphId,
      startOffset: message.startOffset,
      endOffset: message.endOffset,
    };

    (async () => {
      ensurePaperContextInitialized();
      let res = locateHighlightInDom(document, query);
      if (!res.element && currentPaperCacheKey) {
        await syncHighlightsOnPage(currentPaperCacheKey);
        res = locateHighlightInDom(document, query);
      }
      if (!res.element) {
        // Re-tag DOM paragraphs in case SPA rerendered content
        try {
          const fresh = extractPaperFromDocument(document, location.href);
          currentPaperParagraphs = fresh.paragraphs;
          if (currentPaperCacheKey) {
            restoreAllHighlightsToDom(currentAnnotations, document);
          }
        } catch {
          // Ignore re-tag error
        }
        res = locateHighlightInDom(document, query);
      }
      if (res.element) {
        flashElement(res.element);
        sendResponse({ ok: true, method: res.method });
      } else {
        sendResponse({ ok: false, method: 'none' });
      }
    })();
    return true;
  }

  if (message?.type === 'TRANSLATE_PAGE') {
    toggleFloatingPageTranslation(message.targetLang, message.mode)
      .then(() => {
        sendResponse({ ok: true, state: getPageTranslationState() });
      })
      .catch((err) => {
        sendResponse({ ok: false, error: String(err) });
      });
    return true;
  }

  if (message?.type === 'RESTORE_PAGE') {
    const st = restorePageTranslation(document);
    updateFloatingTranslateButtonUi();
    sendResponse({ ok: true, state: st });
    return true;
  }

  if (message?.type === 'GET_TRANSLATE_STATE') {
    sendResponse({ ok: true, state: getPageTranslationState() });
    return true;
  }

  if (message?.type === 'FETCH_ATTACHMENT_BASE64') {
    fetch(message.url, { credentials: 'include' })
      .then((resp) => {
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return resp.arrayBuffer();
      })
      .then((buf) => {
        sendResponse({ ok: true, base64: arrayBufferToBase64(buf) });
      })
      .catch((err) => {
        sendResponse({ ok: false, error: String(err) });
      });
    return true;
  }

  if (message?.type === 'SCROLL_TO_PARAGRAPH') {
    const sel = `[data-paper-mentor-pid="${CSS.escape(message.paragraphId)}"]`;
    let found = scrollAndHighlightElement(sel);
    if (!found) {
      try {
        extractPaperFromDocument(document, location.href);
        found = scrollAndHighlightElement(sel);
      } catch {
        // Ignore
      }
    }
    sendResponse({ ok: found });
    return true;
  }

  if (message?.type === 'SCROLL_TO_FIGURE') {
    const sel = `[data-paper-mentor-fid="${CSS.escape(message.figureId)}"]`;
    let found = scrollAndHighlightElement(sel);
    if (!found) {
      try {
        extractPaperFromDocument(document, location.href);
        found = scrollAndHighlightElement(sel);
      } catch {
        // Ignore
      }
    }
    sendResponse({ ok: found });
    return true;
  }

  if (message?.type === 'OPEN_HD_LIGHTBOX') {
    openInPageHdLightbox(
      message.highResUrl,
      message.thumbUrl,
      message.title || 'Figure',
      message.caption || ''
    );
    sendResponse({ ok: true });
    return true;
  }

  if (message?.type === 'INJECT_INLINE_ANNOTATIONS') {
    const list: ParagraphAnalysis[] = message.analyses || [];
    for (const item of list) {
      renderInlineParagraphAnnotation(item);
    }
    sendResponse({ ok: true });
    return true;
  }

  if (message?.type === 'CLEAR_INLINE_ANNOTATIONS') {
    clearInlineParagraphAnnotations();
    sendResponse({ ok: true });
    return true;
  }

  return false;
});

setupHighlightInteractions();

// Auto-enhance figures, restore highlights, and inject floating dock after page load
setTimeout(() => {
  try {
    enhancePageFiguresAndFloatingPill();
  } catch {
    // Non-fatal on dynamic pages
  }
}, 900);

// Second pass for SPA journals (e.g. ScienceDirect / Cell) that hydrate article DOM asynchronously
setTimeout(() => {
  try {
    enhancePageFiguresAndFloatingPill();
  } catch {
    // Non-fatal
  }
}, 2500);
