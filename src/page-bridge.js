(function () {
  'use strict';

  function extractFromPlayerResponse(resp) {
    if (!resp || typeof resp !== 'object') return null;
    const details = resp.videoDetails || {};
    const micro = (resp.microformat && resp.microformat.playerMicroformatRenderer) || {};
    const ownerProfileUrl = micro.ownerProfileUrl || '';
    const handleMatch = ownerProfileUrl.match(/\/(@[a-zA-Z0-9._-]+)/);

    return {
      videoId: details.videoId || '',
      title: details.title || (micro.title && micro.title.simpleText) || '',
      channelName: details.author || micro.ownerChannelName || '',
      channelId: details.channelId || micro.externalChannelId || '',
      channelHandle: handleMatch ? handleMatch[1] : '',
      ownerProfileUrl,
      category: micro.category || '',
      keywords: Array.isArray(details.keywords) ? details.keywords : [],
      description:
        details.shortDescription ||
        (micro.description && micro.description.simpleText) ||
        ''
    };
  }

  function readLiveMetadata(expectedVideoId) {
    const candidates = [];

    try {
      const watchFlexy = document.querySelector('ytd-watch-flexy');
      if (watchFlexy && watchFlexy.playerData) {
        candidates.push(watchFlexy.playerData);
      }
      if (watchFlexy && watchFlexy.data && watchFlexy.data.playerResponse) {
        candidates.push(watchFlexy.data.playerResponse);
      }
    } catch (_) {}

    try {
      const player = document.getElementById('movie_player');
      if (player && typeof player.getPlayerResponse === 'function') {
        candidates.push(player.getPlayerResponse());
      }
    } catch (_) {}

    try {
      if (window.ytInitialPlayerResponse) {
        candidates.push(window.ytInitialPlayerResponse);
      }
    } catch (_) {}

    let bestPartial = null;
    for (const resp of candidates) {
      const meta = extractFromPlayerResponse(resp);
      if (!meta) continue;
      if (expectedVideoId && meta.videoId && meta.videoId !== expectedVideoId) {
        continue;
      }
      if (meta.category) {
        return meta;
      }
      if (!bestPartial && meta.videoId) {
        bestPartial = meta;
      }
    }

    // Check DOM meta genre tag if it matches current page
    try {
      const genreEl = document.querySelector('meta[itemprop="genre"]');
      const videoIdEl = document.querySelector('meta[itemprop="videoId"]');
      const domVideoId = videoIdEl ? videoIdEl.getAttribute('content') : '';
      const domGenre = genreEl ? genreEl.getAttribute('content') : '';
      if (domGenre && (!expectedVideoId || !domVideoId || domVideoId === expectedVideoId)) {
        if (bestPartial) {
          return { ...bestPartial, category: domGenre };
        }
        return {
          videoId: domVideoId || expectedVideoId || '',
          title: document.title.replace(/\s*-\s*YouTube$/, ''),
          channelName: '',
          channelId: '',
          channelHandle: '',
          ownerProfileUrl: '',
          category: domGenre,
          keywords: [],
          description: ''
        };
      }
    } catch (_) {}

    return bestPartial;
  }

  window.addEventListener('ft-request-metadata', function (event) {
    const detail = (event && event.detail) || {};
    const requestId = detail.requestId || '';
    const videoId = detail.videoId || '';
    const metadata = readLiveMetadata(videoId);

    window.dispatchEvent(
      new CustomEvent('ft-response-metadata', {
        detail: {
          requestId,
          videoId,
          metadata
        }
      })
    );
  });
})();
