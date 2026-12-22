import {
  AttachmentCategory,
  BookmarkStore,
  CitationGraphData,
  CitationGraphNode,
  ExtractedPaper,
  HighlightColor,
  HostedQuotaInfo,
  JournalMetrics,
  LlmSettings,
  PaperAnalysisCache,
  PaperAttachment,
  PaperHighlightNote,
  PaperParagraph,
  ParsedAttachmentRecord,
  PptThemeId,
  ProviderId,
  ReadingContext,
  SocraticFocusArea,
  UiFontFamily,
  UiLineHeight,
  VoiceChatTurn,
  ZoteroNoteModuleKey,
} from '../types/paper';
import {
  clearAllAiCaches,
  clearPaperCache,
  countAnnotationsForCacheKeys,
  createBookmarkFolder,
  DEFAULT_SETTINGS,
  deleteBookmarkFolder,
  deletePaperAnnotation,
  getAnnotationsStorageKey,
  getLocalCacheStats,
  loadBookmarkStore,
  loadPaperAnnotations,
  loadPaperCache,
  loadSettings,
  normalizeTypographySettings,
  PROVIDER_PRESETS,
  removeBookmarkedPaper,
  renameBookmarkFolder,
  saveBookmarkStore,
  savePaperCache,
  saveSettings,
  upsertBookmarkedPaper,
  upsertPaperAnnotation,
} from '../lib/storage';
import {
  fetchHostedQuota,
  fetchImageAsDataUrl,
  hasAiCredentials,
  streamLlmCompletion,
  testApiConnection,
} from '../lib/llm';
import {
  EXTENSION_VERSION,
  HOSTED_MODEL_OPTIONS,
  SUBSCRIPTION_PLANS,
  SUPPORT_LINKS,
} from '../config/hosted';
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
import {
  getLanguageLabel,
  TRANSLATE_LANGUAGES,
  translateBatchTexts,
  translateSingleText,
} from '../lib/translate';
import {
  buildReferenceExternalUrl,
  buildReferenceSummaryMessages,
  fetchReferenceRealAbstract,
  findCitingSentencesInPaper,
} from '../lib/references';
import {
  buildSciHubUrl,
  fetchJournalMetricsAndOa,
  SCI_HUB_MIRRORS,
} from '../lib/metrics';
import { computeNeuralGraphLayout, fetchCitationGraph } from '../lib/citationGraph';
import {
  buildAccessionUrl,
  buildMethodsBreakdownMessages,
  buildReagentProductUrl,
  exportReagentsToCsv,
  exportReagentsToMarkdownTable,
  parseMethodsBreakdownResponse,
} from '../lib/methods';
import {
  buildBibtexCitation,
  buildEnwCitation,
  buildRisCitation,
  downloadCitationFile,
} from '../lib/citationExport';
import {
  buildZoteroChildNotesHtml,
  savePaperToZoteroDesktop,
  testZoteroDesktopConnection,
  updateZoteroSessionTarget,
  ZoteroSaveResult,
  ZoteroTargetCollection,
} from '../lib/zoteroConnector';
import {
  buildSocraticQaMessages,
  parseSocraticQaResponse,
  SOCRATIC_FOCUS_OPTIONS,
} from '../lib/socratic';
import {
  buildFullReportWordHtml,
  buildPptScriptWordHtml,
  downloadWordDocument,
} from '../lib/wordExport';

let currentTabId: number | null = null;
let currentPaper: ExtractedPaper | null = null;
let currentCache: PaperAnalysisCache | null = null;
let currentAnnotations: PaperHighlightNote[] = [];
let currentSettings: LlmSettings = { ...DEFAULT_SETTINGS };
let currentHostedQuota: HostedQuotaInfo | null = null;
let selectedAuthMode: 'hosted_trial' | 'byok' = DEFAULT_SETTINGS.authMode || 'byok';
let currentMetrics: JournalMetrics | null = null;
let currentNativePdfUrl: string | null = null;
let currentPdfViewerMeta: { src: string; paperKey: string; title: string } | null = null;
let currentPageTransActive = false;

type TopbarMode = 'normal' | 'compact' | 'fullscreen';
let currentTopbarMode: TopbarMode = 'normal';
let currentVoiceSubMode: 'live' | 'socratic' = 'live';
let selectedSocraticFocus: SocraticFocusArea = 'all';
let figZoomMode: 'fit' | 'percent' = 'fit';
let figCanvasHeightPx = 280;
let lastZoteroSessionId: string | null = null;
let lastZoteroBaseUrl: string | undefined;
let zoteroToastHideTimer: number | null = null;
const hiddenParaTransIds = new Set<string>();
const hiddenFigTransIds = new Set<string>();
const translatingParaIds = new Set<string>();
const translatingRefIds = new Set<string>();
const summarizingRefIds = new Set<string>();
const translatingRefAbsIds = new Set<string>();
const hiddenRefAbsTransIds = new Set<string>();
let refSearchQuery = '';
let refScopeFilter: 'all' | 'intro' = 'all';

let bookmarkStore: BookmarkStore = { folders: [], papers: [] };
let selectedBookmarkFolderId = 'all';
let bookmarkSearchQuery = '';
let bookmarkAnnCounts: Record<string, number> = {};

let currentCitationGraph: CitationGraphData | null = null;
let selectedCitationNodeId: string | null = null;
let cgZoom = 1;
let cgPanX = 0;
let cgPanY = 0;
let cgCustomCenter: CitationGraphNode | null = null;

let activeTabName:
  | 'overview'
  | 'paragraphs'
  | 'figures'
  | 'methods'
  | 'attachments'
  | 'voice'
  | 'citations'
  | 'annotations'
  | 'bookmarks'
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
    'btn-run-socratic',
    'btn-export-zotero-notes',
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
  if (!hasAiCredentials(currentSettings)) {
    openSettingsModal();
    const msg =
      currentSettings.authMode === 'hosted_trial'
        ? '请先填写免 Key 代理地址，或切换至「自填 API Key」后再开始分析。'
        : '请先填写 API Key（例如 DeepSeek API Key），或切换至「免 Key 体验 / 授权」后再开始分析。';
    showBanner(msg, { error: true });
    return false;
  }
  return true;
}

function setTopbarMode(mode: TopbarMode) {
  currentTopbarMode = mode;
  const app = $('app');
  app.classList.toggle('topbar-compact', mode === 'compact');
  app.classList.toggle('topbar-fullscreen', mode === 'fullscreen');

  const compactBar = $('topbar-compact-bar');
  compactBar.classList.toggle('hidden', mode === 'normal');

  const toggleBtn = document.getElementById('btn-toggle-topbar');
  if (toggleBtn) {
    toggleBtn.textContent = mode === 'normal' ? '▲ 收起' : '▼ 展开';
  }

  const expandBtn = document.getElementById('btn-expand-topbar');
  if (expandBtn) {
    expandBtn.textContent = mode === 'fullscreen' ? '▼ 还原顶部功能栏' : '▼ 展开功能栏';
  }

  const refFsBtn = document.getElementById('btn-ref-fullscreen');
  if (refFsBtn) {
    refFsBtn.textContent = mode === 'fullscreen' ? '⤡ 还原' : '⤢ 占屏';
  }

  const compactSel = document.getElementById('sel-compact-tab') as HTMLSelectElement | null;
  if (compactSel && compactSel.value !== activeTabName) {
    compactSel.value = activeTabName;
  }
}

function switchTab(tabName: typeof activeTabName | 'ppt') {
  const resolved: typeof activeTabName = tabName === 'ppt' ? 'export' : tabName;
  activeTabName = resolved;
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === resolved);
  });
  document.querySelectorAll('.tab-pane').forEach((pane) => {
    pane.classList.toggle('active', pane.id === `tab-${resolved}`);
  });
  const compactSel = document.getElementById('sel-compact-tab') as HTMLSelectElement | null;
  if (compactSel) compactSel.value = resolved;

  if (gazePollTimer !== null) {
    window.clearInterval(gazePollTimer);
    gazePollTimer = null;
  }

  if (resolved === 'voice') {
    refreshMicPermissionUi();
    syncReadingGazeContext();
    gazePollTimer = window.setInterval(() => {
      if (activeTabName === 'voice' && !isGenerating) {
        syncReadingGazeContext();
      }
    }, 2500);
  }
  if (resolved === 'bookmarks') {
    refreshBookmarksView();
  }
  if (resolved === 'citations' && currentPaper && !currentCitationGraph) {
    renderCitationGraphPane();
  }
  if (resolved === 'methods') {
    renderMethodsPane();
  }
}

function setMicroBadge(id: string, count: number) {
  const el = document.getElementById(id);
  if (!el) return;
  if (count > 0) {
    el.textContent = count > 99 ? '99+' : String(count);
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}

function updateTabBadges() {
  setMicroBadge('badge-annotations', currentAnnotations.length);
  setMicroBadge('badge-attachments', currentPaper?.attachments?.length || 0);
  setMicroBadge('badge-ppt', currentCache?.pptDeck?.slides?.length || 0);
  setMicroBadge('badge-bookmarks', bookmarkStore.papers.length);
}

function updateProviderBadge() {
  const el = $('provider-status-text');
  if (currentSettings.authMode === 'hosted_trial') {
    const proxyUrl = (currentSettings.hostedProxyUrl || '').trim();
    if (!proxyUrl) {
      el.textContent = '⚠ 免 Key 代理未配置（点击右上角设置填写代理 URL 或自填 Key）';
      el.className = 'brand-sub warn';
      return;
    }
    if (currentHostedQuota?.licenseValid) {
      el.textContent = `● 已授权：${currentHostedQuota.licenseLabel || 'VIP 版'} · ${currentSettings.hostedModel || 'deepseek-chat'}`;
      el.className = 'brand-sub ready';
    } else if (currentHostedQuota) {
      if (currentHostedQuota.papersRemaining > 0) {
        el.textContent = `● 免 Key 体验：剩 ${currentHostedQuota.papersRemaining}/${currentHostedQuota.freeLimit} 篇`;
        el.className = 'brand-sub ready';
      } else {
        el.textContent = `⚠ 免费额度已用完 (${currentHostedQuota.papersUsed}/${currentHostedQuota.freeLimit} 篇) · 点击设置解锁`;
        el.className = 'brand-sub warn';
      }
    } else {
      el.textContent = `● 免 Key 体验已就绪 · ${currentSettings.hostedModel || 'deepseek-chat'}`;
      el.className = 'brand-sub ready';
    }
    return;
  }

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

function normalizeUrlForMatch(url: string): string {
  return (url || '').split('#')[0].replace(/\/+$/, '');
}

async function sendMessageToTabId<T = unknown>(
  tabId: number,
  payload: Record<string, unknown>,
  allowInject = true
): Promise<T | null> {
  try {
    return (await chrome.tabs.sendMessage(tabId, payload)) as T;
  } catch {
    if (!allowInject) return null;
    try {
      await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] });
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      return (await chrome.tabs.sendMessage(tabId, payload)) as T;
    } catch {
      return null;
    }
  }
}

async function sendMessageToActiveTab<T = unknown>(payload: Record<string, unknown>): Promise<T | null> {
  if (!currentTabId) return null;
  return sendMessageToTabId<T>(currentTabId, payload, true);
}

async function waitForTabComplete(tabId: number, timeoutMs = 8000): Promise<void> {
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    };
    const onUpdated = (id: number, info: chrome.tabs.TabChangeInfo) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function openOrFocusTabAndSend<T = unknown>(
  targetUrl: string | undefined,
  payload: Record<string, unknown>,
  isExtensionPage = false
): Promise<{ ok: boolean; tabId?: number; resp?: T | null }> {
  const normTarget = targetUrl ? normalizeUrlForMatch(targetUrl) : '';

  // 1. Check current active tab first if URL matches
  if (currentTabId && normTarget) {
    try {
      const curTab = await chrome.tabs.get(currentTabId);
      if (curTab?.url && normalizeUrlForMatch(curTab.url) === normTarget) {
        const resp = await sendMessageToTabId<T>(curTab.id!, payload, !isExtensionPage);
        return { ok: true, tabId: curTab.id, resp };
      }
    } catch {
      // Tab closed
    }
  }

  // 2. Search all open tabs for matching URL
  if (normTarget) {
    const allTabs = await chrome.tabs.query({});
    const matchTab = allTabs.find(
      (t) => t.id && t.url && normalizeUrlForMatch(t.url) === normTarget
    );
    if (matchTab?.id) {
      await chrome.tabs.update(matchTab.id, { active: true });
      if (matchTab.windowId) {
        await chrome.windows.update(matchTab.windowId, { focused: true }).catch(() => {});
      }
      currentTabId = matchTab.id;
      const resp = await sendMessageToTabId<T>(matchTab.id, payload, !isExtensionPage);
      return { ok: true, tabId: matchTab.id, resp };
    }
  }

  // 3. Fallback: try currentTabId directly if no targetUrl given
  if (!normTarget && currentTabId) {
    const resp = await sendMessageToTabId<T>(currentTabId, payload, !isExtensionPage);
    return { ok: Boolean(resp), tabId: currentTabId, resp };
  }

  // 4. Open targetUrl in a new tab, wait for load, then send message
  if (targetUrl) {
    const created = await chrome.tabs.create({ url: targetUrl, active: true });
    if (created?.id) {
      currentTabId = created.id;
      await waitForTabComplete(created.id, 9000);
      await new Promise((r) => setTimeout(r, isExtensionPage ? 900 : 1200));
      const resp = await sendMessageToTabId<T>(created.id, payload, !isExtensionPage);
      return { ok: true, tabId: created.id, resp };
    }
  }

  return { ok: false, resp: null };
}

function buildPaperMentorPdfViewerUrl(opts: {
  src: string;
  paperKey?: string;
  attId?: string;
  title?: string;
  highlightId?: string;
  pageNumber?: number;
}): string {
  const q = new URLSearchParams();
  q.set('src', opts.src);
  if (opts.paperKey) q.set('paperKey', opts.paperKey);
  if (opts.attId) q.set('attId', opts.attId);
  if (opts.title) q.set('title', opts.title);
  if (opts.highlightId) q.set('hl', opts.highlightId);
  if (opts.pageNumber) q.set('page', String(opts.pageNumber));
  return chrome.runtime.getURL(`pdf-viewer.html?${q.toString()}`);
}

function openUrlInPaperMentorPdfViewer(opts: {
  src: string;
  paperKey?: string;
  attId?: string;
  title?: string;
}) {
  const viewerUrl = buildPaperMentorPdfViewerUrl(opts);
  chrome.tabs.create({ url: viewerUrl, active: true });
}

function handleAskMentorPrompt(text: string) {
  switchTab('voice');
  const inputEl = document.getElementById('voice-input') as HTMLTextAreaElement | null;
  if (inputEl) inputEl.value = text;
  if (hasAiCredentials(currentSettings) && !isGenerating) {
    handleVoiceQuestionSubmit(text, false);
  } else if (!hasAiCredentials(currentSettings)) {
    ensureApiKeyOrOpenSettings();
  }
}

function clearStalePaperView() {
  currentPaper = null;
  currentCache = null;
  currentAnnotations = [];
  currentMetrics = null;
  currentCitationGraph = null;
  selectedCitationNodeId = null;
  cgCustomCenter = null;
  currentPageTransActive = false;
  updateMetricsAndQuickBarUi();
  renderAnnotationsPane();
  updateTabBadges();
}

