import {
  AttachmentCategory,
  ExtractedPaper,
  HighlightColor,
  LlmSettings,
  PaperAnalysisCache,
  PaperAttachment,
  PaperHighlightNote,
  PaperParagraph,
  ParsedAttachmentRecord,
  PptThemeId,
  ProviderId,
  ReadingContext,
  VoiceChatTurn,
} from '../types/paper';
import {
  clearPaperCache,
  DEFAULT_SETTINGS,
  deletePaperAnnotation,
  getAnnotationsStorageKey,
  loadPaperAnnotations,
  loadPaperCache,
  loadSettings,
  PROVIDER_PRESETS,
  savePaperCache,
  saveSettings,
  upsertPaperAnnotation,
} from '../lib/storage';
import { fetchImageAsDataUrl, streamLlmCompletion, testApiConnection } from '../lib/llm';
import {
  buildAttachmentAnalysisMessages,
  buildChatQaMessages,
  buildFigureExplainMessages,
  buildLabMeetingMessages,
  buildOverviewMessages,
  buildParagraphBatchMessages,
  buildSupplementalContextDigest,
  buildVoiceMentorMessages,
  parseParagraphBatchResponse,
} from '../lib/prompts';
import { exportFullPaperMarkdown, renderMarkdownToHtml } from '../lib/markdown';
import { parseLocateHeader, retrieveRelevantParagraphsForQuestion } from '../lib/locator';
import {
  checkMicPermissionState,
  openMicPermissionPopup,
  StreamingTtsSpeaker,
  VoiceRecognizer,
} from '../lib/voice';
import { downloadAndParseAttachment } from '../lib/attachments';
import { renderMechanismCartoonSvg } from '../lib/diagram';
import {
  buildPptxBinary,
  downloadPptxFile,
  generateAcademicPptDeck,
} from '../lib/ppt';

let currentTabId: number | null = null;
let currentPaper: ExtractedPaper | null = null;
let currentCache: PaperAnalysisCache | null = null;
let currentAnnotations: PaperHighlightNote[] = [];
let currentSettings: LlmSettings = { ...DEFAULT_SETTINGS };

let activeTabName:
  | 'overview'
  | 'paragraphs'
  | 'figures'
  | 'voice'
  | 'annotations'
  | 'attachments'
  | 'ppt'
  | 'export' = 'overview';
let selectedSectionFilter = 'core';
let selectedFigureId: string | null = null;
let selectedHighlightColorFilter: 'all' | HighlightColor = 'all';
let selectedPptTheme: PptThemeId = 'navy';
let selectedPptSlideIndex = 0;
const expandedAttachmentIds = new Set<string>();
const selectedSheetByAttachment = new Map<string, number>();
let currentZoomPercent = 100;
let activeAbortController: AbortController | null = null;
let isGenerating = false;

let latestReadingContext: ReadingContext | null = null;
let gazePollTimer: number | null = null;
let voiceRecognizer: VoiceRecognizer | null = null;
let ttsSpeaker: StreamingTtsSpeaker | null = null;

const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showBanner(text: string, options?: { error?: boolean; streaming?: boolean }) {
  const banner = $('status-banner');
  const textEl = $('status-banner-text');
  const stopBtn = $('btn-stop-stream');

  banner.classList.remove('hidden', 'error');
  if (options?.error) banner.classList.add('error');
  textEl.textContent = text;
  if (options?.streaming) {
    stopBtn.classList.remove('hidden');
  } else {
    stopBtn.classList.add('hidden');
  }
}

function hideBanner() {
  $('status-banner').classList.add('hidden');
  $('btn-stop-stream').classList.add('hidden');
}

function setGeneratingState(running: boolean, statusMsg?: string) {
  isGenerating = running;
  const actionButtons = [
    'btn-run-overview',
    'btn-batch-paragraphs',
    'btn-batch-figures',
    'btn-run-lab-meeting',
    'btn-send-chat',
    'btn-voice-send',
  ];
  for (const id of actionButtons) {
    const btn = document.getElementById(id) as HTMLButtonElement | null;
    if (btn) btn.disabled = running;
  }

  if (running && statusMsg) {
    showBanner(statusMsg, { streaming: true });
  } else if (!running) {
    activeAbortController = null;
  }
}

function ensureApiKeyOrOpenSettings(): boolean {
  if (!currentSettings.apiKey.trim()) {
    openSettingsModal();
    showBanner('请先填写 API Key（例如 DeepSeek API Key）后再开始分析。', { error: true });
    return false;
  }
  return true;
}

function switchTab(
  tabName: 'overview' | 'paragraphs' | 'figures' | 'voice' | 'annotations' | 'attachments' | 'ppt' | 'export'
) {
  activeTabName = tabName;
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabName);
  });
  document.querySelectorAll('.tab-pane').forEach((pane) => {
    pane.classList.toggle('active', pane.id === `tab-${tabName}`);
  });

  if (gazePollTimer !== null) {
    window.clearInterval(gazePollTimer);
    gazePollTimer = null;
  }

  if (tabName === 'voice') {
    refreshMicPermissionUi();
    syncReadingGazeContext();
    gazePollTimer = window.setInterval(() => {
      if (activeTabName === 'voice' && !isGenerating) {
        syncReadingGazeContext();
      }
    }, 2500);
  }
}

function updateTabBadges() {
  const annBtn = document.getElementById('tab-btn-annotations');
  if (annBtn) {
    annBtn.textContent = currentAnnotations.length > 0 ? `🖍️ 笔记(${currentAnnotations.length})` : '🖍️ 笔记';
  }
  const attBtn = document.getElementById('tab-btn-attachments');
  if (attBtn) {
    const cnt = currentPaper?.attachments?.length || 0;
    attBtn.textContent = cnt > 0 ? `📎 附件(${cnt})` : '📎 审稿附件';
  }
  const pptBtn = document.getElementById('tab-btn-ppt');
  if (pptBtn) {
    const slideCnt = currentCache?.pptDeck?.slides?.length || 0;
    pptBtn.textContent = slideCnt > 0 ? `🎞️ PPT(${slideCnt})` : '🎞️ PPT生成';
  }
}

function updateProviderBadge() {
  const el = $('provider-status-text');
  const preset = PROVIDER_PRESETS[currentSettings.provider];
  if (currentSettings.apiKey.trim()) {
    const visionTag = currentSettings.enableVision ? ' + 视觉看图' : '';
    el.textContent = `● 已就绪：${currentSettings.model}${visionTag}`;
    el.className = 'brand-sub ready';
  } else {
    el.textContent = `⚠ 未配置 API Key（点击右上角设置，支持 ${preset?.label.split(' ')[0] || 'DeepSeek'}）`;
    el.className = 'brand-sub warn';
  }
}

async function sendMessageToActiveTab<T = unknown>(payload: Record<string, unknown>): Promise<T | null> {
  if (!currentTabId) return null;
  try {
    return (await chrome.tabs.sendMessage(currentTabId, payload)) as T;
  } catch {
    // Fallback: inject content.js & content.css into already-open tab so user doesn't even need to refresh!
    try {
      await chrome.scripting.insertCSS({
        target: { tabId: currentTabId },
        files: ['content.css'],
      });
      await chrome.scripting.executeScript({
        target: { tabId: currentTabId },
        files: ['content.js'],
      });
      return (await chrome.tabs.sendMessage(currentTabId, payload)) as T;
    } catch {
      return null;
    }
  }
}

function handleAskMentorPrompt(text: string) {
  switchTab('voice');
  const inputEl = document.getElementById('voice-input') as HTMLTextAreaElement | null;
  if (inputEl) inputEl.value = text;
  if (currentSettings.apiKey.trim() && !isGenerating) {
    handleVoiceQuestionSubmit(text, false);
  } else if (!currentSettings.apiKey.trim()) {
    openSettingsModal();
    showBanner('请先配置 API Key，配置后即可直接解答该句疑问！', { error: true });
  }
}

async function refreshPaperFromActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || /^(chrome|edge|about|chrome-extension):/.test(tab.url)) {
    $('meta-journal').textContent = '非网页标签页';
    $('meta-stats').textContent = '0 段 · 0 图';
    $('meta-title').textContent = '请在左侧打开英文期刊论文网页（如 Nature / Cell / ScienceDirect / PubMed / PNAS），然后点击「🔄 抓取」。';
    return;
  }

  currentTabId = tab.id;
  const resp = await sendMessageToActiveTab<{ ok: boolean; paper?: ExtractedPaper; error?: string }>({
    type: 'EXTRACT_PAPER',
  });

  if (!resp?.ok || !resp.paper) {
    $('meta-journal').textContent = '未能读取页面';
    $('meta-title').textContent = '请刷新一下左侧论文网页后再点击右上角「🔄 抓取」。';
    return;
  }

  currentPaper = {
    ...resp.paper,
    attachments: resp.paper.attachments || [],
    accessions: resp.paper.accessions || [],
    dataAvailabilityText: resp.paper.dataAvailabilityText || '',
    codeAvailabilityText: resp.paper.codeAvailabilityText || '',
    peerReviewHtmlText: resp.paper.peerReviewHtmlText || '',
    references: resp.paper.references || [],
  };

  const existingCache = await loadPaperCache(currentPaper.cacheKey);
  currentCache = existingCache
    ? {
        ...existingCache,
        voiceHistory: existingCache.voiceHistory || [],
        parsedAttachments: existingCache.parsedAttachments || {},
        includeAttachmentsInQa: existingCache.includeAttachmentsInQa ?? true,
      }
    : {
        cacheKey: currentPaper.cacheKey,
        title: currentPaper.title,
        doi: currentPaper.doi,
        url: currentPaper.url,
        updatedAt: Date.now(),
        paragraphs: {},
        figures: {},
        chatHistory: [],
        voiceHistory: [],
        parsedAttachments: {},
        includeAttachmentsInQa: true,
      };

  selectedPptSlideIndex = 0;
  if (currentCache.pptDeck?.theme) {
    selectedPptTheme = currentCache.pptDeck.theme;
  }

  currentAnnotations = await loadPaperAnnotations(currentPaper.cacheKey);

  if (
    !selectedFigureId ||
    !currentPaper.figures.some((f) => f.id === selectedFigureId)
  ) {
    selectedFigureId = currentPaper.figures[0]?.id || null;
  }

  renderAllViews();
  if (activeTabName === 'voice') {
    syncReadingGazeContext();
  }

  // Check if user clicked "AI 逐子图精讲" / "语音问导师" / "问导师" inside the webpage
  try {
    const sess = await chrome.storage.session?.get([
      'pendingFocusFigureId',
      'pendingTargetTab',
      'pendingAskText',
      'pendingFocusTimestamp',
    ]);
    const isFresh = Date.now() - Number(sess?.pendingFocusTimestamp || 0) < 15000;
    if (isFresh && sess?.pendingFocusFigureId) {
      await chrome.storage.session.remove(['pendingFocusFigureId', 'pendingFocusTimestamp']);
      focusAndAnalyzeFigure(String(sess.pendingFocusFigureId));
    } else if (isFresh && sess?.pendingAskText) {
      const askTxt = String(sess.pendingAskText);
      await chrome.storage.session.remove(['pendingAskText', 'pendingTargetTab', 'pendingFocusTimestamp']);
      handleAskMentorPrompt(askTxt);
    } else if (isFresh && sess?.pendingTargetTab) {
      const targetTab = String(sess.pendingTargetTab) as typeof activeTabName;
      await chrome.storage.session.remove(['pendingTargetTab', 'pendingFocusTimestamp']);
      switchTab(targetTab);
    }
  } catch {
    // Ignore if session storage unavailable
  }
}

