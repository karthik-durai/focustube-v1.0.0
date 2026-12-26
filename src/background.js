importScripts('defaults.js', 'classifier.js');

const D = self.FocusTubeDefaults;
const C = self.FocusTubeClassifier;

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(['settings', 'stats'], (res) => {
    const next = {};
    if (!res.settings) {
      next.settings = D.mergeSettings(null);
    }
    if (!res.stats) {
      next.stats = {
        ...D.DEFAULT_STATS,
        installedAt: Date.now()
      };
    }
    if (Object.keys(next).length > 0) {
      chrome.storage.local.set(next);
    }
  });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'FT_RECORD_STAT') {
    const kind = msg.kind;
    if (!['shortsBlocked', 'videosBlocked', 'videosAllowed'].includes(kind)) {
      sendResponse(null);
      return;
    }

    chrome.storage.local.get(['stats'], (res) => {
      const stats = {
        ...D.DEFAULT_STATS,
        ...(res.stats || {}),
        daily: { ...((res.stats && res.stats.daily) || {}) }
      };
      const key = D.todayKey();
      const dayEntry = {
        shortsBlocked: 0,
        videosBlocked: 0,
        videosAllowed: 0,
        ...(stats.daily[key] || {})
      };

      stats[kind] = (stats[kind] || 0) + 1;
      dayEntry[kind] = (dayEntry[kind] || 0) + 1;
      stats.daily[key] = dayEntry;
      if (kind !== 'videosAllowed') {
        stats.lastBlockedAt = Date.now();
      }

      chrome.storage.local.set({ stats }, () => {
        sendResponse(stats);
      });
    });
    return true;
  }

  if (msg.type === 'FT_UPDATE_SETTINGS') {
    chrome.storage.local.get(['settings'], (res) => {
      const prev = D.mergeSettings(res.settings);
      const next = D.mergeSettings(msg.settings);

      if (D.isLocked(prev) && C.isLooseningChange(prev, next)) {
        sendResponse({
          ok: false,
          error: `Settings are locked for ${D.formatRemainingLock(prev.lockUntil)}. You can tighten rules, but cannot loosen them until the lock expires.`
        });
        return;
      }

      chrome.storage.local.set({ settings: next }, () => {
        sendResponse({ ok: true, settings: next });
      });
    });
    return true;
  }
});