function isLikelyNativePdfUrl(url: string): boolean {
  return /^(https?|file):\/\/.+\.pdf(\?|#|$)/i.test(url);
}

async function refreshPaperFromActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const nativePdfBanner = $('native-pdf-banner');
  nativePdfBanner.classList.add('hidden');
  currentNativePdfUrl = null;
  currentPdfViewerMeta = null;

  const pmPdfBase = chrome.runtime.getURL('pdf-viewer.html');

  // Case A: Active tab is PaperMentor's built-in PDF viewer!
  if (tab?.id && tab.url && tab.url.startsWith(pmPdfBase)) {
    currentTabId = tab.id;
    const u = new URL(tab.url);
    const src = u.searchParams.get('src') || '';
    const paperKey = u.searchParams.get('paperKey') || '';
    const title = u.searchParams.get('title') || decodeURIComponent(src.split('/').pop() || 'PDF 附件');
    const storageKey = paperKey || `pdf:${src.split('#')[0]}`;

    currentPdfViewerMeta = { src, paperKey: storageKey, title };
    currentPaper = null;
    currentCache = null;
    currentMetrics = null;
    currentAnnotations = await loadPaperAnnotations(storageKey);

    $('meta-journal').textContent = '📖 PaperMentor PDF 阅读器';
    $('meta-stats').textContent = `${currentAnnotations.length} 条批注`;
    $('meta-title').textContent = title;
    updateMetricsAndQuickBarUi();
    updateTabBadges();
    renderAnnotationsPane();
    return;
  }

  // Case B: Active tab is Chrome's native PDF viewer (cannot inject content scripts)
  if (tab?.id && tab.url && isLikelyNativePdfUrl(tab.url)) {
    currentTabId = tab.id;
    currentNativePdfUrl = tab.url;
    clearStalePaperView();
    $('meta-journal').textContent = '原生 PDF 标签页';
    $('meta-stats').textContent = '需用阅读器批注';
    $('meta-title').textContent = decodeURIComponent(tab.url.split('/').pop()?.split('?')[0] || tab.url);
    nativePdfBanner.classList.remove('hidden');
    return;
  }

  // Case C: Browser internal / non-web pages
  if (!tab?.id || !tab.url || /^(chrome|edge|about|chrome-extension):/.test(tab.url)) {
    clearStalePaperView();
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
    clearStalePaperView();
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

  currentCitationGraph = null;
  selectedCitationNodeId = null;
  cgCustomCenter = null;
  currentMetrics = null;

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

  // Sync current page translation state
  const transStateResp = await sendMessageToActiveTab<{ ok: boolean; state?: { active: boolean } }>({
    type: 'GET_TRANSLATE_STATE',
  });
  currentPageTransActive = Boolean(transStateResp?.state?.active);

  if (
    !selectedFigureId ||
    !currentPaper.figures.some((f) => f.id === selectedFigureId)
  ) {
    selectedFigureId = currentPaper.figures[0]?.id || null;
  }

  renderAllViews();
  loadCurrentPaperMetricsAsync();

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

  updateMetricsAndQuickBarUi();
  updateTabBadges();
  renderOverviewPane();
  renderParagraphsPane();
  renderFiguresPane();
  renderMethodsPane();
  renderVoicePane();
  renderAnnotationsPane();
  renderAttachmentsPane();
  renderPptPane();
  renderCitationGraphPane();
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
      paperKey: currentPaper?.cacheKey,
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

      const targetLang = currentSettings.translateTargetLang || 'zh-CN';
      const cachedTrans = currentCache!.paragraphTranslations?.[p.id];
      const hasMatchingTrans = Boolean(cachedTrans && cachedTrans.lang === targetLang && cachedTrans.text);
      const showTrans = hasMatchingTrans && !hiddenParaTransIds.has(p.id);
      const isTransLoading = translatingParaIds.has(p.id);
      const transHtml = showTrans
        ? `<div class="para-trans-box"><span class="para-trans-label">🌐 ${escapeHtml(getLanguageLabel(targetLang))}</span>${escapeHtml(cachedTrans!.text)}</div>`
        : '';

      return `
        <div class="para-card ${analysis ? 'analyzed' : ''}" id="card-${p.id}">
          <div class="para-card-head">
            <span class="para-idx">P${p.index}</span>
            <span class="para-sec">${escapeHtml(p.sectionTitle)}${p.subHeading ? ' · ' + escapeHtml(p.subHeading.slice(0, 32)) : ''}</span>
            ${figChips}
            <div class="para-head-actions">
              <button type="button" class="mini-btn" data-locate-pid="${p.id}" title="在左侧网页滚动高亮定位该段">📍 定位</button>
              <button type="button" class="mini-btn" data-trans-pid="${p.id}" ${isTransLoading ? 'disabled' : ''} title="按顶部目标语种翻译此段并显示在下方">${isTransLoading ? '⏳ 译中' : showTrans ? '🙈 藏译' : '🌐 翻译'}</button>
              <button type="button" class="mini-btn primary" data-analyze-pid="${p.id}">${analysis ? '🔄 重拆' : '✨ 拆解此段'}</button>
            </div>
          </div>
          <div class="para-en-preview" title="点击展开/收起完整英文原文">${escapeHtml(p.text)}</div>
          ${transHtml}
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

  listEl.querySelectorAll('[data-trans-pid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.getAttribute('data-trans-pid');
      if (pid) translateSingleParagraph(pid);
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

async function translateSingleParagraph(paragraphId: string) {
  if (!currentPaper || !currentCache) return;
  const para = currentPaper.paragraphs.find((p) => p.id === paragraphId);
  if (!para) return;
  const targetLang = currentSettings.translateTargetLang || 'zh-CN';
  const existing = currentCache.paragraphTranslations?.[paragraphId];

  if (existing && existing.lang === targetLang && existing.text) {
    if (hiddenParaTransIds.has(paragraphId)) {
      hiddenParaTransIds.delete(paragraphId);
    } else {
      hiddenParaTransIds.add(paragraphId);
    }
    renderParagraphsPane();
    return;
  }

  translatingParaIds.add(paragraphId);
  renderParagraphsPane();
  try {
    const res = await translateSingleText(para.text, targetLang, currentSettings);
    if (!currentCache.paragraphTranslations) currentCache.paragraphTranslations = {};
    currentCache.paragraphTranslations[paragraphId] = {
      lang: targetLang,
      text: res.translatedText,
    };
    hiddenParaTransIds.delete(paragraphId);
    await savePaperCache(currentCache);
  } catch (err) {
    showBanner(`❌ 段落翻译失败：${(err as Error).message || err}`, { error: true });
  } finally {
    translatingParaIds.delete(paragraphId);
    renderParagraphsPane();
  }
}

async function batchTranslateCurrentSection() {
  if (!currentPaper || !currentCache) return;
  const targetLang = currentSettings.translateTargetLang || 'zh-CN';
  const filtered = getFilteredParagraphs();
  const pending = filtered.filter((p) => {
    const c = currentCache!.paragraphTranslations?.[p.id];
    return !c || c.lang !== targetLang || !c.text;
  });
  if (pending.length === 0) {
    filtered.forEach((p) => hiddenParaTransIds.delete(p.id));
    renderParagraphsPane();
    showBanner(`✅ 当前章节 ${filtered.length} 段译文已全部展开。`);
    return;
  }

  const btn = document.getElementById('btn-batch-translate-paragraphs') as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = true;
    btn.textContent = `⏳ 翻译中 (${pending.length})...`;
  }
  showBanner(`🌐 正在批量翻译当前章节 ${pending.length} 个段落...`);
  try {
    const translatedList = await translateBatchTexts(
      pending.map((p) => p.text),
      targetLang,
      currentSettings
    );
    if (!currentCache.paragraphTranslations) currentCache.paragraphTranslations = {};
    pending.forEach((p, idx) => {
      const t = translatedList[idx];
      if (t) {
        currentCache!.paragraphTranslations![p.id] = { lang: targetLang, text: t };
        hiddenParaTransIds.delete(p.id);
      }
    });
    await savePaperCache(currentCache);
    renderParagraphsPane();
    showBanner(`✅ 已完成 ${pending.length} 段翻译并缓存！`);
  } catch (err) {
    showBanner(`❌ 批量翻译失败：${(err as Error).message || err}`, { error: true });
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🌐 批量翻译当前章';
    }
  }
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
        paperKey: currentPaper?.cacheKey,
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
  const targetLang = currentSettings.translateTargetLang || 'zh-CN';
  const cachedFigTrans = currentCache.figureCaptionTranslations?.[fig.id];
  const hasMatchingFigTrans = Boolean(
    cachedFigTrans && cachedFigTrans.lang === targetLang && cachedFigTrans.captionText
  );
  const showFigTrans = hasMatchingFigTrans && !hiddenFigTransIds.has(fig.id);

  const clampFigHeight = (h: number) =>
    Math.max(140, Math.min(Math.round(window.innerHeight * 0.72), Math.round(h)));
  figCanvasHeightPx = clampFigHeight(figCanvasHeightPx);

  const explainOffset =
    currentTopbarMode === 'fullscreen' ? 170 : currentTopbarMode === 'compact' ? 210 : 350;

  container.innerHTML = `
    <div class="fig-split-layout">
      <div id="fig-sticky-top" class="fig-sticky-top">
        <div class="fig-viewer-card">
          <div class="fig-viewer-header">
            <div class="fig-title-text">${escapeHtml(fig.title)}</div>
            <div class="fig-viewer-tools">
              <div class="fig-zoom-group" role="group" aria-label="图片缩放">
                <button type="button" class="mini-btn" id="btn-fig-zoom-out" title="缩小图片">－</button>
                <button type="button" class="mini-btn ${figZoomMode === 'fit' ? 'primary' : ''}" id="btn-fig-zoom-fit" title="自动等比适应当前窗口，一眼看全整张图">🖼️ 适应整图</button>
                <span id="fig-zoom-readout" class="fig-zoom-readout">${figZoomMode === 'fit' ? '适应' : `${currentZoomPercent}%`}</span>
                <button type="button" class="mini-btn" id="btn-fig-zoom-in" title="放大图片看细节">＋</button>
              </div>
              <button type="button" class="mini-btn" id="btn-open-page-lightbox" title="在左侧宽屏网页弹出可无级滚轮缩放的高清原图">🔍 左侧大屏</button>
              <button type="button" class="mini-btn" id="btn-scroll-to-fig">📍 定位</button>
              <span class="badge badge-teal">关联 ${fig.referencingParagraphIds.length} 段</span>
            </div>
          </div>

          <div class="fig-canvas-frame">
            <div id="fig-resize-top" class="fig-resize-handle top" title="按住上边向上拖动扩大图区（拉过阈值自动收起顶栏）">
              <span class="fig-resize-pill"></span>
            </div>
            <div id="fig-canvas-wrap" class="fig-canvas-wrap ${figZoomMode === 'percent' ? 'percent-mode' : ''}" style="height: ${figCanvasHeightPx}px;">
              <img
                id="panel-hd-img"
                class="fig-hd-img ${figZoomMode === 'fit' ? 'fit-mode' : ''}"
                src="${escapeHtml(fig.highResUrl)}"
                alt="${escapeHtml(fig.title)}"
                style="${figZoomMode === 'percent' ? `width: ${currentZoomPercent}%; height: auto;` : ''}"
                title="点击在左侧网页大屏打开可滚轮缩放的高清大图；按住 Ctrl+滚轮 可直接缩放"
              />
            </div>
            <div id="fig-resize-bottom" class="fig-resize-handle bottom" title="按住下边上下拖动自由调整图区窗口高度">
              <span class="fig-resize-pill"></span>
            </div>
          </div>

          <div class="fig-caption-bar">
            <details id="fig-caption-details" class="fig-caption-details" ${showFigTrans ? 'open' : ''}>
              <summary>📄 查看完整英文原图注 (${fig.caption.length} 字符，含所有子图说明)</summary>
              <div class="fig-caption-body">${escapeHtml(fig.caption)}</div>
              ${
                showFigTrans
                  ? `<div class="fig-caption-trans-box">
                      ${cachedFigTrans!.titleText ? `<div class="fig-caption-trans-title">🌐 ${escapeHtml(cachedFigTrans!.titleText)}</div>` : ''}
                      <div><span class="para-trans-label">🌐 ${escapeHtml(getLanguageLabel(targetLang))}</span>${escapeHtml(cachedFigTrans!.captionText)}</div>
                    </div>`
                  : ''
              }
            </details>
            <button type="button" class="mini-btn" id="btn-translate-fig-caption" title="按顶部目标语种翻译图题与完整图注（自动缓存）">${showFigTrans ? '🙈 隐藏译文' : '🌐 翻译图注'}</button>
          </div>
        </div>

        <div class="fig-explain-action-row">
          <button type="button" id="btn-explain-current-fig" class="primary-btn btn-sm">
            ${existingMd ? `🔄 重新精讲 ${escapeHtml(fig.label)}` : `🔬 AI 逐子图深度精讲 ${escapeHtml(fig.label)} (Panel a/b/c...)`}
          </button>
          <span class="badge badge-slate" title="上方原图支持上下拖边框调高，下方解读独立滚动">↕ 拖上下边调高</span>
        </div>
      </div>

      <div id="figure-explain-output" class="markdown-card fig-explain-scroll ${existingMd ? '' : 'empty-hint'}" style="max-height: max(160px, calc(100vh - ${figCanvasHeightPx + explainOffset}px));">
        ${
          existingMd
            ? renderMarkdownToHtml(existingMd)
            : `点击上方按钮，AI 导师将自动结合【完整图注】与【正文 ${fig.referencingParagraphIds.length} 个实验结果段落】${
                currentSettings.enableVision ? '及【高清原图像素】' : ''
              }，为你逐个子图 (a/b/c...) 拆解实验分组、坐标含义与最终结论。`
        }
      </div>
    </div>
  `;

  const imgEl = $('panel-hd-img') as HTMLImageElement;
  const wrapEl = $('fig-canvas-wrap');
  const explainEl = $('figure-explain-output');
  const fitBtn = $('btn-fig-zoom-fit');
  const readoutEl = $('fig-zoom-readout');

  const applyZoomUi = () => {
    fitBtn.classList.toggle('primary', figZoomMode === 'fit');
    wrapEl.classList.toggle('percent-mode', figZoomMode === 'percent');
    imgEl.classList.toggle('fit-mode', figZoomMode === 'fit');
    if (figZoomMode === 'fit') {
      imgEl.style.width = '';
      imgEl.style.height = '';
      readoutEl.textContent = '适应';
    } else {
      imgEl.style.width = `${currentZoomPercent}%`;
      imgEl.style.height = 'auto';
      readoutEl.textContent = `${currentZoomPercent}%`;
    }
  };

  const applyHeightPx = (nextH: number) => {
    figCanvasHeightPx = clampFigHeight(nextH);
    wrapEl.style.height = `${figCanvasHeightPx}px`;
    const curOffset =
      currentTopbarMode === 'fullscreen' ? 170 : currentTopbarMode === 'compact' ? 210 : 350;
    explainEl.style.maxHeight = `max(160px, calc(100vh - ${figCanvasHeightPx + curOffset}px))`;
  };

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

  $('btn-fig-zoom-out').addEventListener('click', () => {
    if (figZoomMode === 'fit') {
      currentZoomPercent = 80;
    } else {
      currentZoomPercent = Math.max(30, currentZoomPercent - 20);
    }
    figZoomMode = 'percent';
    applyZoomUi();
  });

  $('btn-fig-zoom-in').addEventListener('click', () => {
    if (figZoomMode === 'fit') {
      currentZoomPercent = 120;
    } else {
      currentZoomPercent = Math.min(300, currentZoomPercent + 20);
    }
    figZoomMode = 'percent';
    applyZoomUi();
  });

  fitBtn.addEventListener('click', () => {
    figZoomMode = 'fit';
    applyZoomUi();
  });

  // Ctrl + wheel smooth zoom inside figure canvas
  wrapEl.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 15 : -15;
      if (figZoomMode === 'fit') {
        currentZoomPercent = delta > 0 ? 115 : 85;
      } else {
        currentZoomPercent = Math.max(30, Math.min(300, currentZoomPercent + delta));
      }
      figZoomMode = 'percent';
      applyZoomUi();
    },
    { passive: false }
  );

  // Bidirectional top/bottom drag resize handles
  const bindResizeHandle = (el: HTMLElement, direction: 'top' | 'bottom') => {
    let startY: number | null = null;
    let startH = figCanvasHeightPx;
    let collapsedOnce = false;

    el.addEventListener('pointerdown', (e) => {
      startY = e.clientY;
      startH = figCanvasHeightPx;
      collapsedOnce = false;
      el.classList.add('dragging');
      el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (startY === null) return;
      const dy = e.clientY - startY;
      const nextH = direction === 'bottom' ? startH + dy : startH - dy;
      applyHeightPx(nextH);
      if (direction === 'top' && dy < -55 && currentTopbarMode === 'normal' && !collapsedOnce) {
        collapsedOnce = true;
        setTopbarMode('compact');
        applyHeightPx(nextH);
      }
    });
    const endResize = () => {
      startY = null;
      el.classList.remove('dragging');
    };
    el.addEventListener('pointerup', endResize);
    el.addEventListener('pointercancel', endResize);
  };
  bindResizeHandle($('fig-resize-top'), 'top');
  bindResizeHandle($('fig-resize-bottom'), 'bottom');

  $('btn-scroll-to-fig').addEventListener('click', () => {
    sendMessageToActiveTab({ type: 'SCROLL_TO_FIGURE', figureId: fig.id });
  });

  $('btn-translate-fig-caption').addEventListener('click', () => {
    translateCurrentFigureCaption(fig);
  });

  $('btn-explain-current-fig').addEventListener('click', () => {
    analyzeSingleFigure(fig.id);
  });
}

async function translateCurrentFigureCaption(fig: ExtractedPaper['figures'][number]) {
  if (!currentPaper || !currentCache) return;
  const targetLang = currentSettings.translateTargetLang || 'zh-CN';
  const existing = currentCache.figureCaptionTranslations?.[fig.id];

  if (existing && existing.lang === targetLang && existing.captionText) {
    if (hiddenFigTransIds.has(fig.id)) {
      hiddenFigTransIds.delete(fig.id);
    } else {
      hiddenFigTransIds.add(fig.id);
    }
    renderFiguresPane();
    return;
  }

  const btn = document.getElementById('btn-translate-fig-caption') as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ 翻译中...';
  }
  try {
    const [titleRes, captionRes] = await Promise.all([
      fig.title ? translateSingleText(fig.title, targetLang, currentSettings) : Promise.resolve({ translatedText: '' }),
      translateSingleText(fig.caption, targetLang, currentSettings),
    ]);
    if (!currentCache.figureCaptionTranslations) currentCache.figureCaptionTranslations = {};
    currentCache.figureCaptionTranslations[fig.id] = {
      lang: targetLang,
      titleText: titleRes.translatedText || '',
      captionText: captionRes.translatedText || '',
    };
    hiddenFigTransIds.delete(fig.id);
    await savePaperCache(currentCache);
    renderFiguresPane();
  } catch (err) {
    showBanner(`❌ 图注翻译失败：${(err as Error).message || err}`, { error: true });
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🌐 翻译图注';
    }
  }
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
      paperKey: currentPaper?.cacheKey,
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
  if (!currentCache?.figures[figureId] && hasAiCredentials(currentSettings)) {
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
      paperKey: currentPaper?.cacheKey,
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
    const emptyHint = !currentPaper && !currentPdfViewerMeta
      ? '请先在左侧打开一篇英文论文网页，或点击原生 PDF 标签页中的「📖 用 PaperMentor 阅读器打开」。'
      : `暂无${selectedHighlightColorFilter === 'all' ? '' : '该颜色的'}划线或备注。<br/><br/>💡 <b>用法：</b>直接在左侧论文或 PaperMentor PDF 阅读器中拖选任意文字，点击颜色圆点或「📝 备注」即可永久保存并支持精准定位！`;
    listEl.innerHTML = `<div class="empty-hint">${emptyHint}</div>`;
    return;
  }

  const activeStorageKey = currentPaper?.cacheKey || currentPdfViewerMeta?.paperKey || '';

  listEl.innerHTML = filtered
    .slice()
    .sort((a, b) => {
      if (a.sourceType !== b.sourceType) return a.sourceType === 'pdf' ? 1 : -1;
      if (a.sourceType === 'pdf') return (a.pageNumber || 1) - (b.pageNumber || 1);
      return (a.paragraphIndex || 9999) - (b.paragraphIndex || 9999) || a.startOffset - b.startOffset;
    })
    .map((ann) => {
      const ci = colorInfo[ann.color] || colorInfo.yellow;
      const isPdf = ann.sourceType === 'pdf';
      const locText = isPdf
        ? `PDF 第 ${ann.pageNumber || 1} 页${ann.attachmentTitle ? ' · ' + ann.attachmentTitle.slice(0, 16) : ''}`
        : ann.paragraphIndex
          ? `P${ann.paragraphIndex}${ann.sectionTitle ? ' · ' + ann.sectionTitle : ''}`
          : ann.sectionTitle || '正文位置';

      return `
        <div class="ann-card color-${ann.color}">
          <div class="ann-card-head">
            <span class="badge ${isPdf ? 'ann-pdf-badge' : 'badge-slate'}">${isPdf ? '📖 ' : ''}${ci.dot} ${ci.label} · ${escapeHtml(locText)}</span>
            <span style="color:#94a3b8;">${new Date(ann.updatedAt).toLocaleDateString('zh-CN')}</span>
          </div>
          <div class="ann-quote">“${escapeHtml(ann.exact)}”</div>
          <textarea class="ann-note-input" rows="2" data-ann-input="${escapeHtml(ann.id)}" placeholder="在此补充或修改你的研读备注...">${escapeHtml(ann.note)}</textarea>
          <div class="ann-actions">
            <button type="button" class="mini-btn" data-ann-locate="${escapeHtml(ann.id)}">${isPdf ? '📍 PDF定位' : '📍 网页定位'}</button>
            <button type="button" class="mini-btn" data-ann-ask="${escapeHtml(ann.id)}">🎙️ 问导师</button>
            <button type="button" class="mini-btn primary" data-ann-save="${escapeHtml(ann.id)}">💾 保存备注</button>
            <button type="button" class="mini-btn" style="color:#dc2626;margin-left:auto;" data-ann-del="${escapeHtml(ann.id)}">🗑️</button>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-ann-locate]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-ann-locate');
      const target = currentAnnotations.find((a) => a.id === id);
      if (!target) return;

      if (target.sourceType === 'pdf' && target.sourceUrl) {
        const viewerUrl = buildPaperMentorPdfViewerUrl({
          src: target.sourceUrl,
          paperKey: target.cacheKey,
          attId: target.attachmentId,
          title: target.attachmentTitle,
          highlightId: target.id,
          pageNumber: target.pageNumber || 1,
        });
        const res = await openOrFocusTabAndSend<{ ok: boolean }>(
          viewerUrl,
          {
            type: 'PDF_LOCATE_HIGHLIGHT',
            highlightId: target.id,
            pageNumber: target.pageNumber || 1,
            exact: target.exact,
          },
          true
        );
        // Also try matching an open pdf-viewer tab with the same src param even without hl/page params
        if (!res.ok) {
          const allTabs = await chrome.tabs.query({});
          const base = chrome.runtime.getURL('pdf-viewer.html');
          const hit = allTabs.find((t) => {
            if (!t.url?.startsWith(base)) return false;
            try {
              return normalizeUrlForMatch(new URL(t.url).searchParams.get('src') || '') === normalizeUrlForMatch(target.sourceUrl || '');
            } catch {
              return false;
            }
          });
          if (hit?.id) {
            await chrome.tabs.update(hit.id, { active: true });
            await sendMessageToTabId(hit.id, {
              type: 'PDF_LOCATE_HIGHLIGHT',
              highlightId: target.id,
              pageNumber: target.pageNumber || 1,
              exact: target.exact,
            }, false);
          }
        }
        showBanner(`📍 已定位至 PDF 第 ${target.pageNumber || 1} 页！`);
        return;
      }

      const targetUrl = target.sourceUrl || currentPaper?.url;
      const res = await openOrFocusTabAndSend<{ ok: boolean; method?: string }>(targetUrl, {
        type: 'LOCATE_HIGHLIGHT',
        highlightId: target.id,
        exact: target.exact,
        prefix: target.prefix,
        suffix: target.suffix,
        paragraphId: target.paragraphId,
        startOffset: target.startOffset,
        endOffset: target.endOffset,
      });
      if (res.resp?.ok) {
        showBanner(`📍 已精准定位到原文（${res.resp.method === 'mark' ? '高亮标记' : res.resp.method === 'text_quote' ? '原文文本锚点' : '所属段落'}）！`);
      } else {
        showBanner('⚠️ 未能在页面中匹配到该段文字，请确认论文页面已完整加载后重试。', { error: true });
      }
    });
  });

  listEl.querySelectorAll('[data-ann-save]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-ann-save');
      const target = currentAnnotations.find((a) => a.id === id);
      const saveKey = target?.cacheKey || activeStorageKey;
      const textarea = listEl.querySelector(
        `[data-ann-input="${CSS.escape(id || '')}"]`
      ) as HTMLTextAreaElement | null;
      if (!target || !textarea || !saveKey) return;
      const updated: PaperHighlightNote = {
        ...target,
        note: textarea.value.trim(),
        updatedAt: Date.now(),
      };
      currentAnnotations = await upsertPaperAnnotation(saveKey, updated);
      renderAnnotationsPane();
      showBanner('💾 备注已保存，并已同步到左侧论文/PDF 气泡！');
    });
  });

  listEl.querySelectorAll('[data-ann-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-ann-del');
      const target = currentAnnotations.find((a) => a.id === id);
      const delKey = target?.cacheKey || activeStorageKey;
      if (!id || !delKey) return;
      currentAnnotations = await deletePaperAnnotation(delKey, id);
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
  const qaChk = document.getElementById('chk-include-att-qa') as HTMLInputElement | null;
  if (!listEl || !badgeEl || !currentPaper || !currentCache) return;

  updateTabBadges();
  if (qaChk) {
    qaChk.checked = currentCache.includeAttachmentsInQa !== false;
  }

  const atts = currentPaper.attachments || [];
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
              ${
                att.fileType === 'pdf'
                  ? `<button type="button" class="mini-btn" style="border-color:#6366f1;color:#4338ca;background:#eef2ff;" data-att-open-pdf="${escapeHtml(att.id)}">📖 阅读器打开（可批注）</button>`
                  : ''
              }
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
  listEl.querySelectorAll('[data-att-open-pdf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-att-open-pdf');
      const att = currentPaper?.attachments.find((a) => a.id === id);
      if (att && currentPaper) {
        openUrlInPaperMentorPdfViewer({
          src: att.url,
          paperKey: currentPaper.cacheKey,
          attId: att.id,
          title: att.title,
        });
      }
    });
  });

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

  renderReferencesSection();
}