function renderAllViews() {
  if (!currentPaper || !currentCache) return;

  const coreCount = currentPaper.paragraphs.filter((p) => p.sectionCategory !== 'methods').length;
  const attCount = currentPaper.attachments.length;
  $('meta-journal').textContent = currentPaper.journal || currentPaper.publisher;
  $('meta-stats').textContent = `${coreCount} 核心段 · ${currentPaper.figures.length} 图${attCount > 0 ? ` · ${attCount} 附件` : ''}`;
  $('meta-title').textContent = currentPaper.title || '未命名学术页面';

  updateTabBadges();
  renderOverviewPane();
  renderParagraphsPane();
  renderFiguresPane();
  renderVoicePane();
  renderAnnotationsPane();
  renderAttachmentsPane();
  renderPptPane();
  renderExportAndLabPane();
}

/* ==================== TAB 1: GLOBAL SKELETON ==================== */
function renderOverviewPane() {
  const out = $('overview-output');
  const btn = $('btn-run-overview');
  if (currentCache?.overviewMarkdown) {
    out.classList.remove('empty-hint');
    out.innerHTML = renderMarkdownToHtml(currentCache.overviewMarkdown);
    btn.textContent = '🔄 重新生成全局骨架导读';
  } else {
    out.classList.add('empty-hint');
    out.textContent =
      '点击上方「✨ 一键生成导师全局导读」，30 秒理清研究痛点、实验路线图与每张 Figure 支撑的核心结论。';
    btn.textContent = '✨ 一键生成导师全局导读';
  }
}

async function runOverviewAnalysis() {
  if (!currentPaper || !currentCache) return;
  if (!ensureApiKeyOrOpenSettings()) return;
  if (isGenerating) return;

  const out = $('overview-output');
  out.classList.remove('empty-hint');
  out.innerHTML = '<p class="md-p">🧠 导师正在通读全文与图表目录，拆解科研逻辑骨架...</p>';

  activeAbortController = new AbortController();
  setGeneratingState(true, '正在流式生成全局骨架导读...');

  try {
    const fullMd = await streamLlmCompletion({
      settings: currentSettings,
      messages: buildOverviewMessages(currentPaper),
      signal: activeAbortController.signal,
      onToken: (_delta, acc) => {
        out.innerHTML = renderMarkdownToHtml(acc);
      },
    });

    currentCache.overviewMarkdown = fullMd;
    await savePaperCache(currentCache);
    renderOverviewPane();
    showBanner('✅ 全局骨架导读生成完毕（已自动保存在本地缓存）。');
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      showBanner('⏹ 已停止生成。');
    } else {
      showBanner((err as Error).message || String(err), { error: true });
    }
  } finally {
    setGeneratingState(false);
  }
}

/* ==================== TAB 2: PARAGRAPH-BY-PARAGRAPH ==================== */
function getFilteredParagraphs(): PaperParagraph[] {
  if (!currentPaper) return [];
  if (selectedSectionFilter === 'all') return currentPaper.paragraphs;
  if (selectedSectionFilter === 'core') {
    const core = currentPaper.paragraphs.filter((p) => p.sectionCategory !== 'methods');
    return core.length > 0 ? core : currentPaper.paragraphs;
  }
  return currentPaper.paragraphs.filter((p) => p.sectionCategory === selectedSectionFilter);
}

function renderParagraphsPane() {
  if (!currentPaper || !currentCache) return;

  const filtersEl = $('section-filters');
  const counts: Record<string, number> = {
    core: currentPaper.paragraphs.filter((p) => p.sectionCategory !== 'methods').length,
    abstract: currentPaper.paragraphs.filter((p) => p.sectionCategory === 'abstract').length,
    intro: currentPaper.paragraphs.filter((p) => p.sectionCategory === 'intro').length,
    results: currentPaper.paragraphs.filter((p) => p.sectionCategory === 'results').length,
    discussion: currentPaper.paragraphs.filter((p) => p.sectionCategory === 'discussion').length,
    methods: currentPaper.paragraphs.filter((p) => p.sectionCategory === 'methods').length,
    all: currentPaper.paragraphs.length,
  };

  const filterDefs: Array<{ key: string; label: string }> = [
    { key: 'core', label: `核心正文 (${counts.core})` },
    { key: 'abstract', label: `Abstract (${counts.abstract})` },
    { key: 'intro', label: `Intro (${counts.intro})` },
    { key: 'results', label: `Results (${counts.results})` },
    { key: 'discussion', label: `Discussion (${counts.discussion})` },
    { key: 'methods', label: `Methods (${counts.methods})` },
  ].filter((f) => f.key === 'core' || counts[f.key] > 0);

  filtersEl.innerHTML = filterDefs
    .map(
      (f) =>
        `<button type="button" class="chip ${selectedSectionFilter === f.key ? 'active' : ''}" data-sec="${f.key}">${f.label}</button>`
    )
    .join('');

  filtersEl.querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedSectionFilter = btn.getAttribute('data-sec') || 'core';
      renderParagraphsPane();
    });
  });

  const listEl = $('paragraphs-list');
  const filtered = getFilteredParagraphs();
  if (filtered.length === 0) {
    listEl.innerHTML = '<div class="empty-hint">该分类下暂无正文段落</div>';
    return;
  }

  listEl.innerHTML = filtered
    .map((p) => {
      const analysis = currentCache!.paragraphs[p.id];
      const figChips = p.referencedFigures
        .map(
          (fl) =>
            `<span class="fig-ref-chip" data-fig-label="${escapeHtml(fl)}" title="点击跳转到该图精讲">🖼️ ${escapeHtml(fl)}</span>`
        )
        .join('');

      const analysisHtml = analysis
        ? `
          <div class="para-analysis-box">
            <div>
              <span class="role-pill">${escapeHtml(analysis.role)}</span>
              <span class="para-takeaway">💡 ${escapeHtml(analysis.takeaway)}</span>
            </div>
            <div class="para-plain">${escapeHtml(analysis.plainExplanation)}</div>
            ${
              analysis.logicChain
                ? `<div class="para-logic">🔗 <strong>逻辑推进链：</strong>${escapeHtml(analysis.logicChain)}</div>`
                : ''
            }
            ${
              analysis.keyTerms?.length
                ? `<div class="para-terms">${analysis.keyTerms
                    .map(
                      (t) =>
                        `<span class="term-tag"><strong>${escapeHtml(t.term)}</strong>：${escapeHtml(t.meaning)}</span>`
                    )
                    .join('')}</div>`
                : ''
            }
          </div>
        `
        : '';

      return `
        <div class="para-card ${analysis ? 'analyzed' : ''}" id="card-${p.id}">
          <div class="para-card-head">
            <span class="para-idx">P${p.index}</span>
            <span class="para-sec">${escapeHtml(p.sectionTitle)}${p.subHeading ? ' · ' + escapeHtml(p.subHeading.slice(0, 32)) : ''}</span>
            ${figChips}
            <div class="para-head-actions">
              <button type="button" class="mini-btn" data-locate-pid="${p.id}" title="在左侧网页滚动高亮定位该段">📍 定位</button>
              <button type="button" class="mini-btn primary" data-analyze-pid="${p.id}">${analysis ? '🔄 重拆' : '✨ 拆解此段'}</button>
            </div>
          </div>
          <div class="para-en-preview" title="点击展开/收起完整英文原文">${escapeHtml(p.text)}</div>
          ${analysisHtml}
        </div>
      `;
    })
    .join('');

  // Bind events
  listEl.querySelectorAll('.para-en-preview').forEach((el) => {
    el.addEventListener('click', () => el.classList.toggle('expanded'));
  });

  listEl.querySelectorAll('[data-locate-pid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.getAttribute('data-locate-pid');
      if (pid) sendMessageToActiveTab({ type: 'SCROLL_TO_PARAGRAPH', paragraphId: pid });
    });
  });

  listEl.querySelectorAll('[data-analyze-pid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.getAttribute('data-analyze-pid');
      const target = currentPaper?.paragraphs.find((p) => p.id === pid);
      if (target) analyzeParagraphBatches([target]);
    });
  });

  listEl.querySelectorAll('[data-fig-label]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const label = chip.getAttribute('data-fig-label');
      const fig = currentPaper?.figures.find((f) => f.label === label);
      if (fig) {
        selectedFigureId = fig.id;
        switchTab('figures');
        renderFiguresPane();
      }
    });
  });
}

async function analyzeParagraphBatches(targets: PaperParagraph[]) {
  if (!currentPaper || !currentCache) return;
  if (!ensureApiKeyOrOpenSettings()) return;
  if (isGenerating || targets.length === 0) return;

  activeAbortController = new AbortController();
  const batchSize = 3;
  let completed = 0;

  setGeneratingState(true, `正在由导师逐段拆解 (0/${targets.length})...`);

  try {
    for (let i = 0; i < targets.length; i += batchSize) {
      if (activeAbortController.signal.aborted) break;
      const batch = targets.slice(i, i + batchSize);
      showBanner(
        `正在拆解段落 P${batch[0].index}${batch.length > 1 ? `~P${batch[batch.length - 1].index}` : ''} (${completed}/${targets.length})...`,
        { streaming: true }
      );

      const raw = await streamLlmCompletion({
        settings: currentSettings,
        messages: buildParagraphBatchMessages(currentPaper, batch),
        jsonMode: true,
        signal: activeAbortController.signal,
      });

      const parsedItems = parseParagraphBatchResponse(raw, batch);
      for (const item of parsedItems) {
        if (item.paragraphId) {
          currentCache.paragraphs[item.paragraphId] = item;
        }
      }
      await savePaperCache(currentCache);
      completed += batch.length;
      renderParagraphsPane();

      if (($('chk-inline-webpage') as HTMLInputElement).checked) {
        await sendMessageToActiveTab({
          type: 'INJECT_INLINE_ANNOTATIONS',
          analyses: parsedItems,
        });
      }
    }

    showBanner(`✅ 已完成 ${completed} 个段落的导师带读拆解！`);
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      showBanner(`⏹ 已暂停批量拆解（已完成 ${completed} 段，进度已自动保存）。`);
    } else {
      showBanner((err as Error).message || String(err), { error: true });
    }
  } finally {
    setGeneratingState(false);
  }
}

async function syncInlineWebpageAnnotations() {
  if (!currentCache) return;
  const checked = ($('chk-inline-webpage') as HTMLInputElement).checked;
  if (checked) {
    const allAnalyses = Object.values(currentCache.paragraphs);
    if (allAnalyses.length === 0) {
      showBanner('当前还没有已拆解的段落，请先点击「✨ 拆解此段」或「🚀 批量拆解当前章节」。');
      return;
    }
    await sendMessageToActiveTab({
      type: 'INJECT_INLINE_ANNOTATIONS',
      analyses: allAnalyses,
    });
    showBanner(`📌 已将 ${allAnalyses.length} 段中文导师批注嵌入左侧英文网页！`);
  } else {
    await sendMessageToActiveTab({ type: 'CLEAR_INLINE_ANNOTATIONS' });
    hideBanner();
  }
}

