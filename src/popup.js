(function () {
  'use strict';

  const D = window.FocusTubeDefaults;

  let settings = D.mergeSettings(null);
  let stats = { ...D.DEFAULT_STATS };
  let activeVideoMeta = null;

  const toggleEnabled = document.getElementById('toggleEnabled');
  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');
  const lockBanner = document.getElementById('lockBanner');
  const lockBannerText = document.getElementById('lockBannerText');
  const currentVideoCard = document.getElementById('currentVideoCard');
  const videoTitle = document.getElementById('videoTitle');
  const videoMeta = document.getElementById('videoMeta');
  const videoDecision = document.getElementById('videoDecision');
  const btnBlockChannel = document.getElementById('btnBlockChannel');
  const btnAllowChannel = document.getElementById('btnAllowChannel');
  const statVideosBlocked = document.getElementById('statVideosBlocked');
  const statShortsBlocked = document.getElementById('statShortsBlocked');
  const statAllowed = document.getElementById('statAllowed');
  const feedbackMsg = document.getElementById('feedbackMsg');
  const btnOpenOptions = document.getElementById('btnOpenOptions');

  function showMessage(text, isError = false) {
    feedbackMsg.hidden = false;
    feedbackMsg.textContent = text;
    feedbackMsg.classList.toggle('error', isError);
    setTimeout(() => {
      feedbackMsg.hidden = true;
    }, 3500);
  }

  function saveSettings(nextSettings, successMsg) {
    chrome.runtime.sendMessage(
      { type: 'FT_UPDATE_SETTINGS', settings: nextSettings },
      (res) => {
        if (chrome.runtime.lastError || !res) {
          showMessage('Could not save settings.', true);
          return;
        }
        if (!res.ok) {
          showMessage(res.error || 'Settings are locked.', true);
          render();
          return;
        }
        settings = res.settings;
        render();
        if (successMsg) showMessage(successMsg);
      }
    );
  }

  function render() {
    const locked = D.isLocked(settings);

    toggleEnabled.checked = Boolean(settings.enabled);
    toggleEnabled.disabled = locked && settings.enabled;

    statusDot.classList.toggle('paused', !settings.enabled);
    statusText.textContent = settings.enabled ? 'Full Focus Active' : 'Paused';

    if (locked) {
      lockBanner.hidden = false;
      lockBannerText.textContent = `Locked · ${D.formatRemainingLock(settings.lockUntil)} remaining`;
    } else {
      lockBanner.hidden = true;
    }

    statVideosBlocked.textContent = String(stats.videosBlocked || 0);
    statShortsBlocked.textContent = String(stats.shortsBlocked || 0);
    statAllowed.textContent = String(stats.videosAllowed || 0);

    if (activeVideoMeta) {
      btnAllowChannel.disabled = locked;
    }
  }

  function loadCurrentTabVideo() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || !tab.id) return;
      chrome.tabs.sendMessage(tab.id, { type: 'FT_GET_PAGE_STATE' }, (resp) => {
        if (chrome.runtime.lastError || !resp || !resp.currentVideoState) return;
        const { meta, decision } = resp.currentVideoState;
        if (!meta) return;

        activeVideoMeta = meta;
        currentVideoCard.hidden = false;
        videoTitle.textContent = meta.title || 'Untitled video';
        const parts = [];
        if (meta.channelName) parts.push(meta.channelName);
        if (meta.category) parts.push(`Category: ${meta.category}`);
        videoMeta.textContent = parts.join(' · ');

        if (decision) {
          videoDecision.textContent = decision.allowed
            ? `Allowed · ${decision.reason}`
            : `Blocked · ${decision.reason}`;
          videoDecision.className = `video-decision ${decision.allowed ? 'allowed' : 'blocked'}`;
          btnAllowChannel.hidden = decision.allowed;
          btnAllowChannel.disabled = D.isLocked(settings);
        }
      });
    });
  }

  toggleEnabled.addEventListener('change', () => {
    saveSettings(
      { ...settings, enabled: toggleEnabled.checked },
      toggleEnabled.checked ? 'FocusTube enabled.' : 'FocusTube paused.'
    );
  });

  document.querySelectorAll('.btn-lock').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hours = Number(btn.getAttribute('data-hours')) || 24;
      const targetUntil = Math.max(settings.lockUntil || 0, Date.now() + hours * 3600 * 1000);
      saveSettings(
        { ...settings, enabled: true, lockUntil: targetUntil },
        `Locked for ${D.formatRemainingLock(targetUntil)}. Stay sharp!`
      );
    });
  });

  btnBlockChannel.addEventListener('click', () => {
    if (!activeVideoMeta) return;
    const target = activeVideoMeta.channelHandle || activeVideoMeta.channelName || activeVideoMeta.channelId;
    if (!target) return;
    const nextBlocked = Array.from(new Set([...settings.blockedChannels, target]));
    const nextAllowed = settings.allowedChannels.filter(
      (c) => D.normalizeEntry(c) !== D.normalizeEntry(target)
    );
    saveSettings(
      { ...settings, blockedChannels: nextBlocked, allowedChannels: nextAllowed },
      `Blocked "${target}".`
    );
  });

  btnAllowChannel.addEventListener('click', () => {
    if (!activeVideoMeta) return;
    const target = activeVideoMeta.channelHandle || activeVideoMeta.channelName || activeVideoMeta.channelId;
    if (!target) return;
    const nextAllowed = Array.from(new Set([...settings.allowedChannels, target]));
    saveSettings(
      { ...settings, allowedChannels: nextAllowed },
      `Added "${target}" to educational channels.`
    );
  });

  btnOpenOptions.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  chrome.storage.local.get(['settings', 'stats'], (res) => {
    settings = D.mergeSettings(res.settings);
    stats = { ...D.DEFAULT_STATS, ...(res.stats || {}) };
    render();
    loadCurrentTabVideo();
  });
})();
