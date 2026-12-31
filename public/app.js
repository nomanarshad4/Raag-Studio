/* ==========================================================================
   SoundSpace – Spotify Premium Frontend powered by C++14 Manual DSA Engine
   ========================================================================== */

(() => {
  'use strict';

  const state = {
    data: null,
    view: 'home',            // home | library | liked | playlist | search | dsa | benchmarks
    activePlaylistViewId: null,
    homeFilter: 'all',       // all | music | playlists | audio
    sidebarFilter: 'all',    // all | playlists
    sidebarSearch: '',
    sidebarSort: 'recents',  // recents | recommended
    mobileLibraryOpen: false,
    recommendedRandomIds: null,
    recentPlayedSongIds: [],
    rightTab: 'now-playing', // now-playing | queue | history
    rightOpen: true,

    // Navigation history for Spotify < > buttons
    navHistory: [{ view: 'home', playlistId: null }],
    navIndex: 0,

    // Sorting & Searching state
    sortField: 'title',
    sortAlgo: 'merge',
    sortOrder: 'asc',
    sortedSongs: null,
    lastSortStats: null,

    searchQuery: '',
    searchMode: 'linear',    // linear | binary | bst
    searchField: 'all',      // all | title | artist | album | genre
    searchResults: null,
    lastSearchStats: null,
    searchTab: 'all',        // all | songs | artists | albums | local
    dsaDrawerOpen: false,
    searchDropdownOpen: false,
    searchDropdownActiveIdx: -1,
    recentSearches: [],

    // DSA & Benchmarks cache
    dsaInspect: null,
    benchData: null,
    benchRunning: false,

    // Online Catalog (YouTube Music + Audius - full-length streaming, zero API keys needed)
    onlineFeed: { trending: [], recommended: [], loading: false, loaded: false },
    onlineSearch: { query: '', filter: 'all', results: [], loading: false },

    // Playback runtime (Real Audio + YouTube Full Stream + Simulated Fallback)
    loadedSongId: null,
    loadedAudioUrl: '',
    simElapsed: 0,
    simTimer: null,
    ytPlayer: null,
    ytReady: false,
    ytPending: null,
    ytTimer: null,
    isSeeking: false,
    volume: 0.8,
    muted: false
  };

  const audioEl = document.getElementById('audio-element');

  // ==================== UTILITIES ====================
  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${rem < 10 ? '0' : ''}${rem}`;
  }

  function formatDurationLong(sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0));
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (hrs > 0) return `${hrs} hr ${mins} min`;
    return `${mins} min ${s} sec`;
  }

  function songById(id) {
    if (!state.data || !state.data.library) return null;
    return state.data.library.find(s => s.id === id) || null;
  }

  function playlistById(id) {
    if (!state.data || !state.data.playlists) return null;
    return state.data.playlists.find(p => p.id === id) || null;
  }

  function showToast(msg, green = false) {
    const wrap = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = 'toast' + (green ? ' green' : '');
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 260);
    }, 2600);
  }

  function getGuestSessionKey() {
    try {
      let sid = sessionStorage.getItem('soundspace_guest_sid');
      if (!sid) {
        sid = 'g_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
        sessionStorage.setItem('soundspace_guest_sid', sid);
      }
      return sid;
    } catch (_) {
      return 'g_ephemeral';
    }
  }

  function resetGuestSessionKey() {
    try {
      sessionStorage.removeItem('soundspace_guest_sid');
    } catch (_) {}
    return getGuestSessionKey();
  }

  function getActiveUserKey() {
    const user = loadStoredGoogleUser();
    if (user && (user.sub || user.email)) {
      const id = String(user.sub || user.email).replace(/[^a-zA-Z0-9_@.-]/g, '_');
      return `u_${id}`;
    }
    return getGuestSessionKey();
  }

  async function api(url, opts = {}) {
    const headers = new Headers(opts.headers || {});
    if (typeof url === 'string' && url.startsWith('/api/')) {
      headers.set('X-SoundSpace-User', getActiveUserKey());
      const user = loadStoredGoogleUser();
      if (user && user.accessToken) {
        headers.set('Authorization', `Bearer ${user.accessToken}`);
      }
    }
    const res = await fetch(url, { ...opts, headers });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(txt || `HTTP ${res.status}`);
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) return res.json();
    return res.text();
  }

  async function apiPost(url, bodyObj = {}) {
    return api(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyObj)
    });
  }

  function sourceLabel(src) {
    switch (src) {
      case 'priority_queue': return 'Priority Max-Heap';
      case 'regular_queue': return 'Regular FIFO Queue';
      case 'circular_repeat': return 'Circular LL Repeat-All';
      case 'history_stack': return 'Playback History Stack';
      case 'playlist_dll': return 'Playlist Doubly LL';
      case 'repeat_one': return 'Repeat One';
      case 'shuffle': return 'Fisher-Yates Shuffle';
      default: return 'Local Library';
    }
  }

  // Generate crisp Spotify-style album cover (real artwork URL if available, else SVG vinyl emblem)
  function coverSvg(color, title, size = '100%', artworkUrl = '') {
    const c = color || '#1db954';
    if (artworkUrl) {
      return `<img src="${esc(artworkUrl)}" alt="${esc(title)}" class="cover-img" loading="lazy" decoding="async" style="background:linear-gradient(135deg, ${esc(c)}, #111111);" onerror="this.onerror=null;this.style.display='none';" />`;
    }
    const gradId = `g_${esc(c.replace(/[^a-zA-Z0-9]/g, ''))}_${esc((title || 'ss').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8))}`;
    return `
      <svg viewBox="0 0 120 120" width="${size}" height="${size}" style="display:block;width:100%;height:100%">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${esc(c)}" />
            <stop offset="100%" stop-color="#111111" />
          </linearGradient>
        </defs>
        <rect width="120" height="120" fill="url(#${gradId})" />
        <circle cx="60" cy="60" r="38" fill="#121212" />
        <circle cx="60" cy="60" r="34" fill="none" stroke="${esc(c)}" stroke-opacity="0.35" stroke-width="1.5" />
        <circle cx="60" cy="60" r="24" fill="none" stroke="${esc(c)}" stroke-opacity="0.25" stroke-width="1" />
        <circle cx="60" cy="60" r="14" fill="${esc(c)}" />
        <path fill="#111111" d="M62 49v13.2a4.2 4.2 0 1 1-2.6-3.9V46h9v3.6h-6.4z" transform="translate(-3, 2) scale(0.95)" />
      </svg>
    `;
  }

  function playlistMosaicHtml(pl) {
    const songs = (pl.trackIds || []).map(id => songById(id)).filter(Boolean);
    if (songs.length === 0) {
      return coverSvg(pl.accentColor, pl.name);
    }
    if (songs.length === 1) {
      return coverSvg(songs[0].coverColor, songs[0].title, '100%', songs[0].artworkUrl);
    }
    const seenArt = new Set();
    const withArt = [];
    for (const s of songs) {
      if (s.artworkUrl && !seenArt.has(s.artworkUrl)) {
        seenArt.add(s.artworkUrl);
        withArt.push(s);
      }
    }
    const cells = [];
    for (const s of withArt) {
      cells.push(s);
      if (cells.length >= 4) break;
    }
    if (cells.length < 4 && withArt.length > 0) {
      let i = 0;
      while (cells.length < 4) {
        cells.push(withArt[i % withArt.length]);
        i++;
      }
    } else if (cells.length < 4) {
      let i = 0;
      while (cells.length < 4) {
        cells.push(songs[i % songs.length]);
        i++;
      }
    }
    return `
      <div class="mosaic-2x2">
        ${cells.map(cell => cell.artworkUrl
          ? `<div class="mosaic-cell" style="background:linear-gradient(135deg, ${esc(cell.coverColor || pl.accentColor || '#5038a0')}, #121212);"><img src="${esc(cell.artworkUrl)}" alt="${esc(cell.title)}" class="cover-img" loading="lazy" decoding="async" onerror="this.onerror=null;this.style.display='none';" /></div>`
          : `<div class="mosaic-cell">${coverSvg(cell.coverColor || pl.accentColor, cell.title, '100%', '')}</div>`
        ).join('')}
      </div>
    `;
  }

  const PLAY_SVG = `<svg viewBox="0 0 16 16" width="16" height="16"><path fill="currentColor" d="M3 1.713a.7.7 0 0 1 1.05-.607l10.89 6.288a.7.7 0 0 1 0 1.212L4.05 14.894A.7.7 0 0 1 3 14.288V1.713z"/></svg>`;
  const PAUSE_SVG = `<svg viewBox="0 0 16 16" width="16" height="16"><path fill="currentColor" d="M2.7 1a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7H2.7zm8 0a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7h-2.6z"/></svg>`;
  const CHECK_FILLED_SVG = `<svg viewBox="0 0 16 16" width="16" height="16"><path fill="currentColor" d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8zm11.748-1.97a.75.75 0 0 0-1.06-1.06l-4.47 4.47-1.405-1.406a.75.75 0 1 0-1.061 1.06l2.466 2.467 5.53-5.53z"/></svg>`;
  const PLUS_CIRCLE_SVG = `<svg viewBox="0 0 16 16" width="16" height="16"><path fill="currentColor" d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8z"/><path fill="currentColor" d="M11.75 8a.75.75 0 0 1-.75.75H8.75V11a.75.75 0 0 1-1.5 0V8.75H5a.75.75 0 0 1 0-1.5h2.25V5a.75.75 0 0 1 1.5 0v2.25H11a.75.75 0 0 1 .75.75z"/></svg>`;

  // ==================== HYBRID PLAYBACK (REAL AUDIO + YOUTUBE FULL STREAM + SIMULATED FALLBACK) ====================
  function isYtUrl(url) {
    return typeof url === 'string' && url.startsWith('yt:');
  }

  function getYtVideoId(url) {
    return isYtUrl(url) ? url.slice(3) : '';
  }

  function stopSimTimer() {
    if (state.simTimer) {
      clearInterval(state.simTimer);
      state.simTimer = null;
    }
  }

  function stopYtTimer() {
    if (state.ytTimer) {
      clearInterval(state.ytTimer);
      state.ytTimer = null;
    }
  }

  function stopYtPlayback() {
    stopYtTimer();
    state.ytPending = null;
    if (state.ytReady && state.ytPlayer && typeof state.ytPlayer.pauseVideo === 'function') {
      try {
        state.ytPlayer.pauseVideo();
      } catch (err) {
        // Ignore player teardown / state errors
      }
    }
  }

  function startYtTimer() {
    if (state.ytTimer) return;
    state.ytTimer = setInterval(() => {
      const curSong = state.data?.playback?.currentSong;
      if (!curSong || !state.data?.playback?.isPlaying || !isYtUrl(curSong.audioUrl) || !state.ytReady || !state.ytPlayer) {
        stopYtTimer();
        return;
      }
      try {
        const cur = Number(state.ytPlayer.getCurrentTime()) || 0;
        const dur = Number(state.ytPlayer.getDuration()) || 0;
        const total = dur > 0 ? dur : curSong.durationSec;
        updateProgressUI(cur, total);
      } catch (err) {
        // Ignore transient iframe read errors
      }
    }, 250);
  }

  function applyYtPending() {
    if (!state.ytReady || !state.ytPlayer || !state.ytPending) return;
    const pending = state.ytPending;
    state.ytPending = null;
    try {
      state.ytPlayer.setVolume(state.muted ? 0 : Math.round(state.volume * 100));
      if (pending.isPlaying) {
        state.ytPlayer.loadVideoById(pending.videoId, 0);
        startYtTimer();
      } else {
        state.ytPlayer.cueVideoById(pending.videoId, 0);
        stopYtTimer();
      }
    } catch (err) {
      console.warn('YouTube playback error:', err);
    }
  }

  function initYtPlayer() {
    if (state.ytPlayer || !window.YT || !window.YT.Player) return;
    const host = document.getElementById('yt-player-host');
    if (!host) return;
    state.ytPlayer = new window.YT.Player('yt-player-host', {
      width: '200',
      height: '200',
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        fs: 0,
        modestbranding: 1,
        rel: 0,
        origin: window.location.origin
      },
      events: {
        onReady: () => {
          state.ytReady = true;
          try {
            state.ytPlayer.setVolume(state.muted ? 0 : Math.round(state.volume * 100));
          } catch (err) {
            // Ignore volume sync errors
          }
          if (state.ytPending) {
            applyYtPending();
          } else {
            syncAudioPlayback();
          }
        },
        onStateChange: (ev) => {
          if (!ev || !window.YT || !window.YT.PlayerState) return;
          if (ev.data === window.YT.PlayerState.ENDED) {
            stopYtTimer();
            handleTrackEnded();
          } else if (ev.data === window.YT.PlayerState.PLAYING) {
            const curSong = state.data?.playback?.currentSong;
            if (curSong && isYtUrl(curSong.audioUrl)) {
              startYtTimer();
            }
          } else if (ev.data === window.YT.PlayerState.PAUSED) {
            stopYtTimer();
          }
        },
        onError: (ev) => {
          stopYtTimer();
          const code = ev && ev.data !== undefined ? ev.data : 'unknown';
          showToast(`Could not stream this track (YouTube error ${code}) — try another result`);
        }
      }
    });
  }

  let ytApiRequested = false;

  function ensureYtApiLoaded() {
    if (ytApiRequested || (window.YT && window.YT.Player)) {
      if (window.YT && window.YT.Player && !state.ytPlayer) initYtPlayer();
      return;
    }
    ytApiRequested = true;
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    document.head.appendChild(tag);
  }

  window.onYouTubeIframeAPIReady = initYtPlayer;
  if (window.YT && window.YT.Player) {
    initYtPlayer();
  }

  function updateProgressUI(currentSec, totalSec) {
    const dur = Math.max(1, Number(totalSec) || 1);
    const cur = Math.min(dur, Math.max(0, Number(currentSec) || 0));
    const pct = (cur / dur) * 100;
    document.getElementById('time-current').textContent = formatTime(cur);
    document.getElementById('time-total').textContent = formatTime(dur);
    if (!state.isSeeking) {
      document.getElementById('progress-fill').style.width = `${pct}%`;
      document.getElementById('progress-slider').value = pct;
      const miniFill = document.getElementById('mobile-mini-progress-fill');
      if (miniFill) miniFill.style.width = `${pct}%`;
      const mNpFill = document.getElementById('mobile-np-progress-fill');
      if (mNpFill) mNpFill.style.width = `${pct}%`;
    }
    const mCur = document.getElementById('mobile-np-time-cur');
    if (mCur) mCur.textContent = formatTime(cur);
    const mTot = document.getElementById('mobile-np-time-total');
    if (mTot) mTot.textContent = formatTime(dur);
    updateActiveLyricLine(cur);
  }

  function syncAudioPlayback() {
    const pb = state.data && state.data.playback;
    const song = pb ? pb.currentSong : null;

    if (!song) {
      stopSimTimer();
      stopYtPlayback();
      audioEl.pause();
      state.loadedSongId = null;
      state.loadedAudioUrl = '';
      state.simElapsed = 0;
      updateProgressUI(0, 0);
      return;
    }

    const trackChanged = state.loadedSongId !== song.id || state.loadedAudioUrl !== (song.audioUrl || '');

    // 1. YouTube Music full-length stream (yt:<videoId>)
    if (song.hasAudio && isYtUrl(song.audioUrl)) {
      stopSimTimer();
      audioEl.pause();
      const videoId = getYtVideoId(song.audioUrl);
      const vol = state.muted ? 0 : Math.round(state.volume * 100);

      if (trackChanged) {
        state.loadedSongId = song.id;
        state.loadedAudioUrl = song.audioUrl;
        state.simElapsed = 0;
        stopYtTimer();
        updateProgressUI(0, song.durationSec);

        if (state.ytReady && state.ytPlayer) {
          try {
            state.ytPlayer.setVolume(vol);
            if (pb.isPlaying) {
              state.ytPlayer.loadVideoById(videoId, 0);
              startYtTimer();
            } else {
              state.ytPlayer.cueVideoById(videoId, 0);
            }
          } catch (err) {
            console.warn('YouTube load error:', err);
          }
        } else {
          state.ytPending = { videoId, isPlaying: !!pb.isPlaying };
          if (pb.isPlaying) ensureYtApiLoaded();
        }
      } else if (state.ytReady && state.ytPlayer) {
        try {
          state.ytPlayer.setVolume(vol);
          if (pb.isPlaying) {
            state.ytPlayer.playVideo();
            startYtTimer();
          } else {
            state.ytPlayer.pauseVideo();
            stopYtTimer();
          }
        } catch (err) {
          console.warn('YouTube state error:', err);
        }
      } else {
        state.ytPending = { videoId, isPlaying: !!pb.isPlaying };
        if (pb.isPlaying) ensureYtApiLoaded();
      }
      return;
    }

    // Switching away from YouTube stream
    stopYtPlayback();

    if (trackChanged) {
      state.loadedSongId = song.id;
      state.loadedAudioUrl = song.audioUrl || '';
      state.simElapsed = 0;
      stopSimTimer();

      if (song.hasAudio && song.audioUrl) {
        audioEl.src = song.audioUrl;
        audioEl.currentTime = 0;
        audioEl.volume = state.muted ? 0 : state.volume;
      } else {
        audioEl.pause();
        audioEl.removeAttribute('src');
        audioEl.load();
      }
      updateProgressUI(0, song.durationSec);
    }

    // 2. Direct HTML5 audio stream / local file
    if (song.hasAudio && song.audioUrl) {
      stopSimTimer();
      audioEl.volume = state.muted ? 0 : state.volume;
      if (pb.isPlaying) {
        const playPromise = audioEl.play();
        if (playPromise && playPromise.catch) {
          playPromise.catch(() => {
            // Autoplay browser gesture policy fallback
          });
        }
      } else {
        audioEl.pause();
      }
    } else {
      // 3. Simulated playback timer for metadata-only tracks
      audioEl.pause();
      if (pb.isPlaying) {
        if (!state.simTimer) {
          state.simTimer = setInterval(() => {
            const curSong = state.data?.playback?.currentSong;
            if (!curSong || !state.data?.playback?.isPlaying || curSong.hasAudio) {
              stopSimTimer();
              return;
            }
            state.simElapsed += 0.25;
            updateProgressUI(state.simElapsed, curSong.durationSec);
            if (state.simElapsed >= curSong.durationSec) {
              state.simElapsed = 0;
              handleTrackEnded();
            }
          }, 250);
        }
      } else {
        stopSimTimer();
      }
    }
  }

  async function handleTrackEnded() {
    try {
      const pb = state.data?.playback || {};
      const hasPrio = (state.data?.priorityQueue?.length || 0) > 0;
      const hasReg = (state.data?.regularQueue?.length || 0) > 0;
      if (!hasPrio && !hasReg && !pb.repeatAll) {
        const song = pb.currentSong;
        const total = song ? (Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : song.durationSec) : 0;
        if (pb.isPlaying) {
          const res = await apiPost('/api/playback/toggle', {});
          if (res.state) {
            applyState(res.state);
          }
        }
        if (total > 0) {
          updateProgressUI(total, total);
        }
        return;
      }

      const res = await apiPost('/api/playback/next', { autoEnded: true });
      if (res.state) {
        // Force reset even if repeat-one replays same song
        state.loadedSongId = null;
        applyState(res.state);
      }
    } catch (err) {
      console.error(err);
    }
  }

  audioEl.addEventListener('timeupdate', () => {
    const song = state.data?.playback?.currentSong;
    if (!song || !song.hasAudio || isYtUrl(song.audioUrl)) return;
    const total = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : song.durationSec;
    updateProgressUI(audioEl.currentTime, total);
  });

  audioEl.addEventListener('ended', () => {
    handleTrackEnded();
  });

  // ==================== STATE SYNC & NAVIGATION ====================
  let isInitialUserSyncDone = false;

  function saveSignedInUserPrefs(st) {
    if (!isInitialUserSyncDone || !st) return;
    const user = loadStoredGoogleUser();
    if (!user || !(user.sub || user.email)) return;
    try {
      const key = `soundspace_user_prefs_${getActiveUserKey()}`;
      const lib = Array.isArray(st.library) ? st.library : [];
      const likedIds = lib.filter(s => s.liked).map(s => s.id);
      const addedSongs = lib.filter(s => s.id >= 26);
      const playlists = Array.isArray(st.playlists) ? st.playlists : [];
      const historyStack = Array.isArray(st.historyStack) ? st.historyStack : [];
      localStorage.setItem(key, JSON.stringify({ likedIds, addedSongs, playlists, historyStack }));
    } catch (_) {}
  }

  async function fetchFullState() {
    const user = loadStoredGoogleUser();
    if (user && (user.sub || user.email) && !isInitialUserSyncDone) {
      try {
        const raw = localStorage.getItem(`soundspace_user_prefs_${getActiveUserKey()}`);
        if (raw) {
          const prefs = JSON.parse(raw);
          const syncRes = await apiPost('/api/user/sync', prefs);
          isInitialUserSyncDone = true;
          if (syncRes && syncRes.state) {
            applyState(syncRes.state);
            return;
          }
        }
      } catch (_) {}
    }
    isInitialUserSyncDone = true;
    const data = await api('/api/state');
    applyState(data);
  }

  function loadRecentPlayedSongIds() {
    try {
      const user = loadStoredGoogleUser();
      if (user && (user.sub || user.email)) {
        const userRecentsKey = `soundspace_recent_songs_${getActiveUserKey()}`;
        const raw = localStorage.getItem(userRecentsKey);
        if (raw) return JSON.parse(raw);
        // Migrate legacy recent songs for already-signed-in users
        const legacy = localStorage.getItem('soundspace_recent_songs_v1');
        if (legacy) {
          localStorage.setItem(userRecentsKey, legacy);
          localStorage.removeItem('soundspace_recent_songs_v1');
          return JSON.parse(legacy);
        }
        return [];
      }
      const raw = sessionStorage.getItem('soundspace_recent_songs_guest');
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  function recordRecentPlayedSong(songId) {
    if (!songId || songId <= 0) return;
    const next = [songId, ...(state.recentPlayedSongIds || []).filter(id => id !== songId)].slice(0, 10);
    state.recentPlayedSongIds = next;
    try {
      const user = loadStoredGoogleUser();
      if (user && (user.sub || user.email)) {
        localStorage.setItem(`soundspace_recent_songs_${getActiveUserKey()}`, JSON.stringify(next));
      } else {
        sessionStorage.setItem('soundspace_recent_songs_guest', JSON.stringify(next));
      }
    } catch (_) {}
  }

  function applyState(newState) {
    state.data = newState;
    if (newState?.playback?.isPlaying && newState?.playback?.currentSongId) {
      recordRecentPlayedSong(newState.playback.currentSongId);
    }
    saveSignedInUserPrefs(newState);
    const preserveSort = state.view === 'library' && state.lastSortStats !== null;
    if (!preserveSort) {
      state.sortedSongs = null;
      state.lastSortStats = null;
    }
    syncAudioPlayback();
    renderAll();
    if (preserveSort) {
      runSort(true);
    }
    if (state.view === 'dsa') {
      loadDsaInspect();
    }
  }

  function navigateTo(view, playlistId = null, pushHistory = true) {
    state.mobileLibraryOpen = false;
    document.querySelector('.workspace')?.classList.remove('mobile-library-active');
    state.view = view;
    state.activePlaylistViewId = playlistId;

    if (pushHistory) {
      state.navHistory = state.navHistory.slice(0, state.navIndex + 1);
      state.navHistory.push({ view, playlistId });
      state.navIndex = state.navHistory.length - 1;
    }

    document.getElementById('stage-scroll').scrollTop = 0;
    renderAll();

    if (view === 'dsa') {
      loadDsaInspect();
    } else if (view === 'benchmarks' && !state.benchData) {
      runBenchmarks();
    }
  }

  function updateNavButtons() {
    const backBtn = document.getElementById('btn-nav-back');
    const fwdBtn = document.getElementById('btn-nav-forward');
    if (backBtn) backBtn.disabled = state.navIndex <= 0;
    if (fwdBtn) fwdBtn.disabled = state.navIndex >= state.navHistory.length - 1;
    document.getElementById('btn-home')?.classList.toggle('active', state.view === 'home');
    document.getElementById('btn-home-bar')?.classList.toggle('active', state.view === 'home');
    document.getElementById('btn-open-dsa-bar')?.classList.toggle('active', state.view === 'dsa');
    document.getElementById('btn-open-bench-bar')?.classList.toggle('active', state.view === 'benchmarks');
    const browseBtn = document.getElementById('btn-open-search');
    if (browseBtn) browseBtn.classList.toggle('active', state.view === 'search');

    const activeMobileTab = state.mobileLibraryOpen
      ? 'library'
      : (state.view === 'playlist' || state.view === 'liked') ? 'library' : state.view;
    document.querySelectorAll('.mobile-nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mnav === activeMobileTab);
    });
  }

  // ==================== RENDERERS ====================
  function renderAll() {
    if (!state.data) return;
    updateNavButtons();
    renderTopBadges();
    renderSidebar();
    renderMainStage();
    renderRightPanel();
    renderPlayerBar();
  }

  function renderTopBadges() {
    const undoCount = state.data.undoStack ? state.data.undoStack.length : 0;
    const undoBadge = document.getElementById('undo-count-badge');
    const undoBtn = document.getElementById('btn-undo-top');
    if (undoBadge && undoBtn) {
      if (undoCount > 0) {
        undoBadge.textContent = undoCount;
        undoBadge.classList.remove('hidden');
        undoBtn.title = `Undo: ${state.data.undoStack[0].label} (${undoCount} in Undo Stack)`;
      } else {
        undoBadge.classList.add('hidden');
        undoBtn.title = 'Undo Stack is empty';
      }
    }

    const qCount = state.data.priorityQueue?.length || 0;
    const qPill = document.getElementById('queue-count-pill');
    if (qCount > 0) {
      qPill.textContent = qCount;
      qPill.classList.remove('hidden');
    } else {
      qPill.classList.add('hidden');
    }
  }

  function getRecommendedSongs(lib, pb, historyStack, recentPlayed, count = 4) {
    const seedIds = new Set([
      ...(pb && pb.isPlaying && pb.currentSongId ? [pb.currentSongId] : []),
      ...(recentPlayed || []),
      ...(historyStack || []),
      ...lib.filter(s => s.liked).map(s => s.id)
    ]);
    const seeds = lib.filter(s => seedIds.has(s.id));

    // New user (no listened/liked songs yet) -> show random songs
    if (seeds.length === 0) {
      if (!Array.isArray(state.recommendedRandomIds) || state.recommendedRandomIds.length === 0) {
        const shuffled = [...lib].sort(() => Math.random() - 0.5);
        state.recommendedRandomIds = shuffled.slice(0, count).map(s => s.id);
      }
      return state.recommendedRandomIds.map(id => lib.find(s => s.id === id)).filter(Boolean);
    }

    // User has listened/liked songs -> suggest related songs by artist, genre, and album
    const seedArtists = new Set(seeds.map(s => (s.artist || '').toLowerCase()).filter(Boolean));
    const seedGenres = new Set(seeds.map(s => (s.genre || '').toLowerCase()).filter(Boolean));
    const seedAlbums = new Set(seeds.map(s => (s.album || '').toLowerCase()).filter(Boolean));

    const scored = lib
      .filter(s => !seedIds.has(s.id))
      .map(s => {
        let score = 0;
        if (seedArtists.has((s.artist || '').toLowerCase())) score += 5;
        if (seedGenres.has((s.genre || '').toLowerCase())) score += 3;
        if (seedAlbums.has((s.album || '').toLowerCase())) score += 2;
        return { song: s, score };
      })
      .sort((a, b) => b.score - a.score || (a.song.id - b.song.id));

    const picked = scored.slice(0, count).map(x => x.song);
    if (picked.length < count) {
      for (const s of lib) {
        if (picked.length >= count) break;
        if (!picked.some(p => p.id === s.id)) picked.push(s);
      }
    }
    return picked;
  }

  function renderSidebar() {
    const list = document.getElementById('sidebar-list');
    const lib = state.data.library || [];
    const rawPlaylists = state.data.playlists || [];
    const likedCount = lib.filter(s => s.liked).length;
    const activePlPlaying = state.data.playback?.activePlaylistId;
    const q = (state.sidebarSearch || '').trim().toLowerCase();

    const playlists = [...rawPlaylists];

    let html = '';

    if (state.sidebarFilter === 'all') {
      if (q) {
        for (const s of lib) {
          if (!s.title.toLowerCase().includes(q) && !s.artist.toLowerCase().includes(q)) continue;
          const isCurr = state.data.playback?.currentSongId === s.id;
          html += `
            <button class="lib-item ${isCurr ? 'playing' : ''}" data-action="play-track" data-song-id="${s.id}" data-pl-id="-1">
              <div class="lib-art">${coverSvg(s.coverColor, s.title, '100%', s.artworkUrl)}</div>
              <div class="lib-item-text">
                <div class="lib-item-title">${esc(s.title)}</div>
                <div class="lib-item-sub">Song &bull; ${esc(s.artist)}</div>
              </div>
            </button>
          `;
        }
        for (const pl of playlists) {
          if (!pl.name.toLowerCase().includes(q)) continue;
          const isActive = state.view === 'playlist' && state.activePlaylistViewId === pl.id;
          const isPlayingPl = activePlPlaying === pl.id && state.data.playback?.isPlaying;
          html += `
            <button class="lib-item ${isActive ? 'active' : ''} ${isPlayingPl ? 'playing' : ''}" data-nav="playlist" data-pl-id="${pl.id}">
              <div class="lib-art">${playlistMosaicHtml(pl)}</div>
              <div class="lib-item-text">
                <div class="lib-item-title">${esc(pl.name)}</div>
                <div class="lib-item-sub">Playlist &bull; ${pl.trackCount} songs</div>
              </div>
            </button>
          `;
        }
      } else if (state.sidebarSort === 'recommended') {
        const pb = state.data.playback || {};
        const recSongs = getRecommendedSongs(lib, pb, state.data.historyStack || [], state.recentPlayedSongIds || [], 4);
        if (recSongs.length === 0) {
          html += `<div class="sidebar-empty-recent">No recommendations yet</div>`;
        } else {
          for (const s of recSongs) {
            const isCurr = pb.currentSongId === s.id;
            html += `
              <button class="lib-item ${isCurr ? 'playing' : ''}" data-action="play-track" data-song-id="${s.id}" data-pl-id="-1">
                <div class="lib-art">${coverSvg(s.coverColor, s.title, '100%', s.artworkUrl)}</div>
                <div class="lib-item-text">
                  <div class="lib-item-title">${esc(s.title)}</div>
                  <div class="lib-item-sub">Recommended &bull; ${esc(s.artist)}</div>
                </div>
              </button>
            `;
          }
        }
      } else {
        const pb = state.data.playback || {};
        const candidateIds = [
          ...(pb.currentSongId > 0 ? [pb.currentSongId] : []),
          ...(state.recentPlayedSongIds || []),
          ...(state.data.historyStack || [])
        ];
        const seen = new Set();
        const recentSongs = [];
        for (const id of candidateIds) {
          if (!id || seen.has(id)) continue;
          const s = songById(id);
          if (!s) continue;
          seen.add(id);
          recentSongs.push(s);
          if (recentSongs.length >= 2) break;
        }
        if (recentSongs.length === 0) {
          html += `<div class="sidebar-empty-recent">No recent songs</div>`;
        } else {
          for (const s of recentSongs) {
            const isCurr = pb.currentSongId === s.id;
            html += `
              <button class="lib-item ${isCurr ? 'playing' : ''}" data-action="play-track" data-song-id="${s.id}" data-pl-id="-1">
                <div class="lib-art">${coverSvg(s.coverColor, s.title, '100%', s.artworkUrl)}</div>
                <div class="lib-item-text">
                  <div class="lib-item-title">${esc(s.title)}</div>
                  <div class="lib-item-sub">Song &bull; ${esc(s.artist)}</div>
                </div>
              </button>
            `;
          }
        }
      }
    } else if (state.sidebarFilter === 'playlists') {
      for (const pl of playlists) {
        if (q && !pl.name.toLowerCase().includes(q)) continue;
        const isActive = state.view === 'playlist' && state.activePlaylistViewId === pl.id;
        const isPlayingPl = activePlPlaying === pl.id && state.data.playback?.isPlaying;
        html += `
          <button class="lib-item ${isActive ? 'active' : ''} ${isPlayingPl ? 'playing' : ''}" data-nav="playlist" data-pl-id="${pl.id}">
            <div class="lib-art">${playlistMosaicHtml(pl)}</div>
            <div class="lib-item-text">
              <div class="lib-item-title">${esc(pl.name)}</div>
              <div class="lib-item-sub">Playlist &bull; ${pl.trackCount} songs</div>
            </div>
          </button>
        `;
      }
    }

    if (state.sidebarFilter === 'all' || state.sidebarFilter === 'playlists') {

      if (!q || 'liked songs'.includes(q)) {
        html += `
          <button class="lib-item ${state.view === 'liked' ? 'active' : ''}" data-nav="liked">
            <div class="lib-art lib-art-liked">
              <svg viewBox="0 0 16 16" width="18" height="18"><path fill="#fff" d="M15.724 4.22A4.313 4.313 0 0 0 12.192.814a4.269 4.269 0 0 0-3.622 1.13.837.837 0 0 1-1.14 0 4.272 4.272 0 0 0-6.21 5.855l5.916 7.05a1.128 1.128 0 0 0 1.727 0l5.916-7.05a4.228 4.228 0 0 0 .945-3.577z"/></svg>
            </div>
            <div class="lib-item-text">
              <div class="lib-item-title">Liked Songs</div>
              <div class="lib-item-sub">Playlist &bull; ${likedCount} songs</div>
            </div>
          </button>
        `;
      }

      if (!q || 'all music library'.includes(q)) {
        html += `
          <button class="lib-item ${state.view === 'library' ? 'active' : ''}" data-nav="library">
            <div class="lib-art lib-art-all">
              <svg viewBox="0 0 24 24" width="22" height="22"><path fill="#fff" d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>
            </div>
            <div class="lib-item-text">
              <div class="lib-item-title">All Music Library</div>
              <div class="lib-item-sub">BST Indexed &bull; ${lib.length} songs</div>
            </div>
          </button>
        `;
      }
    }

    list.innerHTML = html;
  }

  function setStageGradient(hexColor) {
    const grad = document.getElementById('stage-gradient');
    grad.style.background = `radial-gradient(ellipse at 20% 0%, ${hexColor}66 0%, rgba(255, 122, 24, 0.22) 38%, rgba(59, 130, 246, 0.16) 70%, rgba(8, 9, 13, 0) 100%)`;
  }

  function renderMainStage() {
    const container = document.getElementById('main-view-content');
    switch (state.view) {
      case 'home':
        setStageGradient('#ff7a18');
        container.innerHTML = buildHomeView();
        break;
      case 'library':
        setStageGradient('#3b82f6');
        container.innerHTML = buildLibraryView(false);
        break;
      case 'liked':
        setStageGradient('#3b82f6');
        container.innerHTML = buildLibraryView(true);
        break;
      case 'playlist': {
        const pl = playlistById(state.activePlaylistViewId);
        setStageGradient(pl ? pl.accentColor : '#ff7a18');
        container.innerHTML = buildPlaylistView(pl);
        break;
      }
      case 'search':
        setStageGradient('#1d4ed8');
        container.innerHTML = buildSearchView();
        break;
      case 'dsa':
        setStageGradient('#3b82f6');
        container.innerHTML = buildDsaView();
        break;
      case 'benchmarks':
        setStageGradient('#ff7a18');
        container.innerHTML = buildBenchmarksView();
        if (state.benchData) {
          requestAnimationFrame(() => drawBenchmarkCharts(state.benchData.points));
        }
        break;
      case 'support':
        setStageGradient('#3b82f6');
        container.innerHTML = buildSupportView();
        break;
    }
  }

  function buildSupportView() {
    const email1 = 'abdullahzafar.codes@gamil.com';
    const email2 = 'noman4arshad@gamil.com';
    return `
      <div class="support-page">
        <div class="support-hero">
          <span class="support-badge">Help Center &amp; Guidelines</span>
          <h1 class="support-title">SoundSpace Support</h1>
          <p class="support-subtitle">Everything you need to know about using SoundSpace, community &amp; usage guidelines, keyboard shortcuts, and how to reach our team.</p>
        </div>

        <div class="support-contact-card">
          <div class="support-contact-info">
            <h2 class="support-contact-heading">Contact Us</h2>
            <p class="support-contact-desc">Found a bug, broken audio stream, or have a feature request? Reach out directly via email and we will get back to you.</p>
            <div class="support-email-row" style="margin-bottom:10px;">
              <a class="support-email-link" href="mailto:${email1}">${email1}</a>
              <button type="button" class="support-copy-btn" data-action="copy-support-email" data-email="${email1}">Copy</button>
              <a class="support-mail-btn" href="mailto:${email1}?subject=SoundSpace%20Support%20Request">Send Email</a>
            </div>
            <div class="support-email-row">
              <a class="support-email-link" href="mailto:${email2}">${email2}</a>
              <button type="button" class="support-copy-btn" data-action="copy-support-email" data-email="${email2}">Copy</button>
              <a class="support-mail-btn" href="mailto:${email2}?subject=SoundSpace%20Support%20Request">Send Email</a>
            </div>
          </div>
        </div>

        <h2 class="support-section-heading">Platform Guidelines</h2>
        <div class="support-grid">
          <div class="support-card">
            <h3>1. Playback &amp; Queue</h3>
            <ul>
              <li>Click any track card or row to start streaming immediately.</li>
              <li>Use <strong>+Q</strong> to add a track to the regular FIFO Queue, or the star/priority action to push it to the Priority Queue.</li>
              <li>Toggle <strong>Repeat</strong> and <strong>Shuffle</strong> from the bottom player bar; use Previous to step back through the Playback History Stack.</li>
            </ul>
          </div>

          <div class="support-card">
            <h3>2. Playlists &amp; Library</h3>
            <ul>
              <li>Create custom playlists using the <strong>+</strong> button in <strong>Your Library</strong>.</li>
              <li>Heart any track to save it to <strong>Liked Songs</strong> for quick access.</li>
              <li>Use the sidebar search icon and sort toggle (<strong>Recents</strong>, <strong>Recommended</strong>, <strong>Alphabetical</strong>) to organize your library.</li>
            </ul>
          </div>

          <div class="support-card">
            <h3>3. Search &amp; Shortcuts</h3>
            <ul>
              <li>Use the top search bar (<em>What do you want to play?</em>) to search songs, artists, albums, and online tracks.</li>
              <li>Press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>L</kbd> to jump straight to the search bar.</li>
              <li>Press <kbd>Space</kbd> (when not typing) to play or pause the current track.</li>
            </ul>
          </div>

          <div class="support-card">
            <h3>4. Account &amp; Sync</h3>
            <ul>
              <li>Sign in with Google via <strong>Log in</strong> in the top-right bar to save your playlists and liked songs.</li>
              <li>Your recent listening history is tracked automatically in your browser session.</li>
            </ul>
          </div>

          <div class="support-card">
            <h3>5. Usage &amp; Content Guidelines</h3>
            <ul>
              <li>SoundSpace is built for personal listening and educational DSA demonstration.</li>
              <li>Do not upload or distribute copyrighted material without permission.</li>
              <li>Report any playback issues, UI bugs, or broken links to <a href="mailto:${email1}">${email1}</a> or <a href="mailto:${email2}">${email2}</a>.</li>
            </ul>
          </div>
        </div>
      </div>
    `;
  }

  function buildTrackTableHtml(songs, options = {}) {
    const { playlistId = null, allowReorder = false, allowRemoveFromPlaylist = false, allowDeleteSong = true } = options;
    const pb = state.data.playback || {};

    if (!songs || songs.length === 0) {
      return `<div style="padding:36px 12px;text-align:center;color:var(--text-secondary);">No tracks found here yet.</div>`;
    }

    let rows = '';
    songs.forEach((song, idx) => {
      const isCurr = pb.currentSongId === song.id;
      const isCurrPlaying = isCurr && pb.isPlaying;
      rows += `
        <div class="track-row ${isCurr ? 'playing' : ''}" data-song-id="${song.id}" data-row-idx="${idx}">
          <div class="col-idx">
            ${isCurr
              ? `<div class="eq-bars ${isCurrPlaying ? '' : 'paused'}"><span></span><span></span><span></span></div>`
              : `<span class="idx-num">${idx + 1}</span>`
            }
            <button class="idx-play-btn" data-action="play-track" data-song-id="${song.id}" data-pl-id="${playlistId ?? -1}" title="Play">
              ${isCurrPlaying ? PAUSE_SVG : PLAY_SVG}
            </button>
          </div>

          <div class="col-title">
            <div class="track-art-sm">${coverSvg(song.coverColor, song.title, '100%', song.artworkUrl)}</div>
            <div class="track-text">
              <div class="track-name">
                ${esc(song.title)}
                <span class="mode-pill ${song.hasAudio ? 'audio' : 'sim'}" style="margin-left:6px">${song.hasAudio ? 'AUDIO' : 'SIM'}</span>
              </div>
              <div class="track-artist">${esc(song.artist)}</div>
            </div>
          </div>

          <div class="col-album">${esc(song.album)}</div>

          <div class="col-genre"><span class="genre-badge">${esc(song.genre)}</span></div>

          <div class="col-actions">
            ${allowReorder ? `
              <button class="row-icon-btn" data-action="pl-move-up" data-pl-id="${playlistId}" data-idx="${idx}" title="Move Up (Doubly LL)" ${idx === 0 ? 'disabled style="opacity:0.3"' : ''}>&#9650;</button>
              <button class="row-icon-btn" data-action="pl-move-down" data-pl-id="${playlistId}" data-idx="${idx}" title="Move Down (Doubly LL)" ${idx === songs.length - 1 ? 'disabled style="opacity:0.3"' : ''}>&#9660;</button>
            ` : ''}
            <button class="row-icon-btn ${song.liked ? 'liked' : ''}" data-action="toggle-like" data-song-id="${song.id}" title="${song.liked ? 'Remove from Liked Songs' : 'Save to Liked Songs'}">
              ${song.liked ? CHECK_FILLED_SVG : PLUS_CIRCLE_SVG}
            </button>
            <button class="row-icon-btn" data-action="enqueue-reg" data-song-id="${song.id}" title="Add to Queue (FIFO)">+Q</button>
            <button class="row-icon-btn priority-btn" data-action="open-priority-menu" data-song-id="${song.id}" title="Play with Priority (Max-Heap)">&#9733;</button>
            <button class="row-icon-btn" data-action="open-song-menu" data-song-id="${song.id}" data-pl-id="${playlistId ?? ''}" data-idx="${idx}" data-allow-remove="${allowRemoveFromPlaylist ? '1' : '0'}" data-allow-delete="${allowDeleteSong ? '1' : '0'}" title="More options">&middot;&middot;&middot;</button>
          </div>

          <div class="col-dur">${formatTime(song.durationSec)}</div>
        </div>
      `;
    });

    return `
      <div class="track-table-head">
        <div style="text-align:center">#</div>
        <div>Title</div>
        <div class="col-album">Album</div>
        <div class="col-genre">Genre</div>
        <div style="text-align:right">Actions</div>
        <div style="text-align:right">&#9201;</div>
      </div>
      <div class="track-table-body">${rows}</div>
    `;
  }

  function buildHomeView() {
    const lib = state.data.library || [];
    const playlists = state.data.playlists || [];
    const hr = new Date().getHours();
    const greeting = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';

    // Quick-access 6-card grid just like Spotify Home
    const quickItems = [
      {
        title: 'Liked Songs',
        art: `<div class="lib-art-liked" style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;"><svg viewBox="0 0 16 16" width="22" height="22"><path fill="#fff" d="M15.724 4.22A4.313 4.313 0 0 0 12.192.814a4.269 4.269 0 0 0-3.622 1.13.837.837 0 0 1-1.14 0 4.272 4.272 0 0 0-6.21 5.855l5.916 7.05a1.128 1.128 0 0 0 1.727 0l5.916-7.05a4.228 4.228 0 0 0 .945-3.577z"/></svg></div>`,
        nav: 'liked',
        playAction: () => lib.find(s => s.liked)?.id
      },
      {
        title: 'All Music Library',
        art: `<div class="lib-art-all" style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;"><svg viewBox="0 0 24 24" width="22" height="22"><path fill="#fff" d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg></div>`,
        nav: 'library',
        playAction: () => lib[0]?.id
      },
      ...playlists.slice(0, 4).map(pl => ({
        title: pl.name,
        art: playlistMosaicHtml(pl),
        nav: 'playlist',
        plId: pl.id
      }))
    ];

    const filteredSongs = state.homeFilter === 'audio' ? lib.filter(s => s.hasAudio) : lib;

    return `
      <div class="home-pills">
        <button class="chip ${state.homeFilter === 'all' ? 'active' : ''}" data-home-filter="all">All</button>
        <button class="chip ${state.homeFilter === 'music' ? 'active' : ''}" data-home-filter="music">Music</button>
        <button class="chip ${state.homeFilter === 'playlists' ? 'active' : ''}" data-home-filter="playlists">Playlists</button>
        <button class="chip ${state.homeFilter === 'audio' ? 'active' : ''}" data-home-filter="audio">Real Audio (WAV/MP3)</button>
      </div>

      <h1 class="greeting-title">${greeting}</h1>

      <div class="quick-grid">
        ${quickItems.map(item => `
          <div class="quick-card" data-nav="${item.nav}" ${item.plId ? `data-pl-id="${item.plId}"` : ''}>
            <div class="quick-card-art">${item.art}</div>
            <div class="quick-card-title">${esc(item.title)}</div>
            <button class="quick-play-fab" data-action="${item.plId ? 'play-playlist' : 'play-track'}" ${item.plId ? `data-pl-id="${item.plId}"` : `data-song-id="${item.playAction ? (item.playAction() || '') : ''}"`} title="Play">
              ${PLAY_SVG}
            </button>
          </div>
        `).join('')}
      </div>

      ${(state.homeFilter === 'all' || state.homeFilter === 'playlists') ? `
        <div class="section-header">
          <h2 class="section-title">Suggested For You</h2>
          <button class="section-link" id="btn-home-create-pl">+ Create Playlist</button>
        </div>
        <div class="card-shelf">
          ${playlists.map(pl => `
            <div class="media-card" data-nav="playlist" data-pl-id="${pl.id}">
              <div class="media-card-art-wrap">
                ${playlistMosaicHtml(pl)}
                <button class="card-play-fab" data-action="play-playlist" data-pl-id="${pl.id}" title="Play ${esc(pl.name)}">${PLAY_SVG}</button>
              </div>
              <div class="media-card-title">${esc(pl.name)}</div>
              <div class="media-card-sub">${esc(pl.description || `${pl.trackCount} songs • Doubly Linked List`)}</div>
            </div>
          `).join('')}
        </div>
      ` : ''}

      ${(state.homeFilter !== 'playlists') ? `
        <div class="section-header">
          <h2 class="section-title">${state.homeFilter === 'audio' ? 'Real Local Audio Tracks' : 'Jump Back In'}</h2>
          <button class="section-link" data-nav="library">Show all (${lib.length})</button>
        </div>
        <div class="card-shelf">
          ${filteredSongs.slice(0, 6).map(song => `
            <div class="media-card" data-action="play-track" data-song-id="${song.id}" data-pl-id="-1">
              <div class="media-card-art-wrap">
                ${coverSvg(song.coverColor, song.title, '100%', song.artworkUrl)}
                <button class="card-play-fab" data-action="play-track" data-song-id="${song.id}" data-pl-id="-1" title="Play ${esc(song.title)}">${PLAY_SVG}</button>
              </div>
              <div class="media-card-title">${esc(song.title)}</div>
              <div class="media-card-sub">${esc(song.artist)} &bull; ${song.hasAudio ? 'Real Audio' : song.genre}</div>
            </div>
          `).join('')}
        </div>

        ${buildOnlineFeedShelvesHtml()}
      ` : ''}
    `;
  }

  function buildLibraryView(likedOnly) {
    const baseSongs = likedOnly
      ? (state.data.library || []).filter(s => s.liked)
      : (state.sortedSongs || state.data.library || []);
    const totalDur = baseSongs.reduce((acc, s) => acc + (s.durationSec || 0), 0);

    return `
      <div class="hero-header">
        <div class="hero-art ${likedOnly ? 'lib-art-liked' : 'lib-art-all'}">
          ${likedOnly
            ? `<svg viewBox="0 0 16 16" width="76" height="76"><path fill="#fff" d="M15.724 4.22A4.313 4.313 0 0 0 12.192.814a4.269 4.269 0 0 0-3.622 1.13.837.837 0 0 1-1.14 0 4.272 4.272 0 0 0-6.21 5.855l5.916 7.05a1.128 1.128 0 0 0 1.727 0l5.916-7.05a4.228 4.228 0 0 0 .945-3.577z"/></svg>`
            : `<svg viewBox="0 0 24 24" width="84" height="84"><path fill="#fff" d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>`
          }
        </div>
        <div class="hero-meta">
          <div class="hero-eyebrow">
            ${likedOnly ? 'PLAYLIST' : 'LOCAL MUSIC LIBRARY'}
            <span class="dsa-tag">BST Height: ${state.data.stats?.bstHeight ?? 0}</span>
          </div>
          <h1 class="hero-title">${likedOnly ? 'Liked Songs' : 'Your Music Library'}</h1>
          <div class="hero-desc">${likedOnly ? 'Your saved favorites across the SoundSpace library.' : 'Stored in manual C++ DynamicArray & indexed by Title in a manual Binary Search Tree.'}</div>
          <div class="hero-stats">Team SoundSpace &bull; <span>${baseSongs.length} songs, ${formatDurationLong(totalDur)}</span></div>
        </div>
      </div>

      <div class="action-bar">
        <button class="big-play-btn" data-action="play-track" data-song-id="${baseSongs[0]?.id || ''}" data-pl-id="-1" title="Play">
          ${PLAY_SVG}
        </button>
        <button class="btn-spotify-green" id="btn-open-add-song">+ Add Song / Audio</button>
        <button class="btn-secondary" data-nav="dsa">Inspect BST &amp; DSA</button>
        <button class="btn-secondary" data-nav="benchmarks">Compare Sort Speeds</button>
      </div>

      ${!likedOnly ? `
        <div class="algo-toolbar">
          <div class="algo-group">
            <span class="algo-label">Sort By</span>
            <select class="algo-select" id="select-sort-field">
              <option value="title" ${state.sortField === 'title' ? 'selected' : ''}>Title</option>
              <option value="artist" ${state.sortField === 'artist' ? 'selected' : ''}>Artist</option>
              <option value="album" ${state.sortField === 'album' ? 'selected' : ''}>Album</option>
              <option value="genre" ${state.sortField === 'genre' ? 'selected' : ''}>Genre</option>
            </select>
          </div>
          <div class="algo-group">
            <span class="algo-label">Algorithm</span>
            <select class="algo-select" id="select-sort-algo">
              <option value="merge" ${state.sortAlgo === 'merge' ? 'selected' : ''}>Merge Sort O(n log n)</option>
              <option value="insertion" ${state.sortAlgo === 'insertion' ? 'selected' : ''}>Insertion Sort O(n²)</option>
              <option value="bubble" ${state.sortAlgo === 'bubble' ? 'selected' : ''}>Bubble Sort O(n²)</option>
              <option value="bst" ${state.sortAlgo === 'bst' ? 'selected' : ''}>BST In-Order (Title)</option>
            </select>
          </div>
          <div class="algo-group">
            <select class="algo-select" id="select-sort-order">
              <option value="asc" ${state.sortOrder === 'asc' ? 'selected' : ''}>A &rarr; Z</option>
              <option value="desc" ${state.sortOrder === 'desc' ? 'selected' : ''}>Z &rarr; A</option>
            </select>
          </div>
          <button class="btn-secondary" id="btn-run-sort" style="height:32px;font-size:12px;">Apply Sort</button>
          ${state.lastSortStats ? `
            <div class="telemetry-pill">
              ${esc(state.lastSortStats.algorithm)} &bull; ${state.lastSortStats.elapsedUs} &micro;s &bull; ${state.lastSortStats.comparisons} comps
            </div>
          ` : ''}
        </div>
      ` : ''}

      ${buildTrackTableHtml(baseSongs, { playlistId: -1 })}
    `;
  }

  function buildPlaylistView(pl) {
    if (!pl) {
      return `<div style="padding:40px;text-align:center;">Playlist not found. <button class="btn-secondary" data-nav="home">Go Home</button></div>`;
    }
    const songs = (pl.trackIds || []).map(id => songById(id)).filter(Boolean);
    const librarySongs = state.data.library || [];
    const undoTop = state.data.undoStack?.[0];

    return `
      <div class="hero-header">
        <div class="hero-art">${playlistMosaicHtml(pl)}</div>
        <div class="hero-meta">
          <div class="hero-eyebrow">
            PUBLIC PLAYLIST
            <span class="dsa-tag">Doubly Linked List (${pl.trackCount} nodes)</span>
          </div>
          <h1 class="hero-title">${esc(pl.name)}</h1>
          <div class="hero-desc">${esc(pl.description || 'Ordered tracklist powered by manual C++ DoublyLinkedList with O(1) prev/next traversal.')}</div>
          <div class="hero-stats">Team SoundSpace &bull; <span>${songs.length} songs, ${formatDurationLong(pl.totalDurationSec)}</span></div>
        </div>
      </div>

      <div class="action-bar">
        <button class="big-play-btn" data-action="play-playlist" data-pl-id="${pl.id}" title="Play Playlist">
          ${PLAY_SVG}
        </button>
        <div style="display:flex;align-items:center;gap:8px;">
          <select class="algo-select" id="select-add-to-pl">
            <option value="">+ Add song to playlist...</option>
            ${librarySongs.map(s => `<option value="${s.id}">${esc(s.title)} — ${esc(s.artist)}</option>`).join('')}
          </select>
          <button class="btn-spotify-green" id="btn-add-selected-to-pl" data-pl-id="${pl.id}">Add</button>
        </div>
        ${undoTop ? `<button class="btn-secondary" id="btn-pl-undo" title="${esc(undoTop.label)}">Undo: ${esc(undoTop.label.length > 26 ? undoTop.label.slice(0, 25) + '…' : undoTop.label)}</button>` : ''}
        <button class="btn-danger-outline" id="btn-delete-pl" data-pl-id="${pl.id}" style="margin-left:auto;">Delete Playlist</button>
      </div>

      ${buildTrackTableHtml(songs, {
        playlistId: pl.id,
        allowReorder: true,
        allowRemoveFromPlaylist: true,
        allowDeleteSong: false
      })}
    `;
  }

  // ==================== RECENT SEARCHES & SPOTIFY SEARCH ====================
  const RECENT_SEARCHES_KEY = 'soundspace_recent_searches_v1';
  const MAX_RECENT_SEARCHES = 10;

  function loadRecentSearches() {
    try {
      const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      state.recentSearches = Array.isArray(parsed) ? parsed.slice(0, MAX_RECENT_SEARCHES) : [];
    } catch (_) {
      state.recentSearches = [];
    }
  }

  function saveRecentSearches() {
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(state.recentSearches));
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  function addRecentSearch(entry) {
    if (!entry || !entry.id || !entry.title) return;
    const clean = {
      id: String(entry.id),
      type: entry.type || 'song',
      title: String(entry.title),
      subtitle: entry.subtitle ? String(entry.subtitle) : '',
      artworkUrl: entry.artworkUrl || '',
      coverColor: entry.coverColor || '#1db954',
      songId: entry.songId || null,
      onlineTrack: entry.onlineTrack || null,
      query: entry.query || '',
      ts: Date.now()
    };
    state.recentSearches = [
      clean,
      ...state.recentSearches.filter(item => item.id !== clean.id)
    ].slice(0, MAX_RECENT_SEARCHES);
    saveRecentSearches();
    if (state.searchDropdownOpen) renderSearchDropdown();
  }

  function removeRecentSearch(id) {
    state.recentSearches = state.recentSearches.filter(item => item.id !== id);
    saveRecentSearches();
    if (state.searchDropdownActiveIdx >= state.recentSearches.length) {
      state.searchDropdownActiveIdx = state.recentSearches.length - 1;
    }
    if (state.searchDropdownOpen) renderSearchDropdown();
    if (state.view === 'search' && !state.searchQuery.trim()) renderMainStage();
  }

  function clearRecentSearches() {
    state.recentSearches = [];
    state.searchDropdownActiveIdx = -1;
    saveRecentSearches();
    if (state.searchDropdownOpen) renderSearchDropdown();
    if (state.view === 'search' && !state.searchQuery.trim()) renderMainStage();
  }

  function recentEntryFromLocalSong(song) {
    return {
      id: `local_${song.id}`,
      type: 'song',
      title: song.title,
      subtitle: `Song • ${song.artist}`,
      artworkUrl: song.artworkUrl || '',
      coverColor: song.coverColor || '#ff7a18',
      songId: song.id,
      onlineTrack: null,
      query: song.title
    };
  }

  function recentEntryFromOnlineTrack(track) {
    return {
      id: track.uid || `online_${track.title}_${track.artist}`,
      type: 'song',
      title: track.title,
      subtitle: `Song • ${track.artist}`,
      artworkUrl: track.artworkUrl || '',
      coverColor: track.coverColor || '#3b82f6',
      songId: null,
      onlineTrack: { ...track },
      query: track.title
    };
  }

  function updateSearchPillState() {
    const wrap = document.getElementById('global-search-wrap');
    const clearBtn = document.getElementById('btn-search-clear');
    const input = document.getElementById('global-search-input');
    const hasVal = !!(input && input.value.length > 0);
    if (wrap) wrap.classList.toggle('has-value', hasVal);
    if (clearBtn) clearBtn.classList.toggle('hidden', !hasVal);
  }

  function renderSearchDropdown() {
    const dd = document.getElementById('search-recent-dropdown');
    if (!dd) return;
    const items = state.recentSearches || [];
    if (items.length === 0) {
      dd.innerHTML = `
        <div class="search-dropdown-header">Recent searches</div>
        <div class="search-dropdown-empty">No recent searches yet. Play a song or search by artist to build your history.</div>
      `;
      loadLyricsForSong(curr);
      return;
    }

    dd.innerHTML = `
      <div class="search-dropdown-header">Recent searches</div>
      <div class="search-dropdown-list" role="listbox" aria-label="Recent searches">
        ${items.map((item, idx) => `
          <div class="recent-row ${idx === state.searchDropdownActiveIdx ? 'kbd-active' : ''}" role="option" aria-selected="${idx === state.searchDropdownActiveIdx}" tabindex="-1" data-recent-activate="${esc(item.id)}">
            <div class="recent-art ${item.type === 'artist' ? 'is-artist' : ''}">
              ${coverSvg(item.coverColor, item.title, '100%', item.artworkUrl)}
              <div class="recent-art-play">${PLAY_SVG}</div>
            </div>
            <div class="recent-meta">
              <div class="recent-title">${esc(item.title)}</div>
              <div class="recent-sub">${esc(item.subtitle || (item.type === 'artist' ? 'Artist' : item.type === 'album' ? 'Album' : 'Song'))}</div>
            </div>
            <button type="button" class="recent-remove-btn" data-recent-remove="${esc(item.id)}" aria-label="Remove ${esc(item.title)} from recent searches" title="Remove">&times;</button>
          </div>
        `).join('')}
      </div>
      <div class="search-dropdown-footer">
        <button type="button" class="btn-clear-recent" id="btn-clear-recent">Clear recent searches</button>
      </div>
    `;
  }

  function openSearchDropdown() {
    const dd = document.getElementById('search-recent-dropdown');
    const input = document.getElementById('global-search-input');
    if (!dd || !input) return;
    state.searchDropdownOpen = true;
    state.searchDropdownActiveIdx = -1;
    renderSearchDropdown();
    dd.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
  }

  function closeSearchDropdown() {
    const dd = document.getElementById('search-recent-dropdown');
    const input = document.getElementById('global-search-input');
    state.searchDropdownOpen = false;
    state.searchDropdownActiveIdx = -1;
    if (dd) dd.classList.add('hidden');
    if (input) input.setAttribute('aria-expanded', 'false');
  }

  async function activateRecentSearch(id) {
    const entry = state.recentSearches.find(item => item.id === id);
    if (!entry) return;
    closeSearchDropdown();

    try {
      if (entry.type === 'song') {
        if (entry.songId && songById(entry.songId)) {
          const res = await apiPost('/api/playback/play', { songId: entry.songId, playlistId: -1 });
          addRecentSearch(entry);
          applyState(res.state);
          return;
        }
        if (entry.onlineTrack) {
          addRecentSearch(entry);
          await importOnlineTrackObj(entry.onlineTrack, 'play');
          return;
        }
      }

      const q = (entry.query || entry.title || '').trim();
      if (q) {
        const input = document.getElementById('global-search-input');
        if (input) input.value = q;
        state.searchQuery = q;
        state.searchTab = entry.type === 'artist' ? 'artists' : entry.type === 'album' ? 'albums' : 'all';
        updateSearchPillState();
        addRecentSearch(entry);
        await runSearch();
      }
    } catch (err) {
      showToast('Could not open recent search: ' + err.message);
    }
  }

  function scoreSearchTrack(track, qLower) {
    const title = (track.title || '').toLowerCase();
    const artist = (track.artist || '').toLowerCase();
    const album = (track.album || '').toLowerCase();
    let score = 0;

    if (title === qLower) score += 1000;
    else if (title.startsWith(qLower)) score += 600;
    else if (title.includes(qLower)) score += 300;

    if (artist === qLower) score += 500;
    else if (artist.startsWith(qLower)) score += 260;
    else if (artist.includes(qLower)) score += 160;

    if (album.includes(qLower)) score += 80;
    if (track.isLocal) score += 120;
    return score;
  }

  function getUnifiedSearchData() {
    const qLower = state.searchQuery.trim().toLowerCase();
    const localList = (state.searchResults || []).map(s => ({
      isLocal: true,
      uid: `local_${s.id}`,
      songId: s.id,
      source: 'local',
      title: s.title,
      artist: s.artist,
      album: s.album,
      genre: s.genre,
      durationSec: s.durationSec,
      artworkUrl: s.artworkUrl || '',
      coverColor: s.coverColor || '#ff7a18',
      hasAudio: !!s.hasAudio,
      liked: !!s.liked,
      raw: s
    }));

    const seenKeys = new Set(
      localList.map(t => `${(t.title || '').toLowerCase()}__${(t.artist || '').toLowerCase()}`)
    );

    const onlineList = [];
    for (const r of (state.onlineSearch.results || [])) {
      const key = `${(r.title || '').toLowerCase()}__${(r.artist || '').toLowerCase()}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      onlineList.push({
        isLocal: false,
        uid: r.uid,
        songId: null,
        source: r.source,
        title: r.title,
        artist: r.artist,
        album: r.album,
        genre: r.genre,
        durationSec: r.durationSec,
        artworkUrl: r.artworkUrl || '',
        coverColor: r.coverColor || '#3b82f6',
        hasAudio: true,
        liked: false,
        raw: r
      });
    }

    const unifiedSongs = [...localList, ...onlineList].sort((a, b) => {
      return scoreSearchTrack(b, qLower) - scoreSearchTrack(a, qLower);
    });

    const topResult = unifiedSongs[0] || null;

    const artistMap = new Map();
    for (const t of unifiedSongs) {
      const name = (t.artist || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (!artistMap.has(key)) {
        artistMap.set(key, {
          name,
          artworkUrl: t.artworkUrl,
          coverColor: t.coverColor,
          count: 1
        });
      } else {
        const cur = artistMap.get(key);
        cur.count += 1;
        if (!cur.artworkUrl && t.artworkUrl) cur.artworkUrl = t.artworkUrl;
      }
    }
    const artists = Array.from(artistMap.values());

    const albumMap = new Map();
    for (const t of unifiedSongs) {
      const albumName = (t.album || '').trim();
      if (!albumName || albumName.toLowerCase() === 'audius streaming') continue;
      const key = `${albumName.toLowerCase()}__${(t.artist || '').toLowerCase()}`;
      if (!albumMap.has(key)) {
        albumMap.set(key, {
          name: albumName,
          artist: t.artist,
          artworkUrl: t.artworkUrl,
          coverColor: t.coverColor,
          count: 1,
          firstTrack: t
        });
      } else {
        const cur = albumMap.get(key);
        cur.count += 1;
        if (!cur.artworkUrl && t.artworkUrl) cur.artworkUrl = t.artworkUrl;
      }
    }
    const albums = Array.from(albumMap.values());

    return { localList, onlineList, unifiedSongs, topResult, artists, albums };
  }

  function dsaModeShortLabel() {
    if (state.searchMode === 'binary') return 'Binary';
    if (state.searchMode === 'bst') return 'BST';
    return 'Linear';
  }

  function buildDsaTogglePillHtml() {
    const modeLabel = dsaModeShortLabel();
    const hasStats = !!state.lastSearchStats && state.searchQuery.trim().length > 0;
    const text = hasStats
      ? `${modeLabel} · ${state.lastSearchStats.elapsedUs} µs · ${state.lastSearchStats.comparisons} comps`
      : `Engine: ${modeLabel}`;
    return `
      <button type="button" class="dsa-toggle-pill ${state.dsaDrawerOpen ? 'open' : ''}" id="btn-toggle-dsa-drawer" aria-expanded="${state.dsaDrawerOpen}" aria-controls="dsa-engine-drawer" title="Toggle C++ DSA Search Engine controls">
        <span>${esc(text)}</span>
        <span class="dsa-toggle-caret" aria-hidden="true">&#9662;</span>
      </button>
    `;
  }

  function buildDsaDrawerHtml() {
    if (!state.dsaDrawerOpen) return '';
    return `
      <div class="dsa-engine-drawer" id="dsa-engine-drawer">
        <div class="algo-group">
          <span class="algo-label">Search Engine</span>
          <select class="algo-select" id="select-search-mode">
            <option value="linear" ${state.searchMode === 'linear' ? 'selected' : ''}>Linear Search O(n) — Partial Text</option>
            <option value="binary" ${state.searchMode === 'binary' ? 'selected' : ''}>Binary Search O(log n) — Exact Sorted</option>
            <option value="bst" ${state.searchMode === 'bst' ? 'selected' : ''}>BST Index — Exact Title</option>
          </select>
        </div>
        <div class="algo-group">
          <span class="algo-label">Field</span>
          <select class="algo-select" id="select-search-field" ${state.searchMode === 'bst' ? 'disabled' : ''}>
            ${state.searchMode === 'linear' ? `<option value="all" ${state.searchField === 'all' ? 'selected' : ''}>All Fields</option>` : ''}
            <option value="title" ${state.searchField === 'title' ? 'selected' : ''}>Title</option>
            <option value="artist" ${state.searchField === 'artist' ? 'selected' : ''}>Artist</option>
            <option value="album" ${state.searchField === 'album' ? 'selected' : ''}>Album</option>
            <option value="genre" ${state.searchField === 'genre' ? 'selected' : ''}>Genre</option>
          </select>
        </div>
        ${state.lastSearchStats ? `
          <div class="telemetry-pill">
            ${esc(state.lastSearchStats.algorithm)} &bull; ${state.lastSearchStats.elapsedUs} &micro;s &bull; ${state.lastSearchStats.comparisons} comps &bull; ${(state.searchResults || []).length} local hit(s)
          </div>
        ` : ''}
        ${state.searchMode !== 'linear' ? `
          <div class="dsa-drawer-note">Binary Search and BST match exact full values in the local C++ library.</div>
        ` : ''}
      </div>
    `;
  }

  function sourceTagHtml(source) {
    if (source === 'local') return `<span class="search-source-tag local">LOCAL</span>`;
    if (source === 'audius') return `<span class="search-source-tag audius">AUDIUS</span>`;
    return `<span class="search-source-tag ytmusic">FULL</span>`;
  }

  function buildCompactSearchSongRow(t) {
    const pb = state.data.playback || {};
    const isCurr = t.isLocal && pb.currentSongId === t.songId;
    const isCurrPlaying = isCurr && pb.isPlaying;
    const playAct = t.isLocal ? 'search-play-local' : 'search-play-online';
    const idAttr = t.isLocal ? `data-song-id="${t.songId}"` : `data-uid="${esc(t.uid)}"`;
    const saveAct = t.isLocal ? 'toggle-like' : 'online-save';
    const queueAct = t.isLocal ? 'enqueue-reg' : 'online-queue';
    const prioAct = t.isLocal ? 'open-priority-menu' : 'online-priority';

    return `
      <div class="search-song-row ${isCurr ? 'playing' : ''}" role="button" tabindex="0" data-action="${playAct}" ${idAttr}>
        <div class="search-song-art">
          ${coverSvg(t.coverColor, t.title, '100%', t.artworkUrl)}
          <div class="art-play-overlay">
            ${isCurr
              ? (isCurrPlaying ? PAUSE_SVG : PLAY_SVG)
              : PLAY_SVG
            }
          </div>
        </div>
        <div class="search-song-info">
          <div class="search-song-title">
            <span style="overflow:hidden;text-overflow:ellipsis;">${esc(t.title)}</span>
            ${sourceTagHtml(t.source)}
          </div>
          <div class="search-song-artist">${esc(t.artist)}</div>
        </div>
        <div class="search-song-actions">
          <button type="button" class="row-icon-btn ${t.liked ? 'liked' : ''}" data-action="${saveAct}" ${idAttr} title="${t.isLocal ? (t.liked ? 'Remove from Liked Songs' : 'Save to Liked Songs') : 'Save to Library & BST'}">
            ${t.isLocal ? (t.liked ? CHECK_FILLED_SVG : PLUS_CIRCLE_SVG) : '+'}
          </button>
          <button type="button" class="row-icon-btn" data-action="${queueAct}" ${idAttr} title="Add to FIFO Queue">+Q</button>
          <button type="button" class="row-icon-btn priority-btn" data-action="${prioAct}" ${idAttr} title="Push to Priority Max-Heap">&#9733;</button>
        </div>
        <div class="search-song-dur">${formatTime(t.durationSec)}</div>
      </div>
    `;
  }

  function buildUnifiedSongsTableHtml(songs) {
    if (!songs || songs.length === 0) {
      return `<div style="padding:24px;color:var(--text-secondary);">No matching tracks for this filter.</div>`;
    }
    const pb = state.data.playback || {};
    return `
      <div class="track-table-head">
        <div style="text-align:center">#</div>
        <div>Title</div>
        <div class="col-album">Album</div>
        <div class="col-genre">Source</div>
        <div style="text-align:right">Actions</div>
        <div style="text-align:right">&#9201;</div>
      </div>
      <div class="track-table-body">
        ${songs.map((t, idx) => {
          const isCurr = t.isLocal && pb.currentSongId === t.songId;
          const isCurrPlaying = isCurr && pb.isPlaying;
          const playAct = t.isLocal ? 'search-play-local' : 'search-play-online';
          const idAttr = t.isLocal ? `data-song-id="${t.songId}"` : `data-uid="${esc(t.uid)}"`;
          const saveAct = t.isLocal ? 'toggle-like' : 'online-save';
          const queueAct = t.isLocal ? 'enqueue-reg' : 'online-queue';
          const prioAct = t.isLocal ? 'open-priority-menu' : 'online-priority';

          return `
            <div class="track-row ${isCurr ? 'playing' : ''}" data-uid="${esc(t.uid)}">
              <div class="col-idx">
                ${isCurr
                  ? `<div class="eq-bars ${isCurrPlaying ? '' : 'paused'}"><span></span><span></span><span></span></div>`
                  : `<span class="idx-num">${idx + 1}</span>`
                }
                <button type="button" class="idx-play-btn" data-action="${playAct}" ${idAttr} title="Play">
                  ${isCurrPlaying ? PAUSE_SVG : PLAY_SVG}
                </button>
              </div>
              <div class="col-title">
                <div class="track-art-sm">${coverSvg(t.coverColor, t.title, '100%', t.artworkUrl)}</div>
                <div class="track-text">
                  <div class="track-name">${esc(t.title)}</div>
                  <div class="track-artist">${esc(t.artist)}</div>
                </div>
              </div>
              <div class="col-album">${esc(t.album)}</div>
              <div class="col-genre">${sourceTagHtml(t.source)}</div>
              <div class="col-actions">
                <button type="button" class="row-icon-btn ${t.liked ? 'liked' : ''}" data-action="${saveAct}" ${idAttr} title="${t.isLocal ? (t.liked ? 'Remove from Liked Songs' : 'Save to Liked Songs') : 'Save to Library & BST'}">
                  ${t.isLocal ? (t.liked ? CHECK_FILLED_SVG : PLUS_CIRCLE_SVG) : '+'}
                </button>
                <button type="button" class="row-icon-btn" data-action="${queueAct}" ${idAttr} title="Add to FIFO Queue">+Q</button>
                <button type="button" class="row-icon-btn priority-btn" data-action="${prioAct}" ${idAttr} title="Push to Priority Max-Heap">&#9733;</button>
              </div>
              <div class="col-dur">${formatTime(t.durationSec)}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function buildArtistCardsHtml(artists, limit = 6) {
    const items = limit ? artists.slice(0, limit) : artists;
    return `
      <div class="card-shelf">
        ${items.map(a => `
          <div class="media-card artist-card" role="button" tabindex="0" data-search-artist="${esc(a.name)}" data-art-url="${esc(a.artworkUrl || '')}" data-cover-color="${esc(a.coverColor)}">
            <div class="media-card-art-wrap">
              ${coverSvg(a.coverColor, a.name, '100%', a.artworkUrl)}
            </div>
            <div class="media-card-title">${esc(a.name)}</div>
            <div class="media-card-sub">Artist</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function buildAlbumCardsHtml(albums, limit = 6) {
    const items = limit ? albums.slice(0, limit) : albums;
    return `
      <div class="card-shelf">
        ${items.map(al => `
          <div class="media-card" role="button" tabindex="0" data-search-album="${esc(al.name)}" data-album-artist="${esc(al.artist)}" data-art-url="${esc(al.artworkUrl || '')}" data-cover-color="${esc(al.coverColor)}">
            <div class="media-card-art-wrap">
              ${coverSvg(al.coverColor, al.name, '100%', al.artworkUrl)}
            </div>
            <div class="media-card-title">${esc(al.name)}</div>
            <div class="media-card-sub">Album &bull; ${esc(al.artist)}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function buildSearchSourcePillsHtml(unifiedSongs) {
    const f = state.onlineSearch.filter || 'all';
    const localCount = unifiedSongs.filter(t => t.source === 'local').length;
    const ytCount = unifiedSongs.filter(t => t.source === 'ytmusic').length;
    const audiusCount = unifiedSongs.filter(t => t.source === 'audius').length;
    return `
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        <button type="button" class="chip ${f === 'all' ? 'active' : ''}" data-online-filter="all">All (${unifiedSongs.length})</button>
        ${localCount > 0 ? `<button type="button" class="chip ${f === 'local' ? 'active' : ''}" data-online-filter="local">Local (${localCount})</button>` : ''}
        <button type="button" class="chip ${f === 'ytmusic' ? 'active' : ''}" data-online-filter="ytmusic">YouTube Music (${ytCount})</button>
        <button type="button" class="chip ${f === 'audius' ? 'active' : ''}" data-online-filter="audius">Audius (${audiusCount})</button>
      </div>
    `;
  }

  function buildSearchView() {
    const genres = [
      { name: 'Pop', color: '#e8115b' },
      { name: 'Electronic', color: '#1e3264' },
      { name: 'Lo-Fi', color: '#006450' },
      { name: 'Hip-Hop', color: '#ba5d07' },
      { name: 'Rock', color: '#e13300' },
      { name: 'Jazz', color: '#0d73ec' },
      { name: 'Indie', color: '#27856a' },
      { name: 'Classical', color: '#8d67ab' },
      { name: 'Desi / Bollywood', color: '#c2410c' },
      { name: 'Ambient', color: '#334155' }
    ];

    const hasQuery = state.searchQuery.trim().length > 0;

    if (!hasQuery) {
      const recents = state.recentSearches || [];
      return `
        <div class="section-header" style="align-items:center;gap:12px;">
          <h2 class="section-title">${recents.length > 0 ? 'Recent searches' : 'Browse all'}</h2>
          <div style="display:flex;align-items:center;gap:10px;margin-left:auto;">
            ${recents.length > 0 ? `<button type="button" class="section-link" id="btn-clear-recent">Clear all</button>` : ''}
            ${buildDsaTogglePillHtml()}
          </div>
        </div>
        ${buildDsaDrawerHtml()}

        ${recents.length > 0 ? `
          <div class="card-shelf">
            ${recents.slice(0, 6).map(item => `
              <div class="media-card recent-shelf-card ${item.type === 'artist' ? 'artist-card' : ''}" role="button" tabindex="0" data-recent-activate="${esc(item.id)}">
                <button type="button" class="shelf-remove-btn" data-recent-remove="${esc(item.id)}" aria-label="Remove ${esc(item.title)}" title="Remove">&times;</button>
                <div class="media-card-art-wrap">
                  ${coverSvg(item.coverColor, item.title, '100%', item.artworkUrl)}
                  <button type="button" class="card-play-fab" data-recent-activate="${esc(item.id)}" title="Play ${esc(item.title)}">${PLAY_SVG}</button>
                </div>
                <div class="media-card-title">${esc(item.title)}</div>
                <div class="media-card-sub">${esc(item.subtitle || (item.type === 'artist' ? 'Artist' : 'Song'))}</div>
              </div>
            `).join('')}
          </div>
          <h2 class="section-title" style="margin-bottom:4px;">Browse all</h2>
        ` : ''}

        <div class="browse-grid">
          ${genres.map(g => `
            <div class="genre-card" role="button" tabindex="0" style="background:${g.color}" data-browse-genre="${esc(g.name)}">
              <div class="genre-card-title">${esc(g.name)}</div>
              <div class="genre-card-deco">${esc(g.name[0])}</div>
            </div>
          `).join('')}
        </div>
      `;
    }

    const { localList, unifiedSongs, topResult, artists, albums } = getUnifiedSearchData();
    const filterTabs = [
      { id: 'all', label: 'All' },
      { id: 'songs', label: 'Songs' },
      { id: 'artists', label: 'Artists' },
      { id: 'albums', label: 'Albums' },
      { id: 'local', label: `Local Library (${localList.length})` }
    ];
    const sourceFilter = state.onlineSearch.filter || 'all';
    const filteredSongs = sourceFilter === 'all'
      ? unifiedSongs
      : unifiedSongs.filter(t => t.source === sourceFilter);

    let contentHtml = '';

    if (state.searchTab === 'local') {
      if (localList.length === 0) {
        contentHtml = `
          <div class="search-empty-state">
            <h2>No local library matches for "${esc(state.searchQuery)}"</h2>
            <p>${state.searchMode !== 'linear'
              ? 'Binary Search and BST match exact full field values. Switch to Linear Search for partial text matching.'
              : 'Save any track from the live catalog to add it to your local C++ library and BST.'}</p>
            <div class="search-empty-actions">
              ${state.searchMode !== 'linear' ? `<button type="button" class="btn-spotify-green" id="btn-switch-linear">Switch to Linear Search</button>` : ''}
              <button type="button" class="btn-secondary" id="btn-view-online-tab">View Online Results</button>
            </div>
          </div>
        `;
      } else {
        contentHtml = buildTrackTableHtml(state.searchResults || [], { playlistId: -1 });
      }
    } else if (state.onlineSearch.loading && unifiedSongs.length === 0) {
      contentHtml = `
        <div class="search-top-grid">
          <div class="search-top-col">
            <h2 class="section-title" style="margin-bottom:12px;">Top result</h2>
            <div class="search-skeleton skeleton-top-card"></div>
          </div>
          <div class="search-top-col">
            <h2 class="section-title" style="margin-bottom:12px;">Songs</h2>
            <div class="search-skeleton skeleton-song-row"></div>
            <div class="search-skeleton skeleton-song-row"></div>
            <div class="search-skeleton skeleton-song-row"></div>
            <div class="search-skeleton skeleton-song-row"></div>
          </div>
        </div>
      `;
    } else if (!state.onlineSearch.loading && unifiedSongs.length === 0) {
      contentHtml = `
        <div class="search-empty-state">
          <h2>No results found for "${esc(state.searchQuery)}"</h2>
          <p>Check the spelling, or try fewer or different keywords.</p>
        </div>
      `;
    } else if (state.searchTab === 'all') {
      const topPlayAct = topResult.isLocal ? 'search-play-local' : 'search-play-online';
      const topIdAttr = topResult.isLocal ? `data-song-id="${topResult.songId}"` : `data-uid="${esc(topResult.uid)}"`;
      const extraSongs = sourceFilter === 'all' ? unifiedSongs.slice(4) : filteredSongs;

      contentHtml = `
        <div class="search-top-grid">
          <div class="search-top-col">
            <div class="section-header">
              <h2 class="section-title">Top result</h2>
            </div>
            <div class="top-result-card" role="button" tabindex="0" data-action="${topPlayAct}" ${topIdAttr}>
              <div class="top-result-art">${coverSvg(topResult.coverColor, topResult.title, '100%', topResult.artworkUrl)}</div>
              <div class="top-result-title">${esc(topResult.title)}</div>
              <div class="top-result-meta">
                <span class="top-result-type">Song</span>
                <span>&bull;</span>
                <strong>${esc(topResult.artist)}</strong>
                ${sourceTagHtml(topResult.source)}
              </div>
              <button type="button" class="card-play-fab" data-action="${topPlayAct}" ${topIdAttr} title="Play ${esc(topResult.title)}">${PLAY_SVG}</button>
            </div>
          </div>

          <div class="search-top-col">
            <div class="section-header">
              <h2 class="section-title">Songs</h2>
              ${unifiedSongs.length > 4 ? `<button type="button" class="section-link" data-search-tab="songs">Show all (${unifiedSongs.length})</button>` : ''}
            </div>
            <div class="search-songs-list">
              ${unifiedSongs.slice(0, 4).map(t => buildCompactSearchSongRow(t)).join('')}
            </div>
          </div>
        </div>

        ${artists.length > 0 ? `
          <div class="section-header">
            <h2 class="section-title">Artists</h2>
            ${artists.length > 6 ? `<button type="button" class="section-link" data-search-tab="artists">Show all</button>` : ''}
          </div>
          ${buildArtistCardsHtml(artists, 6)}
        ` : ''}

        ${albums.length > 0 ? `
          <div class="section-header">
            <h2 class="section-title">Albums</h2>
            ${albums.length > 6 ? `<button type="button" class="section-link" data-search-tab="albums">Show all</button>` : ''}
          </div>
          ${buildAlbumCardsHtml(albums, 6)}
        ` : ''}

        ${unifiedSongs.length > 4 ? `
          <div class="online-section-head">
            <h2 class="section-title">More Songs</h2>
            ${buildSearchSourcePillsHtml(unifiedSongs)}
          </div>
          ${buildUnifiedSongsTableHtml(extraSongs)}
        ` : ''}
      `;
    } else if (state.searchTab === 'songs') {
      contentHtml = `
        <div class="online-section-head" style="margin-top:4px;">
          <h2 class="section-title">Songs (${filteredSongs.length})</h2>
          ${buildSearchSourcePillsHtml(unifiedSongs)}
        </div>
        ${buildUnifiedSongsTableHtml(filteredSongs)}
      `;
    } else if (state.searchTab === 'artists') {
      contentHtml = `
        <div class="section-header">
          <h2 class="section-title">Artists (${artists.length})</h2>
        </div>
        ${artists.length > 0 ? buildArtistCardsHtml(artists, 0) : `<div style="padding:24px;color:var(--text-secondary);">No matching artists found.</div>`}
      `;
    } else if (state.searchTab === 'albums') {
      contentHtml = `
        <div class="section-header">
          <h2 class="section-title">Albums (${albums.length})</h2>
        </div>
        ${albums.length > 0 ? buildAlbumCardsHtml(albums, 0) : `<div style="padding:24px;color:var(--text-secondary);">No matching albums found.</div>`}
      `;
    }

    return `
      <div class="search-filter-bar" role="tablist" aria-label="Search categories">
        ${filterTabs.map(tab => `
          <button type="button" class="chip ${state.searchTab === tab.id ? 'active' : ''}" role="tab" aria-selected="${state.searchTab === tab.id}" data-search-tab="${tab.id}">${esc(tab.label)}</button>
        `).join('')}
        ${buildDsaTogglePillHtml()}
      </div>
      ${buildDsaDrawerHtml()}
      ${contentHtml}
    `;
  }

  // ==================== DSA INSPECTOR VIEW ====================
  async function loadDsaInspect() {
    try {
      state.dsaInspect = await api('/api/dsa/inspect');
      if (state.view === 'dsa') {
        document.getElementById('main-view-content').innerHTML = buildDsaView();
      }
    } catch (err) {
      console.error(err);
    }
  }

  function renderHeapSvg(heapArr) {
    if (!heapArr || heapArr.length === 0) {
      return `<div style="padding:18px;text-align:center;color:var(--text-secondary);">Priority Heap is empty. Click &#9733; on any track to push into Max-Heap!</div>`;
    }
    const maxDraw = Math.min(heapArr.length, 15);
    const width = 520;
    const levelH = 66;
    const levels = Math.floor(Math.log2(maxDraw)) + 1;
    const height = Math.max(90, levels * levelH + 26);

    const coords = [];
    for (let i = 0; i < maxDraw; i++) {
      const depth = Math.floor(Math.log2(i + 1));
      const levelStart = (1 << depth) - 1;
      const posInLevel = i - levelStart;
      const countInLevel = 1 << depth;
      const x = ((posInLevel + 0.5) / countInLevel) * width;
      const y = depth * levelH + 34;
      coords.push({ x, y });
    }

    let edges = '';
    for (let i = 1; i < maxDraw; i++) {
      const p = Math.floor((i - 1) / 2);
      edges += `<line x1="${coords[p].x}" y1="${coords[p].y}" x2="${coords[i].x}" y2="${coords[i].y}" stroke="rgba(255,255,255,0.22)" stroke-width="2" />`;
    }

    let nodes = '';
    for (let i = 0; i < maxDraw; i++) {
      const item = heapArr[i];
      const { x, y } = coords[i];
      const shortT = item.title.length > 11 ? item.title.slice(0, 10) + '…' : item.title;
      nodes += `
        <g>
          <circle cx="${x}" cy="${y}" r="22" fill="${i === 0 ? '#ff7a18' : '#151823'}" stroke="${i === 0 ? '#ffffff' : '#3b82f6'}" stroke-width="2" />
          <text x="${x}" y="${y - 2}" text-anchor="middle" fill="${i === 0 ? '#050507' : '#ffb067'}" font-family="JetBrains Mono, monospace" font-size="11" font-weight="800">P${item.priority}</text>
          <text x="${x}" y="${y + 11}" text-anchor="middle" fill="${i === 0 ? '#000' : '#ccc'}" font-size="8.5" font-weight="600">[${i}]</text>
          <text x="${x}" y="${y + 34}" text-anchor="middle" fill="#b3b3b3" font-size="9.5">${esc(shortT)}</text>
        </g>
      `;
    }

    return `<svg viewBox="0 0 ${width} ${height}" width="100%" style="max-height:240px;">${edges}${nodes}</svg>`;
  }

  function renderBstSvg(bst) {
    if (!bst || !bst.nodes || bst.nodes.length === 0) {
      return `<div style="padding:18px;text-align:center;color:var(--text-secondary);">BST is empty.</div>`;
    }
    const map = new Map();
    bst.nodes.forEach(n => map.set(n.songId, n));

    // Compute in-order x positions for clean non-overlapping BST tree rendering
    const positions = new Map();
    let orderIdx = 0;
    let maxDepth = 0;
    function layout(id, depth) {
      if (id === -1 || !map.has(id)) return;
      const node = map.get(id);
      if (depth > maxDepth) maxDepth = depth;
      layout(node.leftSongId, depth + 1);
      positions.set(id, { col: orderIdx++, depth });
      layout(node.rightSongId, depth + 1);
    }
    layout(bst.rootSongId, 0);

    const colW = 68;
    const rowH = 58;
    const width = Math.max(620, orderIdx * colW + 40);
    const height = Math.max(180, (maxDepth + 1) * rowH + 54);

    let edges = '';
    let circles = '';
    positions.forEach((pos, id) => {
      const node = map.get(id);
      const x = pos.col * colW + 38;
      const y = pos.depth * rowH + 34;

      if (node.leftSongId !== -1 && positions.has(node.leftSongId)) {
        const lp = positions.get(node.leftSongId);
        edges += `<line x1="${x}" y1="${y}" x2="${lp.col * colW + 38}" y2="${lp.depth * rowH + 34}" stroke="rgba(255,122,24,0.55)" stroke-width="1.8" />`;
      }
      if (node.rightSongId !== -1 && positions.has(node.rightSongId)) {
        const rp = positions.get(node.rightSongId);
        edges += `<line x1="${x}" y1="${y}" x2="${rp.col * colW + 38}" y2="${rp.depth * rowH + 34}" stroke="rgba(59,130,246,0.55)" stroke-width="1.8" />`;
      }

      const label = node.title.length > 10 ? node.title.slice(0, 9) + '…' : node.title;
      const isRoot = id === bst.rootSongId;
      circles += `
        <g>
          <rect x="${x - 30}" y="${y - 16}" width="60" height="32" rx="6" fill="${isRoot ? '#ff7a18' : '#151823'}" stroke="${isRoot ? '#fff' : 'rgba(255,255,255,0.22)'}" stroke-width="1.5" />
          <text x="${x}" y="${y - 2}" text-anchor="middle" fill="${isRoot ? '#000' : '#fff'}" font-size="9" font-weight="700">${esc(label)}</text>
          <text x="${x}" y="${y + 10}" text-anchor="middle" fill="${isRoot ? '#111' : '#888'}" font-family="JetBrains Mono, monospace" font-size="8">#${node.songId}</text>
        </g>
      `;
    });

    return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${edges}${circles}</svg>`;
  }

  function buildDsaView() {
    const d = state.dsaInspect;
    if (!d) {
      return `<div style="padding:40px;text-align:center;color:var(--text-secondary);">Loading live C++ Data Structures...</div>`;
    }

    return `
      <div class="section-header">
        <div>
          <h1 class="greeting-title" style="margin-bottom:4px;">Live C++ DSA Inspector</h1>
          <p style="color:var(--text-secondary);font-size:13.5px;">Real-time internal snapshot of all 6 manually implemented C++ data structures powering SoundSpace.</p>
        </div>
        <button class="btn-spotify-green" id="btn-refresh-dsa">Refresh Live State</button>
      </div>

      <div class="dsa-grid">
        <!-- 1. Doubly Linked List -->
        <div class="dsa-card full-span">
          <div class="dsa-card-head">
            <div class="dsa-card-title">1. Doubly Linked List — Active Playlist (${esc(d.doublyLinkedList.playlistName)})</div>
            <span class="dsa-meta-pill">${d.doublyLinkedList.size} Nodes &bull; prev &harr; next</span>
          </div>
          <div class="node-chain">
            <span class="null-pill">NULL</span>
            ${d.doublyLinkedList.nodes.map(n => `
              <span class="node-arrow">&harr;</span>
              <div class="node-box">
                <div class="node-box-idx">Node[${n.index}] #${n.songId}</div>
                <div class="node-box-val">${esc(n.title)}</div>
              </div>
            `).join('')}
            <span class="node-arrow">&harr;</span>
            <span class="null-pill">NULL</span>
          </div>
        </div>

        <!-- 2. Circular Linked List -->
        <div class="dsa-card full-span">
          <div class="dsa-card-head">
            <div class="dsa-card-title">2. Circular Linked List — Repeat-All Playback Ring</div>
            <span class="dsa-meta-pill">Repeat: ${esc(d.circularLinkedList.repeatMode.toUpperCase())} &bull; tail-&gt;next == head: ${d.circularLinkedList.tailLinksToHead ? 'TRUE' : 'FALSE'}</span>
          </div>
          <div class="node-chain">
            ${d.circularLinkedList.nodes.slice(0, 12).map(n => `
              <div class="node-box ${n.index === d.circularLinkedList.cursorIndex ? 'active-cursor' : ''}">
                <div class="node-box-idx">${n.index === d.circularLinkedList.cursorIndex ? 'CURSOR • ' : ''}[${n.index}]</div>
                <div class="node-box-val">${esc(n.title)}</div>
              </div>
              <span class="node-arrow">&rarr;</span>
            `).join('')}
            ${d.circularLinkedList.nodes.length > 12 ? `<span class="null-pill">+${d.circularLinkedList.nodes.length - 12} more</span><span class="node-arrow">&rarr;</span>` : ''}
            <span class="wrap-pill">&#8634; WRAPS TO HEAD [0]</span>
          </div>
        </div>

        <!-- 3. Priority Queue Max-Heap -->
        <div class="dsa-card">
          <div class="dsa-card-head">
            <div class="dsa-card-title">3. Priority Queue (Binary Max-Heap)</div>
            <span class="dsa-meta-pill">${d.priorityQueueHeap.size} items &bull; O(log n) push/pop</span>
          </div>
          <div class="svg-tree-wrap">${renderHeapSvg(d.priorityQueueHeap.heapArray)}</div>
        </div>

        <!-- 4. Regular FIFO Queue -->
        <div class="dsa-card">
          <div class="dsa-card-head">
            <div class="dsa-card-title">4. Regular Upcoming Queue (FIFO)</div>
            <span class="dsa-meta-pill">${d.queue.size} items &bull; front &rarr; rear</span>
          </div>
          ${d.queue.nodes.length === 0
            ? `<div style="padding:20px;color:var(--text-secondary);">Queue is empty. Click +Q on any song to enqueue.</div>`
            : `<div class="node-chain">
                 <span class="wrap-pill">FRONT</span>
                 ${d.queue.nodes.map(n => `
                   <span class="node-arrow">&rarr;</span>
                   <div class="node-box"><div class="node-box-idx">pos ${n.index}</div><div class="node-box-val">${esc(n.title)}</div></div>
                 `).join('')}
                 <span class="node-arrow">&rarr;</span>
                 <span class="null-pill">REAR</span>
               </div>`
          }
        </div>

        <!-- 5. Stacks -->
        <div class="dsa-card">
          <div class="dsa-card-head">
            <div class="dsa-card-title">5a. Playback History Stack (Previous)</div>
            <span class="dsa-meta-pill">${d.historyStack.size} frames &bull; LIFO</span>
          </div>
          <div class="stack-tower">
            ${d.historyStack.items.length === 0
              ? `<div style="color:var(--text-secondary);padding:10px 0;">Play or skip songs to push onto the History Stack.</div>`
              : d.historyStack.items.map((it, idx) => `
                  <div class="stack-slot">
                    <span>${esc(it.title)}</span>
                    <span class="dsa-tag">${idx === 0 ? 'TOP' : `#${idx}`}</span>
                  </div>
                `).join('')
            }
          </div>
        </div>

        <div class="dsa-card">
          <div class="dsa-card-head">
            <div class="dsa-card-title">5b. Edit Undo Stack (Playlist &amp; Queue)</div>
            <span class="dsa-meta-pill">${d.undoStack.size} actions &bull; LIFO</span>
          </div>
          <div class="stack-tower">
            ${d.undoStack.items.length === 0
              ? `<div style="color:var(--text-secondary);padding:10px 0;">Edit a playlist or queue to record undoable frames.</div>`
              : d.undoStack.items.map((it, idx) => `
                  <div class="stack-slot">
                    <span>${esc(it.label)}</span>
                    <span class="dsa-tag">${idx === 0 ? 'TOP' : esc(it.type)}</span>
                  </div>
                `).join('')
            }
          </div>
        </div>

        <!-- 6. Binary Search Tree -->
        <div class="dsa-card full-span">
          <div class="dsa-card-head">
            <div class="dsa-card-title">6. Binary Search Tree — Title Index</div>
            <span class="dsa-meta-pill">${d.binarySearchTree.size} Nodes &bull; Height ${d.binarySearchTree.height} &bull; In-Order Sorted</span>
          </div>
          <div class="svg-tree-wrap">${renderBstSvg(d.binarySearchTree)}</div>
        </div>
      </div>
    `;
  }

  // ==================== BENCHMARKS VIEW ====================
  async function runBenchmarks() {
    if (state.benchRunning) return;
    state.benchRunning = true;
    if (state.view === 'benchmarks') {
      document.getElementById('main-view-content').innerHTML = buildBenchmarksView();
    }
    try {
      const sizesEl = document.getElementById('select-bench-sizes');
      const fieldEl = document.getElementById('select-bench-field');
      const sizes = sizesEl ? sizesEl.value : '100,500,1000,2500,5000';
      const field = fieldEl ? fieldEl.value : 'title';
      state.benchData = await api(`/api/benchmarks?sizes=${encodeURIComponent(sizes)}&field=${encodeURIComponent(field)}`);
    } catch (err) {
      showToast('Benchmark failed: ' + err.message);
    } finally {
      state.benchRunning = false;
      if (state.view === 'benchmarks') {
        document.getElementById('main-view-content').innerHTML = buildBenchmarksView();
        if (state.benchData) {
          requestAnimationFrame(() => drawBenchmarkCharts(state.benchData.points));
        }
      }
    }
  }

  function buildBenchmarksView() {
    const pts = state.benchData?.points || [];
    return `
      <div class="section-header">
        <div>
          <h1 class="greeting-title" style="margin-bottom:4px;">Algorithm Benchmarks Lab</h1>
          <p style="color:var(--text-secondary);font-size:13.5px;">Timed inside C++ using Windows QueryPerformanceCounter across libraries of increasing size N.</p>
        </div>
        <div style="display:flex;gap:10px;">
          ${state.benchData ? `<button class="btn-secondary" id="btn-export-csv">Export CSV Report</button>` : ''}
          <button class="btn-spotify-green" id="btn-run-benchmarks" ${state.benchRunning ? 'disabled' : ''}>
            ${state.benchRunning ? 'Running C++ Timers...' : 'Run Benchmarks'}
          </button>
        </div>
      </div>

      <div class="algo-toolbar">
        <div class="algo-group">
          <span class="algo-label">Library Sizes (N)</span>
          <select class="algo-select" id="select-bench-sizes">
            <option value="100,500,1000,2000,3000">Fast (100 – 3,000)</option>
            <option value="100,500,1000,2500,5000" selected>Standard (100 – 5,000)</option>
            <option value="200,1000,2500,5000,8000">Heavy (200 – 8,000)</option>
          </select>
        </div>
        <div class="algo-group">
          <span class="algo-label">Key Field</span>
          <select class="algo-select" id="select-bench-field">
            <option value="title">Title</option>
            <option value="artist">Artist</option>
            <option value="album">Album</option>
            <option value="genre">Genre</option>
          </select>
        </div>
        <div class="telemetry-pill">Merge O(n log n) vs Insertion O(n²) &bull; Binary O(log n) vs Linear O(n)</div>
      </div>

      <div class="bench-charts-grid">
        <div class="dsa-card">
          <div class="dsa-card-head">
            <div class="dsa-card-title">Sorting Runtime (&micro;s) vs. Library Size</div>
            <span style="font-size:11.5px;"><span class="bench-green">&#9679; Merge</span> &nbsp; <span class="bench-red">&#9679; Insertion</span></span>
          </div>
          <canvas id="chart-sort" class="chart-canvas" width="520" height="250"></canvas>
        </div>

        <div class="dsa-card">
          <div class="dsa-card-head">
            <div class="dsa-card-title">Searching Runtime (&micro;s / query) vs. Size</div>
            <span style="font-size:11.5px;"><span class="bench-green">&#9679; Binary</span> &nbsp; <span class="bench-blue">&#9679; BST</span> &nbsp; <span class="bench-amber">&#9679; Linear</span></span>
          </div>
          <canvas id="chart-search" class="chart-canvas" width="520" height="250"></canvas>
        </div>
      </div>

      ${pts.length > 0 ? `
        <div class="dsa-card">
          <div class="dsa-card-head">
            <div class="dsa-card-title">Empirical Benchmark Results (Ready for Lab Report)</div>
          </div>
          <div style="overflow-x:auto;">
            <table class="bench-table">
              <thead>
                <tr>
                  <th>N (Songs)</th>
                  <th>Merge Sort (&micro;s)</th>
                  <th>Merge Comps</th>
                  <th>Insertion Sort (&micro;s)</th>
                  <th>Insertion Comps</th>
                  <th>Binary Search (&micro;s)</th>
                  <th>BST Search (&micro;s)</th>
                  <th>Linear Search (&micro;s)</th>
                </tr>
              </thead>
              <tbody>
                ${pts.map(p => `
                  <tr>
                    <td>${p.n.toLocaleString()}</td>
                    <td class="bench-green">${p.mergeSortUs.toFixed(1)}</td>
                    <td>${p.mergeSortComparisons.toLocaleString()}</td>
                    <td class="bench-red">${p.insertionSortUs.toFixed(1)}</td>
                    <td>${p.insertionSortComparisons.toLocaleString()}</td>
                    <td class="bench-green">${p.binarySearchUs.toFixed(2)}</td>
                    <td class="bench-blue">${p.bstSearchUs.toFixed(2)}</td>
                    <td class="bench-amber">${p.linearSearchUs.toFixed(2)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}
    `;
  }

  function drawLineChart(canvasId, points, series) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !points || points.length === 0) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const pad = { top: 20, right: 24, bottom: 36, left: 68 };

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#121212';
    ctx.fillRect(0, 0, w, h);

    let maxY = 1;
    for (const p of points) {
      for (const s of series) {
        if (p[s.key] > maxY) maxY = p[s.key];
      }
    }
    maxY *= 1.12;

    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    // Horizontal grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.font = '11px JetBrains Mono, monospace';
    ctx.fillStyle = '#8a8a8a';
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (plotH * i) / 4;
      const val = maxY * (1 - i / 4);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();
      ctx.textAlign = 'right';
      const fmtVal = val >= 1000000
        ? `${(val / 1000000).toFixed(1)}s`
        : val >= 1000
          ? `${(val / 1000).toFixed(1)}ms`
          : `${val.toFixed(0)}µs`;
      ctx.fillText(fmtVal, pad.left - 8, y + 4);
    }

    // X labels
    const xAt = (idx) => pad.left + (points.length === 1 ? plotW / 2 : (idx / (points.length - 1)) * plotW);
    const yAt = (val) => pad.top + plotH - (val / maxY) * plotH;

    ctx.textAlign = 'center';
    points.forEach((p, idx) => {
      ctx.fillStyle = '#8a8a8a';
      ctx.fillText(`N=${p.n}`, xAt(idx), h - 12);
    });

    // Draw series lines & points
    for (const s of series) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      points.forEach((p, idx) => {
        const x = xAt(idx);
        const y = yAt(p[s.key]);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      for (let idx = 0; idx < points.length; idx++) {
        const x = xAt(idx);
        const y = yAt(points[idx][s.key]);
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawBenchmarkCharts(points) {
    drawLineChart('chart-sort', points, [
      { key: 'insertionSortUs', color: '#3b82f6' },
      { key: 'mergeSortUs', color: '#ff7a18' }
    ]);
    drawLineChart('chart-search', points, [
      { key: 'linearSearchUs', color: '#ffb067' },
      { key: 'bstSearchUs', color: '#60a5fa' },
      { key: 'binarySearchUs', color: '#ff7a18' }
    ]);
  }

  // ==================== RIGHT PANEL ====================
  const clientLyricsCache = new Map();
  let activeLyricLines = [];

  function parseLrcLines(lrcText) {
    const out = [];
    for (const raw of String(lrcText || '').split(/\r?\n/)) {
      const m = raw.match(/^\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\]\s*(.*)$/);
      if (m) {
        const text = m[3].trim();
        if (text) out.push({ time: Number(m[1]) * 60 + Number(m[2]), text });
      }
    }
    return out;
  }

  function renderLyricsIntoDom(data) {
    const body = document.getElementById('np-lyrics-body');
    if (!body) return;
    if (!data || !data.ok) {
      activeLyricLines = [];
      body.innerHTML = `<div class="np-lyrics-status">Couldn't find lyrics for this track.</div>`;
      return;
    }
    const synced = parseLrcLines(data.syncedLyrics);
    if (synced.length > 0) {
      activeLyricLines = synced;
      body.innerHTML = synced
        .map((line, i) => `<div class="np-lyrics-line" data-lyric-idx="${i}">${esc(line.text)}</div>`)
        .join('');
      const curSec = Number(document.getElementById('progress-slider')?.value || 0) * ((state.data?.playback?.currentSong?.durationSec || 0) / 100);
      updateActiveLyricLine(curSec);
      return;
    }
    activeLyricLines = [];
    const lines = String(data.plainLyrics || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) {
      body.innerHTML = `<div class="np-lyrics-status">Couldn't find lyrics for this track.</div>`;
      return;
    }
    body.innerHTML = lines
      .map((line, i) => `<div class="np-lyrics-line ${i < 3 ? 'active' : ''}">${esc(line)}</div>`)
      .join('');
  }

  function updateActiveLyricLine(currentSec) {
    if (!activeLyricLines.length) return;
    const body = document.getElementById('np-lyrics-body');
    if (!body) return;
    let activeIdx = 0;
    for (let i = 0; i < activeLyricLines.length; i++) {
      if (activeLyricLines[i].time <= currentSec + 0.35) activeIdx = i;
      else break;
    }
    body.querySelectorAll('.np-lyrics-line').forEach((el, idx) => {
      el.classList.toggle('active', idx === activeIdx);
    });
  }

  async function loadLyricsForSong(song) {
    if (!song) return;
    const key = `${song.title}|${song.artist}`;
    if (clientLyricsCache.has(key)) {
      renderLyricsIntoDom(clientLyricsCache.get(key));
      return;
    }
    try {
      const data = await api(`/api/lyrics?title=${encodeURIComponent(song.title)}&artist=${encodeURIComponent(song.artist)}`);
      clientLyricsCache.set(key, data);
      if (state.data?.playback?.currentSong?.id === song.id) {
        renderLyricsIntoDom(data);
      }
    } catch (_) {
      renderLyricsIntoDom({ ok: false });
    }
  }

  function renderRightPanel() {
    const panel = document.getElementById('right-panel');
    panel.classList.toggle('hidden', !state.rightOpen);
    const reopenBtn = document.getElementById('btn-reopen-right');
    if (reopenBtn) reopenBtn.classList.toggle('hidden', state.rightOpen);
    document.getElementById('btn-toggle-np').classList.toggle('active', state.rightOpen && state.rightTab === 'now-playing');
    document.getElementById('btn-toggle-queue').classList.toggle('active', state.rightOpen && state.rightTab === 'queue');

    document.querySelectorAll('.right-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.rtab === state.rightTab);
    });

    const body = document.getElementById('right-panel-body');
    const pb = state.data.playback || {};
    const curr = pb.currentSong;

    if (state.rightTab === 'now-playing') {
      if (!curr) {
        body.innerHTML = `
          <div class="np-card-box" style="margin-top:16px;padding:28px 18px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:12px;">
            <div style="width:64px;height:64px;border-radius:16px;background:linear-gradient(135deg, rgba(255,122,24,0.2), rgba(59,130,246,0.2));border:1px solid rgba(255,255,255,0.1);display:flex;align-items:center;justify-content:center;color:var(--text-primary);">
              <svg viewBox="0 0 24 24" width="28" height="28"><path fill="currentColor" d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/></svg>
            </div>
            <div style="font-size:16px;font-weight:700;color:var(--text-primary);">No song playing right now</div>
            <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.45;">Select any track from Home, Search, or Your Library to start listening.</div>
          </div>
        `;
        return;
      }

      // Preview next track
      let nextTrack = null;
      let nextVia = 'Playlist / Library';
      if (state.data.priorityQueue?.length > 0) {
        nextTrack = songById(state.data.priorityQueue[0].songId);
        nextVia = `Next Playing (P${state.data.priorityQueue[0].priority})`;
      }

      body.innerHTML = `
        <div class="np-big-art">${coverSvg(curr.coverColor, curr.title, '100%', curr.artworkUrl)}</div>
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;">
          <div style="min-width:0;">
            <div style="font-size:20px;font-weight:800;line-height:1.2;">${esc(curr.title)}</div>
            <div style="font-size:14px;color:var(--text-secondary);margin-top:4px;">${esc(curr.artist)}</div>
          </div>
          <button class="icon-ghost-btn like-btn ${curr.liked ? 'liked' : ''}" data-action="toggle-like" data-song-id="${curr.id}">
            ${curr.liked ? CHECK_FILLED_SVG : PLUS_CIRCLE_SVG}
          </button>
        </div>

        <div class="mobile-np-controls">
          <div class="mobile-np-progress-row">
            <div class="mobile-np-bar"><div class="mobile-np-bar-fill" id="mobile-np-progress-fill" style="width:${curr.durationSec ? Math.min(100, ((pb.elapsedSec || 0) / curr.durationSec) * 100) : 0}%"></div></div>
            <div class="mobile-np-times">
              <span id="mobile-np-time-cur">${formatTime(pb.elapsedSec || 0)}</span>
              <span id="mobile-np-time-total">${formatTime(curr.durationSec)}</span>
            </div>
          </div>
          <div class="mobile-np-transport">
            <button type="button" class="transport-btn ${pb.shuffle ? 'active' : ''}" data-mobile-transport="shuffle" aria-label="Shuffle">
              <svg viewBox="0 0 16 16" width="18" height="18"><path fill="currentColor" d="M13.151.922a.75.75 0 1 0-1.06 1.06L13.109 3H11.16a3.75 3.75 0 0 0-2.873 1.34l-6.173 7.356A2.25 2.25 0 0 1 .39 12.5H0V14h.391a3.75 3.75 0 0 0 2.873-1.34l6.173-7.356a2.25 2.25 0 0 1 1.724-.804h1.947l-1.017 1.018a.75.75 0 0 0 1.06 1.06L15.98 3.75 13.15.922zM.391 3.5H0V2h.391c1.109 0 2.16.49 2.873 1.34L4.89 5.277l-.979 1.167-1.796-2.14A2.25 2.25 0 0 0 .39 3.5z"/><path fill="currentColor" d="m7.5 10.723.98-1.167.957 1.14a2.25 2.25 0 0 0 1.724.804h1.947l-1.017-1.018a.75.75 0 1 1 1.06-1.06l2.829 2.828-2.829 2.828a.75.75 0 1 1-1.06-1.06L13.109 13H11.16a3.75 3.75 0 0 1-2.873-1.34l-.787-.938z"/></svg>
            </button>
            <button type="button" class="transport-btn" data-mobile-transport="prev" aria-label="Previous">
              <svg viewBox="0 0 16 16" width="22" height="22"><path fill="currentColor" d="M3.3 1a.7.7 0 0 1 .7.7v5.15l9.95-5.744a.7.7 0 0 1 1.05.606v12.575a.7.7 0 0 1-1.05.607L4 9.149V14.3a.7.7 0 0 1-.7.7H1.7a.7.7 0 0 1-.7-.7V1.7a.7.7 0 0 1 .7-.7h1.6z"/></svg>
            </button>
            <button type="button" class="mobile-np-play-btn" data-mobile-transport="toggle" aria-label="Play or Pause">
              <svg viewBox="0 0 16 16" width="22" height="22">${pb.isPlaying
                ? '<path fill="currentColor" d="M2.7 1a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7H2.7zm8 0a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7h-2.6z"/>'
                : '<path fill="currentColor" d="M3 1.713a.7.7 0 0 1 1.05-.607l10.89 6.288a.7.7 0 0 1 0 1.212L4.05 14.894A.7.7 0 0 1 3 14.288V1.713z"/>'}</svg>
            </button>
            <button type="button" class="transport-btn" data-mobile-transport="next" aria-label="Next">
              <svg viewBox="0 0 16 16" width="22" height="22"><path fill="currentColor" d="M12.7 1a.7.7 0 0 0-.7.7v5.15L2.05 1.107A.7.7 0 0 0 1 1.712v12.575a.7.7 0 0 0 1.05.607L12 9.149V14.3a.7.7 0 0 0 .7.7h1.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7h-1.6z"/></svg>
            </button>
            <button type="button" class="transport-btn ${pb.repeatMode === 'all' || pb.repeatMode === 'one' ? 'active' : ''}" data-mobile-transport="repeat" aria-label="Repeat">
              <svg viewBox="0 0 16 16" width="18" height="18"><path fill="currentColor" d="M0 4.75A3.75 3.75 0 0 1 3.75 1h8.5A3.75 3.75 0 0 1 16 4.75v5a3.75 3.75 0 0 1-3.75 3.75H9.81l1.018 1.018a.75.75 0 1 1-1.06 1.06L6.939 12.75l2.829-2.828a.75.75 0 1 1 1.06 1.06L9.811 12h2.439a2.25 2.25 0 0 0 2.25-2.25v-5a2.25 2.25 0 0 0-2.25-2.25h-8.5A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75v-5z"/></svg>
            </button>
          </div>
        </div>

        <div class="np-lyrics-card ${state.lyricsExpanded ? 'expanded' : ''}" id="np-lyrics-card" style="background: linear-gradient(160deg, ${esc(curr.coverColor || '#6e2a3e')}77 0%, rgba(18, 20, 29, 0.96) 100%);">
          <div class="np-lyrics-header">
            <span class="np-lyrics-title">Lyrics preview</span>
            <button type="button" class="np-lyrics-toggle" id="btn-toggle-lyrics">${state.lyricsExpanded ? 'Show less' : 'Show lyrics'}</button>
          </div>
          <div class="np-lyrics-body" id="np-lyrics-body">
            <div class="np-lyrics-status">Loading lyrics...</div>
          </div>
        </div>

        <div class="np-card-box">
          <div class="np-card-box-title">
            <span>Next in queue</span>
            <button class="clear-link" id="btn-np-open-queue">Open queue</button>
          </div>
          ${nextTrack ? `
            <div class="queue-item" style="padding:4px 0;">
              <div class="queue-item-art">${coverSvg(nextTrack.coverColor, nextTrack.title, '100%', nextTrack.artworkUrl)}</div>
              <div class="queue-item-info">
                <div class="queue-item-title">${esc(nextTrack.title)}</div>
                <div class="queue-item-sub">${esc(nextVia)}</div>
              </div>
            </div>
          ` : `<div style="font-size:12.5px;color:var(--text-secondary);">Queue empty — next track follows ${pb.repeatMode === 'all' ? 'Circular LL Repeat-All' : 'current playlist'}.</div>`}
        </div>
      `;
      loadLyricsForSong(curr);
      return;
    }

    if (state.rightTab === 'queue') {
      const prio = state.data.priorityQueue || [];
      const reg = state.data.regularQueue || [];

      body.innerHTML = `
        <div class="queue-section-title"><span>Now playing</span></div>
        ${curr ? `
          <div class="queue-item" style="background:rgba(30,215,96,0.1);">
            <div class="queue-item-art">${coverSvg(curr.coverColor, curr.title, '100%', curr.artworkUrl)}</div>
            <div class="queue-item-info">
              <div class="queue-item-title" style="color:var(--spotify-green);">${esc(curr.title)}</div>
              <div class="queue-item-sub">${esc(curr.artist)}</div>
            </div>
          </div>
        ` : `<div style="font-size:12.5px;color:var(--text-secondary);">Nothing playing</div>`}

        <div class="queue-section-title">
          <span>Next Playing</span>
          ${prio.length > 0 ? `<button class="clear-link" id="btn-clear-prio">Clear</button>` : ''}
        </div>
        ${prio.length === 0
          ? `<div style="font-size:12px;color:var(--text-subdued);padding:4px 0;">Click &#9733; on any track to set it as Next Playing.</div>`
          : prio.map(item => {
              const s = songById(item.songId);
              if (!s) return '';
              return `
                <div class="queue-item">
                  <div class="queue-item-art">${coverSvg(s.coverColor, s.title, '100%', s.artworkUrl)}</div>
                  <div class="queue-item-info">
                    <div class="queue-item-title">${esc(s.title)}</div>
                    <div class="queue-item-sub">${esc(s.artist)}</div>
                  </div>
                  <span class="prio-tag">P${item.priority}</span>
                  <button class="row-icon-btn danger" data-action="remove-prio" data-heap-idx="${item.heapIndex}" title="Remove from Next Playing">&times;</button>
                </div>
              `;
            }).join('')
        }
      `;
      loadLyricsForSong(curr);
      return;
    }

    // History Stack Tab
    const hist = state.data.historyStack || [];
    body.innerHTML = `
      <div class="queue-section-title"><span>Playback History (LIFO Stack &bull; ${hist.length})</span></div>
      <div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">Pressing Previous pops the top track off this Stack.</div>
      ${hist.length === 0
        ? `<div style="font-size:12.5px;color:var(--text-subdued);padding:10px 0;">No tracks in history yet. Skip or switch tracks to populate the Stack.</div>`
        : hist.map((songId, idx) => {
            const s = songById(songId);
            if (!s) return '';
            return `
              <div class="queue-item" style="cursor:pointer;" data-action="play-track" data-song-id="${s.id}" data-pl-id="-1">
                <div class="queue-item-art">${coverSvg(s.coverColor, s.title, '100%', s.artworkUrl)}</div>
                <div class="queue-item-info">
                  <div class="queue-item-title">${esc(s.title)}</div>
                  <div class="queue-item-sub">${esc(s.artist)}</div>
                </div>
                ${idx === 0 ? `<span class="dsa-tag">TOP</span>` : ''}
              </div>
            `;
          }).join('')
      }
    `;
  }

  function renderPlayerBar() {
    const pb = state.data.playback || {};
    const curr = pb.currentSong;

    const thumb = document.getElementById('np-thumb');
    const title = document.getElementById('np-title');
    const artist = document.getElementById('np-artist');
    const modePill = document.getElementById('np-mode-pill');
    const likeBtn = document.getElementById('btn-np-like');

    if (curr) {
      thumb.innerHTML = coverSvg(curr.coverColor, curr.title, '100%', curr.artworkUrl);
      title.textContent = curr.title;
      artist.textContent = curr.artist;
      modePill.textContent = curr.hasAudio ? 'AUDIO' : 'SIM';
      modePill.className = `mode-pill ${curr.hasAudio ? 'audio' : 'sim'}`;
      likeBtn.classList.toggle('liked', curr.liked);
      likeBtn.innerHTML = curr.liked ? CHECK_FILLED_SVG : PLUS_CIRCLE_SVG;
      likeBtn.dataset.songId = curr.id;
      document.getElementById('time-total').textContent = formatTime(curr.durationSec);
    } else {
      thumb.innerHTML = '';
      title.textContent = 'No Track Selected';
      artist.textContent = 'Select a song to start listening';
      modePill.classList.add('hidden');
      likeBtn.classList.remove('liked');
    }

    document.getElementById('play-pause-icon').innerHTML = pb.isPlaying
      ? `<path fill="currentColor" d="M2.7 1a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7H2.7zm8 0a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7h-2.6z"/>`
      : `<path fill="currentColor" d="M3 1.713a.7.7 0 0 1 1.05-.607l10.89 6.288a.7.7 0 0 1 0 1.212L4.05 14.894A.7.7 0 0 1 3 14.288V1.713z"/>`;

    document.getElementById('btn-shuffle').classList.toggle('active', !!pb.shuffle);

    const repBtn = document.getElementById('btn-repeat');
    const repBadge = document.getElementById('repeat-one-badge');
    repBtn.classList.toggle('active', pb.repeatMode === 'all' || pb.repeatMode === 'one');
    repBadge.classList.toggle('hidden', pb.repeatMode !== 'one');
    repBtn.title = pb.repeatMode === 'all'
      ? 'Repeat All (Circular Linked List Active)'
      : pb.repeatMode === 'one'
        ? 'Repeat One Active'
        : 'Enable Repeat (Circular Linked List)';
  }

  // ==================== ONLINE CATALOG (YOUTUBE MUSIC + AUDIUS, FULL STREAM) ====================
  const ONLINE_PALETTE = ['#1db954', '#5038a0', '#e8115b', '#1e3264', '#006450', '#d84000', '#0d73ec', '#8d67ab'];

  function parseDurationText(text) {
    if (!text) return 0;
    const parts = String(text).trim().split(':').map(n => Number(n));
    if (parts.some(n => !Number.isFinite(n) || n < 0)) return 0;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
  }

  function parseYtMusicTracks(json, maxCount = 10) {
    const sections = json?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
    const results = [];
    const seen = new Set();

    for (const sec of sections) {
      const shelf = sec && sec.musicShelfRenderer;
      if (!shelf || !Array.isArray(shelf.contents)) continue;

      for (const entry of shelf.contents) {
        if (results.length >= maxCount) return results;
        const item = entry && entry.musicResponsiveListItemRenderer;
        const videoId = item?.playlistItemData?.videoId;
        if (!videoId || seen.has(videoId)) continue;
        seen.add(videoId);

        const titleRuns = item?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
        const title = titleRuns.map(r => r.text || '').join('').trim() || 'Unknown Track';

        const metaRuns = item?.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
        const metaRaw = metaRuns.map(r => r.text || '').join('');
        const segments = metaRaw.split(' • ').map(s => s.trim()).filter(Boolean);
        if (segments.length > 0 && segments[0].toLowerCase() === 'song') {
          segments.shift();
        }

        let durationSec = 180;
        if (segments.length > 0 && /^\d+:\d{2}(:\d{2})?$/.test(segments[segments.length - 1])) {
          const parsed = parseDurationText(segments.pop());
          if (parsed > 0) durationSec = parsed;
        }

        const artist = segments[0] || 'Unknown Artist';
        const album = segments[1] || 'Single';

        const thumbs = item?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
        const bestThumb = thumbs.length > 0 ? (thumbs[thumbs.length - 1].url || '') : '';
        const artworkUrl = bestThumb.replace(/=w\d+-h\d+/, '=w300-h300');

        results.push({
          uid: `ytmusic_${videoId}`,
          source: 'ytmusic',
          sourceLabel: 'FULL STREAM',
          title,
          artist,
          album,
          genre: 'Online',
          durationSec,
          streamUrl: `yt:${videoId}`,
          artworkUrl,
          coverColor: ONLINE_PALETTE[results.length % ONLINE_PALETTE.length]
        });
      }
    }
    return results;
  }

  function mapAudiusTrack(item, idx) {
    const art = item.artwork ? (item.artwork['150x150'] || item.artwork['480x480'] || '') : '';
    return {
      uid: `audius_${item.id}`,
      source: 'audius',
      sourceLabel: 'FULL STREAM',
      title: item.title || 'Unknown Track',
      artist: (item.user && item.user.name) ? item.user.name : 'Audius Artist',
      album: 'Audius Streaming',
      genre: item.genre || 'Electronic',
      durationSec: item.duration ? Math.round(item.duration) : 180,
      streamUrl: `https://api.audius.co/v1/tracks/${encodeURIComponent(item.id)}/stream?app_name=SoundSpace`,
      artworkUrl: art,
      coverColor: ONLINE_PALETTE[(idx + 3) % ONLINE_PALETTE.length]
    };
  }

  function getOnlineTrackByUid(uid) {
    const pools = [
      ...(state.onlineFeed.trending || []),
      ...(state.onlineFeed.recommended || []),
      ...(state.onlineSearch.results || [])
    ];
    return pools.find(t => t.uid === uid) || null;
  }

  async function loadOnlineFeed() {
    if (state.onlineFeed.loading || state.onlineFeed.loaded) return;
    state.onlineFeed.loading = true;
    try {
      const [audiusRes, ytRes] = await Promise.allSettled([
        fetch('https://api.audius.co/v1/tracks/trending?app_name=SoundSpace&limit=6').then(r => r.json()),
        fetch('/api/online/ytmusic?q=top+hits+weeknd+coldplay').then(r => r.json())
      ]);

      if (audiusRes.status === 'fulfilled' && Array.isArray(audiusRes.value?.data)) {
        state.onlineFeed.trending = audiusRes.value.data.map(mapAudiusTrack);
      }
      if (ytRes.status === 'fulfilled' && ytRes.value) {
        state.onlineFeed.recommended = parseYtMusicTracks(ytRes.value, 6);
      }
      state.onlineFeed.loaded = true;
    } catch (err) {
      console.warn('Online feed fetch skipped:', err);
    } finally {
      state.onlineFeed.loading = false;
      if (state.view === 'home') renderMainStage();
    }
  }

  async function searchOnlineCatalog(query) {
    const q = query.trim();
    if (!q) {
      state.onlineSearch.results = [];
      state.onlineSearch.loading = false;
      return;
    }
    state.onlineSearch.query = q;
    state.onlineSearch.loading = true;
    if (state.view === 'search') renderMainStage();

    try {
      const [ytRes, audiusRes] = await Promise.allSettled([
        fetch(`/api/online/ytmusic?q=${encodeURIComponent(q)}`).then(r => r.json()),
        fetch(`https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&app_name=SoundSpace&limit=6`).then(r => r.json())
      ]);

      // Ignore stale response if user kept typing
      if (state.searchQuery.trim() !== q) return;

      const combined = [];
      if (ytRes.status === 'fulfilled' && ytRes.value) {
        parseYtMusicTracks(ytRes.value, 10).forEach(t => combined.push(t));
      }
      if (audiusRes.status === 'fulfilled' && Array.isArray(audiusRes.value?.data)) {
        audiusRes.value.data.forEach((r, i) => combined.push(mapAudiusTrack(r, i)));
      }
      state.onlineSearch.results = combined;
    } catch (err) {
      console.warn('Online catalog search error:', err);
    } finally {
      if (state.searchQuery.trim() === q) {
        state.onlineSearch.loading = false;
        if (state.view === 'search') renderMainStage();
      }
    }
  }

  async function importOnlineTrackObj(track, actionMode = 'save', priorityLevel = 5) {
    if (!track) return;

    const addRes = await apiPost('/api/songs', {
      title: track.title,
      artist: track.artist,
      album: track.album,
      genre: track.genre,
      durationSec: track.durationSec,
      coverColor: track.coverColor,
      streamUrl: track.streamUrl,
      artworkUrl: track.artworkUrl
    });

    const songId = addRes.song?.id;
    let latestState = addRes.state;

    if (songId && actionMode === 'play') {
      const playRes = await apiPost('/api/playback/play', { songId, playlistId: -1 });
      latestState = playRes.state;
      showToast(`Playing "${track.title}"`, true);
    } else if (songId && actionMode === 'queue') {
      const qRes = await apiPost('/api/queue/regular', { songId });
      latestState = qRes.state;
      showToast(`Added "${track.title}" to FIFO Queue`, true);
    } else if (songId && actionMode === 'priority') {
      const pRes = await apiPost('/api/queue/priority', { songId, priority: priorityLevel });
      latestState = pRes.state;
      showToast(`Added "${track.title}" to Priority Max-Heap (P${priorityLevel})`, true);
    } else {
      showToast(addRes.alreadyExists ? `"${track.title}" is already in your Library` : `Saved "${track.title}" to Library & BST`, true);
    }

    if (latestState) applyState(latestState);
  }

  async function importOnlineTrack(uid, actionMode = 'save', priorityLevel = 5) {
    const track = getOnlineTrackByUid(uid);
    if (!track) return;
    if (actionMode === 'play' && state.view === 'search') {
      addRecentSearch(recentEntryFromOnlineTrack(track));
    }
    await importOnlineTrackObj(track, actionMode, priorityLevel);
  }

  function buildOnlineFeedShelvesHtml() {
    const { trending, recommended, loading } = state.onlineFeed;
    if (loading && trending.length === 0 && recommended.length === 0) {
      return `
        <div class="section-header">
          <h2 class="section-title">Trending &amp; Recommended Online</h2>
          <span class="section-link">Fetching live catalog...</span>
        </div>
      `;
    }
    if (trending.length === 0 && recommended.length === 0) return '';

    const renderShelf = (title, badgeText, items) => {
      if (!items || items.length === 0) return '';
      return `
        <div class="section-header">
          <h2 class="section-title">${esc(title)} <span class="source-badge ${items[0].source}">${esc(badgeText)}</span></h2>
          <button class="section-link" data-nav="search">Search any song</button>
        </div>
        <div class="card-shelf">
          ${items.slice(0, 6).map(t => `
            <div class="media-card" data-action="online-play" data-uid="${esc(t.uid)}">
              <div class="media-card-art-wrap">
                ${coverSvg(t.coverColor, t.title, '100%', t.artworkUrl)}
                <button class="card-play-fab" data-action="online-play" data-uid="${esc(t.uid)}" title="Play ${esc(t.title)}">${PLAY_SVG}</button>
              </div>
              <div class="media-card-title">${esc(t.title)}</div>
              <div class="media-card-sub" style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.artist)}</span>
                <button class="row-icon-btn" data-action="online-save" data-uid="${esc(t.uid)}" title="Save to C++ Library &amp; BST">+</button>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    };

    return renderShelf('Recommended For You', 'Full Stream', recommended) +
           renderShelf('Trending Full-Length', 'Audius', trending);
  }

  function buildOnlineSearchSectionHtml() {
    const { results, loading, filter } = state.onlineSearch;
    const filtered = filter === 'all' ? results : results.filter(r => r.source === filter);

    return `
      <div class="online-section-head">
        <div>
          <h2 class="section-title" style="margin-bottom:2px;">Live Online Catalog</h2>
          <p style="font-size:12.5px;color:var(--text-secondary);">Play any track immediately or save it into your C++ Library, BST, Playlists &amp; Queues.</p>
        </div>
        <div style="display:flex;gap:6px;">
          <button class="chip ${filter === 'all' ? 'active' : ''}" data-online-filter="all">All (${results.length})</button>
          <button class="chip ${filter === 'ytmusic' ? 'active' : ''}" data-online-filter="ytmusic">YouTube Music</button>
          <button class="chip ${filter === 'audius' ? 'active' : ''}" data-online-filter="audius">Audius</button>
        </div>
      </div>

      ${loading ? `<div style="padding:24px;text-align:center;color:var(--text-secondary);">Searching online catalog...</div>` : (
        filtered.length === 0 ? `<div style="padding:24px;color:var(--text-secondary);">No online results for "${esc(state.searchQuery)}".</div>` : `
          <div class="track-table-head">
            <div style="text-align:center">#</div>
            <div>Title</div>
            <div class="col-album">Album</div>
            <div class="col-genre">Source</div>
            <div style="text-align:right">Actions</div>
            <div style="text-align:right">&#9201;</div>
          </div>
          <div class="track-table-body">
            ${filtered.map((t, idx) => `
              <div class="track-row" data-uid="${esc(t.uid)}">
                <div class="col-idx">
                  <span class="idx-num">${idx + 1}</span>
                  <button class="idx-play-btn" data-action="online-play" data-uid="${esc(t.uid)}" title="Play">${PLAY_SVG}</button>
                </div>
                <div class="col-title">
                  <div class="track-art-sm">${coverSvg(t.coverColor, t.title, '100%', t.artworkUrl)}</div>
                  <div class="track-text">
                    <div class="track-name">${esc(t.title)}</div>
                    <div class="track-artist">${esc(t.artist)}</div>
                  </div>
                </div>
                <div class="col-album">${esc(t.album)}</div>
                <div class="col-genre"><span class="source-badge ${t.source}">${t.source === 'audius' ? 'AUDIUS' : 'FULL'}</span></div>
                <div class="col-actions">
                  <button class="row-icon-btn" data-action="online-save" data-uid="${esc(t.uid)}" title="Save to C++ Library &amp; BST">+</button>
                  <button class="row-icon-btn" data-action="online-queue" data-uid="${esc(t.uid)}" title="Import &amp; Add to FIFO Queue">+Q</button>
                  <button class="row-icon-btn priority-btn" data-action="online-priority" data-uid="${esc(t.uid)}" title="Import &amp; Push to Priority Heap">&#9733;</button>
                </div>
                <div class="col-dur">${formatTime(t.durationSec)}</div>
              </div>
            `).join('')}
          </div>
        `
      )}
    `;
  }

  // ==================== ACTIONS ====================
  async function runSort(silent = false) {
    try {
      const res = await api(`/api/library/sort?field=${encodeURIComponent(state.sortField)}&algo=${encodeURIComponent(state.sortAlgo)}&order=${encodeURIComponent(state.sortOrder)}`);
      state.sortedSongs = res.songs;
      state.lastSortStats = res;
      renderMainStage();
      if (!silent) {
        showToast(`Sorted by ${res.field} via ${res.algorithm} (${res.elapsedUs} µs)`, true);
      }
    } catch (err) {
      if (!silent) showToast('Sort failed: ' + err.message);
    }
  }

  async function runSearch() {
    const q = state.searchQuery.trim();
    if (!q) {
      state.searchResults = null;
      state.lastSearchStats = null;
      state.onlineSearch.results = [];
      state.onlineSearch.loading = false;
      state.onlineSearch.filter = 'all';
      if (state.view === 'search') renderMainStage();
      return;
    }
    try {
      const field = state.searchMode === 'bst' ? 'title' : state.searchField;
      state.onlineSearch.filter = 'all';
      const res = await api(`/api/library/search?q=${encodeURIComponent(q)}&field=${encodeURIComponent(field)}&mode=${encodeURIComponent(state.searchMode)}`);
      state.searchResults = res.songs;
      state.lastSearchStats = res;
      if (state.view !== 'search') {
        navigateTo('search');
      } else {
        renderMainStage();
      }
      searchOnlineCatalog(q);
    } catch (err) {
      console.error(err);
    }
  }

  function closeContextPopover() {
    document.getElementById('context-popover').classList.add('hidden');
  }

  function openContextPopover(anchorBtn, html) {
    const pop = document.getElementById('context-popover');
    pop.innerHTML = html;
    pop.classList.remove('hidden');
    const rect = anchorBtn.getBoundingClientRect();
    const popW = pop.offsetWidth || 220;
    const popH = pop.offsetHeight || 200;
    let left = rect.right - popW;
    let top = rect.bottom + 6;
    if (left < 12) left = 12;
    if (top + popH > window.innerHeight - 90) top = rect.top - popH - 6;
    pop.style.left = `${left}px`;
    pop.style.top = `${Math.max(12, top)}px`;
  }

  // ==================== GLOBAL EVENT DELEGATION ====================
  document.addEventListener('click', async (e) => {
    const target = e.target;

    // Close dropdowns / popovers when clicking outside
    if (!target.closest('.profile-wrap')) {
      document.getElementById('profile-dropdown').classList.add('hidden');
    }
    if (!target.closest('#global-search-container')) {
      closeSearchDropdown();
    }
    if (!target.closest('#context-popover') && !target.closest('[data-action="open-song-menu"]') && !target.closest('[data-action="open-priority-menu"]')) {
      closeContextPopover();
    }

    // Recent search remove & clear controls (before row activate)
    const recentRemoveBtn = target.closest('[data-recent-remove]');
    if (recentRemoveBtn) {
      e.stopPropagation();
      removeRecentSearch(recentRemoveBtn.dataset.recentRemove);
      return;
    }
    if (target.id === 'btn-clear-recent') {
      e.stopPropagation();
      clearRecentSearches();
      return;
    }

    // Recent search row / shelf card activation
    const recentActivateEl = target.closest('[data-recent-activate]');
    if (recentActivateEl) {
      e.stopPropagation();
      await activateRecentSearch(recentActivateEl.dataset.recentActivate);
      return;
    }

    // Search category tabs
    const searchTabBtn = target.closest('[data-search-tab]');
    if (searchTabBtn) {
      state.searchTab = searchTabBtn.dataset.searchTab;
      renderMainStage();
      return;
    }

    // Artist & Album card navigation inside Search view
    const artistCard = target.closest('[data-search-artist]');
    if (artistCard) {
      const name = artistCard.dataset.searchArtist;
      addRecentSearch({
        id: `artist_${name.toLowerCase()}`,
        type: 'artist',
        title: name,
        subtitle: 'Artist',
        artworkUrl: artistCard.dataset.artUrl || '',
        coverColor: artistCard.dataset.coverColor || '#3b82f6',
        query: name
      });
      state.searchQuery = name;
      state.searchTab = 'all';
      document.getElementById('global-search-input').value = name;
      updateSearchPillState();
      runSearch();
      return;
    }
    const albumCard = target.closest('[data-search-album]');
    if (albumCard) {
      const name = albumCard.dataset.searchAlbum;
      const artist = albumCard.dataset.albumArtist || '';
      addRecentSearch({
        id: `album_${name.toLowerCase()}_${artist.toLowerCase()}`,
        type: 'album',
        title: name,
        subtitle: artist ? `Album • ${artist}` : 'Album',
        artworkUrl: albumCard.dataset.artUrl || '',
        coverColor: albumCard.dataset.coverColor || '#ff7a18',
        query: name
      });
      state.searchQuery = name;
      state.searchTab = 'all';
      document.getElementById('global-search-input').value = name;
      updateSearchPillState();
      runSearch();
      return;
    }

    // Collapsible DSA engine controls & contextual empty-state actions
    if (target.closest('#btn-toggle-dsa-drawer')) {
      state.dsaDrawerOpen = !state.dsaDrawerOpen;
      renderMainStage();
      return;
    }
    if (target.id === 'btn-switch-linear') {
      state.searchMode = 'linear';
      state.searchField = 'all';
      runSearch();
      return;
    }
    if (target.id === 'btn-view-online-tab') {
      state.searchTab = 'all';
      renderMainStage();
      return;
    }

    // Modal close buttons
    const closeBtn = target.closest('.modal-close');
    if (closeBtn) {
      document.getElementById(closeBtn.dataset.close).classList.add('hidden');
      return;
    }

    // Direct action buttons (stop propagation so card click doesn't also navigate)
    const actionBtn = target.closest('[data-action]');
    if (actionBtn) {
      e.stopPropagation();
      const act = actionBtn.dataset.action;
      const songId = Number(actionBtn.dataset.songId);
      const plId = Number(actionBtn.dataset.plId);
      const idx = Number(actionBtn.dataset.idx);

      try {
        if (act === 'search-play-local' && songId) {
          const song = songById(songId);
          if (song) addRecentSearch(recentEntryFromLocalSong(song));
          const isSame = state.data.playback?.currentSongId === songId;
          if (isSame) {
            const res = await apiPost('/api/playback/toggle', {});
            applyState(res.state);
          } else {
            const res = await apiPost('/api/playback/play', { songId, playlistId: -1 });
            applyState(res.state);
          }
          return;
        }
        if (act === 'search-play-online' && actionBtn.dataset.uid) {
          await importOnlineTrack(actionBtn.dataset.uid, 'play');
          return;
        }
        if (act === 'online-play' && actionBtn.dataset.uid) {
          await importOnlineTrack(actionBtn.dataset.uid, 'play');
          return;
        }
        if (act === 'online-save' && actionBtn.dataset.uid) {
          await importOnlineTrack(actionBtn.dataset.uid, 'save');
          return;
        }
        if (act === 'online-queue' && actionBtn.dataset.uid) {
          await importOnlineTrack(actionBtn.dataset.uid, 'queue');
          return;
        }
        if (act === 'online-priority' && actionBtn.dataset.uid) {
          await importOnlineTrack(actionBtn.dataset.uid, 'priority', 5);
          return;
        }
        if (act === 'play-track' && songId) {
          if (state.view === 'search') {
            const song = songById(songId);
            if (song) addRecentSearch(recentEntryFromLocalSong(song));
          }
          const isSame = state.data.playback?.currentSongId === songId;
          if (isSame && !actionBtn.classList.contains('media-card')) {
            const res = await apiPost('/api/playback/toggle', {});
            applyState(res.state);
          } else {
            const res = await apiPost('/api/playback/play', { songId, playlistId: Number.isNaN(plId) ? -1 : plId });
            applyState(res.state);
          }
          return;
        }
        if (act === 'play-playlist' && plId) {
          const res = await apiPost('/api/playback/play', { playlistId: plId, startIndex: 0 });
          applyState(res.state);
          return;
        }
        if (act === 'toggle-like' && songId) {
          const res = await apiPost(`/api/songs/${songId}/like`, {});
          applyState(res.state);
          return;
        }
        if (act === 'enqueue-reg' && songId) {
          const res = await apiPost('/api/queue/regular', { songId });
          applyState(res.state);
          showToast('Added to Queue (FIFO)', true);
          return;
        }
        if (act === 'open-priority-menu' && songId) {
          openContextPopover(actionBtn, `
            <div class="popover-label">Push to Priority Max-Heap</div>
            ${[5, 4, 3, 2, 1].map(p => `
              <button class="popover-item" data-action="enqueue-prio" data-song-id="${songId}" data-prio="${p}">
                <span>Priority Level ${p} ${p === 5 ? '(Highest)' : p === 1 ? '(Lowest)' : ''}</span>
                <span class="prio-tag">P${p}</span>
              </button>
            `).join('')}
          `);
          return;
        }
        if (act === 'enqueue-prio' && songId) {
          const prio = Number(actionBtn.dataset.prio) || 5;
          closeContextPopover();
          const res = await apiPost('/api/queue/priority', { songId, priority: prio });
          applyState(res.state);
          showToast(`Added to Priority Max-Heap (P${prio})`, true);
          return;
        }
        if (act === 'open-song-menu' && songId) {
          const playlists = state.data.playlists || [];
          const allowRemove = actionBtn.dataset.allowRemove === '1';
          const allowDelete = actionBtn.dataset.allowDelete === '1';
          openContextPopover(actionBtn, `
            <div class="popover-label">Add to Playlist (DLL)</div>
            ${playlists.map(pl => `
              <button class="popover-item" data-action="add-song-pl" data-song-id="${songId}" data-pl-id="${pl.id}">
                <span>${esc(pl.name)}</span>
                <span style="color:var(--text-secondary);font-size:11px;">+</span>
              </button>
            `).join('')}
            <div class="dropdown-sep"></div>
            <button class="popover-item" data-action="enqueue-reg" data-song-id="${songId}">Add to FIFO Queue</button>
            ${allowRemove ? `<button class="popover-item" style="color:#ff7b7b;" data-action="pl-remove-song" data-pl-id="${plId}" data-idx="${idx}">Remove from Playlist</button>` : ''}
            ${allowDelete ? `<button class="popover-item" style="color:#ff7b7b;" data-action="delete-song" data-song-id="${songId}">Delete from Library</button>` : ''}
          `);
          return;
        }
        if (act === 'add-song-pl' && songId && plId) {
          closeContextPopover();
          const res = await apiPost(`/api/playlists/${plId}/songs`, { songId });
          applyState(res.state);
          showToast('Added track to Playlist (Doubly LL)', true);
          return;
        }
        if (act === 'pl-remove-song' && plId) {
          closeContextPopover();
          const res = await api(`/api/playlists/${plId}/songs/${idx}`, { method: 'DELETE' });
          applyState(res.state);
          showToast('Removed track (Undo available)');
          return;
        }
        if (act === 'pl-move-up' && plId && idx > 0) {
          const res = await apiPost(`/api/playlists/${plId}/reorder`, { fromIndex: idx, toIndex: idx - 1 });
          applyState(res.state);
          return;
        }
        if (act === 'pl-move-down' && plId) {
          const res = await apiPost(`/api/playlists/${plId}/reorder`, { fromIndex: idx, toIndex: idx + 1 });
          applyState(res.state);
          return;
        }
        if (act === 'delete-song' && songId) {
          closeContextPopover();
          const res = await api(`/api/songs/${songId}`, { method: 'DELETE' });
          applyState(res.state);
          showToast('Deleted song from library & BST');
          return;
        }
        if (act === 'remove-prio') {
          const heapIdx = Number(actionBtn.dataset.heapIdx);
          const res = await api(`/api/queue/priority/${heapIdx}`, { method: 'DELETE' });
          applyState(res.state);
          showToast('Removed from Priority Heap (Undo available)');
          return;
        }
        if (act === 'q-up' && idx > 0) {
          const res = await apiPost('/api/queue/regular/reorder', { fromIndex: idx, toIndex: idx - 1 });
          applyState(res.state);
          return;
        }
        if (act === 'q-down') {
          const res = await apiPost('/api/queue/regular/reorder', { fromIndex: idx, toIndex: idx + 1 });
          applyState(res.state);
          return;
        }
        if (act === 'copy-support-email') {
          const email = actionBtn.dataset.email || 'support@soundspace-dsa.app';
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(email);
          }
          showToast(`Copied ${email} to clipboard`, true);
          return;
        }
        if (act === 'q-remove') {
          const res = await api(`/api/queue/regular/${idx}`, { method: 'DELETE' });
          applyState(res.state);
          showToast('Removed from Queue (Undo available)');
          return;
        }
      } catch (err) {
        showToast('Action failed: ' + err.message);
      }
      return;
    }

    // Navigation clicks
    const navEl = target.closest('[data-nav]');
    if (navEl) {
      const dest = navEl.dataset.nav;
      const plId = navEl.dataset.plId ? Number(navEl.dataset.plId) : null;
      navigateTo(dest, plId);
      return;
    }

    // Home filter pills
    const homeChip = target.closest('[data-home-filter]');
    if (homeChip) {
      state.homeFilter = homeChip.dataset.homeFilter;
      renderMainStage();
      return;
    }

    // Online search source filter pills
    const onlineChip = target.closest('[data-online-filter]');
    if (onlineChip) {
      state.onlineSearch.filter = onlineChip.dataset.onlineFilter;
      renderMainStage();
      return;
    }

    // Browse genre cards
    const genreCard = target.closest('[data-browse-genre]');
    if (genreCard) {
      const genre = genreCard.dataset.browseGenre;
      state.searchQuery = genre;
      state.searchField = 'genre';
      state.searchTab = 'all';
      document.getElementById('global-search-input').value = genre;
      updateSearchPillState();
      closeSearchDropdown();
      runSearch();
      return;
    }

    // Dynamic view buttons
    if (target.id === 'btn-open-add-song') {
      document.getElementById('modal-add-song').classList.remove('hidden');
    } else if (target.id === 'btn-home-create-pl') {
      document.getElementById('modal-create-playlist').classList.remove('hidden');
    } else if (target.id === 'btn-run-sort') {
      runSort();
    } else if (target.id === 'btn-add-selected-to-pl') {
      const plId = Number(target.dataset.plId);
      const sel = document.getElementById('select-add-to-pl');
      if (sel && sel.value) {
        const res = await apiPost(`/api/playlists/${plId}/songs`, { songId: Number(sel.value) });
        applyState(res.state);
        showToast('Inserted track into Doubly Linked List', true);
      }
    } else if (target.id === 'btn-pl-undo') {
      triggerUndo();
    } else if (target.id === 'btn-delete-pl') {
      const plId = Number(target.dataset.plId);
      const res = await api(`/api/playlists/${plId}`, { method: 'DELETE' });
      applyState(res.state);
      navigateTo('home');
      showToast('Playlist deleted');
    } else if (target.id === 'btn-np-open-queue') {
      state.rightTab = 'queue';
      renderRightPanel();
    } else if (target.id === 'btn-clear-prio') {
      const res = await apiPost('/api/queue/priority/clear', {});
      applyState(res.state);
      showToast('Cleared Priority Max-Heap');
    } else if (target.id === 'btn-clear-reg') {
      const res = await apiPost('/api/queue/regular/clear', {});
      applyState(res.state);
      showToast('Cleared FIFO Queue');
    } else if (target.id === 'btn-refresh-dsa') {
      loadDsaInspect();
      showToast('Refreshed live C++ DSA snapshot', true);
    } else if (target.id === 'btn-run-benchmarks') {
      runBenchmarks();
    } else if (target.id === 'btn-export-csv' && state.benchData?.csv) {
      const blob = new Blob([state.benchData.csv], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'soundspace_dsa_benchmarks.csv';
      a.click();
      showToast('Downloaded soundspace_dsa_benchmarks.csv', true);
    }
  });

  // Dynamic select changes
  document.addEventListener('change', (e) => {
    const id = e.target.id;
    if (id === 'select-sort-field') {
      state.sortField = e.target.value;
      runSort();
    } else if (id === 'select-sort-algo') {
      state.sortAlgo = e.target.value;
      if (state.sortAlgo === 'bst') state.sortField = 'title';
      runSort();
    } else if (id === 'select-sort-order') {
      state.sortOrder = e.target.value;
      runSort();
    } else if (id === 'select-search-mode') {
      state.searchMode = e.target.value;
      if (state.searchMode !== 'linear' && state.searchField === 'all') {
        state.searchField = 'title';
      }
      if (state.searchQuery.trim()) runSearch();
      else renderMainStage();
    } else if (id === 'select-search-field') {
      state.searchField = e.target.value;
      if (state.searchQuery.trim()) runSearch();
    }
  });

  async function triggerUndo() {
    try {
      const res = await apiPost('/api/undo', {});
      if (res.ok) {
        applyState(res.state);
        showToast(`Undone: ${res.undone}`, true);
      } else {
        showToast('Undo Stack is empty');
      }
    } catch (err) {
      showToast('Undo failed: ' + err.message);
    }
  }

  // ==================== STATIC CHROME BINDINGS ====================
  function bindStaticControls() {
    document.getElementById('btn-brand-home').addEventListener('click', () => navigateTo('home'));
    document.getElementById('btn-home').addEventListener('click', () => navigateTo('home'));
    document.getElementById('btn-library-view').addEventListener('click', () => navigateTo('library'));
    document.getElementById('btn-open-search').addEventListener('click', () => {
      closeSearchDropdown();
      if (state.view === 'search' && state.searchQuery.trim()) {
        const input = document.getElementById('global-search-input');
        input.value = '';
        state.searchQuery = '';
        state.searchTab = 'all';
        updateSearchPillState();
        runSearch();
        return;
      }
      navigateTo('search');
    });

    document.getElementById('btn-nav-back')?.addEventListener('click', () => {
      if (state.navIndex > 0) {
        state.navIndex--;
        const entry = state.navHistory[state.navIndex];
        navigateTo(entry.view, entry.playlistId, false);
      }
    });
    document.getElementById('btn-nav-forward')?.addEventListener('click', () => {
      if (state.navIndex < state.navHistory.length - 1) {
        state.navIndex++;
        const entry = state.navHistory[state.navIndex];
        navigateTo(entry.view, entry.playlistId, false);
      }
    });

    // Global Search input & Recent Searches dropdown
    const searchInput = document.getElementById('global-search-input');
    const clearBtn = document.getElementById('btn-search-clear');
    const searchDropdown = document.getElementById('search-recent-dropdown');
    let searchDebounce = null;

    searchDropdown.addEventListener('mousedown', (e) => {
      e.preventDefault();
    });

    searchInput.addEventListener('focus', () => {
      if (searchInput.value.trim() === '') {
        openSearchDropdown();
      }
    });
    searchInput.addEventListener('input', () => {
      state.searchQuery = searchInput.value;
      updateSearchPillState();
      clearTimeout(searchDebounce);
      if (state.searchQuery.trim() === '') {
        runSearch();
        if (document.activeElement === searchInput) {
          openSearchDropdown();
        }
      } else {
        closeSearchDropdown();
        state.searchTab = 'all';
        searchDebounce = setTimeout(runSearch, 180);
      }
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeSearchDropdown();
        searchInput.blur();
        return;
      }
      if (state.searchDropdownOpen && state.recentSearches.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          state.searchDropdownActiveIdx = (state.searchDropdownActiveIdx + 1) % state.recentSearches.length;
          renderSearchDropdown();
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          state.searchDropdownActiveIdx = state.searchDropdownActiveIdx <= 0
            ? state.recentSearches.length - 1
            : state.searchDropdownActiveIdx - 1;
          renderSearchDropdown();
          return;
        }
        if (e.key === 'Enter' && state.searchDropdownActiveIdx >= 0) {
          e.preventDefault();
          const chosen = state.recentSearches[state.searchDropdownActiveIdx];
          if (chosen) activateRecentSearch(chosen.id);
          return;
        }
      }
      if (e.key === 'Enter') {
        closeSearchDropdown();
        clearTimeout(searchDebounce);
        if (state.searchQuery.trim()) {
          state.searchTab = 'all';
          runSearch();
        }
      }
    });
    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      state.searchQuery = '';
      state.searchTab = 'all';
      updateSearchPillState();
      runSearch();
      searchInput.focus();
      openSearchDropdown();
    });

    // Top bar actions
    document.getElementById('btn-undo-top')?.addEventListener('click', triggerUndo);
    document.getElementById('btn-add-song-top')?.addEventListener('click', () => {
      document.getElementById('modal-add-song').classList.remove('hidden');
    });
    document.getElementById('btn-nav-support')?.addEventListener('click', () => {
      navigateTo('support');
    });
    document.getElementById('btn-create-playlist').addEventListener('click', () => {
      document.getElementById('modal-create-playlist').classList.remove('hidden');
    });

    // Profile menu
    document.getElementById('btn-profile-menu').addEventListener('click', () => {
      document.getElementById('profile-dropdown').classList.toggle('hidden');
    });
    document.getElementById('menu-open-dsa').addEventListener('click', () => {
      document.getElementById('profile-dropdown').classList.add('hidden');
      navigateTo('dsa');
    });
    document.getElementById('menu-open-bench').addEventListener('click', () => {
      document.getElementById('profile-dropdown').classList.add('hidden');
      navigateTo('benchmarks');
    });
    document.getElementById('menu-save-disk').addEventListener('click', async () => {
      document.getElementById('profile-dropdown').classList.add('hidden');
      await apiPost('/api/persistence/save', {});
      showToast('Saved library, playlists & queue to disk', true);
    });
    document.getElementById('menu-reload-disk').addEventListener('click', async () => {
      document.getElementById('profile-dropdown').classList.add('hidden');
      const res = await apiPost('/api/persistence/reload', {});
      applyState(res.state);
      showToast('Reloaded state from data/ files', true);
    });
    document.getElementById('menu-reset-demo').addEventListener('click', async () => {
      document.getElementById('profile-dropdown').classList.add('hidden');
      const res = await apiPost('/api/persistence/reset', {});
      applyState(res.state);
      navigateTo('home');
      showToast('Reset to starter library & playlists', true);
    });

    // Sidebar filter chips
    document.getElementById('sidebar-chips').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      state.sidebarFilter = chip.dataset.filter;
      document.querySelectorAll('#sidebar-chips .chip').forEach(c => c.classList.toggle('active', c === chip));
      renderSidebar();
    });

    // Sidebar expand, inline search, and sort controls
    document.getElementById('btn-expand-sidebar')?.addEventListener('click', () => {
      document.getElementById('left-sidebar')?.classList.toggle('expanded');
    });
    const sbSearchBtn = document.getElementById('btn-sidebar-search');
    const sbSearchInput = document.getElementById('sidebar-search-input');
    sbSearchBtn?.addEventListener('click', () => {
      if (!sbSearchInput) return;
      const hidden = sbSearchInput.classList.toggle('hidden');
      if (!hidden) {
        sbSearchInput.focus();
      } else {
        sbSearchInput.value = '';
        state.sidebarSearch = '';
        renderSidebar();
      }
    });
    sbSearchInput?.addEventListener('input', () => {
      state.sidebarSearch = sbSearchInput.value;
      renderSidebar();
    });
    document.getElementById('btn-sidebar-sort')?.addEventListener('click', () => {
      const next = state.sidebarSort === 'recents' ? 'recommended' : 'recents';
      state.sidebarSort = next;
      if (next === 'recommended') state.recommendedRandomIds = null;
      const lbl = document.getElementById('sidebar-sort-label');
      if (lbl) lbl.textContent = next === 'recommended' ? 'Recommended' : 'Recents';
      renderSidebar();
    });

    // Right panel tabs & toggles
    document.querySelectorAll('.right-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        state.rightTab = tab.dataset.rtab;
        renderRightPanel();
      });
    });
    document.getElementById('btn-close-right').addEventListener('click', () => {
      state.rightOpen = false;
      document.getElementById('right-panel').classList.remove('force-open');
      renderRightPanel();
    });
    document.getElementById('btn-reopen-right')?.addEventListener('click', () => {
      state.rightOpen = true;
      if (window.innerWidth <= 900) {
        document.getElementById('right-panel').classList.add('force-open');
      }
      renderRightPanel();
    });

    // Mobile bottom navigation
    document.querySelectorAll('.mobile-nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetView = btn.dataset.mnav;
        document.getElementById('right-panel').classList.remove('force-open');
        if (targetView === 'library') {
          state.mobileLibraryOpen = true;
          document.querySelector('.workspace')?.classList.add('mobile-library-active');
          updateNavButtons();
          renderSidebar();
          return;
        }
        navigateTo(targetView);
        if (targetView === 'search') {
          setTimeout(() => document.getElementById('global-search-input')?.focus(), 50);
        }
      });
    });

    // Mobile mini-player tap -> open full-screen Now Playing sheet
    const playerLeft = document.querySelector('.player-left');
    if (playerLeft) {
      playerLeft.addEventListener('click', (e) => {
        if (window.innerWidth > 768) return;
        if (e.target.closest('#btn-np-like')) return;
        state.rightOpen = true;
        state.rightTab = 'now-playing';
        document.getElementById('right-panel').classList.add('force-open');
        renderRightPanel();
      });
    }

    // Mobile Now Playing sheet transport buttons & Lyrics expand toggle
    document.getElementById('right-panel-body').addEventListener('click', (e) => {
      const toggleLyricsBtn = e.target.closest('#btn-toggle-lyrics');
      if (toggleLyricsBtn) {
        state.lyricsExpanded = !state.lyricsExpanded;
        const card = document.getElementById('np-lyrics-card');
        if (card) card.classList.toggle('expanded', state.lyricsExpanded);
        toggleLyricsBtn.textContent = state.lyricsExpanded ? 'Show less' : 'Show lyrics';
        return;
      }
      const mBtn = e.target.closest('[data-mobile-transport]');
      if (!mBtn) return;
      const map = {
        shuffle: 'btn-shuffle',
        prev: 'btn-prev',
        toggle: 'btn-play-pause',
        next: 'btn-next',
        repeat: 'btn-repeat'
      };
      const targetId = map[mBtn.dataset.mobileTransport];
      if (targetId) document.getElementById(targetId)?.click();
    });
    document.getElementById('btn-toggle-np').addEventListener('click', () => {
      if (state.rightOpen && state.rightTab === 'now-playing') {
        state.rightOpen = false;
      } else {
        state.rightOpen = true;
        state.rightTab = 'now-playing';
      }
      renderRightPanel();
    });
    document.getElementById('btn-toggle-queue').addEventListener('click', () => {
      if (state.rightOpen && state.rightTab === 'queue') {
        state.rightOpen = false;
      } else {
        state.rightOpen = true;
        state.rightTab = 'queue';
      }
      renderRightPanel();
    });
    document.getElementById('btn-home-bar')?.addEventListener('click', () => navigateTo('home'));
    document.getElementById('btn-open-dsa-bar').addEventListener('click', () => navigateTo(state.view === 'dsa' ? 'home' : 'dsa'));
    document.getElementById('btn-open-bench-bar').addEventListener('click', () => navigateTo(state.view === 'benchmarks' ? 'home' : 'benchmarks'));

    // Player Bar Transport
    document.getElementById('btn-play-pause').addEventListener('click', async () => {
      const pb = state.data?.playback;
      const curr = pb?.currentSong;
      const payload = curr
        ? { songId: curr.id, playing: !pb.isPlaying, song: curr }
        : {};
      const res = await apiPost('/api/playback/toggle', payload);
      applyState(res.state);
    });
    document.getElementById('btn-next').addEventListener('click', async () => {
      const res = await apiPost('/api/playback/next', { autoEnded: false });
      applyState(res.state);
    });
    document.getElementById('btn-prev').addEventListener('click', async () => {
      const res = await apiPost('/api/playback/prev', {});
      applyState(res.state);
    });
    document.getElementById('btn-shuffle').addEventListener('click', async () => {
      const res = await apiPost('/api/playback/shuffle', {});
      applyState(res.state);
      showToast(res.state.playback.shuffle ? 'Shuffle On' : 'Shuffle Off');
    });
    document.getElementById('btn-repeat').addEventListener('click', async () => {
      const res = await apiPost('/api/playback/repeat', {});
      applyState(res.state);
      const rm = res.state.playback.repeatMode;
      showToast(rm === 'all' ? 'Repeat All (Circular Linked List)' : rm === 'one' ? 'Repeat One' : 'Repeat Off');
    });
    document.getElementById('btn-np-like').addEventListener('click', async (e) => {
      const id = Number(e.currentTarget.dataset.songId);
      if (!id) return;
      const res = await apiPost(`/api/songs/${id}/like`, {});
      applyState(res.state);
    });

    // Progress slider seeking (Real Audio, YouTube Full Stream & Simulated Playback)
    const progSlider = document.getElementById('progress-slider');
    progSlider.addEventListener('input', () => {
      state.isSeeking = true;
      const pct = Number(progSlider.value);
      document.getElementById('progress-fill').style.width = `${pct}%`;
      const song = state.data?.playback?.currentSong;
      if (song) {
        let total = song.durationSec;
        if (song.hasAudio && isYtUrl(song.audioUrl) && state.ytReady && state.ytPlayer) {
          const ytDur = Number(state.ytPlayer.getDuration()) || 0;
          if (ytDur > 0) total = ytDur;
        } else if (song.hasAudio && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
          total = audioEl.duration;
        }
        document.getElementById('time-current').textContent = formatTime((pct / 100) * total);
      }
    });
    progSlider.addEventListener('change', () => {
      const pct = Number(progSlider.value);
      const song = state.data?.playback?.currentSong;
      if (song) {
        if (song.hasAudio && isYtUrl(song.audioUrl) && state.ytReady && state.ytPlayer) {
          const ytDur = Number(state.ytPlayer.getDuration()) || 0;
          const total = ytDur > 0 ? ytDur : song.durationSec;
          try {
            state.ytPlayer.seekTo((pct / 100) * total, true);
          } catch (err) {
            console.warn('YouTube seek error:', err);
          }
        } else if (song.hasAudio && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
          audioEl.currentTime = (pct / 100) * audioEl.duration;
        } else {
          state.simElapsed = (pct / 100) * song.durationSec;
        }
      }
      state.isSeeking = false;
    });

    // Volume slider & mute
    const volSlider = document.getElementById('volume-slider');
    const volFill = document.getElementById('volume-fill');
    volSlider.addEventListener('input', () => {
      state.volume = Number(volSlider.value);
      state.muted = state.volume === 0;
      audioEl.volume = state.volume;
      if (state.ytReady && state.ytPlayer) {
        try {
          state.ytPlayer.setVolume(Math.round(state.volume * 100));
        } catch (err) {
          // Ignore volume errors
        }
      }
      volFill.style.width = `${state.volume * 100}%`;
    });
    document.getElementById('btn-mute').addEventListener('click', () => {
      state.muted = !state.muted;
      audioEl.volume = state.muted ? 0 : state.volume;
      if (state.ytReady && state.ytPlayer) {
        try {
          state.ytPlayer.setVolume(state.muted ? 0 : Math.round(state.volume * 100));
        } catch (err) {
          // Ignore volume errors
        }
      }
      volFill.style.width = state.muted ? '0%' : `${state.volume * 100}%`;
      volSlider.value = state.muted ? 0 : state.volume;
    });

    // Auto-detect duration when attaching a local audio file in Add Song Modal
    const fileInput = document.getElementById('input-audio-file');
    fileInput.addEventListener('change', () => {
      const f = fileInput.files && fileInput.files[0];
      const hint = document.getElementById('audio-upload-hint');
      if (!f) {
        hint.textContent = 'If omitted, SoundSpace seamlessly plays with the built-in simulated playback timer.';
        return;
      }
      hint.textContent = `Selected: ${f.name} (${(f.size / 1024).toFixed(0)} KB) — real local audio playback enabled!`;
      const probe = document.createElement('audio');
      probe.preload = 'metadata';
      probe.src = URL.createObjectURL(f);
      probe.onloadedmetadata = () => {
        if (Number.isFinite(probe.duration) && probe.duration > 0) {
          document.getElementById('input-song-duration').value = Math.round(probe.duration);
        }
        URL.revokeObjectURL(probe.src);
      };
    });

    // Add Song Form Submit
    document.getElementById('form-add-song').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      const submitBtn = document.getElementById('btn-submit-song');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving...';

      try {
        let uploadedAudioFile = '';
        const f = fileInput.files && fileInput.files[0];
        if (f) {
          const uploadRes = await fetch(`/api/upload-audio?filename=${encodeURIComponent(f.name)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: f
          });
          if (!uploadRes.ok) throw new Error('Audio upload failed');
          const upJson = await uploadRes.json();
          uploadedAudioFile = upJson.audioFile;
        }

        const payload = {
          title: form.title.value.trim(),
          artist: form.artist.value.trim(),
          album: form.album.value.trim() || 'Single',
          genre: form.genre.value,
          durationSec: Number(form.durationSec.value) || 180,
          coverColor: form.coverColor.value,
          audioFile: uploadedAudioFile
        };

        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 2500);
          const ytRes = await fetch(
            `/api/online/ytmusic?q=${encodeURIComponent(payload.title + ' ' + payload.artist)}`,
            { signal: ctrl.signal }
          );
          clearTimeout(timer);
          if (ytRes.ok) {
            const ytData = await ytRes.json();
            const firstMatch = parseYtMusicTracks(ytData, 1)[0];
            if (firstMatch && firstMatch.artworkUrl) {
              payload.artworkUrl = firstMatch.artworkUrl;
            }
          }
        } catch (_) {
          // Best-effort artwork lookup; ignore timeouts/network errors
        }

        const res = await apiPost('/api/songs', payload);
        applyState(res.state);
        form.reset();
        fileInput.value = '';
        document.getElementById('modal-add-song').classList.add('hidden');
        showToast(`Added "${payload.title}" to Library & BST`, true);
      } catch (err) {
        showToast('Failed to add song: ' + err.message);
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Add to Library';
      }
    });

    // Create Playlist Color Swatches & Submit
    document.getElementById('playlist-color-swatches').addEventListener('click', (e) => {
      const sw = e.target.closest('.swatch');
      if (!sw) return;
      document.querySelectorAll('#playlist-color-swatches .swatch').forEach(s => s.classList.remove('active'));
      sw.classList.add('active');
      document.getElementById('input-playlist-color').value = sw.dataset.color;
    });

    document.getElementById('form-create-playlist').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      try {
        const res = await apiPost('/api/playlists', {
          name: form.name.value.trim(),
          description: form.description.value.trim(),
          accentColor: form.accentColor.value
        });
        applyState(res.state);
        form.reset();
        document.getElementById('modal-create-playlist').classList.add('hidden');
        if (res.playlist) {
          navigateTo('playlist', res.playlist.id);
        }
        showToast(`Created playlist "${res.playlist.name}" (Doubly LL)`, true);
      } catch (err) {
        showToast('Failed to create playlist: ' + err.message);
      }
    });

    // Keyboard shortcuts (Ctrl+Shift+L / Ctrl+K focus search, Space play/pause, Ctrl+Z undo)
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && ((e.shiftKey && e.key.toLowerCase() === 'l') || (!e.shiftKey && e.key.toLowerCase() === 'k'))) {
        e.preventDefault();
        const input = document.getElementById('global-search-input');
        if (input) {
          input.focus();
          if (input.value.trim() === '') openSearchDropdown();
          else input.select();
        }
        return;
      }
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[role="button"][tabindex="0"]')) {
        e.preventDefault();
        e.target.click();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        document.getElementById('btn-play-pause').click();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        triggerUndo();
      }
    });
  }

  // ==================== GOOGLE SIGN-IN (GIS) ====================
  const AUTH_STORAGE_KEY = 'soundspace_google_user';
  let googleClientId = '';
  let tokenClient = null;

  function loadStoredGoogleUser() {
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function renderAuthUI() {
    const user = loadStoredGoogleUser();
    const loginBtn = document.getElementById('btn-open-login');
    const profileBtn = document.getElementById('btn-profile-menu');
    const avatarEl = document.getElementById('profile-avatar-el');
    const nameEl = document.getElementById('dropdown-user-name');
    const emailEl = document.getElementById('dropdown-user-email');
    if (!loginBtn || !profileBtn) return;

    if (user) {
      loginBtn.classList.add('hidden');
      profileBtn.classList.remove('hidden');
      if (user.picture) {
        avatarEl.innerHTML = `<img src="${esc(user.picture)}" alt="${esc(user.name || 'User')}" />`;
      } else {
        avatarEl.textContent = (user.name || user.email || 'U')[0].toUpperCase();
      }
      if (nameEl) nameEl.textContent = user.name || 'SoundSpace User';
      if (emailEl) emailEl.innerHTML = `<span class="dot-green"></span> ${esc(user.email || 'Google Account')}`;
    } else {
      loginBtn.classList.remove('hidden');
      profileBtn.classList.add('hidden');
    }
  }

  async function initGoogleAuth() {
    renderAuthUI();
    try {
      const cfg = await api('/api/auth/config');
      googleClientId = (cfg && cfg.googleClientId) ? cfg.googleClientId : '';
    } catch (_) {}

    document.getElementById('btn-open-login')?.addEventListener('click', () => {
      document.getElementById('modal-google-login')?.classList.remove('hidden');
    });

    document.getElementById('btn-google-continue')?.addEventListener('click', () => {
      if (!googleClientId) {
        showToast('Google Client ID not configured yet. Finish Google Cloud Console setup.');
        return;
      }
      if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
        showToast('Google Sign-In script is still loading, try again in a second.');
        return;
      }
      if (!tokenClient) {
        tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: googleClientId,
          scope: 'openid email profile',
          callback: async (tokenResp) => {
            if (!tokenResp || !tokenResp.access_token) return;
            try {
              const info = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                headers: { Authorization: `Bearer ${tokenResp.access_token}` }
              }).then(r => r.json());
              localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({
                name: info.name,
                email: info.email,
                picture: info.picture,
                sub: info.sub,
                accessToken: tokenResp.access_token
              }));
              renderAuthUI();
              document.getElementById('modal-google-login')?.classList.add('hidden');
              state.recentPlayedSongIds = loadRecentPlayedSongIds();
              isInitialUserSyncDone = false;
              await fetchFullState();
              showToast(`Signed in as ${info.name || info.email}`, true);
            } catch (err) {
              showToast('Could not fetch Google profile');
            }
          }
        });
      }
      tokenClient.requestAccessToken({ prompt: 'select_account' });
    });

    document.getElementById('menu-google-signout')?.addEventListener('click', async () => {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      try { sessionStorage.removeItem('soundspace_recent_songs_guest'); } catch (_) {}
      resetGuestSessionKey();
      state.recentPlayedSongIds = [];
      isInitialUserSyncDone = false;
      document.getElementById('profile-dropdown')?.classList.add('hidden');
      renderAuthUI();
      await fetchFullState();
      showToast('Signed out');
    });
  }

  // ==================== BOOTSTRAP ====================
  state.recentPlayedSongIds = loadRecentPlayedSongIds();
  loadRecentSearches();
  bindStaticControls();
  initGoogleAuth();
  fetchFullState().then(() => {
    loadOnlineFeed();
  }).catch(err => {
    console.error('Failed to initialize SoundSpace:', err);
    showToast('Could not connect to SoundSpace C++ server');
  });
})();
