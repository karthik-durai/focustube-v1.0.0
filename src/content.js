(function () {
  'use strict';

  const D = window.FocusTubeDefaults;
  const C = window.FocusTubeClassifier;

  let settings = D.mergeSettings(null);
  let stats = { ...D.DEFAULT_STATS };
  let lastUrl = '';
  let verificationSeq = 0;
  let isCheckingVideo = false;
  let isVideoBlocked = false;
  let pausedByFocusTube = false;
  let mutedByFocusTube = false;
  let currentVideoState = null; // { videoId, meta, decision }

  const metadataCache = new Map(); // videoId -> meta
  const countedVisits = new Set(); // "type:key" so we don't double-count in same session

  // Apply default classes synchronously at document_start to prevent any flash
  applyRootClasses(settings);

  function applyRootClasses(cfg) {
    const root = document.documentElement;
    if (!root) return;
    root.classList.toggle('ft-active', Boolean(cfg.enabled));
    root.classList.toggle('ft-block-shorts', Boolean(cfg.enabled && cfg.blockShorts));
    root.classList.toggle('ft-hide-home', Boolean(cfg.enabled && cfg.hideHomepage));
    root.classList.toggle('ft-hide-sidebar', Boolean(cfg.enabled && cfg.hideSidebar));
    root.classList.toggle('ft-hide-endscreens', Boolean(cfg.enabled && cfg.hideEndScreens));
    root.classList.toggle('ft-hide-comments', Boolean(cfg.enabled && cfg.hideComments));
    root.classList.toggle('ft-hide-notifications', Boolean(cfg.enabled && cfg.hideNotifications));
  }

  function loadStorage(callback) {
    chrome.storage.local.get(['settings', 'stats'], (res) => {
      if (chrome.runtime.lastError) {
        callback();
        return;
      }
      settings = D.mergeSettings(res.settings);
      stats = { ...D.DEFAULT_STATS, ...(res.stats || {}) };
      applyRootClasses(settings);
      callback();
    });
  }

  function recordStat(kind, uniqueKey) {
    const visitKey = `${kind}:${uniqueKey}`;
    if (countedVisits.has(visitKey)) return;
    countedVisits.add(visitKey);

    chrome.runtime.sendMessage(
      { type: 'FT_RECORD_STAT', kind },
      (updatedStats) => {
        if (!chrome.runtime.lastError && updatedStats) {
          stats = updatedStats;
          refreshFocusHomeStats();
        }
      }
    );
  }

  function getVideoIdFromUrl(urlStr) {
    try {
      const url = new URL(urlStr, location.origin);
      if (url.pathname === '/watch') {
        return url.searchParams.get('v') || '';
      }
      return '';
    } catch (_) {
      return '';
    }
  }

  function isShortsUrl(urlStr) {
    try {
      const url = new URL(urlStr, location.origin);
      return (
        url.pathname === '/shorts' ||
        url.pathname.startsWith('/shorts/') ||
        url.pathname === '/feed/shorts'
      );
    } catch (_) {
      return false;
    }
  }

  function isHomeUrl(urlStr) {
    try {
      const url = new URL(urlStr, location.origin);
      return url.pathname === '/' || url.pathname === '/index';
    } catch (_) {
      return false;
    }
  }

  function getAllVideos() {
    return Array.from(document.querySelectorAll('video'));
  }

  function pauseAndMuteVideos(trackAsOurs) {
    for (const vid of getAllVideos()) {
      try {
        if (!vid.paused) {
          vid.pause();
          if (trackAsOurs) pausedByFocusTube = true;
        }
        if (!vid.muted) {
          vid.muted = true;
          if (trackAsOurs) mutedByFocusTube = true;
        }
      } catch (_) {}
    }
  }

  function restoreVideosIfOurs() {
    for (const vid of getAllVideos()) {
      try {
        if (mutedByFocusTube) {
          vid.muted = false;
        }
        if (pausedByFocusTube && vid.paused) {
          vid.play().catch(() => {});
        }
      } catch (_) {}
    }
    pausedByFocusTube = false;
    mutedByFocusTube = false;
  }

  // Continuously prevent playback while verifying or while a block overlay is active
  document.addEventListener(
    'play',
    (e) => {
      if ((isVideoBlocked || isCheckingVideo) && e.target && e.target.tagName === 'VIDEO') {
        try {
          e.target.pause();
          e.target.muted = true;
          if (isCheckingVideo) {
            pausedByFocusTube = true;
            mutedByFocusTube = true;
          }
        } catch (_) {}
      }
    },
    true
  );

  // Intercept direct clicks on /shorts/ links anywhere on YouTube
  document.addEventListener(
    'click',
    (e) => {
      if (!settings.enabled || !settings.blockShorts) return;
      const link = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!link) return;
      const href = link.getAttribute('href') || '';
      if (href.startsWith('/shorts') || href.includes('youtube.com/shorts')) {
        e.preventDefault();
        e.stopPropagation();
        recordStat('shortsBlocked', `click:${href}`);
        showToast('Shorts blocked — stay focused.');
      }
    },
    true
  );

  function showToast(text) {
    const existing = document.getElementById('ft-toast');
    if (existing) existing.remove();
    if (!document.body) return;

    const el = document.createElement('div');
    el.id = 'ft-toast';
    el.className = 'ft-toast';
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => {
      if (el.parentNode) el.remove();
    }, 2600);
  }

  function removeElementById(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
  }

  function showCheckingCurtain() {
    if (!document.body) return;
    if (document.getElementById('ft-checking-curtain')) return;
    const curtain = document.createElement('div');
    curtain.id = 'ft-checking-curtain';
    curtain.innerHTML =
      '<div class="ft-spinner"></div><div>Checking if this video is educational…</div>';
    document.body.appendChild(curtain);
  }

  function hideCheckingCurtain() {
    isCheckingVideo = false;
    removeElementById('ft-checking-curtain');
  }

  function hideBlockOverlay() {
    isVideoBlocked = false;
    removeElementById('ft-block-overlay');
  }

  function showBlockOverlay({ badge, heading, reason, meta, showAllowChannel }) {
    hideCheckingCurtain();
    removeElementById('ft-focus-home');
    isVideoBlocked = true;
    pauseAndMuteVideos(false);

    if (!document.body) {
      document.addEventListener(
        'DOMContentLoaded',
        () => showBlockOverlay({ badge, heading, reason, meta, showAllowChannel }),
        { once: true }
      );
      return;
    }

    removeElementById('ft-block-overlay');

    const overlay = document.createElement('div');
    overlay.id = 'ft-block-overlay';

    const card = document.createElement('div');
    card.className = 'ft-block-card';

    const badgeEl = document.createElement('div');
    badgeEl.className = 'ft-block-badge';
    badgeEl.textContent = badge || 'Distraction Blocked';
    card.appendChild(badgeEl);

    const h = document.createElement('h1');
    h.className = 'ft-block-heading';
    h.textContent = heading || 'This video is blocked';
    card.appendChild(h);

    const p = document.createElement('p');
    p.className = 'ft-block-reason';
    p.textContent = reason || 'Outside your educational focus rules.';
    card.appendChild(p);

    if (meta && (meta.title || meta.channelName || meta.category)) {
      const metaBox = document.createElement('div');
      metaBox.className = 'ft-block-meta';

      if (meta.title) {
        const line = document.createElement('div');
        const label = document.createElement('strong');
        label.textContent = 'Title: ';
        line.appendChild(label);
        line.appendChild(document.createTextNode(meta.title));
        metaBox.appendChild(line);
      }
      if (meta.channelName) {
        const line = document.createElement('div');
        const label = document.createElement('strong');
        label.textContent = 'Channel: ';
        line.appendChild(label);
        line.appendChild(
          document.createTextNode(
            meta.channelHandle
              ? `${meta.channelName} (${meta.channelHandle})`
              : meta.channelName
          )
        );
        metaBox.appendChild(line);
      }
      if (meta.category) {
        const line = document.createElement('div');
        const label = document.createElement('strong');
        label.textContent = 'YouTube Category: ';
        line.appendChild(label);
        line.appendChild(document.createTextNode(meta.category));
        metaBox.appendChild(line);
      }

      card.appendChild(metaBox);
    }

    const actions = document.createElement('div');
    actions.className = 'ft-block-actions';

    const homeBtn = document.createElement('button');
    homeBtn.className = 'ft-btn ft-btn-primary';
    homeBtn.textContent = 'Back to Focus Search';
    homeBtn.addEventListener('click', () => {
      window.location.href = 'https://www.youtube.com/';
    });
    actions.appendChild(homeBtn);

    const locked = D.isLocked(settings);
    if (showAllowChannel && meta && (meta.channelHandle || meta.channelName) && !locked) {
      const allowBtn = document.createElement('button');
      allowBtn.className = 'ft-btn ft-btn-ghost';
      allowBtn.textContent = 'Allowlist this channel';
      allowBtn.addEventListener('click', () => {
        const target = meta.channelHandle || meta.channelName;
        const confirmed = window.prompt(
          `Type "ALLOW" to confirm "${target}" is a genuinely educational channel:`
        );
        if (confirmed && confirmed.trim().toUpperCase() === 'ALLOW') {
          const next = D.mergeSettings({
            ...settings,
            allowedChannels: Array.from(new Set([...settings.allowedChannels, target]))
          });
          chrome.storage.local.set({ settings: next }, () => {
            settings = next;
            hideBlockOverlay();
            handleRouteChange(true);
          });
        }
      });
      actions.appendChild(allowBtn);
    } else if (showAllowChannel && locked) {
      const lockNote = document.createElement('button');
      lockNote.className = 'ft-btn ft-btn-ghost';
      lockNote.disabled = true;
      lockNote.style.opacity = '0.55';
      lockNote.style.cursor = 'not-allowed';
      lockNote.textContent = `Locked (${D.formatRemainingLock(settings.lockUntil)} left)`;
      actions.appendChild(lockNote);
    }

    card.appendChild(actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
  }

  function renderFocusHome() {
    if (!settings.enabled || !settings.hideHomepage) {
      removeElementById('ft-focus-home');
      return;
    }
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', renderFocusHome, { once: true });
      return;
    }
    if (document.getElementById('ft-focus-home')) {
      refreshFocusHomeStats();
      return;
    }

    const wrap = document.createElement('div');
    wrap.id = 'ft-focus-home';

    const card = document.createElement('div');
    card.className = 'ft-home-card';

    const badge = document.createElement('div');
    badge.className = 'ft-badge';
    const dot = document.createElement('span');
    dot.className = 'ft-badge-dot';
    badge.appendChild(dot);
    badge.appendChild(
      document.createTextNode(
        D.isLocked(settings)
          ? `Focus Mode Locked · ${D.formatRemainingLock(settings.lockUntil)} left`
          : 'FocusTube Active'
      )
    );
    card.appendChild(badge);

    const h1 = document.createElement('h1');
    h1.className = 'ft-home-title';
    h1.textContent = 'What are you here to learn?';
    card.appendChild(h1);

    const sub = document.createElement('p');
    sub.className = 'ft-home-subtitle';
    sub.textContent =
      'Shorts, homepage recommendations, and non-educational videos are blocked. Search intentionally.';
    card.appendChild(sub);

    const form = document.createElement('form');
    form.className = 'ft-search-form';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ft-search-input';
    input.placeholder = 'Search a lecture, tutorial, concept…';
    input.autocomplete = 'off';

    const btn = document.createElement('button');
    btn.type = 'submit';
    btn.className = 'ft-btn ft-btn-primary';
    btn.textContent = 'Search';

    form.appendChild(input);
    form.appendChild(btn);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      window.location.href = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
    });
    card.appendChild(form);

    const statsGrid = document.createElement('div');
    statsGrid.className = 'ft-home-stats';
    statsGrid.innerHTML = `
      <div class="ft-stat-box">
        <div class="ft-stat-num" id="ft-stat-videos">${stats.videosBlocked || 0}</div>
        <div class="ft-stat-label">Distractions Blocked</div>
      </div>
      <div class="ft-stat-box">
        <div class="ft-stat-num" id="ft-stat-shorts">${stats.shortsBlocked || 0}</div>
        <div class="ft-stat-label">Shorts Blocked</div>
      </div>
      <div class="ft-stat-box">
        <div class="ft-stat-num" id="ft-stat-allowed">${stats.videosAllowed || 0}</div>
        <div class="ft-stat-label">Educational Watched</div>
      </div>
    `;
    card.appendChild(statsGrid);

    if (settings.allowedChannels && settings.allowedChannels.length > 0) {
      const chRow = document.createElement('div');
      chRow.className = 'ft-channels-row';
      const chLabel = document.createElement('div');
      chLabel.className = 'ft-channels-label';
      chLabel.textContent = 'Your Educational Channels';
      chRow.appendChild(chLabel);

      const pills = document.createElement('div');
      pills.className = 'ft-channel-pills';
      for (const ch of settings.allowedChannels.slice(0, 12)) {
        const a = document.createElement('a');
        a.className = 'ft-channel-pill';
        const trimmed = ch.trim();
        if (trimmed.startsWith('@')) {
          a.href = `https://www.youtube.com/${encodeURIComponent(trimmed)}/videos`;
        } else if (trimmed.startsWith('http')) {
          a.href = trimmed;
        } else {
          a.href = `https://www.youtube.com/results?search_query=${encodeURIComponent(trimmed)}`;
        }
        a.textContent = trimmed;
        pills.appendChild(a);
      }
      chRow.appendChild(pills);
      card.appendChild(chRow);
    }

    wrap.appendChild(card);
    document.body.appendChild(wrap);
    setTimeout(() => input.focus(), 40);
  }

  function refreshFocusHomeStats() {
    const v = document.getElementById('ft-stat-videos');
    const s = document.getElementById('ft-stat-shorts');
    const a = document.getElementById('ft-stat-allowed');
    if (v) v.textContent = String(stats.videosBlocked || 0);
    if (s) s.textContent = String(stats.shortsBlocked || 0);
    if (a) a.textContent = String(stats.videosAllowed || 0);
  }

  function requestMetadataFromBridge(videoId, timeoutMs = 450) {
    return new Promise((resolve) => {
      const requestId = `ft-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      let settled = false;

      function onResponse(ev) {
        const detail = (ev && ev.detail) || {};
        if (detail.requestId !== requestId) return;
        settled = true;
        window.removeEventListener('ft-response-metadata', onResponse);
        resolve(detail.metadata || null);
      }

      window.addEventListener('ft-response-metadata', onResponse);
      window.dispatchEvent(
        new CustomEvent('ft-request-metadata', {
          detail: { requestId, videoId }
        })
      );

      setTimeout(() => {
        if (!settled) {
          window.removeEventListener('ft-response-metadata', onResponse);
          resolve(null);
        }
      }, timeoutMs);
    });
  }

  async function fetchMetadataForVideo(videoId) {
    if (metadataCache.has(videoId)) {
      return metadataCache.get(videoId);
    }

    // 1. Try instant MAIN-world bridge first
    const bridgeMeta = await requestMetadataFromBridge(videoId, 350);
    if (bridgeMeta && bridgeMeta.category && (!bridgeMeta.videoId || bridgeMeta.videoId === videoId)) {
      metadataCache.set(videoId, bridgeMeta);
      return bridgeMeta;
    }

    // 2. Reliable same-origin HTML fetch fallback (handles SPA transitions cleanly)
    try {
      const res = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
        credentials: 'same-origin'
      });
      if (res.ok) {
        const html = await res.text();
        const parsed = C.parseMetadataFromWatchHtml(html, videoId);
        if (parsed) {
          metadataCache.set(videoId, parsed);
          return parsed;
        }
      }
    } catch (_) {}

    // 3. Fall back to partial bridge metadata if fetch failed
    if (bridgeMeta) {
      return bridgeMeta;
    }
    return null;
  }

  async function verifyWatchPage(videoId) {
    const seq = ++verificationSeq;
    currentVideoState = { videoId, meta: null, decision: null };

    if (!settings.enabled) {
      hideCheckingCurtain();
      hideBlockOverlay();
      return;
    }

    // If not already cached, immediately pause/mute and show brief checking curtain
    if (!metadataCache.has(videoId)) {
      isCheckingVideo = true;
      pauseAndMuteVideos(true);
      showCheckingCurtain();
    }

    const meta = await fetchMetadataForVideo(videoId);
    if (seq !== verificationSeq) return; // User navigated away

    const decision = C.classifyVideo(meta, settings);
    currentVideoState = { videoId, meta, decision };

    if (decision.allowed) {
      hideCheckingCurtain();
      hideBlockOverlay();
      restoreVideosIfOurs();
      recordStat('videosAllowed', videoId);
    } else {
      recordStat('videosBlocked', videoId);
      showBlockOverlay({
        badge: 'Non-Educational Blocked',
        heading: 'Stay on track.',
        reason: decision.reason,
        meta,
        showAllowChannel:
          decision.reasonCode === 'DISALLOWED_CATEGORY' ||
          decision.reasonCode === 'UNKNOWN_CATEGORY'
      });
    }
  }

  function handleRouteChange(force = false) {
    const url = window.location.href;
    if (!force && url === lastUrl) return;
    lastUrl = url;

    if (!settings.enabled) {
      hideCheckingCurtain();
      hideBlockOverlay();
      removeElementById('ft-focus-home');
      return;
    }

    // 1. Shorts URL -> immediate hard block
    if (settings.blockShorts && isShortsUrl(url)) {
      currentVideoState = {
        videoId: '',
        meta: null,
        decision: { allowed: false, reasonCode: 'SHORTS_BLOCKED', reason: 'All YouTube Shorts are blocked.' }
      };
      recordStat('shortsBlocked', url);
      showBlockOverlay({
        badge: 'Shorts Blocked',
        heading: 'No Shorts.',
        reason: 'Short-form feeds are permanently blocked in FocusTube.',
        meta: null,
        showAllowChannel: false
      });
      return;
    }

    // 2. Homepage -> clean Focus Search screen
    if (isHomeUrl(url)) {
      currentVideoState = null;
      hideCheckingCurtain();
      hideBlockOverlay();
      if (settings.hideHomepage) {
        renderFocusHome();
      } else {
        removeElementById('ft-focus-home');
      }
      return;
    }

    // Remove Focus Home on non-home pages
    removeElementById('ft-focus-home');

    // 3. Watch page -> verify educational status
    const videoId = getVideoIdFromUrl(url);
    if (videoId) {
      verifyWatchPage(videoId);
      return;
    }

    // 4. Search results, playlists, channel pages -> clear watch overlays
    currentVideoState = null;
    hideCheckingCurtain();
    hideBlockOverlay();
  }

  // Listen to storage changes from popup/options in real time
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.settings) {
      settings = D.mergeSettings(changes.settings.newValue);
      applyRootClasses(settings);
      removeElementById('ft-focus-home');
      handleRouteChange(true);
    }
    if (changes.stats && changes.stats.newValue) {
      stats = { ...D.DEFAULT_STATS, ...changes.stats.newValue };
      refreshFocusHomeStats();
    }
  });

  // Respond to popup queries for current video info
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'FT_GET_PAGE_STATE') {
      sendResponse({
        url: window.location.href,
        isShorts: isShortsUrl(window.location.href),
        isHome: isHomeUrl(window.location.href),
        currentVideoState
      });
      return true;
    }
  });

  // YouTube SPA navigation listeners + URL polling safety net
  window.addEventListener('yt-navigate-start', () => {
    if (settings.enabled && isShortsUrl(window.location.href)) {
      handleRouteChange(true);
    }
  });
  window.addEventListener('yt-navigate-finish', () => handleRouteChange(true));
  window.addEventListener('yt-page-data-updated', () => handleRouteChange(false));
  window.addEventListener('popstate', () => handleRouteChange(true));

  setInterval(() => {
    if (window.location.href !== lastUrl) {
      handleRouteChange(true);
    } else if (isVideoBlocked) {
      pauseAndMuteVideos(false);
    }
  }, 500);

  // Boot
  loadStorage(() => {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => handleRouteChange(true), { once: true });
    }
    handleRouteChange(true);
  });
})();
