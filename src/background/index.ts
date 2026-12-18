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
  return false;
});