function getFilteredReferences() {
  const allRefs = currentPaper?.references || [];
  const raw = refSearchQuery.trim();
  const numOnlyMatch = raw.match(/^\[?\s*(\d+)\s*\]?$/);
  const q = raw.toLowerCase();

  return allRefs.filter((r) => {
    if (refScopeFilter === 'intro' && !r.citedInIntro) return false;
    if (!raw) return true;
    // Pure number query (e.g. "16" or "[16]") matches ONLY the reference index, never year "2016"
    if (numOnlyMatch) {
      return r.index === Number(numOnlyMatch[1]);
    }
    const haystack = `${r.title || ''} ${r.firstAuthor || ''} ${r.journal || ''} ${r.year || ''} ${r.doi || ''} ${r.rawText || ''}`.toLowerCase();
    return haystack.includes(q);
  });
}

function jumpToMatchingReference() {
  const inputEl = document.getElementById('ref-search-input') as HTMLInputElement | null;
  if (inputEl) refSearchQuery = inputEl.value || '';
  renderReferencesSection();
  const listEl = document.getElementById('references-list');
  const firstCard = document.querySelector('#references-list .ref-card') as HTMLElement | null;
  if (!firstCard) {
    showBanner(refSearchQuery.trim() ? `未找到匹配「${refSearchQuery.trim()}」的参考文献。` : '请输入文献编号或关键词后再定位。', { error: true });
    return;
  }
  if (listEl) {
    listEl.scrollTop = 0;
  }
  firstCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  firstCard.classList.remove('ref-card-flash');
  void firstCard.offsetWidth;
  firstCard.classList.add('ref-card-flash');
  window.setTimeout(() => firstCard.classList.remove('ref-card-flash'), 2000);
}