/* ==================== TAB 3: HIGH-RES FIGURES & PANEL BREAKDOWN ==================== */
function renderFiguresPane() {
  if (!currentPaper || !currentCache) return;
  const pillsEl = $('figure-pills');
  const container = $('figure-detail-container');

  if (currentPaper.figures.length === 0) {
    pillsEl.innerHTML = '';
    container.innerHTML =
      '<div class="empty-hint">当前网页未提取到 Figure 图表（若页面图片为懒加载，可向下滚动浏览一遍网页后再点右上角「🔄 抓取」）。</div>';
    return;
  }

  if (!selectedFigureId || !currentPaper.figures.some((f) => f.id === selectedFigureId)) {
    selectedFigureId = currentPaper.figures[0].id;
  }

  pillsEl.innerHTML = currentPaper.figures
    .map((f) => {
      const done = Boolean(currentCache!.figures[f.id]);
      const active = f.id === selectedFigureId;
      return `<button type="button" class="chip ${active ? 'active' : ''} ${done ? 'done' : ''}" data-fid="${escapeHtml(f.id)}">${escapeHtml(f.label)}</button>`;
    })
    .join('');

  pillsEl.querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedFigureId = btn.getAttribute('data-fid');
      currentZoomPercent = 100;
      renderFiguresPane();
    });
  });

  const fig = currentPaper.figures.find((f) => f.id === selectedFigureId)!;
  const existingMd = currentCache.figures[fig.id];

  container.innerHTML = `
    <div class="fig-viewer-card">
      <div class="fig-viewer-header">
        <div class="fig-title-text">${escapeHtml(fig.title)}</div>
        <div class="fig-viewer-tools">
          <button type="button" class="mini-btn primary" id="btn-open-page-lightbox" title="在左侧宽屏网页弹出可无级滚轮缩放的高清原图，左右同屏对照读">🔍 左侧网页大屏高清缩放看图</button>
          <button type="button" class="mini-btn" id="btn-zoom-cycle">🔎 面板缩放: ${currentZoomPercent}%</button>
          <button type="button" class="mini-btn" id="btn-scroll-to-fig">📍 定位网页</button>
          <span class="badge badge-teal">已关联正文 ${fig.referencingParagraphIds.length} 段</span>
        </div>
      </div>

      <div class="fig-canvas-wrap">
        <img
          id="panel-hd-img"
          class="fig-hd-img"
          src="${escapeHtml(fig.highResUrl)}"
          alt="${escapeHtml(fig.title)}"
          style="width: ${currentZoomPercent}%"
          title="点击在左侧网页大屏打开可滚轮缩放的高清大图"
        />
      </div>

      <details class="fig-caption-details">
        <summary>📄 查看完整英文原图注 (${fig.caption.length} 字符，含所有子图说明)</summary>
        <div class="fig-caption-body">${escapeHtml(fig.caption)}</div>
      </details>
    </div>

    <div class="action-card">
      <div class="btn-row">
        <button type="button" id="btn-explain-current-fig" class="primary-btn">
          ${existingMd ? `🔄 重新精讲 ${escapeHtml(fig.label)}` : `🔬 AI 逐子图深度精讲 ${escapeHtml(fig.label)} (Panel a/b/c...)`}
        </button>
      </div>
    </div>

    <div id="figure-explain-output" class="markdown-card ${existingMd ? '' : 'empty-hint'}">
      ${
        existingMd
          ? renderMarkdownToHtml(existingMd)
          : `点击上方按钮，AI 导师将自动结合【完整图注】与【正文 ${fig.referencingParagraphIds.length} 个实验结果段落】${
              currentSettings.enableVision ? '及【高清原图像素】' : ''
            }，为你逐个子图 (a/b/c...) 拆解实验分组、坐标含义与最终结论。`
      }
    </div>
  `;

  const imgEl = $('panel-hd-img') as HTMLImageElement;
  imgEl.onerror = () => {
    if (fig.thumbUrl && imgEl.src !== fig.thumbUrl) {
      imgEl.src = fig.thumbUrl;
    }
  };

  const triggerLightbox = () => {
    sendMessageToActiveTab({
      type: 'OPEN_HD_LIGHTBOX',
      highResUrl: fig.highResUrl,
      thumbUrl: fig.thumbUrl,
      title: fig.title,
      caption: fig.caption,
    });
  };

  imgEl.addEventListener('click', triggerLightbox);
  $('btn-open-page-lightbox').addEventListener('click', triggerLightbox);

  $('btn-zoom-cycle').addEventListener('click', () => {
    currentZoomPercent =
      currentZoomPercent === 100 ? 160 : currentZoomPercent === 160 ? 240 : 100;
    imgEl.style.width = `${currentZoomPercent}%`;
    $('btn-zoom-cycle').textContent = `🔎 面板缩放: ${currentZoomPercent}%`;
  });

  $('btn-scroll-to-fig').addEventListener('click', () => {
    sendMessageToActiveTab({ type: 'SCROLL_TO_FIGURE', figureId: fig.id });
  });

  $('btn-explain-current-fig').addEventListener('click', () => {
    analyzeSingleFigure(fig.id);
  });
}

async function analyzeSingleFigure(figureId: string, batchMode = false): Promise<void> {
  if (!currentPaper || !currentCache) return;
  if (!ensureApiKeyOrOpenSettings()) return;
  if (isGenerating && !batchMode) return;

  const fig = currentPaper.figures.find((f) => f.id === figureId);
  if (!fig) return;

  const outEl = document.getElementById('figure-explain-output');
  if (outEl && selectedFigureId === fig.id) {
    outEl.classList.remove('empty-hint');
    outEl.innerHTML = `<p class="md-p">🔬 正在整合 ${escapeHtml(fig.label)} 的完整图注与正文 ${fig.referencingParagraphIds.length} 个实验讨论段，进行逐子图拆解...</p>`;
  }

  if (!batchMode) {
    activeAbortController = new AbortController();
    setGeneratingState(true, `正在深度精讲 ${fig.label}...`);
  }

  try {
    let imageDataUrl: string | null = null;
    if (currentSettings.enableVision) {
      imageDataUrl =
        (await fetchImageAsDataUrl(fig.highResUrl)) ||
        (await fetchImageAsDataUrl(fig.thumbUrl));
    }

    const md = await streamLlmCompletion({
      settings: currentSettings,
      useVisionEndpoint: Boolean(imageDataUrl && currentSettings.enableVision),
      messages: buildFigureExplainMessages(currentPaper, fig, imageDataUrl),
      signal: activeAbortController?.signal,
      onToken: (_delta, acc) => {
        if (selectedFigureId === fig.id) {
          const liveOut = document.getElementById('figure-explain-output');
          if (liveOut) liveOut.innerHTML = renderMarkdownToHtml(acc);
        }
      },
    });

    currentCache.figures[fig.id] = md;
    await savePaperCache(currentCache);
    renderFiguresPane();
    if (!batchMode) {
      showBanner(`✅ ${fig.label} 逐子图精讲完成！`);
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      if (!batchMode) showBanner('⏹ 已停止生成。');
      throw err;
    }
    if (!batchMode) {
      showBanner((err as Error).message || String(err), { error: true });
    } else {
      throw err;
    }
  } finally {
    if (!batchMode) {
      setGeneratingState(false);
    }
  }
}

async function analyzeAllFiguresBatch() {
  if (!currentPaper || !currentCache) return;
  if (!ensureApiKeyOrOpenSettings()) return;
  if (isGenerating || currentPaper.figures.length === 0) return;

  activeAbortController = new AbortController();
  setGeneratingState(true, `准备批量精讲全部 ${currentPaper.figures.length} 张图表...`);

  try {
    for (let i = 0; i < currentPaper.figures.length; i++) {
      if (activeAbortController.signal.aborted) break;
      const fig = currentPaper.figures[i];
      selectedFigureId = fig.id;
      renderFiguresPane();
      showBanner(
        `正在逐张精讲 ${fig.label} (${i + 1}/${currentPaper.figures.length})...`,
        { streaming: true }
      );
      await analyzeSingleFigure(fig.id, true);
    }
    showBanner(`✅ 全部 ${currentPaper.figures.length} 张 Figure 均已完成逐子图精讲！`);
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      showBanner('⏹ 已停止批量图表精讲（已完成的部分已保存在缓存中）。');
    } else {
      showBanner((err as Error).message || String(err), { error: true });
    }
  } finally {
    setGeneratingState(false);
  }
}

function focusAndAnalyzeFigure(figureId: string) {
  if (!currentPaper) return;
  const exists = currentPaper.figures.some((f) => f.id === figureId);
  if (!exists) return;
  selectedFigureId = figureId;
  switchTab('figures');
  renderFiguresPane();
  if (!currentCache?.figures[figureId] && currentSettings.apiKey.trim()) {
    analyzeSingleFigure(figureId);
  }
}

/* ==================== TAB: VOICE MENTOR (SPEECH + GAZE + AUTO-LOCATE) ==================== */
async function refreshMicPermissionUi() {
  const card = $('mic-auth-card');
  const state = await checkMicPermissionState();
  card.classList.toggle('hidden', state === 'granted');
}

function formatContextSummary(ctx: ReadingContext | null, paper: ExtractedPaper | null): string {
  if (!ctx || !paper) return '';
  const parts: string[] = [];
  if (ctx.selectedText) {
    parts.push(`划选了 ${ctx.selectedText.length} 字符原句`);
  }
  if (ctx.visibleParagraphIds.length > 0) {
    const pLabels = ctx.visibleParagraphIds
      .slice(0, 2)
      .map((pid) => {
        const p = paper.paragraphs.find((item) => item.id === pid);
        return p ? `P${p.index}(${p.sectionTitle})` : pid;
      })
      .join(', ');
    parts.push(`正在看 ${pLabels}`);
  }
  if (ctx.visibleFigureIds.length > 0) {
    const fLabels = ctx.visibleFigureIds
      .map((fid) => {
        const f = paper.figures.find((item) => item.id === fid);
        return f ? f.label : fid;
      })
      .join(', ');
    parts.push(`图表 ${fLabels}`);
  }
  if (ctx.activeLightboxTitle) {
    parts.push(`大图检视中`);
  }
  return parts.join(' · ');
}

async function syncReadingGazeContext(): Promise<ReadingContext | null> {
  const indicator = document.getElementById('voice-gaze-indicator');
  if (!currentTabId || !currentPaper) {
    if (indicator) indicator.textContent = '👀 请先在左侧打开一篇期刊文献';
    return null;
  }

  const resp = await sendMessageToActiveTab<{ ok: boolean; context?: ReadingContext }>({
    type: 'GET_READING_CONTEXT',
  });
  if (!resp?.ok || !resp.context) {
    if (indicator) indicator.textContent = '👀 等待同步左侧阅读区域...';
    return null;
  }

  latestReadingContext = resp.context;
  const summary = formatContextSummary(latestReadingContext, currentPaper);
  if (indicator) {
    indicator.textContent = summary ? `👀 ${summary}` : '👀 已连接当前文献（滚动或划选即可自动感知）';
  }
  return latestReadingContext;
}

async function triggerLocateTargets(
  paragraphIds: string[],
  figureIds: string[],
  openFigureId?: string,
  label = '导师正在讲解此处'
) {
  await sendMessageToActiveTab({
    type: 'LOCATE_TARGETS',
    paragraphIds,
    figureIds,
    openFigureId,
    label,
  });
}

