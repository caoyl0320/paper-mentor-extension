import { translateBatchTexts, translateSingleText } from '../lib/translate';
import { fetchJournalMetricsAndOa } from '../lib/metrics';
import { loadSettings } from '../lib/storage';
import {
  savePaperToZoteroDesktop,
  testZoteroDesktopConnection,
  updateZoteroSessionTarget,
} from '../lib/zoteroConnector';

// Background service worker: manages Chrome Side Panel behavior and message relay between content script & side panel

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'OPEN_SIDE_PANEL') {
    const tabId = sender.tab?.id;
    const windowId = sender.tab?.windowId;
    if (tabId && chrome.sidePanel?.open) {
      if (message.figureId) {
        chrome.storage.session
          ?.set({ pendingFocusFigureId: message.figureId, pendingFocusTimestamp: Date.now() })
          .catch(() => {});
      }
      if (message.targetTab) {
        chrome.storage.session
          ?.set({ pendingTargetTab: message.targetTab, pendingFocusTimestamp: Date.now() })
          .catch(() => {});
      }
      if (message.askText) {
        chrome.storage.session
          ?.set({ pendingAskText: message.askText, pendingFocusTimestamp: Date.now() })
          .catch(() => {});
      }
      chrome.sidePanel
        .open({ tabId })
        .then(() => {
          if (message.figureId) {
            setTimeout(() => {
              chrome.runtime.sendMessage({
                type: 'FOCUS_FIGURE_IN_PANEL',
                figureId: message.figureId,
                tabId,
              }).catch(() => {});
            }, 350);
          }
          if (message.targetTab) {
            setTimeout(() => {
              chrome.runtime.sendMessage({
                type: 'SWITCH_TAB_IN_PANEL',
                targetTab: message.targetTab,
                tabId,
              }).catch(() => {});
            }, 350);
          }
          if (message.askText) {
            setTimeout(() => {
              chrome.runtime.sendMessage({
                type: 'ASK_MENTOR_ABOUT_TEXT',
                text: message.askText,
                tabId,
              }).catch(() => {});
            }, 380);
          }
          sendResponse({ ok: true });
        })
        .catch((err) => {
          if (windowId) {
            chrome.sidePanel
              .open({ windowId })
              .then(() => sendResponse({ ok: true }))
              .catch((e) => sendResponse({ ok: false, error: String(e) }));
          } else {
            sendResponse({ ok: false, error: String(err) });
          }
        });
      return true;
    }
  }

  if (message?.type === 'TRANSLATE_TEXT') {
    loadSettings()
      .then((settings) =>
        translateSingleText(String(message.text || ''), String(message.targetLang || 'zh-CN'), settings)
      )
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message?.type === 'TRANSLATE_BATCH') {
    loadSettings()
      .then((settings) =>
        translateBatchTexts(
          Array.isArray(message.texts) ? message.texts : [],
          String(message.targetLang || 'zh-CN'),
          settings
        )
      )
      .then((results) => sendResponse({ ok: true, results }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message?.type === 'FETCH_JOURNAL_METRICS') {
    loadSettings()
      .then((settings) =>
        fetchJournalMetricsAndOa({
          journal: String(message.journal || ''),
          doi: message.doi ? String(message.doi) : undefined,
          title: message.title ? String(message.title) : undefined,
          issn: message.issn ? String(message.issn) : undefined,
          easyScholarKey: settings.easyScholarKey,
        })
      )
      .then((metrics) => sendResponse({ ok: true, metrics }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message?.type === 'OPEN_PDF_VIEWER' && message.src) {
    const q = new URLSearchParams();
    q.set('src', String(message.src));
    if (message.paperKey) q.set('paperKey', String(message.paperKey));
    if (message.attId) q.set('attId', String(message.attId));
    if (message.title) q.set('title', String(message.title));
    chrome.tabs.create({ url: chrome.runtime.getURL(`pdf-viewer.html?${q.toString()}`), active: true });
    sendResponse({ ok: true });
    return true;
  }

  if (message?.type === 'ZOTERO_SAVE_PAPER' && message.paper) {
    savePaperToZoteroDesktop(message.paper, {
      oaPdfUrl: message.oaPdfUrl ? String(message.oaPdfUrl) : undefined,
      notes: Array.isArray(message.notes) ? message.notes : [],
    })
      .then((result) => sendResponse(result))
      .catch((err) => sendResponse({ ok: false, noteCount: 0, error: String(err) }));
    return true;
  }

  if (message?.type === 'ZOTERO_TEST_CONNECTION') {
    testZoteroDesktopConnection()
      .then((result) => sendResponse(result))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message?.type === 'ZOTERO_UPDATE_COLLECTION' && message.sessionID && message.target) {
    updateZoteroSessionTarget(
      String(message.sessionID),
      String(message.target),
      message.baseUrl ? String(message.baseUrl) : undefined
    )
      .then((ok) => sendResponse({ ok }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});