function renderReferencesSection() {
  const listEl = document.getElementById('references-list');
  const badgeEl = document.getElementById('ref-count-badge');
  if (!listEl || !badgeEl || !currentPaper || !currentCache) return;

  const allRefs = currentPaper.references || [];
  const filtered = getFilteredReferences();
  const introCount = allRefs.filter((r) => r.citedInIntro).length;

  badgeEl.textContent =
    allRefs.length > 0
      ? `共 ${allRefs.length} 篇（显示 ${filtered.length}${introCount > 0 ? ` · 引言 ${introCount}` : ''}）`
      : '0 篇';

  if (allRefs.length === 0) {
    listEl.innerHTML =
      '<div class="empty-hint">当前网页暂未解析到参考文献列表（提示：部分期刊将 References 折叠在页尾，可向下滚动网页后点顶部「🔄」重试；数据可用性编号已统一移至「方法拆解」模块）。</div>';
    return;
  }

  if (filtered.length === 0) {
    listEl.innerHTML = '<div class="empty-hint">没有匹配当前搜索/筛选条件的参考文献（若输入的是编号且不在「仅引言引用」内，可切换回「全部」）。</div>';
    return;
  }

  const targetLang = currentSettings.translateTargetLang || 'zh-CN';

  listEl.innerHTML = filtered
    .map((ref) => {
      const extUrl = buildReferenceExternalUrl(ref);
      const displayTitle = (ref.title || ref.rawText || `Reference ${ref.index}`).trim();
      const metaParts = [ref.firstAuthor, ref.journal, ref.year].filter(Boolean).map((x) => escapeHtml(String(x)));
      const cachedTrans = currentCache!.referenceTranslations?.[ref.refId];
      const hasTrans = Boolean(cachedTrans && cachedTrans.lang === targetLang && cachedTrans.text);
      const isTransLoading = translatingRefIds.has(ref.refId);

      const cachedSummary = currentCache!.referenceSummaries?.[ref.refId];
      const isSumLoading = summarizingRefIds.has(ref.refId);

      const cachedAbsTrans = cachedSummary?.abstractTranslation;
      const hasAbsTrans = Boolean(cachedAbsTrans && cachedAbsTrans.lang === targetLang && cachedAbsTrans.text);
      const showAbsTrans = hasAbsTrans && !hiddenRefAbsTransIds.has(ref.refId);
      const isAbsTransLoading = translatingRefAbsIds.has(ref.refId);

      const transHtml = hasTrans
        ? `<div class="ref-trans-line">🌐 ${escapeHtml(cachedTrans!.text)}</div>`
        : '';

      const abstractSectionHtml = cachedSummary?.abstract
        ? `<details class="ref-abstract-details" ${showAbsTrans ? 'open' : ''}>
            <div class="ref-abstract-head">
              <summary>查看英文原摘要 (${cachedSummary.abstract.length} 字符)</summary>
              <button type="button" class="mini-btn" data-ref-abs-trans="${escapeHtml(ref.refId)}" ${isAbsTransLoading ? 'disabled' : ''}>
                ${isAbsTransLoading ? '⏳ 译中' : showAbsTrans ? '🙈 藏译文' : '🌐 翻译摘要'}
              </button>
            </div>
            <div class="ref-abstract-body">${escapeHtml(cachedSummary.abstract)}</div>
            ${
              showAbsTrans
                ? `<div class="ref-abstract-trans"><span class="para-trans-label">🌐 ${escapeHtml(getLanguageLabel(targetLang))}</span>${escapeHtml(cachedAbsTrans!.text)}</div>`
                : ''
            }
          </details>`
        : '';

      const summaryHtml = cachedSummary?.summary
        ? `<div class="ref-summary-box">
            <div class="ref-summary-meta">📖 摘要解读 · 来源：${escapeHtml(cachedSummary.source || 'Context')}${
              typeof cachedSummary.citedByCount === 'number' ? ` · 被引 ${cachedSummary.citedByCount}` : ''
            }</div>
            <div>${escapeHtml(cachedSummary.summary)}</div>
            ${abstractSectionHtml}
          </div>`
        : '';

      return `
        <div class="ref-card" data-ref-card="${escapeHtml(ref.refId)}">
          <div class="ref-card-head">
            <span class="ref-num-badge">[${ref.index}]</span>
            <div class="ref-link-wrap">
              <a class="ref-title-link" href="${escapeHtml(extUrl)}" target="_blank" rel="noopener" title="新窗口打开该参考文献">${escapeHtml(displayTitle)} ↗</a>
              <div class="ref-meta-line">
                ${metaParts.length > 0 ? `<span>${metaParts.join(' · ')}</span>` : ''}
                ${ref.doi ? `<span>DOI: ${escapeHtml(ref.doi)}</span>` : ''}
                ${ref.citedInIntro ? '<span class="ref-intro-pill">Intro</span>' : ''}
              </div>
              <div class="ref-actions">
                <button type="button" class="mini-btn" data-ref-trans="${escapeHtml(ref.refId)}" ${isTransLoading ? 'disabled' : ''}>
                  ${isTransLoading ? '⏳ 译中' : hasTrans ? '🔄 重译' : '🌐 翻译'}
                </button>
                <button type="button" class="mini-btn primary" data-ref-summary="${escapeHtml(ref.refId)}" ${isSumLoading ? 'disabled' : ''}>
                  ${isSumLoading ? '⏳ 解读中' : cachedSummary?.summary ? '🔄 重读摘要' : '📖 摘要解读'}
                </button>
                <a class="mini-btn" href="${escapeHtml(extUrl)}" target="_blank" rel="noopener">↗ 打开文献</a>
              </div>
              ${transHtml}
              ${summaryHtml}
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-ref-trans]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const refId = btn.getAttribute('data-ref-trans');
      if (refId) translateSingleReference(refId);
    });
  });

  listEl.querySelectorAll('[data-ref-summary]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const refId = btn.getAttribute('data-ref-summary');
      if (refId) summarizeReferenceItem(refId);
    });
  });

  listEl.querySelectorAll('[data-ref-abs-trans]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const refId = btn.getAttribute('data-ref-abs-trans');
      if (refId) translateReferenceAbstract(refId);
    });
  });
}

async function translateReferenceAbstract(refId: string) {
  if (!currentPaper || !currentCache) return;
  const sumItem = currentCache.referenceSummaries?.[refId];
  if (!sumItem?.abstract) return;
  const targetLang = currentSettings.translateTargetLang || 'zh-CN';
  const existing = sumItem.abstractTranslation;

  if (existing && existing.lang === targetLang && existing.text) {
    if (hiddenRefAbsTransIds.has(refId)) {
      hiddenRefAbsTransIds.delete(refId);
    } else {
      hiddenRefAbsTransIds.add(refId);
    }
    renderReferencesSection();
    return;
  }

  translatingRefAbsIds.add(refId);
  renderReferencesSection();
  try {
    const res = await translateSingleText(sumItem.abstract, targetLang, currentSettings);
    sumItem.abstractTranslation = { lang: targetLang, text: res.translatedText };
    hiddenRefAbsTransIds.delete(refId);
    await savePaperCache(currentCache);
  } catch (err) {
    showBanner(`❌ 英文摘要翻译失败：${(err as Error).message || err}`, { error: true });
  } finally {
    translatingRefAbsIds.delete(refId);
    renderReferencesSection();
  }
}

async function translateSingleReference(refId: string) {
  if (!currentPaper || !currentCache) return;
  const ref = currentPaper.references.find((r) => r.refId === refId);
  if (!ref) return;
  const targetLang = currentSettings.translateTargetLang || 'zh-CN';
  const sourceText = (ref.title || ref.rawText || '').trim();
  if (!sourceText) return;

  translatingRefIds.add(refId);
  renderReferencesSection();
  try {
    const res = await translateSingleText(sourceText, targetLang, currentSettings);
    if (!currentCache.referenceTranslations) currentCache.referenceTranslations = {};
    currentCache.referenceTranslations[refId] = {
      lang: targetLang,
      text: res.translatedText,
    };
    await savePaperCache(currentCache);
  } catch (err) {
    showBanner(`❌ 参考文献 [${ref.index}] 翻译失败：${(err as Error).message || err}`, { error: true });
  } finally {
    translatingRefIds.delete(refId);
    renderReferencesSection();
  }
}

async function batchTranslateVisibleReferences() {
  if (!currentPaper || !currentCache) return;
  const targetLang = currentSettings.translateTargetLang || 'zh-CN';
  const filtered = getFilteredReferences();
  const pending = filtered
    .filter((r) => {
      const cached = currentCache!.referenceTranslations?.[r.refId];
      return !cached || cached.lang !== targetLang || !cached.text;
    })
    .slice(0, 25);

  if (pending.length === 0) {
    showBanner('✅ 当前可见参考文献均已翻译（如需重译请点单条「重译」）。');
    return;
  }

  const btn = document.getElementById('btn-ref-batch-translate') as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = true;
    btn.textContent = `⏳ 翻译中 (${pending.length})...`;
  }
  showBanner(`🌐 正在批量翻译 ${pending.length} 条参考文献标题...`);
  try {
    const translatedList = await translateBatchTexts(
      pending.map((r) => (r.title || r.rawText || '').trim()),
      targetLang,
      currentSettings
    );
    if (!currentCache.referenceTranslations) currentCache.referenceTranslations = {};
    pending.forEach((r, idx) => {
      const t = translatedList[idx];
      if (t) {
        currentCache!.referenceTranslations![r.refId] = { lang: targetLang, text: t };
      }
    });
    await savePaperCache(currentCache);
    renderReferencesSection();
    showBanner(`✅ 已完成 ${pending.length} 条参考文献标题翻译并缓存！`);
  } catch (err) {
    showBanner(`❌ 批量翻译参考文献失败：${(err as Error).message || err}`, { error: true });
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🌐 批量翻译';
    }
  }
}

async function summarizeReferenceItem(refId: string) {
  if (!currentPaper || !currentCache) return;
  if (!ensureApiKeyOrOpenSettings()) return;
  const ref = currentPaper.references.find((r) => r.refId === refId);
  if (!ref) return;

  summarizingRefIds.add(refId);
  renderReferencesSection();
  showBanner(`📖 正在拉取 [${ref.index}] 真实摘要并生成中文解读...`);
  try {
    const meta = await fetchReferenceRealAbstract(ref);
    const citing = findCitingSentencesInPaper(currentPaper, ref.index, 3);
    const summary = await streamLlmCompletion({
      settings: currentSettings,
      paperKey: currentPaper.cacheKey,
      temperature: 0.25,
      messages: buildReferenceSummaryMessages(currentPaper, ref, meta.abstract, citing),
    });

    if (!currentCache.referenceSummaries) currentCache.referenceSummaries = {};
    currentCache.referenceSummaries[refId] = {
      summary: summary.trim(),
      abstract: meta.abstract || undefined,
      citedByCount: meta.citedByCount,
      source: meta.source,
      updatedAt: Date.now(),
    };
    await savePaperCache(currentCache);
    showBanner(`✅ 已完成参考文献 [${ref.index}] 摘要解读（来源：${meta.source}）。`);
  } catch (err) {
    showBanner(`❌ 参考文献 [${ref.index}] 解读失败：${(err as Error).message || err}`, { error: true });
  } finally {
    summarizingRefIds.delete(refId);
    renderReferencesSection();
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
      paperKey: currentPaper?.cacheKey,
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
  const scriptBtn = document.getElementById('btn-export-ppt-script') as HTMLButtonElement | null;
  const scriptWordBtn = document.getElementById('btn-export-ppt-script-word') as HTMLButtonElement | null;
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
    if (scriptBtn) scriptBtn.disabled = true;
    if (scriptWordBtn) scriptWordBtn.disabled = true;
    litDrawer.classList.add('hidden');
    previewContainer.classList.add('hidden');
    return;
  }

  genBtn.textContent = '🔄 重新生成全篇学术 PPT';
  exportBtn.disabled = false;
  if (scriptBtn) scriptBtn.disabled = false;
  if (scriptWordBtn) scriptWordBtn.disabled = false;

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
            : s.kind === 'author_background'
              ? '作者简介'
              : s.kind === 'paper_overview'
                ? '内容总览'
                : s.kind === 'closing_qa'
                  ? '致谢Q&A'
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

  if (slide.kind === 'author_background' && slide.authorProfile) {
    const ap = slide.authorProfile;
    const linksHtml = (ap.profileLinks || [])
      .map(
        (l) =>
          `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener">↗ ${escapeHtml(l.label)}</a>`,
      )
      .join('');
    canvasEl.innerHTML = `
      <span class="ppt-preview-badge">${escapeHtml(slide.sectionTag)}</span>
      <div class="ppt-preview-title">${escapeHtml(slide.actionTitle)}</div>
      <div class="ppt-author-preview mt-6">
        <div class="ppt-author-left">
          <img class="ppt-author-avatar" src="${escapeHtml(ap.photoDataUrl || '')}" alt="${escapeHtml(ap.name)}" />
          <div style="font-weight:700;font-size:11.5px;color:#0f172a;">${escapeHtml(ap.name)}</div>
          ${ap.hIndex !== undefined ? `<span class="badge badge-teal">h-index ${ap.hIndex}</span>` : ''}
          ${ap.citedByCount !== undefined ? `<span class="badge badge-slate">被引 ${ap.citedByCount}</span>` : ''}
          <button type="button" id="btn-upload-author-photo" class="mini-btn" style="font-size:10px;padding:2px 6px;">📷 替换照片</button>
        </div>
        <div class="ppt-author-right">
          ${ap.affiliation ? `<div style="font-weight:600;color:#0f766e;margin-bottom:4px;">${escapeHtml(ap.affiliation)}</div>` : ''}
          <ul class="ppt-preview-bullets">${(ap.bioHighlights || slide.bullets || []).map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>
          ${ap.researchTopics?.length ? `<div style="font-size:10.5px;color:#475569;margin-top:4px;"><b>研究方向：</b>${escapeHtml(ap.researchTopics.join(' · '))}</div>` : ''}
          ${linksHtml ? `<div class="ppt-author-links">${linksHtml}</div>` : ''}
        </div>
      </div>
    `;
    document.getElementById('btn-upload-author-photo')?.addEventListener('click', () => {
      document.getElementById('input-author-photo')?.click();
    });
  } else if (slide.kind === 'paper_overview' && slide.overviewQuadrants) {
    const ov = slide.overviewQuadrants;
    const renderList = (arr: string[]) =>
      `<ul style="margin:0 0 0 14px;padding:0;">${arr.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>`;
    canvasEl.innerHTML = `
      <span class="ppt-preview-badge">${escapeHtml(slide.sectionTag)}</span>
      <div class="ppt-preview-title">${escapeHtml(slide.actionTitle)}</div>
      <div class="ppt-quad-grid">
        <div class="ppt-quad-card" style="border-top:3px solid #2563eb;"><div class="ppt-quad-title" style="color:#1d4ed8;">01 · 研究进展与痛点</div>${renderList(ov.progress)}</div>
        <div class="ppt-quad-card" style="border-top:3px solid #0d9488;"><div class="ppt-quad-title" style="color:#0f766e;">02 · 本文主要结论</div>${renderList(ov.conclusions)}</div>
        <div class="ppt-quad-card" style="border-top:3px solid #0f172a;"><div class="ppt-quad-title" style="color:#0f172a;">03 · 方法与技术路线</div>${renderList(ov.methods)}</div>
        <div class="ppt-quad-card" style="border-top:3px solid #d97706;"><div class="ppt-quad-title" style="color:#b45309;">04 · 本研究局限性</div>${renderList(ov.limitations)}</div>
      </div>
    `;
  } else if (slide.kind === 'closing_qa') {
    canvasEl.innerHTML = `
      <div class="ppt-closing-box">
        <div style="font-size:20px;font-weight:800;letter-spacing:1px;">THANK YOU &amp; Q&amp;A</div>
        <div style="font-size:13.5px;color:#99f6e4;margin-top:6px;">${escapeHtml(slide.actionTitle)}</div>
        ${slide.subtitle ? `<div style="font-size:10.5px;color:#cbd5e1;margin-top:6px;">${escapeHtml(slide.subtitle)}</div>` : ''}
        <ul style="text-align:left;font-size:11px;color:#f1f5f9;margin:10px auto 0 auto;max-width:92%;line-height:1.5;">
          ${(slide.bullets || []).map((b) => `<li>${escapeHtml(b)}</li>`).join('')}
        </ul>
      </div>
    `;
  } else {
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
  }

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

/* ==================== TAB 8: DEDUPLICATED EXPORT, ZOTERO & SOCRATIC ==================== */
function renderExportAndLabPane() {
  if (!currentCache) return;
  const labOut = document.getElementById('lab-meeting-output');
  const labBtn = document.getElementById('btn-run-lab-meeting');
  if (labOut && labBtn) {
    if (currentCache.labMeetingMarkdown) {
      labOut.classList.remove('hidden');
      labOut.innerHTML = renderMarkdownToHtml(currentCache.labMeetingMarkdown);
      labBtn.textContent = '🔄 重新生成组会 PPT 提纲与讲稿';
    } else {
      labOut.classList.add('hidden');
      labBtn.textContent = '🎤 生成组会汇报提纲与讲稿';
    }
  }

  renderChatMessages();
  renderSocraticPane();
}

function handleExportPptScriptMd() {
  if (!currentPaper || !currentCache?.pptDeck?.slides?.length) {
    showBanner('请先点击「✨ 一键生成全 Figure 汇报 PPT」，再导出全部口述讲稿。', { error: true });
    return;
  }
  persistCurrentPptNotesSilently();
  const deck = currentCache.pptDeck;
  const lines: string[] = [
    `# ${currentPaper.title} — 组会汇报全套口述讲稿`,
    '',
    `- **期刊**：${currentPaper.journal || currentPaper.publisher}`,
    currentPaper.doi ? `- **DOI**：${currentPaper.doi}` : '',
    `- **页数**：共 ${deck.slides.length} 页`,
    '',
    '---',
    '',
  ].filter(Boolean);

  for (const s of deck.slides) {
    lines.push(`## 第 ${s.slideIndex} 页 · [${s.sectionTag}] ${s.actionTitle}`);
    if (s.subtitle) lines.push(`*${s.subtitle}*`);
    if (s.bullets?.length) {
      lines.push('');
      for (const b of s.bullets) lines.push(`- ${b}`);
    }
    if (s.speakerNotes) {
      lines.push('', `> 🎙️ **演讲思路与口述话术**：\n> ${s.speakerNotes.replace(/\n/g, '\n> ')}`);
    }
    lines.push('', '---', '');
  }

  const md = lines.join('\n');
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(currentPaper.title || 'paper').replace(/[^a-zA-Z0-9\u4e00-\u9fa5\-_]+/g, '_').slice(0, 42)}_讲稿.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
  showBanner(`📄 已导出全部 ${deck.slides.length} 页演讲口述讲稿 (.md)！`);
}

function getSelectedZoteroModules(): ZoteroNoteModuleKey[] {
  const checked: ZoteroNoteModuleKey[] = [];
  document.querySelectorAll('#export-module-checks input[data-zotero-mod]').forEach((el) => {
    const inp = el as HTMLInputElement;
    if (inp.checked) {
      const key = inp.getAttribute('data-zotero-mod') as ZoteroNoteModuleKey | null;
      if (key) checked.push(key);
    }
  });
  return checked;
}

function showZoteroToast(
  text: string,
  sessionID?: string,
  targets?: ZoteroTargetCollection[],
  baseUrl?: string
) {
  const bar = document.getElementById('zotero-toast-bar');
  const textEl = document.getElementById('zotero-toast-text');
  const sel = document.getElementById('sel-zotero-target') as HTMLSelectElement | null;
  if (!bar || !textEl || !sel) return;

  textEl.textContent = text;
  if (sessionID && Array.isArray(targets) && targets.length > 0) {
    lastZoteroSessionId = sessionID;
    lastZoteroBaseUrl = baseUrl;
    sel.innerHTML = targets
      .map(
        (t) =>
          `<option value="${escapeHtml(t.id)}">${'　'.repeat(Math.min(3, t.level))}${escapeHtml(t.name)}</option>`
      )
      .join('');
    sel.classList.remove('hidden');
  } else {
    lastZoteroSessionId = null;
    lastZoteroBaseUrl = undefined;
    sel.classList.add('hidden');
  }
  bar.classList.remove('hidden');
  if (zoteroToastHideTimer !== null) window.clearTimeout(zoteroToastHideTimer);
  zoteroToastHideTimer = window.setTimeout(() => {
    bar.classList.add('hidden');
  }, 8500);
}

async function savePaperToZoteroAction(modules: ZoteroNoteModuleKey[], fallbackToBib = true) {
  if (!currentPaper) {
    showBanner('请先打开一篇学术论文网页后再保存到 Zotero。', { error: true });
    return;
  }

  const notes = currentCache
    ? buildZoteroChildNotesHtml(currentPaper, currentCache, currentAnnotations, modules)
    : [];
  const oaPdfUrl = currentMetrics?.oaPdfUrl || undefined;

  showBanner('📚 正在连接本地 Zotero 桌面客户端...');
  let resp: ZoteroSaveResult | undefined;
  let bgError = '';

  // Primary channel: background service worker
  try {
    resp = (await chrome.runtime.sendMessage({
      type: 'ZOTERO_SAVE_PAPER',
      paper: currentPaper,
      oaPdfUrl,
      notes,
    })) as ZoteroSaveResult | undefined;
  } catch (err) {
    bgError = (err as Error)?.message || String(err);
  }

  // Fallback channel: direct fetch from sidepanel context (bypasses sleeping/blocked SW)
  if (!resp?.ok) {
    try {
      const directResp = await savePaperToZoteroDesktop(currentPaper, {
        oaPdfUrl,
        notes,
      });
      if (directResp.ok || !resp) {
        resp = directResp;
      } else if (directResp.detail && !resp.detail) {
        resp.detail = directResp.detail;
      }
    } catch (err) {
      if (!resp) {
        resp = {
          ok: false,
          noteCount: 0,
          error: 'ZOTERO_NOT_RUNNING',
          detail: bgError || (err as Error)?.message || String(err),
        };
      }
    }
  }

  if (resp?.ok) {
    const colName = resp.collectionName || '我的文库';
    const noteHint = resp.noteCount > 0 ? `（附 ${resp.noteCount} 条子笔记）` : '';
    showBanner(`✅ 已直接存入 Zotero 目录「${colName}」${noteHint}！`);
    showZoteroToast(`✅ 已存入 Zotero「${colName}」${noteHint}`, resp.sessionID, resp.targets, resp.baseUrl);
    return;
  }

  const detailHint = resp?.detail ? `（原因：${resp.detail}）` : '';
  if (resp?.error === 'ZOTERO_NOT_RUNNING' && fallbackToBib) {
    downloadCitationFile(buildBibtexCitation(currentPaper), currentPaper.title || 'paper', 'bib');
    showBanner(`⚠️ 未能连接到运行中的 Zotero 桌面端（端口 23119）${detailHint}，已自动兜底导出 .bib 引文文件。`);
    return;
  }

  showBanner(`❌ Zotero 写入失败：${resp?.error || bgError || '未知错误'}${detailHint}${fallbackToBib ? '，已改为下载 .bib' : ''}`, { error: true });
  if (fallbackToBib) {
    downloadCitationFile(buildBibtexCitation(currentPaper), currentPaper.title || 'paper', 'bib');
  }
}

function switchVoiceSubMode(mode: 'live' | 'socratic') {
  currentVoiceSubMode = mode;
  document.getElementById('btn-voice-sub-live')?.classList.toggle('active', mode === 'live');
  document.getElementById('btn-voice-sub-socratic')?.classList.toggle('active', mode === 'socratic');
  document.getElementById('voice-sub-live-pane')?.classList.toggle('hidden', mode !== 'live');
  document.getElementById('voice-sub-socratic-pane')?.classList.toggle('hidden', mode !== 'socratic');
  if (mode === 'socratic') {
    renderSocraticPane();
  }
}

function renderSocraticPane() {
  const chipsEl = document.getElementById('socratic-focus-chips');
  const listEl = document.getElementById('socratic-qa-list');
  if (!chipsEl || !listEl) return;

  chipsEl.innerHTML = SOCRATIC_FOCUS_OPTIONS.map(
    (opt) =>
      `<button type="button" class="chip ${selectedSocraticFocus === opt.id ? 'active' : ''}" data-soc-focus="${opt.id}" title="${escapeHtml(opt.desc)}">${escapeHtml(opt.label)}</button>`
  ).join('');

  chipsEl.querySelectorAll('[data-soc-focus]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedSocraticFocus = (btn.getAttribute('data-soc-focus') as SocraticFocusArea) || 'all';
      renderSocraticPane();
    });
  });

  const cached = currentCache?.socraticQaByFocus?.[selectedSocraticFocus];
  const items = cached?.items || [];
  if (items.length === 0) {
    const label = SOCRATIC_FOCUS_OPTIONS.find((o) => o.id === selectedSocraticFocus)?.label || '';
    listEl.innerHTML = `<div class="empty-hint">当前维度「${escapeHtml(label)}」尚未生成。<br/>点击上方 <strong>「✨ 生成苏格拉底提问与答辩预案」</strong>，AI 导师将模拟组会 PI / 审稿人给出 5~6 个尖锐追问、引导提示与参考高分回答。</div>`;
    return;
  }

  listEl.innerHTML = items
    .map(
      (it, idx) => `
      <div class="socratic-card">
        <div class="socratic-card-head">
          <span class="badge badge-teal">Q${idx + 1}</span>
          <span class="badge badge-amber">${escapeHtml(it.tag)}</span>
          ${it.relatedRef ? `<span class="badge badge-slate">📍 ${escapeHtml(it.relatedRef)}</span>` : ''}
        </div>
        <div class="socratic-q-text">${escapeHtml(it.question)}</div>
        ${it.socraticHint ? `<div class="socratic-hint-box"><strong>💡 苏格拉底引导思考：</strong>${escapeHtml(it.socraticHint)}</div>` : ''}
        <details class="socratic-answer-details">
          <summary>👁️ 展开参考高分答辩回答</summary>
          <div class="socratic-answer-body">${escapeHtml(it.suggestedAnswer)}</div>
        </details>
        <div class="socratic-card-actions">
          <button type="button" class="mini-btn" data-soc-ask-live="${idx}">💬 发给「实时问导师」继续深挖</button>
        </div>
      </div>`
    )
    .join('');

  listEl.querySelectorAll('[data-soc-ask-live]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-soc-ask-live'));
      const item = items[idx];
      if (!item) return;
      switchVoiceSubMode('live');
      handleAskMentorPrompt(`请用苏格拉底追问带我深挖这个问题：${item.question}`);
    });
  });
}