function renderVoicePane() {
  const listEl = document.getElementById('voice-chat-list');
  if (!listEl) return;

  const history = currentCache?.voiceHistory || [];
  if (history.length === 0) {
    listEl.innerHTML = `
      <div class="empty-hint" style="padding: 18px 12px;">
        <strong>🎙️ 像和博导面对面一样聊论文</strong><br/><br/>
        1. 左边滚动到任意段落或划选一句看不懂的英文，点击下方 <b>「🎙️ 点击开口问导师」</b>（或直接打字）。<br/>
        2. 导师会在回答第 1 秒<b>自动帮你在左侧网页滚屏高亮定位证据</b>，并用自然语音开口给你讲透！
      </div>
    `;
    return;
  }

  listEl.innerHTML = history
    .map((turn) => {
      if (turn.role === 'user') {
        const ctxBadge = turn.contextSummary
          ? `<span class="badge badge-teal">👀 ${escapeHtml(turn.contextSummary)}</span>`
          : '';
        const modeIcon = turn.viaVoice ? '🎙️ 语音提问' : '⌨️ 文字提问';
        return `
          <div class="chat-bubble user">
            <div class="voice-turn-meta">
              <span>${modeIcon}</span>
              ${ctxBadge}
            </div>
            <div>${escapeHtml(turn.content)}</div>
          </div>
        `;
      }

      const pChips = (turn.locatedParagraphIds || [])
        .map((pid) => {
          const p = currentPaper?.paragraphs.find((item) => item.id === pid);
          const lbl = p ? `📍 P${p.index} (${p.sectionTitle})` : `📍 ${pid}`;
          return `<button type="button" class="locate-chip" data-vloc-pid="${escapeHtml(pid)}" title="点击立即在左侧网页定位高亮">${escapeHtml(lbl)}</button>`;
        })
        .join('');

      const fChips = (turn.locatedFigureIds || [])
        .map((fid) => {
          const f = currentPaper?.figures.find((item) => item.id === fid);
          const lbl = f ? `🖼️ ${f.label}` : `🖼️ ${fid}`;
          return `<button type="button" class="locate-chip fig" data-vloc-fid="${escapeHtml(fid)}" title="点击定位并高亮该图">${escapeHtml(lbl)}</button>`;
        })
        .join('');

      const openFigChip =
        turn.openFigureId && turn.openFigureId !== 'none'
          ? `<button type="button" class="locate-chip fig" data-vloc-openfig="${escapeHtml(turn.openFigureId)}">🔍 弹开高清图</button>`
          : '';

      const locateBar =
        pChips || fChips || openFigChip
          ? `<div class="voice-locate-bar"><span style="font-size:11px;color:#64748b;font-weight:600;">🎯 证据定位：</span>${pChips}${fChips}${openFigChip}</div>`
          : '';

      return `
        <div class="chat-bubble assistant">
          ${locateBar}
          <div>${renderMarkdownToHtml(turn.content)}</div>
          <div class="voice-bubble-footer">
            <button type="button" class="mini-btn" data-vspeak-id="${escapeHtml(turn.id)}">🔊 朗读此段</button>
            <button type="button" class="mini-btn" data-vmute="1">⏹ 停止</button>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-vloc-pid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.getAttribute('data-vloc-pid');
      if (pid) triggerLocateTargets([pid], [], undefined, '导师定位段落');
    });
  });

  listEl.querySelectorAll('[data-vloc-fid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fid = btn.getAttribute('data-vloc-fid');
      if (fid) triggerLocateTargets([], [fid], undefined, '导师定位图表');
    });
  });

  listEl.querySelectorAll('[data-vloc-openfig]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fid = btn.getAttribute('data-vloc-openfig');
      if (fid) triggerLocateTargets([], [fid], fid, '导师高清图表检视');
    });
  });

  listEl.querySelectorAll('[data-vspeak-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-vspeak-id');
      const turn = currentCache?.voiceHistory?.find((t) => t.id === id);
      if (turn) ttsSpeaker?.speakFull(turn.content);
    });
  });

  listEl.querySelectorAll('[data-vmute]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ttsSpeaker?.stop();
    });
  });

  listEl.scrollTop = listEl.scrollHeight;
}

async function handleVoiceQuestionSubmit(rawQuestion: string, viaVoice: boolean) {
  if (!currentPaper || !currentCache) {
    showBanner('请先在左侧打开一篇学术论文网页后再提问。', { error: true });
    return;
  }
  if (!ensureApiKeyOrOpenSettings()) return;
  if (isGenerating) return;

  const question = rawQuestion.trim();
  if (!question) return;

  // Barge-in: stop active mic listening and previous TTS audio immediately
  voiceRecognizer?.stop();
  ttsSpeaker?.stop();
  ttsSpeaker?.resetStreamCursor();

  const inputEl = $('voice-input') as HTMLTextAreaElement;
  inputEl.value = '';

  const useGaze = ($('chk-voice-gaze') as HTMLInputElement).checked;
  const autoLocate = ($('chk-voice-locate') as HTMLInputElement).checked;
  const useTts = ($('chk-voice-tts') as HTMLInputElement).checked;

  const gazeCtx = useGaze ? await syncReadingGazeContext() : null;
  const contextSummary = formatContextSummary(gazeCtx, currentPaper);
  const matchedParas = retrieveRelevantParagraphsForQuestion(currentPaper, question, gazeCtx, 8);

  currentCache.voiceHistory = currentCache.voiceHistory || [];
  const prevHistory = [...currentCache.voiceHistory];

  const userTurn: VoiceChatTurn = {
    id: `vu-${Date.now()}`,
    role: 'user',
    content: question,
    timestamp: Date.now(),
    viaVoice,
    contextSummary: contextSummary || undefined,
  };

  const assistantTurn: VoiceChatTurn = {
    id: `va-${Date.now() + 1}`,
    role: 'assistant',
    content: '🎯 正在定位原文证据并思考解答...',
    timestamp: Date.now(),
    locatedParagraphIds: [],
    locatedFigureIds: [],
  };

  currentCache.voiceHistory.push(userTurn, assistantTurn);
  renderVoicePane();

  activeAbortController = new AbortController();
  setGeneratingState(true, '🎙️ 导师正在检索全文并定位讲解...');

  let hasTriggeredLocate = false;

  try {
    const supplementalDigest = buildSupplementalContextDigest(currentPaper, currentCache, question);
    const rawReply = await streamLlmCompletion({
      settings: currentSettings,
      messages: buildVoiceMentorMessages(
        currentPaper,
        question,
        prevHistory,
        gazeCtx,
        matchedParas,
        supplementalDigest
      ),
      signal: activeAbortController.signal,
      onToken: (_delta, acc) => {
        const parsed = parseLocateHeader(acc, currentPaper!);
        if (!parsed.headerReady) return;

        assistantTurn.locatedParagraphIds = parsed.paragraphIds;
        assistantTurn.locatedFigureIds = parsed.figureIds;
        assistantTurn.openFigureId = parsed.openFigureId;
        assistantTurn.content = parsed.displayMarkdown || '正在组织回答...';

        if (!hasTriggeredLocate && (parsed.paragraphIds.length > 0 || parsed.figureIds.length > 0)) {
          hasTriggeredLocate = true;
          if (autoLocate) {
            triggerLocateTargets(
              parsed.paragraphIds,
              parsed.figureIds,
              parsed.openFigureId,
              '导师正在讲解此处'
            );
          }
        }

        renderVoicePane();
        if (useTts && parsed.displayMarkdown) {
          ttsSpeaker?.feedStream(parsed.displayMarkdown, false);
        }
      },
    });

    const finalParsed = parseLocateHeader(rawReply, currentPaper);
    assistantTurn.locatedParagraphIds = finalParsed.paragraphIds;
    assistantTurn.locatedFigureIds = finalParsed.figureIds;
    assistantTurn.openFigureId = finalParsed.openFigureId;
    assistantTurn.content = finalParsed.displayMarkdown || rawReply;

    if (
      !hasTriggeredLocate &&
      autoLocate &&
      (finalParsed.paragraphIds.length > 0 || finalParsed.figureIds.length > 0)
    ) {
      triggerLocateTargets(
        finalParsed.paragraphIds,
        finalParsed.figureIds,
        finalParsed.openFigureId,
        '导师正在讲解此处'
      );
    }

    if (useTts) {
      ttsSpeaker?.feedStream(assistantTurn.content, true);
    }

    await savePaperCache(currentCache);
    renderVoicePane();
    hideBanner();
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      ttsSpeaker?.stop();
      await savePaperCache(currentCache);
      showBanner('⏹ 已停止语音回答。');
    } else {
      currentCache.voiceHistory.pop();
      renderVoicePane();
      showBanner((err as Error).message || String(err), { error: true });
    }
  } finally {
    setGeneratingState(false);
  }
}

function initVoiceMentorControls() {
  const micBtn = $('btn-voice-mic') as HTMLButtonElement;
  const inputEl = $('voice-input') as HTMLTextAreaElement;
  const langSel = $('sel-stt-lang') as HTMLSelectElement;
  const autoSendChk = $('chk-voice-autosend') as HTMLInputElement;
  const ttsChk = $('chk-voice-tts') as HTMLInputElement;
  const rateSel = $('sel-tts-rate') as HTMLSelectElement;
  const muteBtn = $('btn-voice-mute-now') as HTMLButtonElement;

  ttsSpeaker = new StreamingTtsSpeaker({
    enabled: ttsChk.checked,
    rate: Number(rateSel.value) || 1.15,
    onSpeakingChange: (speaking) => {
      muteBtn.classList.toggle('hidden', !speaking);
      document.getElementById('btn-ppt-tts-stop')?.classList.toggle('hidden', !speaking);
    },
  });

  voiceRecognizer = new VoiceRecognizer({
    lang: (langSel.value as 'zh-CN' | 'en-US') || 'zh-CN',
    autoSubmitOnSilence: autoSendChk.checked,
    onTranscript: (combined) => {
      inputEl.value = combined;
      inputEl.scrollTop = inputEl.scrollHeight;
    },
    onAutoSubmit: (finalText) => {
      handleVoiceQuestionSubmit(finalText, true);
    },
    onStateChange: (listening) => {
      micBtn.classList.toggle('listening', listening);
      micBtn.textContent = listening ? '🔴 正在倾听... 再点一下立即发送' : '🎙️ 点击开口问导师';
    },
    onPermissionNeeded: () => {
      $('mic-auth-card').classList.remove('hidden');
      openMicPermissionPopup();
    },
    onError: (msg) => {
      showBanner(msg, { error: true });
    },
  });

  $('btn-grant-mic-popup').addEventListener('click', () => {
    openMicPermissionPopup();
  });

  $('btn-sync-gaze').addEventListener('click', () => {
    syncReadingGazeContext();
  });

  langSel.addEventListener('change', () => {
    if (voiceRecognizer) {
      voiceRecognizer.lang = (langSel.value as 'zh-CN' | 'en-US') || 'zh-CN';
    }
  });

  autoSendChk.addEventListener('change', () => {
    if (voiceRecognizer) {
      voiceRecognizer.autoSubmitOnSilence = autoSendChk.checked;
    }
  });

  ttsChk.addEventListener('change', () => {
    ttsSpeaker?.setEnabled(ttsChk.checked);
  });

  rateSel.addEventListener('change', () => {
    ttsSpeaker?.setRate(Number(rateSel.value) || 1.15);
  });

  muteBtn.addEventListener('click', () => {
    ttsSpeaker?.stop();
  });

  micBtn.addEventListener('click', async () => {
    if (!voiceRecognizer) return;
    if (voiceRecognizer.isListening()) {
      const spoken = inputEl.value.trim();
      voiceRecognizer.stop();
      if (spoken) {
        handleVoiceQuestionSubmit(spoken, true);
      }
      return;
    }

    // Stop current TTS playback when user starts speaking (barge-in)
    ttsSpeaker?.stop();

    const permState = await checkMicPermissionState();
    if (permState === 'denied' || permState === 'prompt') {
      $('mic-auth-card').classList.remove('hidden');
      if (permState === 'prompt') {
        openMicPermissionPopup();
        showBanner('请在弹出的小窗中点击「开启麦克风授权」后即可说话！');
        return;
      }
    }

    voiceRecognizer.start(inputEl.value);
  });

  $('btn-voice-send').addEventListener('click', () => {
    handleVoiceQuestionSubmit(inputEl.value, false);
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleVoiceQuestionSubmit(inputEl.value, false);
    }
  });

  document.querySelectorAll('#voice-quick-prompts [data-voice-q]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = btn.getAttribute('data-voice-q');
      if (q) handleVoiceQuestionSubmit(q, false);
    });
  });

  $('btn-clear-voice').addEventListener('click', async () => {
    ttsSpeaker?.stop();
    if (currentCache) {
      currentCache.voiceHistory = [];
      await savePaperCache(currentCache);
      renderVoicePane();
    }
    await sendMessageToActiveTab({ type: 'CLEAR_SPOTLIGHT' });
  });
}

/* ==================== TAB 5: PERSISTENT HIGHLIGHTS & NOTES ==================== */
function renderAnnotationsPane() {
  const listEl = document.getElementById('annotations-list');
  if (!listEl) return;

  updateTabBadges();

  const colorInfo: Record<HighlightColor, { label: string; dot: string }> = {
    yellow: { label: '重点结论', dot: '🟡' },
    green: { label: '实验/数据', dot: '🟢' },
    blue: { label: '机制/术语', dot: '🔵' },
    pink: { label: '疑问/启发', dot: '🩷' },
  };

  const filtered =
    selectedHighlightColorFilter === 'all'
      ? currentAnnotations
      : currentAnnotations.filter((a) => a.color === selectedHighlightColorFilter);

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="empty-hint">
        暂无${selectedHighlightColorFilter === 'all' ? '' : '该颜色的'}网页划线或备注。<br/><br/>
        💡 <b>用法：</b>直接在左侧英文论文中拖选任意一句话，在弹出的浮窗上点颜色圆点或「📝 备注」即可永久保存，下次再打开这篇论文自动显示！
      </div>
    `;
    return;
  }

  listEl.innerHTML = filtered
    .slice()
    .sort((a, b) => (a.paragraphIndex || 9999) - (b.paragraphIndex || 9999) || a.startOffset - b.startOffset)
    .map((ann) => {
      const ci = colorInfo[ann.color] || colorInfo.yellow;
      const locText = ann.paragraphIndex
        ? `P${ann.paragraphIndex}${ann.sectionTitle ? ' · ' + ann.sectionTitle : ''}`
        : ann.sectionTitle || '正文位置';

      return `
        <div class="ann-card color-${ann.color}">
          <div class="ann-card-head">
            <span class="badge badge-slate">${ci.dot} ${ci.label} · ${escapeHtml(locText)}</span>
            <span style="color:#94a3b8;">${new Date(ann.updatedAt).toLocaleDateString('zh-CN')}</span>
          </div>
          <div class="ann-quote">“${escapeHtml(ann.exact)}”</div>
          <textarea class="ann-note-input" rows="2" data-ann-input="${escapeHtml(ann.id)}" placeholder="在此补充或修改你的研读备注...">${escapeHtml(ann.note)}</textarea>
          <div class="ann-actions">
            <button type="button" class="mini-btn" data-ann-locate="${escapeHtml(ann.id)}">📍 网页定位</button>
            <button type="button" class="mini-btn" data-ann-ask="${escapeHtml(ann.id)}">🎙️ 问导师</button>
            <button type="button" class="mini-btn primary" data-ann-save="${escapeHtml(ann.id)}">💾 保存备注</button>
            <button type="button" class="mini-btn" style="color:#dc2626;margin-left:auto;" data-ann-del="${escapeHtml(ann.id)}">🗑️</button>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-ann-locate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-ann-locate');
      if (id) sendMessageToActiveTab({ type: 'SCROLL_TO_HIGHLIGHT', highlightId: id });
    });
  });

  listEl.querySelectorAll('[data-ann-save]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!currentPaper) return;
      const id = btn.getAttribute('data-ann-save');
      const target = currentAnnotations.find((a) => a.id === id);
      const textarea = listEl.querySelector(
        `[data-ann-input="${CSS.escape(id || '')}"]`
      ) as HTMLTextAreaElement | null;
      if (!target || !textarea) return;
      const updated: PaperHighlightNote = {
        ...target,
        note: textarea.value.trim(),
        updatedAt: Date.now(),
      };
      currentAnnotations = await upsertPaperAnnotation(currentPaper.cacheKey, updated);
      renderAnnotationsPane();
      showBanner('💾 备注已保存，并已同步到左侧论文气泡！');
    });
  });

  listEl.querySelectorAll('[data-ann-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!currentPaper) return;
      const id = btn.getAttribute('data-ann-del');
      if (!id) return;
      currentAnnotations = await deletePaperAnnotation(currentPaper.cacheKey, id);
      renderAnnotationsPane();
      showBanner('🗑️ 已删除该条划线与备注。');
    });
  });

  listEl.querySelectorAll('[data-ann-ask]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-ann-ask');
      const target = currentAnnotations.find((a) => a.id === id);
      if (!target) return;
      const textarea = listEl.querySelector(
        `[data-ann-input="${CSS.escape(id || '')}"]`
      ) as HTMLTextAreaElement | null;
      const noteText = textarea?.value.trim() || target.note;
      const prompt = noteText
        ? `请结合全文帮我理解我划线的这句话：“${target.exact}”（我的备注/疑问：${noteText}）`
        : `请结合全文帮我讲解我划线的这句话：“${target.exact}”`;
      handleAskMentorPrompt(prompt);
    });
  });
}

/* ==================== TAB 6: PEER REVIEW, SUPPLEMENTARY & SOURCE DATA ==================== */
function renderSpreadsheetPreviewHtml(attId: string, parsed: ParsedAttachmentRecord): string {
  const sheets = parsed.sheets || [];
  if (sheets.length === 0) {
    return `<pre class="att-raw-pre">${escapeHtml(parsed.extractedText)}</pre>`;
  }

  const activeIdx = Math.min(selectedSheetByAttachment.get(attId) ?? 0, sheets.length - 1);
  const activeSheet = sheets[activeIdx];

  const tabsHtml = sheets
    .map(
      (s, idx) =>
        `<button type="button" class="chip ${idx === activeIdx ? 'active' : ''}" data-att-sheet="${escapeHtml(attId)}" data-sheet-idx="${idx}">${escapeHtml(s.name)} (${s.totalRows}行)</button>`
    )
    .join('');

  const rowsHtml = activeSheet.previewRows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td title="${escapeHtml(cell)}">${escapeHtml(cell)}</td>`).join('')}</tr>`
    )
    .join('');

  return `
    <div class="chip-row" style="margin-bottom:6px;">${tabsHtml}</div>
    <div style="font-size:11px;color:#64748b;">当前 Sheet「${escapeHtml(activeSheet.name)}」共 ${activeSheet.totalRows} 行 × ${activeSheet.totalCols} 列（预览前 ${activeSheet.previewRows.length} 行）</div>
    <div class="sheet-table-wrap">
      <table class="sheet-table">${rowsHtml}</table>
    </div>
  `;
}

function renderAttachmentsPane() {
  const listEl = document.getElementById('attachments-list');
  const badgeEl = document.getElementById('attachments-summary-badge');
  const accCard = document.getElementById('accessions-card');
  const qaChk = document.getElementById('chk-include-att-qa') as HTMLInputElement | null;
  if (!listEl || !badgeEl || !accCard || !currentPaper || !currentCache) return;

  updateTabBadges();
  if (qaChk) {
    qaChk.checked = currentCache.includeAttachmentsInQa !== false;
  }

  const atts = currentPaper.attachments || [];
  const accs = currentPaper.accessions || [];
  const parsedMap = currentCache.parsedAttachments || {};

  const prCount = atts.filter((a) => a.category === 'peer_review').length;
  const sdCount = atts.filter((a) => a.category === 'source_data').length;
  const siCount = atts.filter((a) => a.category === 'supplementary' || a.category === 'reporting_summary').length;

  badgeEl.textContent =
    atts.length > 0
      ? `已探测 ${atts.length} 项：审稿 ${prCount} · 原始数据 ${sdCount} · 附属 ${siCount}`
      : '本页未发现可下载附件直链';

  const catMeta: Record<AttachmentCategory, { label: string; badgeClass: string }> = {
    peer_review: { label: '🔥 透明审稿意见', badgeClass: 'badge-amber' },
    source_data: { label: '📊 原始实验数据', badgeClass: 'badge-teal' },
    reporting_summary: { label: '📋 报告清单', badgeClass: 'badge-blue' },
    supplementary: { label: '📎 附属材料', badgeClass: 'badge-blue' },
    media: { label: '🎬 实验视频', badgeClass: 'badge-slate' },
    code_data_repo: { label: '💻 代码/数据仓库', badgeClass: 'badge-slate' },
  };

  if (atts.length === 0) {
    listEl.innerHTML = `
      <div class="empty-hint">
        当前论文网页暂未探测到附属 PDF / Excel / 审稿意见直链。<br/>
        （提示：部分期刊把附属文件折叠在页尾，可向下滚动网页确认，或查看下方 Data Availability 数据库索引。）
      </div>
    `;
  } else {
    listEl.innerHTML = atts
      .map((att) => {
        const cm = catMeta[att.category] || catMeta.supplementary;
        const parsed = parsedMap[att.id];
        const isExpanded = expandedAttachmentIds.has(att.id);

        const parsedStats = parsed
          ? parsed.pageCount
            ? `已提取 ${parsed.pageCount} 页`
            : parsed.sheets
              ? `已解析 ${parsed.sheets.length} 个 Sheet`
              : '已提取文本'
          : '';

        const actionBtns = att.parseSupported
          ? `
            <button type="button" class="mini-btn primary" data-att-analyze="${escapeHtml(att.id)}">
              ${parsed?.aiAnalysisMarkdown ? '🔄 重新 AI 精讲' : '✨ 提取并 AI 精讲'}
            </button>
            <button type="button" class="mini-btn" data-att-parse="${escapeHtml(att.id)}">
              ${parsed ? (isExpanded ? '🔼 收起原文/数据' : '👁️ 查看原文/数据表') : '📥 仅提取预览'}
            </button>
          `
          : '';

        const previewHtml =
          parsed && isExpanded
            ? `
              <div class="att-preview-box">
                ${
                  att.fileType === 'xlsx' || att.fileType === 'csv'
                    ? renderSpreadsheetPreviewHtml(att.id, parsed)
                    : `<div style="font-size:11px;color:#64748b;margin-bottom:4px;">共 ${parsed.pageCount || '?'} 页${parsed.truncated ? '（已节选前段内容）' : ''}</div><pre class="att-raw-pre">${escapeHtml(parsed.extractedText.slice(0, 18000))}</pre>`
                }
              </div>
            `
            : '';

        const aiHtml = parsed?.aiAnalysisMarkdown
          ? `<div class="markdown-card mt-10" id="att-ai-out-${escapeHtml(att.id)}">${renderMarkdownToHtml(parsed.aiAnalysisMarkdown)}</div>`
          : `<div class="markdown-card mt-10 hidden" id="att-ai-out-${escapeHtml(att.id)}"></div>`;

        return `
          <div class="att-card cat-${att.category}">
            <div class="att-head">
              <span class="badge ${cm.badgeClass}">${cm.label}</span>
              <span class="badge badge-slate">${att.fileType.toUpperCase()}</span>
              ${parsedStats ? `<span class="badge badge-teal">✓ ${escapeHtml(parsedStats)}</span>` : ''}
            </div>
            <div class="att-title">${escapeHtml(att.title)}</div>
            <div class="att-actions">
              ${actionBtns}
              <a class="mini-btn" href="${escapeHtml(att.url)}" target="_blank" rel="noopener">↗ 打开原文件</a>
            </div>
            ${previewHtml}
            ${aiHtml}
          </div>
        `;
      })
      .join('');
  }

  // Bind attachment buttons
  listEl.querySelectorAll('[data-att-analyze]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-att-analyze');
      if (id) parseAndAnalyzeAttachment(id, true);
    });
  });

  listEl.querySelectorAll('[data-att-parse]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-att-parse');
      if (!id) return;
      const existing = currentCache?.parsedAttachments?.[id];
      if (existing) {
        if (expandedAttachmentIds.has(id)) expandedAttachmentIds.delete(id);
        else expandedAttachmentIds.add(id);
        renderAttachmentsPane();
      } else {
        await parseAndAnalyzeAttachment(id, false);
      }
    });
  });

  listEl.querySelectorAll('[data-att-sheet]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const attId = btn.getAttribute('data-att-sheet');
      const idx = Number(btn.getAttribute('data-sheet-idx') || 0);
      if (attId) {
        selectedSheetByAttachment.set(attId, idx);
        renderAttachmentsPane();
      }
    });
  });

  // Render Database Accessions & Availability Statements
  const hasExtras =
    accs.length > 0 ||
    Boolean(currentPaper.dataAvailabilityText) ||
    Boolean(currentPaper.codeAvailabilityText) ||
    Boolean(currentPaper.peerReviewHtmlText);

  if (!hasExtras) {
    accCard.classList.add('hidden');
  } else {
    accCard.classList.remove('hidden');
    const accChips =
      accs.length > 0
        ? `<div class="chip-row" style="margin:6px 0 8px 0;">${accs
            .map(
              (a) =>
                `<a class="accession-chip" href="${escapeHtml(a.url)}" target="_blank" rel="noopener">🧬 ${escapeHtml(a.database)}: ${escapeHtml(a.accession)} ↗</a>`
            )
            .join('')}</div>`
        : '';

    const prTextHtml = currentPaper.peerReviewHtmlText
      ? `<p class="md-p"><strong>Peer Review 说明：</strong>${escapeHtml(currentPaper.peerReviewHtmlText)}</p>`
      : '';
    const daTextHtml = currentPaper.dataAvailabilityText
      ? `<p class="md-p"><strong>Data Availability：</strong>${escapeHtml(currentPaper.dataAvailabilityText)}</p>`
      : '';
    const caTextHtml = currentPaper.codeAvailabilityText
      ? `<p class="md-p"><strong>Code Availability：</strong>${escapeHtml(currentPaper.codeAvailabilityText)}</p>`
      : '';

    accCard.innerHTML = `
      <div class="section-subtitle">🧬 公共数据库编号 & 数据/代码声明</div>
      ${accChips}
      <details class="fig-caption-details" style="padding:4px 0;background:transparent;">
        <summary>查看原文 Data / Code / Peer Review 声明</summary>
        <div class="fig-caption-body">${prTextHtml}${daTextHtml}${caTextHtml}</div>
      </details>
    `;
  }
}

async function parseAndAnalyzeAttachment(attId: string, withAi: boolean) {
  if (!currentPaper || !currentCache) return;
  const att = currentPaper.attachments.find((a) => a.id === attId);
  if (!att) return;

  if (withAi && !ensureApiKeyOrOpenSettings()) return;
  if (isGenerating) return;

  activeAbortController = new AbortController();
  setGeneratingState(true, `正在本地下载并解析「${att.title}」...`);

  try {
    currentCache.parsedAttachments = currentCache.parsedAttachments || {};
    let parsed = currentCache.parsedAttachments[att.id];

    if (!parsed) {
      parsed = await downloadAndParseAttachment(
        att,
        currentTabId,
        activeAbortController.signal
      );
      currentCache.parsedAttachments[att.id] = parsed;
      await savePaperCache(currentCache);
      expandedAttachmentIds.add(att.id);
      renderAttachmentsPane();
    }

    if (!withAi) {
      showBanner(`✅ 已完成「${att.title}」本地解析（未消耗 API Token）。`);
      return;
    }

    if (!parsed.extractedText || parsed.extractedText.trim().length < 25) {
      showBanner('⚠️ 该 PDF 似乎是纯图片扫描件（未提取到文字层），建议点击「↗ 打开原文件」直接浏览。', {
        error: true,
      });
      return;
    }

    const aiOutEl = document.getElementById(`att-ai-out-${att.id}`);
    if (aiOutEl) {
      aiOutEl.classList.remove('hidden');
      aiOutEl.innerHTML = `<p class="md-p">🧠 导师正在精讲「${escapeHtml(att.title)}」...</p>`;
    }

    showBanner(`正在由 AI 导师精讲「${att.title}」...`, { streaming: true });

    const md = await streamLlmCompletion({
      settings: currentSettings,
      messages: buildAttachmentAnalysisMessages(currentPaper, att, parsed),
      signal: activeAbortController.signal,
      onToken: (_delta, acc) => {
        const liveEl = document.getElementById(`att-ai-out-${att.id}`);
        if (liveEl) {
          liveEl.classList.remove('hidden');
          liveEl.innerHTML = renderMarkdownToHtml(acc);
        }
      },
    });

    parsed.aiAnalysisMarkdown = md;
    currentCache.parsedAttachments[att.id] = parsed;
    await savePaperCache(currentCache);
    renderAttachmentsPane();
    showBanner(`✅ 「${att.title}」深度精讲完毕！现在也可以直接在「🎙️ 语音」里追问其中细节了。`);
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      showBanner('⏹ 已停止处理附件。');
    } else {
      showBanner((err as Error).message || String(err), { error: true });
    }
  } finally {
    setGeneratingState(false);
  }
}

/* ==================== TAB 7: ACADEMIC PPT STUDIO ==================== */
function persistCurrentPptNotesSilently() {
  if (!currentCache?.pptDeck?.slides?.length) return;
  const idx = Math.max(0, Math.min(selectedPptSlideIndex, currentCache.pptDeck.slides.length - 1));
  const slide = currentCache.pptDeck.slides[idx];
  const notesEl = document.getElementById('ppt-speaker-notes') as HTMLTextAreaElement | null;
  if (!notesEl || slide.speakerNotes === notesEl.value) return;
  slide.speakerNotes = notesEl.value;
  savePaperCache(currentCache).catch(() => {});
}

function renderPptPane() {
  const genBtn = $('btn-generate-ppt') as HTMLButtonElement;
  const exportBtn = $('btn-export-pptx') as HTMLButtonElement;
  const litDrawer = $('ppt-literature-drawer') as HTMLDetailsElement;
  const litSummary = $('ppt-literature-summary');
  const litList = $('ppt-literature-list');
  const previewContainer = $('ppt-preview-container');
  const counterEl = $('ppt-slide-counter');
  const pillsEl = $('ppt-slide-pills');
  const canvasEl = $('ppt-slide-canvas');
  const notesEl = $('ppt-speaker-notes') as HTMLTextAreaElement;
  const editTitleEl = $('ppt-edit-title') as HTMLInputElement;
  const editBulletsEl = $('ppt-edit-bullets') as HTMLTextAreaElement;
  const prevBtn = $('btn-ppt-prev') as HTMLButtonElement;
  const nextBtn = $('btn-ppt-next') as HTMLButtonElement;

  document.querySelectorAll('.ppt-theme-btn[data-ppt-theme]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-ppt-theme') === selectedPptTheme);
  });

  const deck = currentCache?.pptDeck;
  if (!deck || !deck.slides || deck.slides.length === 0) {
    genBtn.textContent = '✨ 一键生成完整学术 PPT';
    exportBtn.disabled = true;
    litDrawer.classList.add('hidden');
    previewContainer.classList.add('hidden');
    return;
  }

  genBtn.textContent = '🔄 重新生成全篇学术 PPT';
  exportBtn.disabled = false;

  // Related background literature drawer
  const relList = deck.relatedLiterature || [];
  if (relList.length > 0) {
    litDrawer.classList.remove('hidden');
    litSummary.textContent = `📚 已关联真实背景文献（${relList.length} 篇 · 原文引文 + PubMed）`;
    litList.innerHTML = relList
      .map((item, i) => {
        const href = item.url || (item.doi ? `https://doi.org/${item.doi}` : '');
        const titleHtml = href
          ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="ppt-lit-title">${escapeHtml(item.title)}</a>`
          : `<span class="ppt-lit-title">${escapeHtml(item.title)}</span>`;
        return `
          <div class="ppt-lit-item">
            <div class="ppt-lit-item-head">
              <span class="ppt-lit-badge">[LIT-${i + 1}] ${escapeHtml(item.relevanceTag || item.source)}</span>
              <span style="font-size:10.5px;color:#64748b;">${escapeHtml(item.journal || '')}${item.year ? ` (${escapeHtml(item.year)})` : ''}</span>
            </div>
            <div>${titleHtml}</div>
            ${item.abstractSnippet ? `<div class="ppt-lit-meta">${escapeHtml(item.abstractSnippet.slice(0, 140))}</div>` : ''}
          </div>
        `;
      })
      .join('');
  } else {
    litDrawer.classList.add('hidden');
  }

  previewContainer.classList.remove('hidden');
  selectedPptSlideIndex = Math.max(0, Math.min(selectedPptSlideIndex, deck.slides.length - 1));
  const slide = deck.slides[selectedPptSlideIndex];

  counterEl.textContent = `第 ${selectedPptSlideIndex + 1} / ${deck.slides.length} 页 · ${slide.sectionTag}`;
  prevBtn.disabled = selectedPptSlideIndex === 0;
  nextBtn.disabled = selectedPptSlideIndex >= deck.slides.length - 1;

  pillsEl.innerHTML = deck.slides
    .map((s, idx) => {
      const shortLbl =
        s.kind === 'cover'
          ? '封面'
          : s.kind === 'background_literature'
            ? '背景文献'
            : s.kind === 'background_cartoon'
              ? '假设卡通'
              : s.kind === 'research_design'
                ? '研究设计'
                : s.kind === 'working_model_cartoon'
                  ? '机制模型'
                  : s.kind === 'limitations_future'
                    ? '局限展望'
                    : s.figureLabel || `P${idx + 1}`;
      return `<button type="button" class="ppt-pill-btn ${idx === selectedPptSlideIndex ? 'active' : ''}" data-ppt-goto="${idx}">${idx + 1}. ${escapeHtml(shortLbl)}</button>`;
    })
    .join('');

  pillsEl.querySelectorAll('[data-ppt-goto]').forEach((btn) => {
    btn.addEventListener('click', () => {
      persistCurrentPptNotesSilently();
      const targetIdx = Number(btn.getAttribute('data-ppt-goto'));
      if (Number.isFinite(targetIdx)) {
        selectedPptSlideIndex = targetIdx;
        renderPptPane();
      }
    });
  });

  // Render live 16:9 slide preview card
  canvasEl.className = `ppt-slide-canvas ppt-theme-${deck.theme || selectedPptTheme}`;

  const cartoonHtml = slide.diagramSpec
    ? `<div class="ppt-preview-svg-box">${renderMechanismCartoonSvg(slide.diagramSpec, deck.theme || selectedPptTheme)}</div>`
    : '';

  const imgSrc = slide.figureDataUrl || slide.figureImageUrl || '';
  const figHtml =
    (slide.kind === 'main_figure' || slide.kind === 'supp_figure') && imgSrc
      ? `<div class="ppt-preview-fig-box"><img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(slide.figureLabel || 'Figure')}" loading="lazy" /></div>`
      : '';

  const litPtsHtml =
    slide.literaturePoints && slide.literaturePoints.length > 0
      ? `<div class="ppt-preview-lit-grid">${slide.literaturePoints
          .map(
            (lp) => `
              <div class="ppt-preview-lit-card">
                <div style="font-weight:700;color:#0f2942;">${escapeHtml(lp.citationLabel)} · ${escapeHtml(lp.point)}</div>
                <div style="color:#475569;margin-top:2px;">${escapeHtml(lp.evidenceSummary)}</div>
              </div>
            `,
          )
          .join('')}</div>`
      : '';

  const bulletsHtml =
    slide.bullets && slide.bullets.length > 0
      ? `<ul class="ppt-preview-bullets">${slide.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`
      : '';

  const calloutHtml = slide.highlightCallout
    ? `<div class="ppt-preview-callout">💡 核心亮点：${escapeHtml(slide.highlightCallout)}</div>`
    : '';

  canvasEl.innerHTML = `
    <span class="ppt-preview-badge">${escapeHtml(slide.sectionTag)}</span>
    <div class="ppt-preview-title">${escapeHtml(slide.actionTitle)}</div>
    ${slide.subtitle ? `<div class="ppt-preview-subtitle">${escapeHtml(slide.subtitle)}</div>` : ''}
    ${cartoonHtml}
    ${figHtml}
    ${litPtsHtml}
    ${bulletsHtml}
    ${calloutHtml}
  `;

  notesEl.value = slide.speakerNotes || '';
  editTitleEl.value = slide.actionTitle || '';
  editBulletsEl.value = (slide.bullets || []).join('\n');
}

