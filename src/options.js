(function () {
  'use strict';

  const D = window.FocusTubeDefaults;

  let settings = D.mergeSettings(null);

  const lockPill = document.getElementById('lockPill');
  const toastEl = document.getElementById('toast');
  const categoriesGrid = document.getElementById('categoriesGrid');

  const toggleMap = [
    ['optEnabled', 'enabled'],
    ['optBlockShorts', 'blockShorts'],
    ['optHideHomepage', 'hideHomepage'],
    ['optHideSidebar', 'hideSidebar'],
    ['optHideEndScreens', 'hideEndScreens'],
    ['optHideNotifications', 'hideNotifications'],
    ['optHideComments', 'hideComments'],
    ['optBlockUnknown', 'blockUnknownCategory']
  ];

  let toastTimer = null;
  function showToast(msg, isError = false) {
    toastEl.hidden = false;
    toastEl.textContent = msg;
    toastEl.classList.toggle('error', isError);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 3200);
  }

  function commitSettings(nextSettings, successMessage) {
    chrome.runtime.sendMessage(
      { type: 'FT_UPDATE_SETTINGS', settings: nextSettings },
      (res) => {
        if (chrome.runtime.lastError || !res) {
          showToast('Failed to update settings.', true);
          render();
          return;
        }
        if (!res.ok) {
          showToast(res.error || 'Locked — cannot loosen settings right now.', true);
          render();
          return;
        }
        settings = res.settings;
        render();
        if (successMessage) showToast(successMessage);
      }
    );
  }

  function renderChipList(containerId, items, onRemove) {
    const el = document.getElementById(containerId);
    el.innerHTML = '';
    if (!items || items.length === 0) {
      const span = document.createElement('span');
      span.className = 'empty-note';
      span.textContent = 'None added yet.';
      el.appendChild(span);
      return;
    }

    for (const item of items) {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.appendChild(document.createTextNode(item));

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = 'Remove';
      btn.textContent = '×';
      btn.addEventListener('click', () => onRemove(item));
      chip.appendChild(btn);

      el.appendChild(chip);
    }
  }

  function renderCategories() {
    categoriesGrid.innerHTML = '';
    const active = new Set(settings.allowedCategories.map((c) => c.toLowerCase()));

    for (const cat of D.ALL_YOUTUBE_CATEGORIES) {
      const label = document.createElement('label');
      label.className = 'cat-item';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = active.has(cat.toLowerCase());
      cb.addEventListener('change', () => {
        const nextCats = cb.checked
          ? Array.from(new Set([...settings.allowedCategories, cat]))
          : settings.allowedCategories.filter((c) => c.toLowerCase() !== cat.toLowerCase());
        commitSettings({ ...settings, allowedCategories: nextCats }, 'Categories updated.');
      });

      label.appendChild(cb);
      label.appendChild(document.createTextNode(cat));
      categoriesGrid.appendChild(label);
    }
  }

  function render() {
    const locked = D.isLocked(settings);
    lockPill.classList.toggle('locked', locked);
    lockPill.textContent = locked
      ? `Locked · ${D.formatRemainingLock(settings.lockUntil)} left`
      : 'Unlocked';

    for (const [elId, key] of toggleMap) {
      const el = document.getElementById(elId);
      if (el) el.checked = Boolean(settings[key]);
    }

    renderCategories();

    renderChipList('listAllowedChannels', settings.allowedChannels, (item) => {
      commitSettings(
        {
          ...settings,
          allowedChannels: settings.allowedChannels.filter((x) => x !== item)
        },
        `Removed "${item}".`
      );
    });

    renderChipList('listBlockedChannels', settings.blockedChannels, (item) => {
      commitSettings(
        {
          ...settings,
          blockedChannels: settings.blockedChannels.filter((x) => x !== item)
        },
        `Unblocked "${item}".`
      );
    });

    renderChipList('listAllowedKeywords', settings.allowedKeywords, (item) => {
      commitSettings(
        {
          ...settings,
          allowedKeywords: settings.allowedKeywords.filter((x) => x !== item)
        },
        `Removed topic "${item}".`
      );
    });

    renderChipList('listBlockedKeywords', settings.blockedKeywords, (item) => {
      commitSettings(
        {
          ...settings,
          blockedKeywords: settings.blockedKeywords.filter((x) => x !== item)
        },
        `Removed blocked keyword "${item}".`
      );
    });
  }

  // Wire toggle listeners
  for (const [elId, key] of toggleMap) {
    const el = document.getElementById(elId);
    if (!el) continue;
    el.addEventListener('change', () => {
      commitSettings({ ...settings, [key]: el.checked }, 'Saved.');
    });
  }

  // Wire Commitment Lock buttons
  document.querySelectorAll('[data-lock-hours]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hours = Number(btn.getAttribute('data-lock-hours')) || 24;
      const targetUntil = Math.max(settings.lockUntil || 0, Date.now() + hours * 3600 * 1000);
      commitSettings(
        { ...settings, enabled: true, lockUntil: targetUntil },
        `Commitment Lock active for ${D.formatRemainingLock(targetUntil)}.`
      );
    });
  });

  function wireAddForm(formId, inputId, fieldName, label) {
    const form = document.getElementById(formId);
    const input = document.getElementById(inputId);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = input.value.trim();
      if (!val) return;
      const current = settings[fieldName] || [];
      if (current.some((x) => D.normalizeEntry(x) === D.normalizeEntry(val))) {
        showToast('Already in list.');
        input.value = '';
        return;
      }
      input.value = '';
      commitSettings(
        { ...settings, [fieldName]: [...current, val] },
        `Added "${val}" to ${label}.`
      );
    });
  }

  wireAddForm('formAllowedChannels', 'inputAllowedChannel', 'allowedChannels', 'allowed channels');
  wireAddForm('formBlockedChannels', 'inputBlockedChannel', 'blockedChannels', 'blocked channels');
  wireAddForm('formAllowedKeywords', 'inputAllowedKeyword', 'allowedKeywords', 'allowed topics');
  wireAddForm('formBlockedKeywords', 'inputBlockedKeyword', 'blockedKeywords', 'blocked keywords');

  chrome.storage.local.get(['settings'], (res) => {
    settings = D.mergeSettings(res.settings);
    render();
  });
})();