async function runSocraticGenerator() {
  if (!currentPaper || !currentCache) return;
  if (!ensureApiKeyOrOpenSettings()) return;
  if (isGenerating) return;

  const focus = selectedSocraticFocus;
  const focusLabel = SOCRATIC_FOCUS_OPTIONS.find((o) => o.id === focus)?.label || focus;
  const listEl = document.getElementById('socratic-qa-list');
  if (listEl) {
    listEl.innerHTML = `<div class="empty-hint">🧠 正在围绕「${escapeHtml(focusLabel)}」推演 5~6 个尖锐追问、苏格拉底引导反问与高分答辩参考...</div>`;
  }

  activeAbortController = new AbortController();
  setGeneratingState(true, `正在生成「${focusLabel}」苏格拉底提问与答辩预案...`);
  try {
    const raw = await streamLlmCompletion({
      settings: currentSettings,
      paperKey: currentPaper.cacheKey,
      temperature: 0.35,
      jsonMode: true,
      signal: activeAbortController.signal,
      messages: buildSocraticQaMessages(currentPaper, currentCache, focus),
    });
    const parsed = parseSocraticQaResponse(raw);
    if (parsed.length === 0) {
      throw new Error('模型未返回有效的提问 JSON，请点击重试。');
    }
    if (!currentCache.socraticQaByFocus) currentCache.socraticQaByFocus = {};
    currentCache.socraticQaByFocus[focus] = {
      focus,
      items: parsed,
      generatedAt: Date.now(),
    };
    await savePaperCache(currentCache);
    renderSocraticPane();
    showBanner(`✅ 已生成 ${parsed.length} 个「${focusLabel}」苏格拉底追问与参考回答！`);
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      showBanner('⏹ 已停止生成。');
    } else {
      showBanner(`❌ 生成失败：${(err as Error).message || err}`, { error: true });
    }
    renderSocraticPane();
  } finally {
    setGeneratingState(false);
  }
}

async function runLabMeetingGenerator() {
  if (!currentPaper || !currentCache) return;
  if (!ensureApiKeyOrOpenSettings()) return;
  if (isGenerating) return;

  const labOut = document.getElementById('lab-meeting-output');
  if (!labOut) return;
  labOut.classList.remove('hidden');
  labOut.innerHTML = '<p class="md-p">🎤 正在规划 8~10 页组会 PPT 逻辑、每页配图建议、口述台词及导师防追问锦囊...</p>';

  activeAbortController = new AbortController();
  setGeneratingState(true, '正在生成组会汇报 PPT 提纲与讲稿...');

  try {
    const md = await streamLlmCompletion({
      settings: currentSettings,
      paperKey: currentPaper?.cacheKey,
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
  const box = document.getElementById('chat-messages');
  if (!box) return;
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
      paperKey: currentPaper?.cacheKey,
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
/* ==================== v0.5: METHODS BREAKDOWN (REAGENTS + INSTRUMENTS + SOP) ==================== */
function buildDataAvailabilityCardHtml(): string {
  const specData = currentCache?.methodsBreakdown?.dataAvailability || [];
  const domAccessions = currentPaper?.accessions || [];

  // Deduplicate merged list
  const merged = new Map<string, { database: string; accession: string; description: string; url: string }>();
  for (const d of specData) {
    const key = d.accession.trim().toLowerCase();
    if (!key) continue;
    merged.set(key, {
      database: d.database,
      accession: d.accession,
      description: d.description || 'Data availability 编号',
      url: buildAccessionUrl(d.database, d.accession, d.url),
    });
  }
  for (const fa of domAccessions) {
    const key = fa.accession.trim().toLowerCase();
    if (!key || merged.has(key)) continue;
    merged.set(key, {
      database: fa.database,
      accession: fa.accession,
      description: fa.context || '原文探测数据库编号',
      url: buildAccessionUrl(fa.database, fa.accession, fa.url),
    });
  }

  const items = Array.from(merged.values());
  const daText = currentPaper?.dataAvailabilityText || '';
  const caText = currentPaper?.codeAvailabilityText || '';
  if (items.length === 0 && !daText && !caText) return '';

  const chipsHtml =
    items.length > 0
      ? `<div class="chip-row" style="margin:6px 0;">${items
          .map(
            (it) =>
              `<a class="methods-acc-chip" href="${escapeHtml(it.url)}" target="_blank" rel="noopener" title="新窗口打开 ${escapeHtml(it.database)} ${escapeHtml(it.accession)}">🧬 ${escapeHtml(it.database)}: <b>${escapeHtml(it.accession)}</b> ↗</a>`,
          )
          .join('')}</div>`
      : '';

  const tableHtml =
    items.length > 0 && specData.length > 0
      ? `
        <div class="methods-table-wrap">
          <table class="methods-table">
            <thead><tr><th>数据库</th><th>编号（新窗口直达）</th><th>数据说明</th></tr></thead>
            <tbody>
              ${items
                .map(
                  (it) =>
                    `<tr><td><span class="badge badge-slate">${escapeHtml(it.database)}</span></td><td><a class="methods-ext-link" href="${escapeHtml(it.url)}" target="_blank" rel="noopener">${escapeHtml(it.accession)} ↗</a></td><td>${escapeHtml(it.description)}</td></tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `
      : '';

  const rawDetailsHtml =
    daText || caText
      ? `<details class="fig-caption-details mt-6" style="padding:4px 0;background:transparent;">
          <summary style="font-size:11px;cursor:pointer;color:#475569;">查看原文 Data / Code Availability 声明</summary>
          <div class="fig-caption-body">
            ${daText ? `<p class="md-p"><strong>Data Availability：</strong>${escapeHtml(daText)}</p>` : ''}
            ${caText ? `<p class="md-p"><strong>Code Availability：</strong>${escapeHtml(caText)}</p>` : ''}
          </div>
        </details>`
      : '';

  return `
    <div class="action-card">
      <div class="section-subtitle">🧬 数据与代码可用性（共 ${items.length} 个直达编号）</div>
      ${chipsHtml}
      ${tableHtml}
      ${rawDetailsHtml}
    </div>
  `;
}

function renderMethodsPane() {
  const outEl = document.getElementById('methods-output');
  const copyBtn = document.getElementById('btn-methods-copy-md');
  const csvBtn = document.getElementById('btn-methods-export-csv');
  if (!outEl || !copyBtn || !csvBtn) return;

  const dataAvailHtml = buildDataAvailabilityCardHtml();
  const spec = currentCache?.methodsBreakdown;
  if (!spec) {
    copyBtn.classList.add('hidden');
    csvBtn.classList.add('hidden');
    outEl.innerHTML =
      dataAvailHtml +
      '<div class="empty-hint">点击上方「✨ 一键拆解实验方法」，自动从全文 Methods 与 Data availability 提取可跳转数据库编号、带产品链接的试剂清单表（支持导出 CSV）、仪器软件与分步可执行 SOP。</div>';
    return;
  }

  copyBtn.classList.toggle('hidden', spec.reagents.length === 0);
  csvBtn.classList.toggle('hidden', spec.reagents.length === 0);

  const summaryHtml = spec.summary
    ? `<div class="action-card"><div class="section-subtitle">📌 核心技术路线总览</div><div style="font-size:12px;color:#1e293b;line-height:1.6;">${escapeHtml(spec.summary)}</div></div>`
    : '';

  const reagentsHtml =
    spec.reagents.length > 0
      ? `
        <div class="action-card">
          <div class="section-subtitle">🧫 关键试剂与材料清单（共 ${spec.reagents.length} 项）</div>
          <div class="methods-table-wrap">
            <table class="methods-table">
              <thead><tr><th>类别</th><th>名称</th><th>来源/货号</th><th>用途与浓度</th></tr></thead>
              <tbody>
                ${spec.reagents
                  .map((r) => {
                    const pUrl = r.productUrl || buildReagentProductUrl(r.name, r.sourceOrCatalog);
                    const srcLabel = r.sourceOrCatalog || '-';
                    const srcCell =
                      pUrl && r.sourceOrCatalog
                        ? `<a class="methods-ext-link" href="${escapeHtml(pUrl)}" target="_blank" rel="noopener" title="新窗口打开产品官网或检索页">${escapeHtml(srcLabel)} ↗</a>`
                        : escapeHtml(srcLabel);
                    return `<tr><td><span class="badge badge-slate">${escapeHtml(r.category)}</span></td><td><b>${escapeHtml(r.name)}</b></td><td>${srcCell}</td><td>${escapeHtml(r.usage)}</td></tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `
      : '';

  const instHtml =
    spec.instrumentsAndSoftware.length > 0
      ? `
        <div class="action-card">
          <div class="section-subtitle">🖥️ 仪器设备与分析软件</div>
          <div class="methods-table-wrap">
            <table class="methods-table">
              <thead><tr><th>名称</th><th>型号/版本</th><th>用途</th></tr></thead>
              <tbody>
                ${spec.instrumentsAndSoftware
                  .map(
                    (i) =>
                      `<tr><td><b>${escapeHtml(i.name)}</b></td><td>${escapeHtml(i.versionOrModel || '-')}</td><td>${escapeHtml(i.purpose)}</td></tr>`,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `
      : '';

  const sopHtml =
    spec.sopSteps.length > 0
      ? spec.sopSteps
          .map(
            (m) => `
              <div class="sop-card">
                <div class="sop-card-title">📋 ${escapeHtml(m.moduleName)}</div>
                <ol class="sop-steps-ol">${m.steps.map((st) => `<li>${escapeHtml(st)}</li>`).join('')}</ol>
                ${
                  m.keyParameters.length > 0
                    ? `<div class="sop-params">${m.keyParameters.map((k) => `<span class="badge badge-teal">${escapeHtml(k)}</span>`).join('')}</div>`
                    : ''
                }
                ${m.pitfalls ? `<div class="sop-pitfall">⚠️ <b>避坑提示：</b>${escapeHtml(m.pitfalls)}</div>` : ''}
              </div>
            `,
          )
          .join('')
      : '';

  outEl.innerHTML = summaryHtml + dataAvailHtml + reagentsHtml + instHtml + sopHtml;
}

async function runMethodsBreakdown() {
  if (!currentPaper || !currentCache) return;
  if (!ensureApiKeyOrOpenSettings()) return;
  if (isGenerating) return;

  activeAbortController = new AbortController();
  setGeneratingState(true, '正在拆解 Methods、数据可用性编号链接、试剂清单与可执行 SOP...');
  try {
    const digest = buildSupplementalContextDigest(currentPaper, currentCache, currentPaper.title);
    const raw = await streamLlmCompletion({
      settings: currentSettings,
      paperKey: currentPaper?.cacheKey,
      messages: buildMethodsBreakdownMessages(currentPaper, digest),
      temperature: 0.15,
      jsonMode: true,
      signal: activeAbortController.signal,
    });
    const parsed = parseMethodsBreakdownResponse(raw, currentPaper.accessions || []);
    currentCache.methodsBreakdown = parsed;
    await savePaperCache(currentCache);
    renderMethodsPane();
    showBanner(
      `✅ 方法拆解完成：${parsed.dataAvailability?.length || 0} 个直达数据编号、${parsed.reagents.length} 项试剂、${parsed.sopSteps.length} 个 SOP 模块！`,
    );
  } catch (err) {
    if ((err as Error).name !== 'AbortError') {
      showBanner(`❌ 方法拆解失败：${(err as Error).message || err}`, { error: true });
    }
  } finally {
    setGeneratingState(false);
  }
}

/* ==================== v0.4/v0.5: JOURNAL METRICS, SCI-HUB & QUICK TRANSLATE BAR ==================== */
function setBtnLabel(btn: HTMLElement, label: string) {
  const span = btn.querySelector('span');
  if (span) span.textContent = label;
  else btn.textContent = label;
}

function updateMetricsAndQuickBarUi() {
  const ifBadge = $('meta-if');
  const qBadge = $('meta-quartile');
  const citeBadge = $('meta-cited');
  const oaBtn = $('btn-quick-oa-pdf');
  const bmBtn = $('btn-quick-bookmark');
  const transBtn = $('btn-toggle-page-trans');

  if (currentMetrics?.impactFactor !== undefined) {
    ifBadge.textContent =
      currentMetrics.ifSource === 'openalex_2yr'
        ? `2yr-IF ≈ ${currentMetrics.impactFactor}`
        : `IF ${currentMetrics.impactFactor}`;
    ifBadge.title =
      currentMetrics.ifSource === 'easyscholar'
        ? '来源：EasyScholar 官方最新'
        : currentMetrics.ifSource === 'curated_jcr'
          ? '来源：内置 JCR 生物医学参考表'
          : '来源：OpenAlex 2年平均被引';
    ifBadge.classList.remove('hidden');
  } else {
    ifBadge.classList.add('hidden');
  }

  const qParts = [
    currentMetrics?.jcrQuartile ? `JCR ${currentMetrics.jcrQuartile}` : '',
    currentMetrics?.casQuartile || '',
  ].filter(Boolean);
  if (qParts.length > 0) {
    qBadge.textContent = qParts.join(' · ');
    qBadge.classList.remove('hidden');
  } else {
    qBadge.classList.add('hidden');
  }

  if (typeof currentMetrics?.citedByCount === 'number' && currentPaper?.doi) {
    citeBadge.textContent = `被引 ${currentMetrics.citedByCount}`;
    citeBadge.classList.remove('hidden');
  } else if (typeof currentMetrics?.citedByCount === 'number' && currentMetrics.resolvedDoi) {
    citeBadge.textContent = `被引 ${currentMetrics.citedByCount}`;
    citeBadge.classList.remove('hidden');
  } else {
    citeBadge.classList.add('hidden');
  }

  if (currentMetrics?.oaPdfUrl) {
    oaBtn.classList.remove('hidden');
  } else {
    oaBtn.classList.add('hidden');
  }

  const isSaved = Boolean(
    currentPaper && bookmarkStore.papers.some((p) => p.cacheKey === currentPaper!.cacheKey)
  );
  setBtnLabel(bmBtn, isSaved ? '已收藏' : '收藏');
  bmBtn.classList.toggle('bookmarked', isSaved);

  transBtn.classList.toggle('active', currentPageTransActive);
  setBtnLabel(transBtn, currentPageTransActive ? '还原原文' : '翻译');
}

function isLikelyRealPaper(paper: ExtractedPaper): boolean {
  if (paper.doi) return true;
  if (paper.figures.length > 0) return true;
  const journalLooksLikeDomain = /\.[a-z]{2,}$/i.test(paper.journal || '');
  if (journalLooksLikeDomain && paper.paragraphs.length < 10) return false;
  return paper.paragraphs.length >= 6 && (paper.title || '').length >= 20;
}

async function loadCurrentPaperMetricsAsync() {
  if (!currentPaper || !isLikelyRealPaper(currentPaper)) return;
  const targetKey = currentPaper.cacheKey;
  try {
    const m = await fetchJournalMetricsAndOa({
      journal: currentPaper.journal || currentPaper.publisher,
      doi: currentPaper.doi,
      title: currentPaper.title,
      easyScholarKey: currentSettings.easyScholarKey,
    });
    if (currentPaper?.cacheKey === targetKey && m) {
      currentMetrics = m;
      updateMetricsAndQuickBarUi();
      // Sync IF back into bookmarked record if already bookmarked
      const bm = bookmarkStore.papers.find((p) => p.cacheKey === targetKey);
      if (bm && (m.impactFactor !== bm.impactFactor || m.citedByCount !== bm.citedByCount)) {
        bookmarkStore = await upsertBookmarkedPaper({
          ...bm,
          impactFactor: m.impactFactor ?? bm.impactFactor,
          jcrQuartile: m.jcrQuartile ?? bm.jcrQuartile,
          casQuartile: m.casQuartile ?? bm.casQuartile,
          citedByCount: m.citedByCount ?? bm.citedByCount,
          oaPdfUrl: m.oaPdfUrl ?? bm.oaPdfUrl,
        });
      }
    }
  } catch {
    // Non-fatal
  }
}

/* ==================== v0.4: CUSTOM FOLDER BOOKMARKS ==================== */
async function refreshBookmarksView() {
  bookmarkStore = await loadBookmarkStore();
  bookmarkAnnCounts = await countAnnotationsForCacheKeys(
    bookmarkStore.papers.map((p) => p.cacheKey)
  );
  updateMetricsAndQuickBarUi();
  updateTabBadges();
  renderBookmarksPane();
}

function renderBookmarksPane() {
  const chipsEl = document.getElementById('bm-folder-chips');
  const listEl = document.getElementById('bm-papers-list');
  if (!chipsEl || !listEl) return;

  const allCount = bookmarkStore.papers.length;
  chipsEl.innerHTML = [
    `<button type="button" class="chip ${selectedBookmarkFolderId === 'all' ? 'active' : ''}" data-bm-folder="all">全部 (${allCount})</button>`,
    ...bookmarkStore.folders.map((f) => {
      const cnt = bookmarkStore.papers.filter((p) => p.folderId === f.id).length;
      return `<button type="button" class="chip ${selectedBookmarkFolderId === f.id ? 'active' : ''}" data-bm-folder="${escapeHtml(f.id)}">📁 ${escapeHtml(f.name)} (${cnt})</button>`;
    }),
  ].join('');

  chipsEl.querySelectorAll('[data-bm-folder]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedBookmarkFolderId = btn.getAttribute('data-bm-folder') || 'all';
      renderBookmarksPane();
    });
  });

  const q = bookmarkSearchQuery.trim().toLowerCase();
  const filtered = bookmarkStore.papers.filter((p) => {
    if (selectedBookmarkFolderId !== 'all' && p.folderId !== selectedBookmarkFolderId) return false;
    if (!q) return true;
    return (
      p.title.toLowerCase().includes(q) ||
      p.journal.toLowerCase().includes(q) ||
      p.doi.toLowerCase().includes(q)
    );
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="empty-hint">
        ${allCount === 0 ? '收藏夹还是空的！<br/><br/>💡 在任意论文页面点击顶部「<b>☆ 收藏</b>」，即可按自定义文件夹归档论文并保留所有划线与批注。' : '当前筛选条件下没有匹配的收藏论文。'}
      </div>
    `;
    return;
  }

  listEl.innerHTML = filtered
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((p) => {
      const annCnt = bookmarkAnnCounts[p.cacheKey] || 0;
      const folderOpts = bookmarkStore.folders
        .map(
          (f) =>
            `<option value="${escapeHtml(f.id)}" ${f.id === p.folderId ? 'selected' : ''}>📁 ${escapeHtml(f.name)}</option>`
        )
        .join('');
      return `
        <div class="bm-card">
          <div class="bm-card-head">
            <span class="badge badge-teal">${escapeHtml(p.journal || 'Journal')}</span>
            ${p.impactFactor !== undefined ? `<span class="badge badge-if">IF ${p.impactFactor}</span>` : ''}
            ${p.jcrQuartile ? `<span class="badge badge-blue">${escapeHtml(p.jcrQuartile)}</span>` : ''}
            ${annCnt > 0 ? `<span class="badge badge-amber">🖍️ ${annCnt} 条笔记</span>` : ''}
            <span style="color:#94a3b8;font-size:10.5px;margin-left:auto;">${new Date(p.addedAt).toLocaleDateString('zh-CN')}</span>
          </div>
          <div class="bm-card-title">${escapeHtml(p.title)}</div>
          <div class="bm-card-actions">
            <select class="bm-folder-select" data-bm-move="${escapeHtml(p.cacheKey)}" title="移动到其他文件夹">${folderOpts}</select>
            <button type="button" class="mini-btn primary" data-bm-open="${escapeHtml(p.cacheKey)}">🌐 打开论文</button>
            <button type="button" class="mini-btn" style="color:#b45309;border-color:#fde68a;background:#fffbeb;" data-bm-scihub="${escapeHtml(p.cacheKey)}">🔓 Sci-Hub</button>
            ${p.oaPdfUrl ? `<button type="button" class="mini-btn" style="color:#047857;" data-bm-oa="${escapeHtml(p.cacheKey)}">🟢 OA PDF</button>` : ''}
            <button type="button" class="mini-btn" style="color:#dc2626;margin-left:auto;" data-bm-del="${escapeHtml(p.cacheKey)}" title="取消收藏（不删除已存笔记）">🗑️</button>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-bm-move]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const key = sel.getAttribute('data-bm-move');
      const folderId = (sel as HTMLSelectElement).value;
      const target = bookmarkStore.papers.find((p) => p.cacheKey === key);
      if (!target) return;
      bookmarkStore = await upsertBookmarkedPaper({ ...target, folderId });
      renderBookmarksPane();
      showBanner('📁 已移动到目标文件夹！');
    });
  });

  listEl.querySelectorAll('[data-bm-open]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const key = btn.getAttribute('data-bm-open');
      const target = bookmarkStore.papers.find((p) => p.cacheKey === key);
      if (!target) return;
      await openOrFocusTabAndSend(target.url, { type: 'EXTRACT_PAPER' });
    });
  });

  listEl.querySelectorAll('[data-bm-scihub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-bm-scihub');
      const target = bookmarkStore.papers.find((p) => p.cacheKey === key);
      if (!target) return;
      const url = buildSciHubUrl(target.doi || target.url, currentSettings.sciHubMirror);
      chrome.tabs.create({ url, active: true });
    });
  });

  listEl.querySelectorAll('[data-bm-oa]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-bm-oa');
      const target = bookmarkStore.papers.find((p) => p.cacheKey === key);
      if (target?.oaPdfUrl) {
        openUrlInPaperMentorPdfViewer({
          src: target.oaPdfUrl,
          paperKey: target.cacheKey,
          title: target.title,
        });
      }
    });
  });

  listEl.querySelectorAll('[data-bm-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const key = btn.getAttribute('data-bm-del');
      if (!key) return;
      bookmarkStore = await removeBookmarkedPaper(key);
      updateMetricsAndQuickBarUi();
      updateTabBadges();
      renderBookmarksPane();
      showBanner('已从收藏夹移除（你的划线与备注仍保留）。');
    });
  });
}