async function runGeneratePptDeck() {
  if (!currentPaper || !currentCache) return;
  if (!ensureApiKeyOrOpenSettings()) return;
  if (isGenerating) return;

  const progressWrap = $('ppt-progress-wrap');
  const progressBar = $('ppt-progress-bar');
  const progressText = $('ppt-progress-text');

  progressWrap.classList.remove('hidden');
  progressBar.style.width = '5%';
  progressText.textContent = '准备收集原文引文、图表与附件上下文...';

  activeAbortController = new AbortController();
  setGeneratingState(true, '正在策划并生成完整学术 PPT（含机制卡通图与逐页备注）...');

  try {
    const attachmentsDigest = buildSupplementalContextDigest(
      currentPaper,
      currentCache,
      currentPaper.title,
    );
    const deck = await generateAcademicPptDeck({
      paper: currentPaper,
      settings: currentSettings,
      overviewMarkdown: currentCache.overviewMarkdown,
      paragraphs: currentCache.paragraphs,
      figures: currentCache.figures,
      attachmentsDigest,
      theme: selectedPptTheme,
      tabId: currentTabId,
      signal: activeAbortController.signal,
      onProgress: (stage, pct) => {
        progressBar.style.width = `${Math.max(5, Math.min(100, pct))}%`;
        progressText.textContent = stage;
      },
    });

    currentCache.pptDeck = deck;
    selectedPptSlideIndex = 0;
    await savePaperCache(currentCache);
    updateTabBadges();
    renderPptPane();
    showBanner(`✅ 学术 PPT 生成完毕（共 ${deck.slides.length} 页，含全部主图、高频附图、机制卡通图与逐页备注）！`);
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      showBanner('⏹ 已取消 PPT 生成。');
    } else {
      showBanner((err as Error).message || String(err), { error: true });
    }
  } finally {
    setGeneratingState(false);
    setTimeout(() => {
      progressWrap.classList.add('hidden');
    }, 1200);
  }
}

