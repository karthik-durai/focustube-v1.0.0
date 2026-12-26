(function (root) {
  'use strict';

  const defaults =
    typeof module !== 'undefined' && module.exports
      ? require('./defaults.js')
      : root.FocusTubeDefaults;

  /**
   * Extract a balanced JSON object starting right at an opening '{' index.
   * Handles nested braces and escaped quotes cleanly.
   */
  function extractJsonObjectAt(text, openBraceIndex) {
    if (!text || openBraceIndex < 0 || text[openBraceIndex] !== '{') {
      return null;
    }
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = openBraceIndex; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const slice = text.slice(openBraceIndex, i + 1);
          try {
            return JSON.parse(slice);
          } catch (_) {
            return null;
          }
        }
      }
    }
    return null;
  }

  /**
   * Parse YouTube video metadata from a /watch HTML page string.
   */
  function parseMetadataFromWatchHtml(html, expectedVideoId) {
    if (!html || typeof html !== 'string') return null;

    const markers = [
      'var ytInitialPlayerResponse = ',
      'window["ytInitialPlayerResponse"] = ',
      'ytInitialPlayerResponse = '
    ];

    let playerResponse = null;
    for (const marker of markers) {
      const idx = html.indexOf(marker);
      if (idx !== -1) {
        const braceIdx = html.indexOf('{', idx + marker.length - 1);
        const parsed = extractJsonObjectAt(html, braceIdx);
        if (parsed && (parsed.videoDetails || parsed.microformat)) {
          playerResponse = parsed;
          break;
        }
      }
    }

    if (playerResponse) {
      const meta = extractMetadataFromPlayerResponse(playerResponse);
      if (meta && (!expectedVideoId || !meta.videoId || meta.videoId === expectedVideoId)) {
        return meta;
      }
    }

    // Fallback: extract microformat + videoDetails independently if full response wasn't matched
    const microMarker = '"playerMicroformatRenderer":';
    const microIdx = html.indexOf(microMarker);
    let microformat = null;
    if (microIdx !== -1) {
      const braceIdx = html.indexOf('{', microIdx + microMarker.length);
      microformat = extractJsonObjectAt(html, braceIdx);
    }

    const detailsMarker = '"videoDetails":';
    const detailsIdx = html.indexOf(detailsMarker);
    let videoDetails = null;
    if (detailsIdx !== -1) {
      const braceIdx = html.indexOf('{', detailsIdx + detailsMarker.length);
      videoDetails = extractJsonObjectAt(html, braceIdx);
    }

    if (microformat || videoDetails) {
      const meta = extractMetadataFromPlayerResponse({
        videoDetails: videoDetails || {},
        microformat: microformat ? { playerMicroformatRenderer: microformat } : {}
      });
      if (meta && (!expectedVideoId || !meta.videoId || meta.videoId === expectedVideoId)) {
        return meta;
      }
    }

    return null;
  }

  /**
   * Normalize a ytInitialPlayerResponse object into a clean metadata record.
   */
  function extractMetadataFromPlayerResponse(resp) {
    if (!resp || typeof resp !== 'object') return null;
    const details = resp.videoDetails || {};
    const micro = (resp.microformat && resp.microformat.playerMicroformatRenderer) || {};

    const ownerProfileUrl = micro.ownerProfileUrl || '';
    const handleMatch = ownerProfileUrl.match(/\/(@[a-zA-Z0-9._-]+)/);
    const channelHandle = handleMatch ? handleMatch[1] : '';

    const title =
      details.title ||
      (micro.title && micro.title.simpleText) ||
      '';
    const channelName =
      details.author ||
      micro.ownerChannelName ||
      '';
    const channelId =
      details.channelId ||
      micro.externalChannelId ||
      '';
    const category = micro.category || '';
    const videoId = details.videoId || '';
    const keywords = Array.isArray(details.keywords) ? details.keywords : [];
    const description =
      details.shortDescription ||
      (micro.description && micro.description.simpleText) ||
      '';

    if (!videoId && !title && !category) {
      return null;
    }

    return {
      videoId,
      title,
      channelName,
      channelId,
      channelHandle,
      ownerProfileUrl,
      category,
      keywords,
      description
    };
  }

  function channelMatchesList(meta, list) {
    if (!Array.isArray(list) || list.length === 0 || !meta) return null;
    const candidates = [
      meta.channelName,
      meta.channelHandle,
      meta.channelId,
      meta.ownerProfileUrl
    ]
      .filter(Boolean)
      .map((c) => defaults.normalizeEntry(c));

    // Also strip leading '@' for flexible matching between "@3blue1brown" and "3blue1brown"
    const expandedCandidates = new Set();
    for (const c of candidates) {
      expandedCandidates.add(c);
      if (c.startsWith('@')) {
        expandedCandidates.add(c.slice(1));
      } else {
        expandedCandidates.add('@' + c);
      }
    }

    for (const rawEntry of list) {
      const normalized = defaults.normalizeEntry(rawEntry);
      if (!normalized) continue;
      if (expandedCandidates.has(normalized)) {
        return rawEntry;
      }
      // Also allow exact substring match on channel name if entry is >= 3 chars
      if (
        normalized.length >= 3 &&
        meta.channelName &&
        meta.channelName.toLowerCase() === normalized
      ) {
        return rawEntry;
      }
    }
    return null;
  }

  function keywordMatchesText(text, list) {
    if (!text || !Array.isArray(list) || list.length === 0) return null;
    const lower = text.toLowerCase();
    for (const raw of list) {
      const kw = (raw || '').trim().toLowerCase();
      if (!kw) continue;
      // Word-boundary aware match for short alphanumeric terms, substring for phrases
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = /^[a-z0-9]+$/i.test(kw)
        ? new RegExp(`\\b${escaped}\\b`, 'i')
        : new RegExp(escaped, 'i');
      if (regex.test(lower)) {
        return raw;
      }
    }
    return null;
  }

  /**
   * Core strict local classifier.
   * Priority order:
   * 1. Disabled -> allow
   * 2. Blocked Channels -> block (overrides everything)
   * 3. Allowed Channels -> allow (overrides category & blocked keywords)
   * 4. Blocked Keywords (checked against video title) -> block
   * 5. Allowed Categories -> allow
   * 6. Allowed Topic Keywords (checked against title) -> allow
   * 7. Unknown category fallback -> block if blockUnknownCategory is true
   * 8. Otherwise -> block
   */
  function classifyVideo(meta, rawSettings) {
    const settings = defaults.mergeSettings(rawSettings);

    if (!settings.enabled) {
      return { allowed: true, reasonCode: 'DISABLED', reason: 'FocusTube is paused.' };
    }

    if (!meta) {
      if (settings.blockUnknownCategory) {
        return {
          allowed: false,
          reasonCode: 'METADATA_UNAVAILABLE',
          reason: 'Could not verify video category (strict mode active).'
        };
      }
      return { allowed: true, reasonCode: 'METADATA_UNAVAILABLE_ALLOWED', reason: 'Metadata unavailable.' };
    }

    // 1. Explicit blocked channel always wins
    const blockedChan = channelMatchesList(meta, settings.blockedChannels);
    if (blockedChan) {
      return {
        allowed: false,
        reasonCode: 'BLOCKED_CHANNEL',
        reason: `Channel "${meta.channelName || blockedChan}" is on your blocklist.`
      };
    }

    // 2. Explicit allowed channel always passes (even if uploaded under "People & Blogs")
    const allowedChan = channelMatchesList(meta, settings.allowedChannels);
    if (allowedChan) {
      return {
        allowed: true,
        reasonCode: 'ALLOWED_CHANNEL',
        reason: `Allowlisted channel: ${meta.channelName || allowedChan}`
      };
    }

    // 3. Blocked keywords in title catch clickbait/drama tagged as Science & Tech or Education
    const blockedKw = keywordMatchesText(meta.title, settings.blockedKeywords);
    if (blockedKw) {
      return {
        allowed: false,
        reasonCode: 'BLOCKED_KEYWORD',
        reason: `Title matched blocked keyword "${blockedKw}".`
      };
    }

    // 4. Allowed YouTube category
    const allowedCats = new Set(
      (settings.allowedCategories || []).map((c) => c.trim().toLowerCase())
    );
    const videoCat = (meta.category || '').trim();
    if (videoCat && allowedCats.has(videoCat.toLowerCase())) {
      return {
        allowed: true,
        reasonCode: 'ALLOWED_CATEGORY',
        reason: `Category: ${videoCat}`
      };
    }

    // 5. Optional custom allowed topic keywords in title
    const allowedKw = keywordMatchesText(meta.title, settings.allowedKeywords);
    if (allowedKw) {
      return {
        allowed: true,
        reasonCode: 'ALLOWED_KEYWORD',
        reason: `Matched educational topic "${allowedKw}".`
      };
    }

    // 6. Missing category
    if (!videoCat) {
      if (settings.blockUnknownCategory) {
        return {
          allowed: false,
          reasonCode: 'UNKNOWN_CATEGORY',
          reason: 'Video category could not be verified as educational.'
        };
      }
      return {
        allowed: true,
        reasonCode: 'UNKNOWN_CATEGORY_ALLOWED',
        reason: 'Video category unknown.'
      };
    }

    // 7. Non-educational category
    return {
      allowed: false,
      reasonCode: 'DISALLOWED_CATEGORY',
      reason: `Category "${videoCat}" is not in your educational allowlist.`
    };
  }

  /**
   * Check whether a proposed settings update loosens restrictions while locked.
   * While locked, users may tighten rules or extend the lock, but never loosen them.
   */
  function isLooseningChange(prevRaw, nextRaw) {
    const prev = defaults.mergeSettings(prevRaw);
    const next = defaults.mergeSettings(nextRaw);

    if (prev.enabled && !next.enabled) return true;
    if (prev.blockShorts && !next.blockShorts) return true;
    if (prev.hideHomepage && !next.hideHomepage) return true;
    if (prev.hideSidebar && !next.hideSidebar) return true;
    if (prev.hideEndScreens && !next.hideEndScreens) return true;
    if (prev.hideComments && !next.hideComments) return true;
    if (prev.hideNotifications && !next.hideNotifications) return true;
    if (prev.blockUnknownCategory && !next.blockUnknownCategory) return true;
    if (next.lockUntil < prev.lockUntil) return true;

    const prevCats = new Set(prev.allowedCategories.map((c) => c.toLowerCase()));
    for (const c of next.allowedCategories) {
      if (!prevCats.has(c.toLowerCase())) return true;
    }

    const prevAllowedCh = new Set(prev.allowedChannels.map(defaults.normalizeEntry));
    for (const ch of next.allowedChannels) {
      if (!prevAllowedCh.has(defaults.normalizeEntry(ch))) return true;
    }

    const prevAllowedKw = new Set(prev.allowedKeywords.map((k) => k.trim().toLowerCase()));
    for (const kw of next.allowedKeywords) {
      if (!prevAllowedKw.has(kw.trim().toLowerCase())) return true;
    }

    const nextBlockedCh = new Set(next.blockedChannels.map(defaults.normalizeEntry));
    for (const ch of prev.blockedChannels) {
      if (!nextBlockedCh.has(defaults.normalizeEntry(ch))) return true;
    }

    const nextBlockedKw = new Set(next.blockedKeywords.map((k) => k.trim().toLowerCase()));
    for (const kw of prev.blockedKeywords) {
      if (!nextBlockedKw.has(kw.trim().toLowerCase())) return true;
    }

    return false;
  }

  const FocusTubeClassifier = {
    extractJsonObjectAt,
    parseMetadataFromWatchHtml,
    extractMetadataFromPlayerResponse,
    classifyVideo,
    isLooseningChange
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = FocusTubeClassifier;
  } else {
    root.FocusTubeClassifier = FocusTubeClassifier;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