async function handleQuickBookmarkToggle() {
  if (!currentPaper) {
    showBanner('请先打开一篇学术论文网页后再收藏。', { error: true });
    return;
  }
  bookmarkStore = await loadBookmarkStore();
  const existing = bookmarkStore.papers.find((p) => p.cacheKey === currentPaper!.cacheKey);
  if (existing) {
    switchTab('bookmarks');
    selectedBookmarkFolderId = existing.folderId;
    renderBookmarksPane();
    showBanner('⭐ 该论文已在收藏夹中，可随时切换文件夹或搜索重开。');
    return;
  }

  const folderNames = bookmarkStore.folders.map((f, i) => `${i + 1}. ${f.name}`).join('\n');
  const choice = window.prompt(
    `选择收藏文件夹序号，或直接输入新文件夹名称：\n${folderNames}`,
    bookmarkStore.folders[0]?.name || '精读中'
  );
  if (choice === null) return;

  const trimmed = choice.trim();
  let folderId = bookmarkStore.folders[0]?.id || 'default-reading';
  const numIdx = Number(trimmed) - 1;
  if (/^\d+$/.test(trimmed) && bookmarkStore.folders[numIdx]) {
    folderId = bookmarkStore.folders[numIdx].id;
  } else if (trimmed) {
    const matched = bookmarkStore.folders.find((f) => f.name === trimmed);
    if (matched) {
      folderId = matched.id;
    } else {
      const created = await createBookmarkFolder(trimmed);
      bookmarkStore = created.store;
      folderId = created.folder.id;
    }
  }

  bookmarkStore = await upsertBookmarkedPaper({
    cacheKey: currentPaper.cacheKey,
    title: currentPaper.title || 'Untitled Paper',
    url: currentPaper.url,
    doi: currentPaper.doi || currentMetrics?.resolvedDoi || '',
    journal: currentPaper.journal || currentPaper.publisher,
    publishedDate: currentPaper.publishedDate,
    folderId,
    impactFactor: currentMetrics?.impactFactor,
    jcrQuartile: currentMetrics?.jcrQuartile,
    casQuartile: currentMetrics?.casQuartile,
    citedByCount: currentMetrics?.citedByCount,
    oaPdfUrl: currentMetrics?.oaPdfUrl,
    addedAt: Date.now(),
    updatedAt: Date.now(),
  });
  bookmarkAnnCounts[currentPaper.cacheKey] = currentAnnotations.length;
  updateMetricsAndQuickBarUi();
  updateTabBadges();
  renderBookmarksPane();
  const folderName = bookmarkStore.folders.find((f) => f.id === folderId)?.name || '默认';
  showBanner(`⭐ 已收藏至「${folderName}」文件夹！`);
}

/* ==================== v0.4: INTERACTIVE CITATION NEURAL GRAPH ==================== */
async function loadCitationGraphForTarget(opts?: { forceRefresh?: boolean; centerNode?: CitationGraphNode }) {
  const badge = $('cgraph-stats-badge');
  const stage = $('citation-graph-stage');
  const homeBtn = $('btn-cgraph-home');

  if (!currentPaper && !opts?.centerNode) {
    showBanner('请先打开一篇学术论文网页后再加载引文关系网。', { error: true });
    return;
  }

  cgCustomCenter = opts?.centerNode || null;
  homeBtn.classList.toggle('hidden', !cgCustomCenter);
  badge.textContent = '⏳ 正在检索引文网络...';
  stage.innerHTML = '<div class="empty-hint">⏳ 正在融合 OpenAlex、Europe PMC 与原文参考文献构建关联神经网络...</div>';

  try {
    const graph = opts?.centerNode
      ? await fetchCitationGraph({
          cacheKey: opts.centerNode.doi || opts.centerNode.id,
          title: opts.centerNode.title,
          doi: opts.centerNode.doi,
          url: opts.centerNode.url,
          journal: opts.centerNode.journal,
          year: opts.centerNode.year,
          forceRefresh: opts.forceRefresh,
        })
      : await fetchCitationGraph({
          cacheKey: currentPaper!.cacheKey,
          title: currentPaper!.title,
          doi: currentPaper!.doi || currentMetrics?.resolvedDoi,
          url: currentPaper!.url,
          journal: currentPaper!.journal,
          references: currentPaper!.references,
          forceRefresh: opts?.forceRefresh,
        });

    currentCitationGraph = graph;
    selectedCitationNodeId = graph.centerId;
    cgZoom = 1;
    cgPanX = 0;
    cgPanY = 0;
    renderCitationGraphPane();
  } catch (err) {
    badge.textContent = '加载失败';
    stage.innerHTML = `<div class="empty-hint">❌ 获取引文网络失败：${escapeHtml((err as Error).message || String(err))}</div>`;
  }
}

function renderCitationGraphPane() {
  const stage = document.getElementById('citation-graph-stage');
  const badge = document.getElementById('cgraph-stats-badge');
  const detailEl = document.getElementById('citation-node-detail');
  const listDrawer = document.getElementById('citation-list-drawer');
  const listSummary = document.getElementById('citation-list-summary');
  const listBody = document.getElementById('citation-list-body');
  if (!stage || !badge || !detailEl || !listDrawer || !listSummary || !listBody) return;

  if (!currentCitationGraph) {
    badge.textContent = '尚未加载';
    detailEl.classList.add('hidden');
    listDrawer.classList.add('hidden');
    stage.innerHTML =
      '<div class="empty-hint">点击上方「🕸️ 加载引文关系网」，自动聚合 OpenAlex + Europe PMC + 原文参考文献，生成可拖拽缩放的文献引用/被引用神经网络。<br/><br/>💡 <b>单击节点</b>查看详情与 Sci-Hub 下载；<b>双击节点</b>直接跳转该文献网页！</div>';
    return;
  }

  const g = currentCitationGraph;
  const srcText = g.sourcesUsed.length > 0 ? g.sourcesUsed.join(' + ') : '无外部记录';
  badge.textContent = `引 ${g.totalReferences} · 被引 ${g.totalCitations} · ${srcText}`;

  const layout = computeNeuralGraphLayout(g, 760, 440);
  const edgeSvg = layout.edges
    .map((e) => {
      const stroke =
        e.kind === 'primary_ref'
          ? 'rgba(37, 99, 235, 0.42)'
          : e.kind === 'primary_cite'
            ? 'rgba(245, 158, 11, 0.48)'
            : 'rgba(100, 116, 139, 0.30)';
      const sw = e.kind === 'cross' ? '1.1' : '1.6';
      return `<path d="${e.path}" fill="none" stroke="${stroke}" stroke-width="${sw}" marker-end="url(#cg-arrow)" />`;
    })
    .join('');

  const nodeSvg = layout.nodes
    .map((n) => {
      const fill =
        n.role === 'center' ? '#0f766e' : n.role === 'reference' ? '#2563eb' : '#f59e0b';
      const labelRaw = n.year
        ? `${(n.authors || n.journal || n.title).split(',')[0].slice(0, 12)} '${n.year.slice(-2)}`
        : n.title.slice(0, 12);
      const isSel = n.id === selectedCitationNodeId;
      return `
        <g class="cg-node ${isSel ? 'selected' : ''}" data-cg-id="${escapeHtml(n.id)}" transform="translate(${n.x.toFixed(1)}, ${n.y.toFixed(1)})">
          <circle r="${n.r}" fill="${fill}" fill-opacity="0.9" stroke="#ffffff" stroke-width="${n.role === 'center' ? '3' : '1.6'}" />
          <text y="${n.r + 12}" text-anchor="middle" font-size="${n.role === 'center' ? '11' : '9.5'}" font-weight="${n.role === 'center' ? '700' : '600'}" fill="#0f172a">${escapeHtml(n.role === 'center' ? '本文中心' : labelRaw)}</text>
        </g>
      `;
    })
    .join('');

  stage.innerHTML = `
    <svg id="cg-svg" viewBox="0 0 ${layout.width} ${layout.height}">
      <defs>
        <marker id="cg-arrow" viewBox="0 0 10 10" refX="14" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
        </marker>
      </defs>
      <g id="cg-viewport-g" transform="translate(${cgPanX}, ${cgPanY}) scale(${cgZoom})">
        ${edgeSvg}
        ${nodeSvg}
      </g>
    </svg>
    <div id="cg-tooltip" class="cg-tooltip hidden"></div>
  `;

  const svgEl = document.getElementById('cg-svg') as SVGSVGElement | null;
  const vpGroup = document.getElementById('cg-viewport-g');
  const tooltipEl = document.getElementById('cg-tooltip');

  const applyTransform = () => {
    if (vpGroup) {
      vpGroup.setAttribute('transform', `translate(${cgPanX.toFixed(1)}, ${cgPanY.toFixed(1)}) scale(${cgZoom.toFixed(2)})`);
    }
  };

  let dragging = false;
  let startX = 0;
  let startY = 0;

  stage.onmousedown = (e) => {
    if ((e.target as Element)?.closest('.cg-node')) return;
    dragging = true;
    startX = e.clientX - cgPanX;
    startY = e.clientY - cgPanY;
  };
  stage.onmousemove = (e) => {
    if (!dragging) return;
    cgPanX = e.clientX - startX;
    cgPanY = e.clientY - startY;
    applyTransform();
  };
  stage.onmouseup = () => {
    dragging = false;
  };
  stage.onmouseleave = () => {
    dragging = false;
    tooltipEl?.classList.add('hidden');
  };
  stage.onwheel = (e) => {
    e.preventDefault();
    cgZoom = Math.min(3.2, Math.max(0.5, cgZoom + (e.deltaY < 0 ? 0.16 : -0.16)));
    applyTransform();
  };

  svgEl?.querySelectorAll('.cg-node').forEach((nodeEl) => {
    const id = nodeEl.getAttribute('data-cg-id') || '';
    const node = g.nodes.find((n) => n.id === id);
    if (!node) return;

    nodeEl.addEventListener('mouseenter', (e) => {
      if (!tooltipEl) return;
      const stageRect = stage.getBoundingClientRect();
      const me = e as MouseEvent;
      tooltipEl.innerHTML = `<strong>${escapeHtml(node.title.slice(0, 90))}</strong><br/>${escapeHtml([node.journal, node.year, `被引 ${node.citedByCount}`].filter(Boolean).join(' · '))}<br/><span style="color:#7dd3fc;">单击看详情 · 双击跳转网页</span>`;
      tooltipEl.style.left = `${Math.min(stageRect.width - 245, Math.max(6, me.clientX - stageRect.left + 12))}px`;
      tooltipEl.style.top = `${Math.max(6, me.clientY - stageRect.top - 12)}px`;
      tooltipEl.classList.remove('hidden');
    });
    nodeEl.addEventListener('mouseleave', () => {
      tooltipEl?.classList.add('hidden');
    });
    nodeEl.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedCitationNodeId = node.id;
      svgEl.querySelectorAll('.cg-node').forEach((el) =>
        el.classList.toggle('selected', el.getAttribute('data-cg-id') === node.id)
      );
      renderSelectedCitationNodeDetail(node);
    });
    nodeEl.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      if (node.url) {
        chrome.tabs.create({ url: node.url, active: true });
      }
    });
  });

  const selectedNode = g.nodes.find((n) => n.id === selectedCitationNodeId) || g.nodes[0];
  if (selectedNode) {
    renderSelectedCitationNodeDetail(selectedNode);
  }

  // Collapsible list view
  listDrawer.classList.remove('hidden');
  const relatedNodes = g.nodes.filter((n) => n.role !== 'center');
  listSummary.textContent = `📋 列表视图浏览（${relatedNodes.length} 篇关联文献）`;
  listBody.innerHTML = relatedNodes
    .map(
      (n) => `
        <div class="cg-list-item">
          <div>
            <span class="badge ${n.role === 'reference' ? 'badge-blue' : 'badge-amber'}">${n.role === 'reference' ? '参考文献' : '施引文献'}</span>
            ${n.year ? `<span class="badge badge-slate">${escapeHtml(n.year)}</span>` : ''}
            ${n.citedByCount > 0 ? `<span class="badge badge-slate">被引 ${n.citedByCount}</span>` : ''}
          </div>
          <a href="${escapeHtml(n.url)}" target="_blank" rel="noopener" style="color:#0f172a;font-weight:600;text-decoration:none;">${escapeHtml(n.title)}</a>
          <div style="font-size:10.5px;color:#64748b;">${escapeHtml([n.authors, n.journal].filter(Boolean).join(' · '))}</div>
        </div>
      `
    )
    .join('');
}

function renderSelectedCitationNodeDetail(node: CitationGraphNode) {
  const detailEl = document.getElementById('citation-node-detail');
  if (!detailEl) return;
  detailEl.classList.remove('hidden');
  const roleLabel =
    node.role === 'center' ? '🎯 当前中心论文' : node.role === 'reference' ? '📘 上游参考文献' : '📙 下游施引文献';
  const sciHubUrl = buildSciHubUrl(node.doi || node.url, currentSettings.sciHubMirror);

  detailEl.innerHTML = `
    <div style="margin-bottom:4px;"><span class="badge ${node.role === 'reference' ? 'badge-blue' : node.role === 'citation' ? 'badge-amber' : 'badge-teal'}">${roleLabel}</span></div>
    <div class="cg-detail-title">${escapeHtml(node.title)}</div>
    <div class="cg-detail-meta">${escapeHtml([node.authors, node.journal, node.year, `被引 ${node.citedByCount}`].filter(Boolean).join(' · '))}${node.doi ? `<br/>DOI: ${escapeHtml(node.doi)}` : ''}</div>
    <div class="cg-detail-actions">
      <button type="button" class="mini-btn primary" id="btn-cg-open-node">🌐 跳转文献网页</button>
      ${node.role !== 'center' ? `<button type="button" class="mini-btn" id="btn-cg-expand-node">🕸️ 以此为中心展开二级网</button>` : ''}
      <a class="mini-btn" style="color:#b45309;border-color:#fde68a;background:#fffbeb;" href="${escapeHtml(sciHubUrl)}" target="_blank" rel="noopener">🔓 Sci-Hub 下载</a>
    </div>
  `;

  document.getElementById('btn-cg-open-node')?.addEventListener('click', () => {
    if (node.url) chrome.tabs.create({ url: node.url, active: true });
  });
  document.getElementById('btn-cg-expand-node')?.addEventListener('click', () => {
    loadCitationGraphForTarget({ centerNode: node, forceRefresh: false });
  });
}