async function handleExportPptx() {
  if (!currentPaper || !currentCache?.pptDeck?.slides?.length) {
    showBanner('请先点击「✨ 一键生成完整学术 PPT」，再导出 .pptx 文件。', { error: true });
    return;
  }
  persistCurrentPptNotesSilently();
  const exportBtn = $('btn-export-pptx') as HTMLButtonElement;
  const prevText = exportBtn.textContent;
  exportBtn.disabled = true;
  exportBtn.textContent = '⏳ 正在打包高清 .pptx...';

  try {
    const bytes = await buildPptxBinary(currentCache.pptDeck, currentPaper);
    downloadPptxFile(bytes, currentPaper.title || 'PaperMentor_Presentation');
    showBanner('🎉 已导出高清学术 PPT（.pptx，含每页演讲备注与机制模式图 PNG）！');
  } catch (err) {
    showBanner(`❌ 导出 .pptx 失败：${(err as Error).message || String(err)}`, { error: true });
  } finally {
    exportBtn.disabled = false;
    exportBtn.textContent = prevText || '⬇️ 导出 .pptx 文件';
  }
}

async function handleSaveCurrentPptSlideEdits() {
  if (!currentCache?.pptDeck?.slides?.length) return;
  const idx = Math.max(0, Math.min(selectedPptSlideIndex, currentCache.pptDeck.slides.length - 1));
  const slide = currentCache.pptDeck.slides[idx];
  const titleInput = ($('ppt-edit-title') as HTMLInputElement).value.trim();
  const bulletsLines = ($('ppt-edit-bullets') as HTMLTextAreaElement).value
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const notesVal = ($('ppt-speaker-notes') as HTMLTextAreaElement).value;

  if (titleInput) slide.actionTitle = titleInput;
  slide.bullets = bulletsLines;
  slide.speakerNotes = notesVal;
  await savePaperCache(currentCache);
  renderPptPane();
  showBanner(`✅ 第 ${idx + 1} 页内容与演讲备注已保存，将自动写入导出的 .pptx！`);
}

