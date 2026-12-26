(function (root) {
  'use strict';

  const ALL_YOUTUBE_CATEGORIES = [
    'Education',
    'Science & Technology',
    'Howto & Style',
    'News & Politics',
    'Nonprofits & Activism',
    'People & Blogs',
    'Entertainment',
    'Comedy',
    'Gaming',
    'Music',
    'Film & Animation',
    'Sports',
    'Autos & Vehicles',
    'Pets & Animals',
    'Travel & Events'
  ];

  const DEFAULT_SETTINGS = {
    enabled: true,
    blockShorts: true,
    hideHomepage: true,
    hideSidebar: true,
    hideEndScreens: true,
    hideComments: false,
    hideNotifications: true,
    blockUnknownCategory: true,
    allowedCategories: [
      'Education',
      'Science & Technology'
    ],
    allowedChannels: [],
    blockedChannels: [],
    allowedKeywords: [],
    blockedKeywords: [
      'prank',
      'reaction',
      'reacts to',
      'drama',
      'gossip',
      'unboxing',
      'tier list',
      'roast',
      'vlog'
    ],
    lockUntil: 0
  };

  const DEFAULT_STATS = {
    shortsBlocked: 0,
    videosBlocked: 0,
    videosAllowed: 0,
    installedAt: 0,
    lastBlockedAt: 0,
    daily: {}
  };

  function normalizeEntry(value) {
    if (!value || typeof value !== 'string') return '';
    let v = value.trim();
    if (!v) return '';

    // Extract handle or channel path if user pasted a full YouTube URL
    const handleMatch = v.match(/youtube\.com\/(@[a-zA-Z0-9._-]+)/i);
    if (handleMatch) {
      return handleMatch[1].toLowerCase();
    }
    const channelIdMatch = v.match(/youtube\.com\/channel\/(UC[a-zA-Z0-9_-]+)/i);
    if (channelIdMatch) {
      return channelIdMatch[1].toLowerCase();
    }
    const customMatch = v.match(/youtube\.com\/(?:c|user)\/([^/?#]+)/i);
    if (customMatch) {
      return decodeURIComponent(customMatch[1]).toLowerCase();
    }

    return v.toLowerCase();
  }

  function mergeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      ...DEFAULT_SETTINGS,
      ...src,
      allowedCategories: Array.isArray(src.allowedCategories)
        ? src.allowedCategories
        : [...DEFAULT_SETTINGS.allowedCategories],
      allowedChannels: Array.isArray(src.allowedChannels)
        ? src.allowedChannels
        : [...DEFAULT_SETTINGS.allowedChannels],
      blockedChannels: Array.isArray(src.blockedChannels)
        ? src.blockedChannels
        : [...DEFAULT_SETTINGS.blockedChannels],
      allowedKeywords: Array.isArray(src.allowedKeywords)
        ? src.allowedKeywords
        : [...DEFAULT_SETTINGS.allowedKeywords],
      blockedKeywords: Array.isArray(src.blockedKeywords)
        ? src.blockedKeywords
        : [...DEFAULT_SETTINGS.blockedKeywords],
      lockUntil: typeof src.lockUntil === 'number' ? src.lockUntil : 0
    };
  }

  function isLocked(settings, now = Date.now()) {
    return Boolean(settings && typeof settings.lockUntil === 'number' && settings.lockUntil > now);
  }

  function formatRemainingLock(lockUntil, now = Date.now()) {
    const diff = Math.max(0, lockUntil - now);
    if (diff <= 0) return 'Unlocked';
    const totalMinutes = Math.ceil(diff / 60000);
    const days = Math.floor(totalMinutes / (60 * 24));
    const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
    const mins = totalMinutes % 60;
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (days === 0 && mins > 0) parts.push(`${mins}m`);
    return parts.join(' ') || '<1m';
  }

  function todayKey(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const FocusTubeDefaults = {
    ALL_YOUTUBE_CATEGORIES,
    DEFAULT_SETTINGS,
    DEFAULT_STATS,
    normalizeEntry,
    mergeSettings,
    isLocked,
    formatRemainingLock,
    todayKey
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = FocusTubeDefaults;
  } else {
    root.FocusTubeDefaults = FocusTubeDefaults;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