function refreshAuthModeUi() {
  const isHosted = selectedAuthMode === 'hosted_trial';
  $('btn-mode-hosted').classList.toggle('active', isHosted);
  $('btn-mode-byok').classList.toggle('active', !isHosted);
  $('auth-hosted-panel').classList.toggle('hidden', !isHosted);
  $('auth-byok-panel').classList.toggle('hidden', isHosted);
}

function renderHostedQuotaCard(quota: HostedQuotaInfo | null, errMessage?: string) {
  const card = $('hosted-quota-card');
  const badge = $('hosted-quota-badge');
  const detail = $('hosted-quota-detail');
  card.classList.remove('exhausted', 'licensed');

  if (errMessage) {
    badge.textContent = '⚠️ 无法查询云端额度';
    detail.textContent = errMessage;
    return;
  }
  if (!quota) {
    badge.textContent = '🎁 免费体验：每人 3 篇额度';
    detail.textContent = '同一篇论文内反复执行概览 / 精讲 / 图表 / 方法 / PPT 均只计为 1 篇。填写代理地址后可点击「刷新额度」查看。';
    return;
  }
  if (quota.licenseValid) {
    card.classList.add('licensed');
    badge.textContent = `👑 已激活：${quota.licenseLabel || '授权版'}`;
    detail.textContent = `当前不限论文篇数（今日全站已用 ${quota.dailyRequestsUsed}/${quota.dailyMaxRequests} 次请求）。`;
    return;
  }
  if (quota.papersRemaining <= 0) {
    card.classList.add('exhausted');
    badge.textContent = `🔒 免费额度已用完（${quota.papersUsed}/${quota.freeLimit} 篇）`;
    detail.textContent = '请输入内测口令 / 订阅授权码解锁，或点击上方「🔑 自填 API Key」继续免费使用。';
    return;
  }
  badge.textContent = `🎁 免费体验：剩余 ${quota.papersRemaining} / ${quota.freeLimit} 篇`;
  detail.textContent = quota.licenseLabel
    ? `提示：${quota.licenseLabel}。当前仍可使用剩余免费额度（同一篇论文多次分析仅计 1 篇）。`
    : '同一篇论文内反复执行概览 / 精讲 / 图表 / 方法 / PPT 均只计为 1 篇。';
}

async function refreshHostedQuotaStatus(candidate?: LlmSettings) {
  const target = candidate || currentSettings;
  if (!(target.hostedProxyUrl || '').trim()) {
    currentHostedQuota = null;
    renderHostedQuotaCard(null);
    updateProviderBadge();
    return;
  }
  try {
    const quota = await fetchHostedQuota(target);
    currentHostedQuota = quota;
    renderHostedQuotaCard(quota);
    updateProviderBadge();
  } catch (err) {
    currentHostedQuota = null;
    renderHostedQuotaCard(null, (err as Error).message || String(err));
    updateProviderBadge();
  }
}

const FONT_FAMILY_STACKS: Record<UiFontFamily, string> = {
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  serif: 'Georgia, "Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif',
  sharp: '"Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Noto Sans SC", "Helvetica Neue", Arial, sans-serif',
};

const LINE_HEIGHT_VALUES: Record<UiLineHeight, string> = {
  compact: '1.5',
  normal: '1.7',
  relaxed: '1.9',
};

function applyTypographySettings(settings: Partial<LlmSettings>) {
  const norm = normalizeTypographySettings(settings);
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--pm-font-scale', String(norm.uiFontScale));
  rootStyle.setProperty('--pm-font-family', FONT_FAMILY_STACKS[norm.uiFontFamily]);
  rootStyle.setProperty('--pm-line-height', LINE_HEIGHT_VALUES[norm.uiLineHeight]);
}

function syncTypographyControlsUi(settings: Partial<LlmSettings>) {
  const norm = normalizeTypographySettings(settings);
  const pct = Math.round(norm.uiFontScale * 100);
  const rangeEl = document.getElementById('cfg-font-scale-range') as HTMLInputElement | null;
  const labelEl = document.getElementById('cfg-font-scale-label');
  const familyEl = document.getElementById('cfg-font-family') as HTMLSelectElement | null;
  const lhEl = document.getElementById('cfg-line-height') as HTMLSelectElement | null;

  if (rangeEl) rangeEl.value = String(pct);
  if (labelEl) labelEl.textContent = `${pct}%`;
  if (familyEl) familyEl.value = norm.uiFontFamily;
  if (lhEl) lhEl.value = norm.uiLineHeight;

  document.querySelectorAll('#cfg-font-scale-presets .font-preset-btn').forEach((btn) => {
    const btnVal = Math.round(Number(btn.getAttribute('data-font-scale')) * 100);
    btn.classList.toggle('active', btnVal === pct);
  });

  applyTypographySettings(norm);
}

function readTypographyFromForm(): {
  uiFontScale: number;
  uiFontFamily: UiFontFamily;
  uiLineHeight: UiLineHeight;
} {
  const pct = Number((document.getElementById('cfg-font-scale-range') as HTMLInputElement | null)?.value || 105);
  const family = (document.getElementById('cfg-font-family') as HTMLSelectElement | null)?.value as UiFontFamily;
  const lineHeight = (document.getElementById('cfg-line-height') as HTMLSelectElement | null)?.value as UiLineHeight;
  return normalizeTypographySettings({
    uiFontScale: pct / 100,
    uiFontFamily: family,
    uiLineHeight: lineHeight,
  });
}