/* ==================== TAB 8: LAB MEETING, CHAT & EXPORT ==================== */
function renderExportAndLabPane() {
  if (!currentCache) return;
  const labOut = $('lab-meeting-output');
  const labBtn = $('btn-run-lab-meeting');
  if (currentCache.labMeetingMarkdown) {
    labOut.classList.remove('hidden');
    labOut.innerHTML = renderMarkdownToHtml(currentCache.labMeetingMarkdown);
    labBtn.textContent = '🔄 重新生成组会 PPT 提纲与讲稿';
  } else {
    labOut.classList.add('hidden');
    labBtn.textContent = '🎤 生成组会汇报提纲与讲稿';
  }

  renderChatMessages();
}

async function runLabMeetingGenerator() {
  if (!currentPaper || !currentCache) return;
  if (!ensureApiKeyOrOpenSettings()) return;
  if (isGenerating) return;

  const labOut = $('lab-meeting-output');
  labOut.classList.remove('hidden');
  labOut.innerHTML = '<p class="md-p">🎤 正在规划 8~10 页组会 PPT 逻辑、每页配图建议、口述台词及导师防追问锦囊...</p>';

  activeAbortController = new AbortController();
  setGeneratingState(true, '正在生成组会汇报 PPT 提纲与讲稿...');

  try {
    const md = await streamLlmCompletion({
      settings: currentSettings,
      messages: buildLabMeetingMessages(currentPaper, currentCache.overviewMarkdown),
      signal: activeAbortController.signal,
      onToken: (_delta, acc) => {
        labOut.innerHTML = renderMarkdownToHtml(acc);
      },
    });
    currentCache.labMeetingMarkdown = md;
    await savePaperCache(currentCache);
    renderExportAndLabPane();
    showBanner('✅ 组会汇报 PPT 提纲与逐页讲稿生成完毕！');
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      showBanner('⏹ 已停止生成。');
    } else {
      showBanner((err as Error).message || String(err), { error: true });
    }
  } finally {
    setGeneratingState(false);
  }
}

function renderChatMessages() {
  const box = $('chat-messages');
  const history = currentCache?.chatHistory || [];
  if (history.length === 0) {
    box.innerHTML =
      '<div class="field-help">有任何没看懂的实验步骤、对照设置、统计方法或生物学背景，随时在下方提问。</div>';
    return;
  }
  box.innerHTML = history
    .map(
      (m) =>
        `<div class="chat-bubble ${m.role}">${
          m.role === 'user' ? escapeHtml(m.content) : renderMarkdownToHtml(m.content)
        }</div>`
    )
    .join('');
  box.scrollTop = box.scrollHeight;
}

async function handleSendChat() {
  if (!currentPaper || !currentCache) return;
  if (!ensureApiKeyOrOpenSettings()) return;
  if (isGenerating) return;

  const input = $('chat-input') as HTMLTextAreaElement;
  const question = input.value.trim();
  if (!question) return;
  input.value = '';

  const prevHistory = [...currentCache.chatHistory];
  currentCache.chatHistory.push({ role: 'user', content: question });
  currentCache.chatHistory.push({ role: 'assistant', content: '思考中...' });
  renderChatMessages();

  activeAbortController = new AbortController();
  setGeneratingState(true, '导师正在解答你的追问...');

  try {
    const supplementalDigest = buildSupplementalContextDigest(currentPaper, currentCache, question);
    const reply = await streamLlmCompletion({
      settings: currentSettings,
      messages: buildChatQaMessages(currentPaper, question, prevHistory, supplementalDigest),
      signal: activeAbortController.signal,
      onToken: (_delta, acc) => {
        currentCache!.chatHistory[currentCache!.chatHistory.length - 1].content = acc;
        renderChatMessages();
      },
    });
    currentCache.chatHistory[currentCache.chatHistory.length - 1].content = reply;
    await savePaperCache(currentCache);
    hideBanner();
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      showBanner('⏹ 已停止回答。');
    } else {
      currentCache.chatHistory.pop();
      renderChatMessages();
      showBanner((err as Error).message || String(err), { error: true });
    }
  } finally {
    setGeneratingState(false);
  }
}

function downloadMarkdownNote() {
  if (!currentPaper || !currentCache) return;
  const md = exportFullPaperMarkdown(currentPaper, currentCache, currentAnnotations);
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const safeName = (currentPaper.title || 'paper-note')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .slice(0, 80);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}-精读笔记.md`;
  a.click();
  URL.revokeObjectURL(url);
  showBanner('💾 已导出完整 Markdown 精读笔记（含划线备注与审稿附件分析）！');
}

async function copyMarkdownNote() {
  if (!currentPaper || !currentCache) return;
  const md = exportFullPaperMarkdown(currentPaper, currentCache, currentAnnotations);
  await navigator.clipboard.writeText(md);
  showBanner('📋 已复制全文精读 Markdown 到剪贴板（可直接粘贴到 Notion / Obsidian）！');
}

/* ==================== SETTINGS MODAL ==================== */
function populateSettingsForm() {
  const providerSel = $('cfg-provider') as HTMLSelectElement;
  providerSel.innerHTML = (Object.keys(PROVIDER_PRESETS) as ProviderId[])
    .map((id) => `<option value="${id}">${PROVIDER_PRESETS[id].label}</option>`)
    .join('');

  providerSel.value = currentSettings.provider;
  ($('cfg-apikey') as HTMLInputElement).value = currentSettings.apiKey;
  ($('cfg-baseurl') as HTMLInputElement).value = currentSettings.baseUrl;
  ($('cfg-model') as HTMLInputElement).value = currentSettings.model;
  ($('cfg-enable-vision') as HTMLInputElement).checked = currentSettings.enableVision;
  ($('cfg-vision-provider') as HTMLSelectElement).value = currentSettings.visionProvider;
  ($('cfg-vision-apikey') as HTMLInputElement).value = currentSettings.visionApiKey;
  ($('cfg-vision-baseurl') as HTMLInputElement).value = currentSettings.visionBaseUrl;
  ($('cfg-vision-model') as HTMLInputElement).value = currentSettings.visionModel;

  refreshProviderPresetUi(false);
  refreshVisionFieldsUi();
  $('cfg-test-result').classList.add('hidden');
}

function refreshProviderPresetUi(overwriteFields: boolean) {
  const providerId = (($('cfg-provider') as HTMLSelectElement).value || 'deepseek') as ProviderId;
  const preset = PROVIDER_PRESETS[providerId];
  $('cfg-provider-help').textContent = preset.helpText;
  ($('cfg-apikey') as HTMLInputElement).placeholder = preset.placeholderKey;

  if (overwriteFields) {
    ($('cfg-baseurl') as HTMLInputElement).value = preset.baseUrl;
    ($('cfg-model') as HTMLInputElement).value = preset.defaultModel;
  }

  const chipsEl = $('cfg-model-chips');
  chipsEl.innerHTML = preset.models
    .map((m) => `<button type="button" class="chip" data-preset-model="${m}">${m}</button>`)
    .join('');
  chipsEl.querySelectorAll('[data-preset-model]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ($('cfg-model') as HTMLInputElement).value = btn.getAttribute('data-preset-model') || '';
    });
  });
}

function refreshVisionFieldsUi() {
  const enabled = ($('cfg-enable-vision') as HTMLInputElement).checked;
  $('vision-extra-fields').classList.toggle('hidden', !enabled);
  const vProv = ($('cfg-vision-provider') as HTMLSelectElement).value;
  $('vision-custom-inputs').classList.toggle('hidden', vProv === 'same');
}

function collectFormSettings(): LlmSettings {
  return {
    provider: ($('cfg-provider') as HTMLSelectElement).value as ProviderId,
    apiKey: ($('cfg-apikey') as HTMLInputElement).value.trim(),
    baseUrl: ($('cfg-baseurl') as HTMLInputElement).value.trim(),
    model: ($('cfg-model') as HTMLInputElement).value.trim(),
    enableVision: ($('cfg-enable-vision') as HTMLInputElement).checked,
    visionProvider: ($('cfg-vision-provider') as HTMLSelectElement).value as LlmSettings['visionProvider'],
    visionApiKey: ($('cfg-vision-apikey') as HTMLInputElement).value.trim(),
    visionBaseUrl: ($('cfg-vision-baseurl') as HTMLInputElement).value.trim(),
    visionModel: ($('cfg-vision-model') as HTMLInputElement).value.trim(),
  };
}

function openSettingsModal() {
  populateSettingsForm();
  $('settings-modal').classList.remove('hidden');
}

function closeSettingsModal() {
  $('settings-modal').classList.add('hidden');
}

/* ==================== BOOTSTRAP ==================== */
async function init() {
  currentSettings = await loadSettings();
  updateProviderBadge();

  // Tab navigation
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-tab') as typeof activeTabName;
      if (tab) switchTab(tab);
    });
  });

  // Top bar & stop button
  $('btn-refresh-paper').addEventListener('click', () => refreshPaperFromActiveTab());
  $('btn-open-settings').addEventListener('click', openSettingsModal);
  $('btn-close-settings').addEventListener('click', closeSettingsModal);
  $('btn-stop-stream').addEventListener('click', () => {
    activeAbortController?.abort();
    ttsSpeaker?.stop();
  });

  // Tab 1
  $('btn-run-overview').addEventListener('click', runOverviewAnalysis);

  // Tab 2
  $('btn-batch-paragraphs').addEventListener('click', () => {
    if (!currentCache) return;
    const unanalyzed = getFilteredParagraphs().filter((p) => !currentCache!.paragraphs[p.id]);
    const targets = unanalyzed.length > 0 ? unanalyzed : getFilteredParagraphs();
    analyzeParagraphBatches(targets);
  });
  $('chk-inline-webpage').addEventListener('change', syncInlineWebpageAnnotations);

  // Tab 3
  $('btn-batch-figures').addEventListener('click', analyzeAllFiguresBatch);

  // Tab 4: Voice Mentor
  initVoiceMentorControls();

  // Tab 5: Highlights & Notes color filters
  document.querySelectorAll('#annotation-color-filters [data-hl-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedHighlightColorFilter =
        (btn.getAttribute('data-hl-filter') as typeof selectedHighlightColorFilter) || 'all';
      document.querySelectorAll('#annotation-color-filters [data-hl-filter]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-hl-filter') === selectedHighlightColorFilter);
      });
      renderAnnotationsPane();
    });
  });

  // Tab 6: Attachments Q&A inclusion toggle
  $('chk-include-att-qa').addEventListener('change', async () => {
    if (!currentCache) return;
    currentCache.includeAttachmentsInQa = ($('chk-include-att-qa') as HTMLInputElement).checked;
    await savePaperCache(currentCache);
  });

  // Tab 7: Academic PPT Studio
  document.querySelectorAll('.ppt-theme-btn[data-ppt-theme]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextTheme = btn.getAttribute('data-ppt-theme') as PptThemeId | null;
      if (!nextTheme) return;
      selectedPptTheme = nextTheme;
      if (currentCache?.pptDeck) {
        currentCache.pptDeck.theme = nextTheme;
        await savePaperCache(currentCache);
      }
      renderPptPane();
    });
  });
  $('btn-generate-ppt').addEventListener('click', runGeneratePptDeck);
  $('btn-export-pptx').addEventListener('click', handleExportPptx);
  $('btn-ppt-prev').addEventListener('click', () => {
    persistCurrentPptNotesSilently();
    if (selectedPptSlideIndex > 0) {
      selectedPptSlideIndex--;
      renderPptPane();
    }
  });
  $('btn-ppt-next').addEventListener('click', () => {
    persistCurrentPptNotesSilently();
    const maxIdx = (currentCache?.pptDeck?.slides?.length || 1) - 1;
    if (selectedPptSlideIndex < maxIdx) {
      selectedPptSlideIndex++;
      renderPptPane();
    }
  });
  $('btn-ppt-save-slide').addEventListener('click', handleSaveCurrentPptSlideEdits);
  $('ppt-speaker-notes').addEventListener('blur', persistCurrentPptNotesSilently);
  $('ppt-speaker-notes').addEventListener('change', persistCurrentPptNotesSilently);
  $('btn-ppt-tts-note').addEventListener('click', () => {
    const text = ($('ppt-speaker-notes') as HTMLTextAreaElement).value.trim();
    if (!text) {
      showBanner('当前页暂无演讲备注可朗读。', { error: true });
      return;
    }
    ttsSpeaker?.setEnabled(true);
    ttsSpeaker?.speakFull(text);
  });
  $('btn-ppt-tts-stop').addEventListener('click', () => {
    ttsSpeaker?.stop();
  });

  // Tab 8: Lab Meeting & Export
  $('btn-run-lab-meeting').addEventListener('click', runLabMeetingGenerator);
  $('btn-send-chat').addEventListener('click', handleSendChat);
  $('chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendChat();
    }
  });
  $('btn-download-md').addEventListener('click', downloadMarkdownNote);
  $('btn-copy-md').addEventListener('click', copyMarkdownNote);
  $('btn-clear-cache').addEventListener('click', async () => {
    if (!currentPaper) return;
    ttsSpeaker?.stop();
    await clearPaperCache(currentPaper.cacheKey);
    await sendMessageToActiveTab({ type: 'CLEAR_INLINE_ANNOTATIONS' });
    await sendMessageToActiveTab({ type: 'CLEAR_SPOTLIGHT' });
    await refreshPaperFromActiveTab();
    showBanner('🗑️ 已清空当前论文的 AI 分析缓存（你的个人划线与备注已完整保留）。');
  });

  // Settings events
  $('cfg-provider').addEventListener('change', () => refreshProviderPresetUi(true));
  $('cfg-enable-vision').addEventListener('change', refreshVisionFieldsUi);
  $('cfg-vision-provider').addEventListener('change', refreshVisionFieldsUi);

  $('btn-test-api').addEventListener('click', async () => {
    const resBox = $('cfg-test-result');
    resBox.className = 'test-result';
    resBox.textContent = '⏳ 正在测试 API 连通性...';
    resBox.classList.remove('hidden');
    try {
      const candidate = collectFormSettings();
      const reply = await testApiConnection(candidate);
      resBox.className = 'test-result ok';
      resBox.textContent = `✅ API 连通正常！模型响应：「${reply.slice(0, 40)}」`;
    } catch (err) {
      resBox.className = 'test-result err';
      resBox.textContent = `❌ 连接失败：${(err as Error).message || String(err)}`;
    }
  });

  $('btn-save-settings').addEventListener('click', async () => {
    currentSettings = collectFormSettings();
    await saveSettings(currentSettings);
    updateProviderBadge();
    closeSettingsModal();
    showBanner('✅ API 设置已保存！现在可以点击一键导读、逐图精讲、审稿附件精讲或开口问语音导师了。');
  });

  // Live sync highlights when user adds/edits/deletes highlights directly on the webpage
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !currentPaper) return;
    const key = getAnnotationsStorageKey(currentPaper.cacheKey);
    if (!changes[key]) return;
    currentAnnotations = Array.isArray(changes[key].newValue) ? changes[key].newValue : [];
    renderAnnotationsPane();
  });

  // Listen for active tab changes or figure focus / voice tab clicks from journal webpage
  chrome.tabs.onActivated.addListener(() => {
    if (!isGenerating) refreshPaperFromActiveTab();
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (tabId === currentTabId && changeInfo.status === 'complete' && !isGenerating) {
      refreshPaperFromActiveTab();
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'FOCUS_FIGURE_IN_PANEL' && msg.figureId) {
      if (!currentPaper || msg.tabId !== currentTabId) {
        refreshPaperFromActiveTab().then(() => focusAndAnalyzeFigure(msg.figureId));
      } else {
        focusAndAnalyzeFigure(msg.figureId);
      }
    }
    if (msg?.type === 'SWITCH_TAB_IN_PANEL' && msg.targetTab) {
      switchTab(msg.targetTab);
    }
    if (msg?.type === 'ASK_MENTOR_ABOUT_TEXT' && msg.text) {
      if (!currentPaper || msg.tabId !== currentTabId) {
        refreshPaperFromActiveTab().then(() => handleAskMentorPrompt(msg.text));
      } else {
        handleAskMentorPrompt(msg.text);
      }
    }
    if (msg?.type === 'MIC_PERMISSION_GRANTED') {
      $('mic-auth-card').classList.add('hidden');
      showBanner('🎙️ 麦克风权限已开启！现在可以点击「点击开口问导师」直接说话提问。');
    }
  });

  window.addEventListener('beforeunload', () => {
    ttsSpeaker?.stop();
    voiceRecognizer?.stop();
  });

  await refreshPaperFromActiveTab();

  // Prompt settings automatically on very first launch
  if (!currentSettings.apiKey.trim()) {
    openSettingsModal();
  }
}

init().catch(console.error);