function populateSettingsForm() {
  selectedAuthMode = currentSettings.authMode || (currentSettings.hostedProxyUrl ? 'hosted_trial' : 'byok');

  // Hosted mode fields
  ($('cfg-hosted-url') as HTMLInputElement).value = currentSettings.hostedProxyUrl || '';
  ($('cfg-license-code') as HTMLInputElement).value = currentSettings.licenseCode || '';

  const hostedModelSel = $('cfg-hosted-model') as HTMLSelectElement;
  hostedModelSel.innerHTML = HOSTED_MODEL_OPTIONS.map(
    (m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`
  ).join('');
  hostedModelSel.value = currentSettings.hostedModel || 'deepseek-chat';

  const pricingGrid = $('hosted-pricing-grid');
  pricingGrid.innerHTML = SUBSCRIPTION_PLANS.map(
    (p) => `
      <div class="hosted-plan-card ${p.highlight ? 'highlight' : ''}">
        <div class="hosted-plan-name">${escapeHtml(p.name)}</div>
        <div class="hosted-plan-price">${escapeHtml(p.price)}</div>
        <div class="hosted-plan-desc">${escapeHtml(p.desc)}</div>
      </div>`
  ).join('');

  renderHostedQuotaCard(currentHostedQuota);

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

  // v0.4 Sci-Hub mirror, translation language & EasyScholar key
  ($('cfg-scihub-mirror') as HTMLInputElement).value = currentSettings.sciHubMirror || 'https://sci-hub.se';
  const mirrorChips = $('cfg-scihub-chips');
  mirrorChips.innerHTML = SCI_HUB_MIRRORS.map(
    (m) => `<button type="button" class="chip" data-scihub-mirror="${escapeHtml(m.url)}">${escapeHtml(m.label)}</button>`
  ).join('');
  mirrorChips.querySelectorAll('[data-scihub-mirror]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ($('cfg-scihub-mirror') as HTMLInputElement).value = btn.getAttribute('data-scihub-mirror') || '';
    });
  });

  const trSel = $('cfg-trans-lang') as HTMLSelectElement;
  trSel.innerHTML = TRANSLATE_LANGUAGES.map(
    (l) => `<option value="${escapeHtml(l.code)}">${escapeHtml(l.label)} (${escapeHtml(l.nativeName)})</option>`
  ).join('');
  trSel.value = currentSettings.translateTargetLang || 'zh-CN';
  ($('cfg-easyscholar-key') as HTMLInputElement).value = currentSettings.easyScholarKey || '';

  // v0.7 typography & reading comfort controls
  syncTypographyControlsUi(currentSettings);
  const zStatus = document.getElementById('zotero-test-status');
  if (zStatus) {
    zStatus.className = 'field-help';
    zStatus.textContent = '兼容 Zotero 6/7/8/9 Connector v3，自动回退 localhost 并支持目录切换。';
  }

  refreshAuthModeUi();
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
  const typo = readTypographyFromForm();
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
    sciHubMirror: ($('cfg-scihub-mirror') as HTMLInputElement).value.trim() || 'https://sci-hub.se',
    translateTargetLang: ($('cfg-trans-lang') as HTMLSelectElement).value || 'zh-CN',
    translateMode: currentSettings.translateMode || 'bilingual',
    easyScholarKey: ($('cfg-easyscholar-key') as HTMLInputElement).value.trim(),
    authMode: selectedAuthMode,
    hostedProxyUrl: ($('cfg-hosted-url') as HTMLInputElement).value.trim().replace(/\/+$/, ''),
    licenseCode: ($('cfg-license-code') as HTMLInputElement).value.trim(),
    hostedModel: ($('cfg-hosted-model') as HTMLSelectElement).value || 'deepseek-chat',
    clientInstallId: currentSettings.clientInstallId,
    uiFontScale: typo.uiFontScale,
    uiFontFamily: typo.uiFontFamily,
    uiLineHeight: typo.uiLineHeight,
  };
}

async function refreshCacheUsageStats() {
  const el = document.getElementById('cache-usage-text');
  if (!el) return;
  try {
    const stats = await getLocalCacheStats();
    const kb = stats.bytes / 1024;
    const sizeText = kb >= 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${kb.toFixed(0)} KB`;
    el.textContent = `已缓存 ${stats.paperCount} 篇论文 AI 分析 · 总占用约 ${sizeText}`;
  } catch {
    el.textContent = '已启用无限本地存储（unlimitedStorage）';
  }
}

function openSettingsModal() {
  populateSettingsForm();
  $('settings-modal').classList.remove('hidden');
  refreshCacheUsageStats();
  if (selectedAuthMode === 'hosted_trial' && (currentSettings.hostedProxyUrl || '').trim()) {
    refreshHostedQuotaStatus(currentSettings);
  }
}

function closeSettingsModal() {
  applyTypographySettings(currentSettings);
  $('settings-modal').classList.add('hidden');
}

/* ==================== BOOTSTRAP ==================== */
async function init() {
  currentSettings = await loadSettings();
  applyTypographySettings(currentSettings);
  selectedAuthMode = currentSettings.authMode || 'byok';
  bookmarkStore = await loadBookmarkStore();
  updateProviderBadge();
  if (currentSettings.authMode === 'hosted_trial' && (currentSettings.hostedProxyUrl || '').trim()) {
    refreshHostedQuotaStatus(currentSettings);
  }

  // Populate quick-bar 42-language selector & mode
  const quickLangSel = $('sel-page-trans-lang') as HTMLSelectElement;
  quickLangSel.innerHTML = TRANSLATE_LANGUAGES.map(
    (l) => `<option value="${escapeHtml(l.code)}">${escapeHtml(l.label)}</option>`
  ).join('');
  quickLangSel.value = currentSettings.translateTargetLang || 'zh-CN';

  const quickModeSel = $('sel-page-trans-mode') as HTMLSelectElement;
  quickModeSel.value = currentSettings.translateMode || 'bilingual';

  // Tab navigation
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-tab') as typeof activeTabName;
      if (tab) switchTab(tab);
    });
  });

  // Top bar collapse / expand & drag handle
  $('btn-toggle-topbar').addEventListener('click', () => {
    setTopbarMode(currentTopbarMode === 'normal' ? 'compact' : 'normal');
  });
  $('btn-expand-topbar').addEventListener('click', () => setTopbarMode('normal'));
  $('sel-compact-tab').addEventListener('change', (e) => {
    const tab = (e.target as HTMLSelectElement).value as typeof activeTabName;
    if (tab) switchTab(tab);
  });

  const dragHandle = $('workspace-drag-handle');
  let dragStartY: number | null = null;
  let dragMoved = false;
  dragHandle.addEventListener('pointerdown', (e) => {
    dragStartY = e.clientY;
    dragMoved = false;
    dragHandle.classList.add('dragging');
    dragHandle.setPointerCapture?.(e.pointerId);
  });
  dragHandle.addEventListener('pointermove', (e) => {
    if (dragStartY === null) return;
    if (Math.abs(e.clientY - dragStartY) > 6) dragMoved = true;
  });
  const finishDrag = (e: PointerEvent) => {
    if (dragStartY === null) return;
    const dy = e.clientY - dragStartY;
    dragStartY = null;
    dragHandle.classList.remove('dragging');
    if (!dragMoved || Math.abs(dy) < 8) {
      setTopbarMode(currentTopbarMode === 'normal' ? 'compact' : 'normal');
      return;
    }
    if (dy <= -95) {
      setTopbarMode('fullscreen');
    } else if (dy <= -30) {
      setTopbarMode(currentTopbarMode === 'normal' ? 'compact' : 'fullscreen');
    } else if (dy >= 95) {
      setTopbarMode('normal');
    } else if (dy >= 30) {
      setTopbarMode(currentTopbarMode === 'fullscreen' ? 'compact' : 'normal');
    }
  };
  dragHandle.addEventListener('pointerup', finishDrag);
  dragHandle.addEventListener('pointercancel', finishDrag);

  // Top bar & stop button
  $('btn-refresh-paper').addEventListener('click', () => refreshPaperFromActiveTab());
  $('btn-open-settings').addEventListener('click', openSettingsModal);
  $('btn-close-settings').addEventListener('click', closeSettingsModal);
  $('btn-stop-stream').addEventListener('click', () => {
    activeAbortController?.abort();
    ttsSpeaker?.stop();
  });

  // v0.4 Native PDF open button
  $('btn-open-in-pm-pdf').addEventListener('click', () => {
    if (!currentNativePdfUrl) return;
    openUrlInPaperMentorPdfViewer({
      src: currentNativePdfUrl,
      title: decodeURIComponent(currentNativePdfUrl.split('/').pop()?.split('?')[0] || 'PDF 文档'),
    });
  });

  // v0.4 Quick Paper Action Bar
  $('btn-quick-bookmark').addEventListener('click', handleQuickBookmarkToggle);
  $('btn-quick-scihub').addEventListener('click', () => {
    const target = currentPaper?.doi || currentMetrics?.resolvedDoi || currentPaper?.url || currentNativePdfUrl || '';
    if (!target) {
      showBanner('当前页面暂未识别到论文 DOI 或链接。', { error: true });
      return;
    }
    const url = buildSciHubUrl(target, currentSettings.sciHubMirror);
    chrome.tabs.create({ url, active: true });
  });
  $('btn-quick-oa-pdf').addEventListener('click', () => {
    if (!currentMetrics?.oaPdfUrl || !currentPaper) return;
    openUrlInPaperMentorPdfViewer({
      src: currentMetrics.oaPdfUrl,
      paperKey: currentPaper.cacheKey,
      title: currentPaper.title,
    });
  });

  // v0.7 EndNote native (.enw) auto-open & Zotero desktop connector direct-save
  $('btn-export-endnote').addEventListener('click', () => {
    if (!currentPaper) {
      showBanner('请先打开一篇学术论文网页后再导出 EndNote 引文。', { error: true });
      return;
    }
    const enw = buildEnwCitation(currentPaper, currentMetrics?.oaPdfUrl || undefined);
    downloadCitationFile(enw, currentPaper.title || 'paper', 'enw');
    showBanner('📥 已导出 EndNote 原生 .enw 文件！首次在 Chrome 下载栏勾选「始终打开此类文件」后，以后点击即可自动导入 EndNote。');
  });
  $('btn-export-zotero').addEventListener('click', () => {
    savePaperToZoteroAction(['overview'], true);
  });

  // v0.5 Methods Breakdown controls
  $('btn-run-methods').addEventListener('click', runMethodsBreakdown);
  $('btn-methods-copy-md').addEventListener('click', async () => {
    const spec = currentCache?.methodsBreakdown;
    if (!spec) return;
    try {
      await navigator.clipboard.writeText(exportReagentsToMarkdownTable(spec));
      showBanner('📋 已复制试剂与材料 Markdown 表格到剪贴板！');
    } catch {
      showBanner('⚠️ 剪贴板写入失败，请手动复制或使用「导出 CSV」。', { error: true });
    }
  });
  $('btn-methods-export-csv').addEventListener('click', () => {
    const spec = currentCache?.methodsBreakdown;
    if (!spec || !currentPaper) return;
    const csv = exportReagentsToCsv(spec);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(currentPaper.title || 'methods').replace(/[^a-zA-Z0-9\u4e00-\u9fa5\-_]+/g, '_').slice(0, 42)}-reagents.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
    showBanner('⬇️ 已导出试剂与材料清单 .csv（UTF-8 BOM，Excel 打开无乱码）！');
  });

  // v0.5 Corresponding author photo upload override (auto-embeds into .pptx)
  $('input-author-photo').addEventListener('change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file || !currentCache?.pptDeck) return;
    const reader = new FileReader();
    reader.onloadend = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl || !currentCache?.pptDeck) return;
      const authorSlide = currentCache.pptDeck.slides.find((s) => s.kind === 'author_background');
      if (authorSlide?.authorProfile) {
        authorSlide.authorProfile.photoDataUrl = dataUrl;
        await savePaperCache(currentCache);
        renderPptPane();
        showBanner('📷 通讯作者照片已更新，导出 .pptx 时将高清嵌入第 2 页！');
      }
    };
    reader.readAsDataURL(file);
    (e.target as HTMLInputElement).value = '';
  });

  const applyLivePageTranslateIfActive = async () => {
    if (!currentPageTransActive || !currentPaper) return;
    showBanner(`🌐 正在切换网页翻译至 ${quickLangSel.options[quickLangSel.selectedIndex]?.text || quickLangSel.value}...`);
    const resp = await sendMessageToActiveTab<{ ok: boolean; state?: { active: boolean } }>({
      type: 'TRANSLATE_PAGE',
      targetLang: quickLangSel.value,
      mode: quickModeSel.value,
    });
    currentPageTransActive = Boolean(resp?.state?.active);
    updateMetricsAndQuickBarUi();
    hideBanner();
  };

  quickLangSel.addEventListener('change', async () => {
    currentSettings.translateTargetLang = quickLangSel.value;
    await saveSettings(currentSettings);
    await applyLivePageTranslateIfActive();
  });
  quickModeSel.addEventListener('change', async () => {
    currentSettings.translateMode = (quickModeSel.value as 'bilingual' | 'replace') || 'bilingual';
    await saveSettings(currentSettings);
    await applyLivePageTranslateIfActive();
  });
  $('btn-toggle-page-trans').addEventListener('click', async () => {
    if (!currentPaper) {
      showBanner('请先打开一篇学术论文网页后再开启整页翻译。', { error: true });
      return;
    }
    if (currentPageTransActive) {
      await sendMessageToActiveTab({ type: 'RESTORE_PAGE' });
      currentPageTransActive = false;
      updateMetricsAndQuickBarUi();
      showBanner('↩️ 已关闭网页翻译并恢复原文。');
    } else {
      showBanner(`🌐 正在将整篇网页翻译为「${quickLangSel.options[quickLangSel.selectedIndex]?.text || quickLangSel.value}」...`);
      const resp = await sendMessageToActiveTab<{ ok: boolean; state?: { active: boolean; translatedCount?: number } }>({
        type: 'TRANSLATE_PAGE',
        targetLang: quickLangSel.value,
        mode: quickModeSel.value,
      });
      currentPageTransActive = Boolean(resp?.state?.active);
      updateMetricsAndQuickBarUi();
      showBanner(
        currentPageTransActive
          ? `✅ 整页翻译完成（共 ${resp?.state?.translatedCount || 0} 个段落块），再点一次即可恢复原文。`
          : '⚠️ 整页翻译未能启动，请刷新左侧论文网页后重试。',
        { error: !currentPageTransActive }
      );
    }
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
  $('btn-batch-translate-paragraphs').addEventListener('click', batchTranslateCurrentSection);
  $('chk-inline-webpage').addEventListener('change', syncInlineWebpageAnnotations);

  // Tab 6: References search, Enter jump, scope filter, batch translate & fullscreen
  $('ref-search-input').addEventListener('input', (e) => {
    refSearchQuery = (e.target as HTMLInputElement).value || '';
    renderReferencesSection();
  });
  $('ref-search-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      jumpToMatchingReference();
    }
  });
  $('btn-ref-search-go').addEventListener('click', jumpToMatchingReference);
  document.querySelectorAll('#ref-scope-chips [data-ref-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      refScopeFilter = (btn.getAttribute('data-ref-scope') as 'all' | 'intro') || 'all';
      document.querySelectorAll('#ref-scope-chips [data-ref-scope]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-ref-scope') === refScopeFilter);
      });
      renderReferencesSection();
    });
  });
  $('btn-ref-batch-translate').addEventListener('click', batchTranslateVisibleReferences);
  $('btn-ref-fullscreen').addEventListener('click', () => {
    const nextMode: TopbarMode = currentTopbarMode === 'fullscreen' ? 'normal' : 'fullscreen';
    setTopbarMode(nextMode);
    if (nextMode === 'fullscreen') {
      document.getElementById('references-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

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

  // Tab 8: Citation Neural Graph
  $('btn-load-cgraph').addEventListener('click', () => {
    loadCitationGraphForTarget({ forceRefresh: Boolean(currentCitationGraph) });
  });
  $('btn-cgraph-home').addEventListener('click', () => {
    loadCitationGraphForTarget({ forceRefresh: false });
  });
  $('btn-cg-zoom-in').addEventListener('click', () => {
    cgZoom = Math.min(3.2, cgZoom + 0.2);
    const g = document.getElementById('cg-viewport-g');
    if (g) g.setAttribute('transform', `translate(${cgPanX.toFixed(1)}, ${cgPanY.toFixed(1)}) scale(${cgZoom.toFixed(2)})`);
  });
  $('btn-cg-zoom-out').addEventListener('click', () => {
    cgZoom = Math.max(0.5, cgZoom - 0.2);
    const g = document.getElementById('cg-viewport-g');
    if (g) g.setAttribute('transform', `translate(${cgPanX.toFixed(1)}, ${cgPanY.toFixed(1)}) scale(${cgZoom.toFixed(2)})`);
  });
  $('btn-cg-reset').addEventListener('click', () => {
    cgZoom = 1;
    cgPanX = 0;
    cgPanY = 0;
    const g = document.getElementById('cg-viewport-g');
    if (g) g.setAttribute('transform', 'translate(0, 0) scale(1)');
  });

  // Tab 9: Custom Folder Bookmarks
  $('btn-bm-new-folder').addEventListener('click', async () => {
    const name = window.prompt('请输入新收藏文件夹名称：', '');
    if (!name || !name.trim()) return;
    const created = await createBookmarkFolder(name.trim());
    bookmarkStore = created.store;
    selectedBookmarkFolderId = created.folder.id;
    renderBookmarksPane();
    showBanner(`📁 已新建文件夹「${created.folder.name}」！`);
  });
  $('btn-bm-rename-folder').addEventListener('click', async () => {
    if (selectedBookmarkFolderId === 'all') {
      showBanner('请先点击选中一个具体文件夹再重命名。', { error: true });
      return;
    }
    const folder = bookmarkStore.folders.find((f) => f.id === selectedBookmarkFolderId);
    if (!folder) return;
    const next = window.prompt('请输入新的文件夹名称：', folder.name);
    if (!next || !next.trim()) return;
    bookmarkStore = await renameBookmarkFolder(folder.id, next.trim());
    renderBookmarksPane();
    showBanner(`✏️ 已重命名为「${next.trim()}」。`);
  });
  $('btn-bm-del-folder').addEventListener('click', async () => {
    if (selectedBookmarkFolderId === 'all') {
      showBanner('请先选中一个自定义文件夹再删除。', { error: true });
      return;
    }
    if (bookmarkStore.folders.length <= 1) {
      showBanner('至少需保留一个收藏文件夹。', { error: true });
      return;
    }
    const folder = bookmarkStore.folders.find((f) => f.id === selectedBookmarkFolderId);
    if (!folder) return;
    if (!window.confirm(`确定删除文件夹「${folder.name}」吗？其中的论文将自动移回首个文件夹，不会丢失。`)) return;
    bookmarkStore = await deleteBookmarkFolder(folder.id);
    selectedBookmarkFolderId = 'all';
    renderBookmarksPane();
    showBanner('🗑️ 已删除文件夹（论文已安全保留）。');
  });
  $('bm-search-input').addEventListener('input', (e) => {
    bookmarkSearchQuery = (e.target as HTMLInputElement).value || '';
    renderBookmarksPane();
  });
  $('btn-bm-export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(bookmarkStore, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `papermentor-bookmarks-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showBanner('📤 已导出收藏夹 JSON 备份！');
  });
  $('btn-bm-import').addEventListener('click', () => {
    $('input-bm-import-file').click();
  });
  $('input-bm-import-file').addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as BookmarkStore;
      if (!Array.isArray(parsed?.folders) || !Array.isArray(parsed?.papers)) {
        throw new Error('JSON 格式不正确');
      }
      const merged = await loadBookmarkStore();
      const folderIds = new Set(merged.folders.map((f) => f.id));
      for (const f of parsed.folders) {
        if (f?.id && f?.name && !folderIds.has(f.id)) {
          merged.folders.push(f);
          folderIds.add(f.id);
        }
      }
      const paperKeys = new Set(merged.papers.map((p) => p.cacheKey));
      let addedCount = 0;
      for (const p of parsed.papers) {
        if (p?.cacheKey && p?.title && !paperKeys.has(p.cacheKey)) {
          merged.papers.push(p);
          paperKeys.add(p.cacheKey);
          addedCount++;
        }
      }
      await saveBookmarkStore(merged);
      bookmarkStore = merged;
      await refreshBookmarksView();
      showBanner(`📥 导入成功，新增 ${addedCount} 篇收藏论文！`);
    } catch (err) {
      showBanner(`❌ 导入失败：${(err as Error).message || err}`, { error: true });
    }
    (e.target as HTMLInputElement).value = '';
  });

  // v0.7 Tab 10: Deduplicated Export, PPT Script & Zotero Multi-Module Child Notes
  $('btn-export-ppt-script').addEventListener('click', handleExportPptScriptMd);
  $('btn-export-ppt-script-word').addEventListener('click', () => {
    if (!currentPaper || !currentCache?.pptDeck?.slides?.length) {
      showBanner('请先点击「✨ 一键生成全 Figure 汇报 PPT」，再导出 Word 讲稿。', { error: true });
      return;
    }
    persistCurrentPptNotesSilently();
    const html = buildPptScriptWordHtml(currentPaper, currentCache.pptDeck);
    downloadWordDocument(html, currentPaper.title || 'paper', '组会讲稿');
    showBanner(`📝 已导出全部 ${currentCache.pptDeck.slides.length} 页口述讲稿 Word (.doc)，可直接用 Word/WPS 编辑！`);
  });
  $('btn-export-zotero-notes').addEventListener('click', () => {
    const mods = getSelectedZoteroModules();
    savePaperToZoteroAction(mods, true);
  });
  $('btn-download-word').addEventListener('click', () => {
    if (!currentPaper || !currentCache) {
      showBanner('请先打开一篇学术论文网页后再导出 Word 研读报告。', { error: true });
      return;
    }
    const mods = getSelectedZoteroModules();
    const html = buildFullReportWordHtml(currentPaper, currentCache, currentAnnotations, mods);
    downloadWordDocument(html, currentPaper.title || 'paper', '研读报告');
    showBanner('📝 已按所选模块导出 Word (.doc) 研读报告，可直接用 Word/WPS 编辑排版！');
  });
  $('btn-voice-sub-live').addEventListener('click', () => switchVoiceSubMode('live'));
  $('btn-voice-sub-socratic').addEventListener('click', () => switchVoiceSubMode('socratic'));
  $('btn-run-socratic').addEventListener('click', runSocraticGenerator);
  $('btn-close-zotero-toast').addEventListener('click', () => {
    $('zotero-toast-bar').classList.add('hidden');
  });
  $('sel-zotero-target').addEventListener('change', async (e) => {
    const target = (e.target as HTMLSelectElement).value;
    const label = (e.target as HTMLSelectElement).selectedOptions[0]?.textContent?.trim() || target;
    if (!lastZoteroSessionId || !target) return;
    let moved = false;
    try {
      const resp = (await chrome.runtime.sendMessage({
        type: 'ZOTERO_UPDATE_COLLECTION',
        sessionID: lastZoteroSessionId,
        target,
        baseUrl: lastZoteroBaseUrl,
      })) as { ok?: boolean } | undefined;
      moved = Boolean(resp?.ok);
    } catch {
      moved = false;
    }
    if (!moved) {
      moved = await updateZoteroSessionTarget(lastZoteroSessionId, target, lastZoteroBaseUrl);
    }
    if (moved) {
      $('zotero-toast-text').textContent = `✅ 已移动到 Zotero 目录「${label}」`;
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
  $('btn-mode-hosted').addEventListener('click', () => {
    selectedAuthMode = 'hosted_trial';
    refreshAuthModeUi();
    refreshHostedQuotaStatus(collectFormSettings());
  });
  $('btn-mode-byok').addEventListener('click', () => {
    selectedAuthMode = 'byok';
    refreshAuthModeUi();
  });
  $('btn-refresh-quota').addEventListener('click', async () => {
    const candidate = collectFormSettings();
    await refreshHostedQuotaStatus(candidate);
  });
  $('cfg-provider').addEventListener('change', () => refreshProviderPresetUi(true));
  $('cfg-enable-vision').addEventListener('change', refreshVisionFieldsUi);
  $('cfg-vision-provider').addEventListener('change', refreshVisionFieldsUi);

  // v0.7 Zotero connection test button
  $('btn-test-zotero').addEventListener('click', async () => {
    const statusEl = $('zotero-test-status');
    statusEl.className = 'field-help';
    statusEl.textContent = '⏳ 正在检测本地 Zotero 桌面端（127.0.0.1 / localhost:23119）...';

    let res:
      | {
          ok: boolean;
          collectionName?: string;
          libraryName?: string;
          version?: string;
          baseUrl?: string;
          error?: string;
        }
      | undefined;
    try {
      res = await chrome.runtime.sendMessage({ type: 'ZOTERO_TEST_CONNECTION' });
    } catch {
      res = undefined;
    }
    if (!res?.ok) {
      try {
        const directRes = await testZoteroDesktopConnection();
        if (directRes.ok || !res) res = directRes;
      } catch (err) {
        if (!res) res = { ok: false, error: (err as Error)?.message || String(err) };
      }
    }

    if (res?.ok) {
      const ver = res.version ? ` v${res.version}` : '';
      const host = res.baseUrl?.includes('localhost') ? 'localhost' : '127.0.0.1';
      statusEl.className = 'field-help zotero-test-ok';
      statusEl.textContent = `✅ 已连接本地 Zotero${ver}（${host}:23119），当前目标目录：「${res.collectionName || '我的文库'}」`;
    } else {
      statusEl.className = 'field-help zotero-test-err';
      statusEl.textContent = `❌ 连接失败：${res?.error || '未响应'}。请确认 Zotero 已打开，或在系统代理中绕过 127.0.0.1。`;
    }
  });

  // v0.7 Typography live preview controls
  document.querySelectorAll('#cfg-font-scale-presets .font-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const scale = Number(btn.getAttribute('data-font-scale') || 1.05);
      const cur = readTypographyFromForm();
      syncTypographyControlsUi({ ...cur, uiFontScale: scale });
    });
  });
  $('cfg-font-scale-range').addEventListener('input', () => {
    syncTypographyControlsUi(readTypographyFromForm());
  });
  $('cfg-font-family').addEventListener('change', () => {
    syncTypographyControlsUi(readTypographyFromForm());
  });
  $('cfg-line-height').addEventListener('change', () => {
    syncTypographyControlsUi(readTypographyFromForm());
  });
  $('btn-reset-typography').addEventListener('click', () => {
    syncTypographyControlsUi({
      uiFontScale: DEFAULT_SETTINGS.uiFontScale,
      uiFontFamily: DEFAULT_SETTINGS.uiFontFamily,
      uiLineHeight: DEFAULT_SETTINGS.uiLineHeight,
    });
  });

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
    applyTypographySettings(currentSettings);
    quickLangSel.value = currentSettings.translateTargetLang || 'zh-CN';
    updateProviderBadge();
    if (currentSettings.authMode === 'hosted_trial' && (currentSettings.hostedProxyUrl || '').trim()) {
      await refreshHostedQuotaStatus(currentSettings);
    }
    closeSettingsModal();
    showBanner('✅ 设置已保存！字体字号、Sci-Hub 镜像、默认翻译语种与模型配置均已生效。');
  });

  // v0.6 Local Cache Manager & Membership Renewal / Feedback Hub
  $('btn-clear-all-ai-cache').addEventListener('click', async () => {
    if (!window.confirm('确定清空所有论文的 AI 生成缓存吗？\n\n你的个人划线备注、收藏夹和 API/授权设置会 100% 完整保留。')) {
      return;
    }
    const removed = await clearAllAiCaches();
    await refreshCacheUsageStats();
    if (currentPaper) {
      await refreshPaperFromActiveTab();
    }
    showBanner(`🧹 已清理 ${removed} 篇论文的 AI 缓存（笔记与收藏完好保留）。`);
  });

  $('btn-open-renewal').addEventListener('click', () => {
    window.open(SUPPORT_LINKS.renewalUrl, '_blank', 'noopener');
  });

  $('btn-jump-license').addEventListener('click', () => {
    selectedAuthMode = 'hosted_trial';
    refreshAuthModeUi();
    const input = document.getElementById('cfg-license-code') as HTMLInputElement | null;
    if (input) {
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      input.focus();
    }
  });

  $('btn-open-feedback').addEventListener('click', () => {
    const host = currentPaper?.hostname || 'N/A';
    const title = encodeURIComponent(`[v${EXTENSION_VERSION} 反馈] `);
    const body = encodeURIComponent(
      `版本：PaperMentor v${EXTENSION_VERSION}\n当前站点：${host}\n问题描述 / 建议：\n`
    );
    const sep = SUPPORT_LINKS.feedbackUrl.includes('?') ? '&' : '?';
    window.open(`${SUPPORT_LINKS.feedbackUrl}${sep}title=${title}&body=${body}`, '_blank', 'noopener');
  });

  $('btn-copy-contact').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(SUPPORT_LINKS.contactText);
      showBanner('📧 已复制反馈与授权联系方式！');
    } catch {
      window.prompt('请复制以下联系方式：', SUPPORT_LINKS.contactText);
    }
  });

  // Live sync highlights & bookmarks when updated from webpage or built-in PDF viewer
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes['paper_mentor_bookmarks_v1']) {
      refreshBookmarksView();
    }
    const activeKey = currentPaper?.cacheKey || currentPdfViewerMeta?.paperKey;
    if (!activeKey) return;
    const key = getAnnotationsStorageKey(activeKey);
    if (!changes[key]) return;
    currentAnnotations = Array.isArray(changes[key].newValue) ? changes[key].newValue : [];
    renderAnnotationsPane();
    if (currentPdfViewerMeta) {
      $('meta-stats').textContent = `${currentAnnotations.length} 条批注`;
    }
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
  if (!hasAiCredentials(currentSettings)) {
    openSettingsModal();
  }
}

init().catch(console.error);
