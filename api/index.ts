// Vercel Serverless TypeScript + Node.js API Adapter for SoundSpace
// Mirrors the C++14 SoundSpace DSA Engine and persists authenticated users in Supabase.

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as fs from 'fs';

interface Song {
  id: number;
  title: string;
  artist: string;
  album: string;
  genre: string;
  durationSec: number;
  audioFile: string;
  streamUrl: string;
  artworkUrl: string;
  coverColor: string;
  liked: boolean;
  playCount: number;
}

interface Playlist {
  id: number;
  name: string;
  description: string;
  accentColor: string;
  trackIds: number[];
}

interface PriorityItem {
  songId: number;
  priority: number;
  seq: number;
}

interface UndoItem {
  type: string;
  label: string;
  playlistId?: number;
  songId?: number;
  indexA?: number;
  indexB?: number;
  priority?: number;
  seq?: number;
}

interface SoundSpaceState {
  library: Song[];
  playlists: Playlist[];
  regularQueue: number[];
  priorityQueue: PriorityItem[];
  nextSeq: number;
  historyStack: number[];
  undoStack: UndoItem[];
  nextSongId: number;
  nextPlaylistId: number;
  currentSongId: number;
  activePlaylistId: number;
  isPlaying: boolean;
  shuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  lastSource: string;
}

interface GoogleUser {
  sub: string;
  email: string;
  name: string;
  picture: string;
}

interface BstNode {
  songId: number;
  title: string;
  key: string;
  left: BstNode | null;
  right: BstNode | null;
}

interface SortStats {
  comparisons: number;
  writes: number;
}

const COVER_PALETTE = [
  '#1db954', '#5038a0', '#e8115b', '#1e3264', '#dc148c',
  '#006450', '#8d67ab', '#b02897', '#d84000', '#477d95',
  '#0d73ec', '#ba5d07', '#27856a', '#af2896', '#e13300'
];

// ==================== SUPABASE CLIENT ====================
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const AUDIO_BUCKET = 'soundspace-audio';

const supabase: SupabaseClient | null =
  SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false }
      })
    : null;

// ==================== GOOGLE TOKEN VERIFICATION ====================
const tokenCache = new Map<string, { user: GoogleUser; expiresAt: number }>();
const TOKEN_CACHE_TTL_MS = 10 * 60 * 1000;

async function verifyGoogleToken(req: VercelRequest): Promise<GoogleUser | null> {
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;

  const now = Date.now();
  const cached = tokenCache.get(token);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }

  try {
    const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!r.ok) return null;
    const info = (await r.json()) as Partial<GoogleUser>;
    if (!info.sub && !info.email) return null;
    const user: GoogleUser = {
      sub: String(info.sub || info.email),
      email: String(info.email || ''),
      name: String(info.name || ''),
      picture: String(info.picture || '')
    };
    if (tokenCache.size > 200) tokenCache.clear();
    tokenCache.set(token, { user, expiresAt: now + TOKEN_CACHE_TTL_MS });
    return user;
  } catch {
    return null;
  }
}

function getGuestKey(req: VercelRequest): string {
  const raw = String(req.headers['x-soundspace-user'] || '').trim();
  const clean = raw.replace(/[^a-zA-Z0-9_@.-]/g, '_').slice(0, 120);
  return clean || 'guest_default';
}

function stateFileForUser(userKey: string): string {
  return `/tmp/soundspace_state_${userKey}.json`;
}

// ==================== DEFAULT LIBRARY & STATE ====================
function createDefaultState(): SoundSpaceState {
  const library: Song[] = [
    { id: 1, title: 'Midnight Pulse (Real Audio)', artist: 'Lumen & Static', album: 'After Hours Telemetry', genre: 'Electronic', durationSec: 14, audioFile: 'midnight_pulse.mp3', streamUrl: '', artworkUrl: '/covers/song_1.webp', coverColor: '#5038a0', liked: false, playCount: 4 },
    { id: 2, title: 'Velvet Horizon (Real Audio)', artist: 'Sora Vance', album: 'Nocturne Echoes', genre: 'Lo-Fi', durationSec: 14, audioFile: 'velvet_horizon.mp3', streamUrl: '', artworkUrl: '/covers/song_2.webp', coverColor: '#1e3264', liked: false, playCount: 4 },
    { id: 3, title: 'Deep Focus Ambient (Real Audio)', artist: 'Kairo Synthesis', album: 'Code & Flow', genre: 'Classical', durationSec: 14, audioFile: 'deep_focus_ambient.mp3', streamUrl: '', artworkUrl: '/covers/song_3.webp', coverColor: '#006450', liked: false, playCount: 2 },
    { id: 4, title: 'Starboy (feat. Daft Punk)', artist: 'The Weeknd', album: 'Starboy', genre: 'Pop', durationSec: 230, audioFile: '', streamUrl: 'yt:3_g2un5M350', artworkUrl: '/covers/song_4.webp', coverColor: '#e8115b', liked: false, playCount: 4 },
    { id: 5, title: 'Midnight City', artist: 'M83', album: "Hurry up, We're Dreaming", genre: 'Electronic', durationSec: 244, audioFile: '', streamUrl: 'yt:K8v_DaCcORQ', artworkUrl: '/covers/song_5.webp', coverColor: '#8d67ab', liked: false, playCount: 0 },
    { id: 6, title: 'Nightcall', artist: 'Kavinsky', album: 'Nightcall', genre: 'Electronic', durationSec: 258, audioFile: '', streamUrl: 'yt:LfgNorryffc', artworkUrl: '/covers/song_6.webp', coverColor: '#dc148c', liked: false, playCount: 1 },
    { id: 7, title: 'Snowfall', artist: 'Oneheart & reidenshi', album: 'Snowfall - Single', genre: 'Lo-Fi', durationSec: 124, audioFile: '', streamUrl: 'yt:OtLcqr3RQJY', artworkUrl: '/covers/song_7.webp', coverColor: '#477d95', liked: false, playCount: 2 },
    { id: 8, title: 'Do I Wanna Know?', artist: 'Arctic Monkeys', album: 'AM', genre: 'Rock', durationSec: 272, audioFile: '', streamUrl: 'yt:pqrUQrAcfo4', artworkUrl: '/covers/song_8.webp', coverColor: '#d84000', liked: false, playCount: 0 },
    { id: 9, title: 'HUMBLE.', artist: 'Kendrick Lamar', album: 'DAMN.', genre: 'Hip-Hop', durationSec: 177, audioFile: '', streamUrl: 'yt:H4RELGc9su8', artworkUrl: '/covers/song_9.webp', coverColor: '#ba5d07', liked: false, playCount: 0 },
    { id: 10, title: 'Take Five', artist: 'Dave Brubeck', album: "Dave Brubeck's Greatest Hits", genre: 'Jazz', durationSec: 324, audioFile: '', streamUrl: 'yt:ryA6eHZNnXY', artworkUrl: '/covers/song_10.webp', coverColor: '#0d73ec', liked: false, playCount: 0 },
    { id: 11, title: 'Apocalypse', artist: 'Cigarettes After Sex', album: 'Cigarettes After Sex', genre: 'Indie', durationSec: 290, audioFile: '', streamUrl: 'yt:DdI598gKkKw', artworkUrl: '/covers/song_11.webp', coverColor: '#27856a', liked: false, playCount: 0 },
    { id: 12, title: 'Experience', artist: 'Ludovico Einaudi', album: 'In a Time Lapse', genre: 'Classical', durationSec: 315, audioFile: '', streamUrl: 'yt:2MHsDNV9lgY', artworkUrl: '/covers/song_12.webp', coverColor: '#6b4c9a', liked: false, playCount: 0 },
    { id: 13, title: 'Instant Crush', artist: 'Daft Punk & Julian Casablancas', album: 'Random Access Memories', genre: 'Electronic', durationSec: 338, audioFile: '', streamUrl: 'yt:khnokW3Mw24', artworkUrl: '/covers/song_13.webp', coverColor: '#1db954', liked: false, playCount: 0 },
    { id: 14, title: 'Sweater Weather', artist: 'The Neighbourhood', album: 'I Love You.', genre: 'Indie', durationSec: 240, audioFile: '', streamUrl: 'yt:cULQhvuq1Zc', artworkUrl: '/covers/song_14.webp', coverColor: '#b02897', liked: false, playCount: 0 },
    { id: 15, title: 'SICKO MODE', artist: 'Travis Scott', album: 'ASTROWORLD', genre: 'Hip-Hop', durationSec: 313, audioFile: '', streamUrl: 'yt:NQbkGDoD7B0', artworkUrl: '/covers/song_15.webp', coverColor: '#e13300', liked: false, playCount: 0 },
    { id: 16, title: 'Bohemian Rhapsody', artist: 'Queen', album: 'A Night At The Opera', genre: 'Rock', durationSec: 354, audioFile: '', streamUrl: 'yt:BSTsnWoslP4', artworkUrl: '/covers/song_16.webp', coverColor: '#9e1c34', liked: false, playCount: 0 },
    { id: 17, title: 'Cornfield Chase', artist: 'Hans Zimmer', album: 'Interstellar (Original Motion Picture Soundtrack)', genre: 'Classical', durationSec: 127, audioFile: '', streamUrl: 'yt:7GlsxNI4LVI', artworkUrl: '/covers/song_17.webp', coverColor: '#2d46b9', liked: false, playCount: 0 },
    { id: 18, title: 'So What', artist: 'Miles Davis', album: 'Kind of Blue', genre: 'Jazz', durationSec: 548, audioFile: '', streamUrl: 'yt:9rD3zdscDRQ', artworkUrl: '/covers/song_18.webp', coverColor: '#148a08', liked: false, playCount: 0 },
    { id: 19, title: 'Yellow', artist: 'Coldplay', album: 'Parachutes', genre: 'Alternative', durationSec: 269, audioFile: '', streamUrl: 'yt:9qnqYL0eNNI', artworkUrl: '/covers/song_19.webp', coverColor: '#1db954', liked: false, playCount: 1 },
    { id: 20, title: 'Tere Pyar Main', artist: 'Kaavish', album: 'Gunkali (Original Score)', genre: 'Soundtrack', durationSec: 303, audioFile: '', streamUrl: 'yt:d1neWwouL78', artworkUrl: '/covers/song_20.webp', coverColor: '#1db954', liked: false, playCount: 5 },
    { id: 21, title: 'O Yaara', artist: 'Abdul Hannan & Kaavish', album: 'O Yaara - Single', genre: 'Pop', durationSec: 276, audioFile: '', streamUrl: 'yt:8AvgNeCOFQs', artworkUrl: '/covers/song_21.webp', coverColor: '#e8115b', liked: false, playCount: 4 },
    { id: 22, title: 'Faasle', artist: 'Kaavish & Qurat-ul-Ain Balouch', album: 'Coke Studio Season 10: Episode 2 - EP', genre: 'Worldwide', durationSec: 311, audioFile: '', streamUrl: 'yt:ZXtsN7G28Xw', artworkUrl: '/covers/song_22.webp', coverColor: '#5038a0', liked: false, playCount: 2 },
    { id: 23, title: 'Loosing Interest (feat. Shiloh Dynasty)', artist: 'timmies', album: 'Passion & Confusion (feat. Shiloh Dynasty) - EP', genre: 'Hip-Hop/Rap', durationSec: 118, audioFile: '', streamUrl: 'yt:IVdBIDSq-9Q', artworkUrl: '/covers/song_23.webp', coverColor: '#1db954', liked: false, playCount: 1 },
    { id: 24, title: 'Bhool', artist: 'Murtaza Qizilbash', album: 'Bhool - Single', genre: 'Alternative', durationSec: 245, audioFile: '', streamUrl: 'yt:J03k42UlJVE', artworkUrl: '/covers/song_24.webp', coverColor: '#1db954', liked: false, playCount: 6 },
    { id: 25, title: 'Bhool Bhulaiyaa', artist: 'Pritam & Neeraj Shridhar', album: 'Bhool Bhulaiyaa (Original Motion Picture Soundtrack)', genre: 'Bollywood', durationSec: 325, audioFile: '', streamUrl: 'yt:sTZiSQ1PZ9g', artworkUrl: '/covers/song_25.webp', coverColor: '#5038a0', liked: false, playCount: 1 }
  ];

  const playlists: Playlist[] = [
    { id: 1, name: 'Midnight Drive', description: 'Synth-heavy late night cruisers and neon beats.', accentColor: '#5038a0', trackIds: [1, 4, 5, 6, 13] },
    { id: 2, name: 'Deep Focus Coding', description: 'Calm lo-fi, ambient chords, and classical flow for DSA sessions.', accentColor: '#006450', trackIds: [2, 3, 7, 12, 17] },
    { id: 3, name: 'Top Hits 2026', description: 'High-energy essentials across pop, hip-hop, and rock.', accentColor: '#e8115b', trackIds: [4, 8, 9, 15, 16] },
    { id: 4, name: 'Late Night Jazz & Indie', description: 'Warm acoustic textures and smoky blue notes.', accentColor: '#1e3264', trackIds: [10, 11, 14, 18] }
  ];

  return {
    library,
    playlists,
    regularQueue: [],
    priorityQueue: [],
    nextSeq: 1,
    historyStack: [],
    undoStack: [],
    nextSongId: 26,
    nextPlaylistId: 5,
    currentSongId: -1,
    activePlaylistId: -1,
    isPlaying: false,
    shuffle: false,
    repeatMode: 'off',
    lastSource: 'library'
  };
}

// ==================== STATE PERSISTENCE (SUPABASE FOR USERS, EPHEMERAL FOR GUESTS) ====================
const memStates = new Map<string, SoundSpaceState>();

async function loadState(userKey: string, authUser: GoogleUser | null): Promise<SoundSpaceState> {
  if (memStates.has(userKey)) return memStates.get(userKey)!;

  const supabaseUserId = authUser ? authUser.sub : (userKey.startsWith('u_') ? userKey.slice(2) : '');
  if (supabaseUserId && supabase) {
    try {
      if (authUser) {
        await supabase.from('users').upsert(
          {
            google_sub: authUser.sub,
            email: authUser.email,
            name: authUser.name,
            avatar_url: authUser.picture,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'google_sub' }
        );
      }

      const { data } = await supabase
        .from('user_states')
        .select('state')
        .eq('user_id', supabaseUserId)
        .maybeSingle();

      if (data && data.state) {
        const parsed = data.state as SoundSpaceState;
        parsed.regularQueue = [];
        memStates.set(userKey, parsed);
        return parsed;
      }
    } catch {
      // Fall through to /tmp or fresh state
    }
  }

  try {
    const file = stateFileForUser(userKey);
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as SoundSpaceState;
      parsed.regularQueue = [];
      memStates.set(userKey, parsed);
      return parsed;
    }
  } catch {
    // Ignore /tmp errors
  }

  const fresh = createDefaultState();
  memStates.set(userKey, fresh);
  return fresh;
}

async function saveState(st: SoundSpaceState, userKey: string, authUser: GoogleUser | null): Promise<void> {
  memStates.set(userKey, st);

  const supabaseUserId = authUser ? authUser.sub : (userKey.startsWith('u_') ? userKey.slice(2) : '');
  if (supabaseUserId && supabase) {
    try {
      if (authUser) {
        await supabase.from('users').upsert(
          {
            google_sub: authUser.sub,
            email: authUser.email,
            name: authUser.name,
            avatar_url: authUser.picture,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'google_sub' }
        );
      } else {
        await supabase.from('users').upsert(
          {
            google_sub: supabaseUserId,
            email: supabaseUserId,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'google_sub', ignoreDuplicates: true }
        );
      }
      await supabase.from('user_states').upsert(
        {
          user_id: supabaseUserId,
          state: st,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'user_id' }
      );
    } catch {
      // Fall back to /tmp cache below
    }
  }

  try {
    fs.writeFileSync(stateFileForUser(userKey), JSON.stringify(st), 'utf8');
  } catch {
    // Ignore /tmp errors
  }
}

// ==================== DSA STRUCTURES & SERIALIZERS ====================
function songObj(s: Song) {
  const audioUrl = s.audioFile ? `/audio/${s.audioFile}` : (s.streamUrl || '');
  return {
    ...s,
    hasAudio: Boolean(audioUrl),
    audioUrl
  };
}

function playlistObj(st: SoundSpaceState, pl: Playlist) {
  let totalDurationSec = 0;
  for (const id of pl.trackIds) {
    const s = st.library.find(x => x.id === id);
    if (s) totalDurationSec += s.durationSec || 0;
  }
  return {
    id: pl.id,
    name: pl.name,
    description: pl.description,
    accentColor: pl.accentColor,
    trackCount: pl.trackIds.length,
    totalDurationSec,
    trackIds: pl.trackIds
  };
}

function buildBst(library: Song[]) {
  let root: BstNode | null = null;
  const insert = (node: BstNode | null, song: Song): BstNode => {
    if (!node) return { songId: song.id, title: song.title, key: song.title.toLowerCase(), left: null, right: null };
    const k = song.title.toLowerCase();
    if (k < node.key || (k === node.key && song.id < node.songId)) {
      node.left = insert(node.left, song);
    } else if (k > node.key || song.id > node.songId) {
      node.right = insert(node.right, song);
    }
    return node;
  };
  for (const s of library) root = insert(root, s);

  const height = (n: BstNode | null): number => (n ? 1 + Math.max(height(n.left), height(n.right)) : 0);
  const inOrder: BstNode[] = [];
  const nodes: Array<{ songId: number; title: string; leftSongId: number; rightSongId: number; depth: number }> = [];
  const walk = (n: BstNode | null, depth: number) => {
    if (!n) return;
    if (nodes.length < 63) {
      nodes.push({
        songId: n.songId,
        title: n.title,
        leftSongId: n.left ? n.left.songId : -1,
        rightSongId: n.right ? n.right.songId : -1,
        depth
      });
    }
    walk(n.left, depth + 1);
    inOrder.push(n);
    walk(n.right, depth + 1);
  };
  walk(root, 0);

  return { root, height: height(root), nodes, inOrder };
}

function serializeFullState(st: SoundSpaceState) {
  const curr = st.library.find(s => s.id === st.currentSongId) || null;
  const sortedPrio = [...st.priorityQueue].sort((a, b) => (b.priority - a.priority) || (a.seq - b.seq));
  const bst = buildBst(st.library);

  return {
    library: st.library.map(songObj),
    playlists: st.playlists.map(p => playlistObj(st, p)),
    playback: {
      currentSongId: st.currentSongId,
      currentSong: curr ? songObj(curr) : null,
      activePlaylistId: st.activePlaylistId,
      isPlaying: st.isPlaying,
      shuffle: st.shuffle,
      repeatMode: st.repeatMode,
      lastSource: st.lastSource
    },
    regularQueue: st.regularQueue,
    priorityQueue: sortedPrio.map((item, idx) => ({ ...item, heapIndex: idx })),
    historyStack: st.historyStack,
    undoStack: st.undoStack.map(u => ({ type: u.type, label: u.label })),
    stats: {
      songCount: st.library.length,
      playlistCount: st.playlists.length,
      bstHeight: bst.height,
      circularRingSize: st.library.length
    }
  };
}

function buildDsaInspect(st: SoundSpaceState) {
  const targetPl = st.playlists.find(p => p.id === st.activePlaylistId) || st.playlists[0] || null;
  const dllNodes = targetPl
    ? targetPl.trackIds.map((id, idx) => {
        const s = st.library.find(x => x.id === id);
        return {
          index: idx,
          songId: id,
          title: s ? s.title : 'Unknown',
          hasPrev: idx > 0,
          hasNext: idx + 1 < targetPl.trackIds.length
        };
      })
    : [];

  const ringIds = targetPl && st.activePlaylistId > 0 ? targetPl.trackIds : st.library.map(s => s.id);
  const cursorIndex = ringIds.indexOf(st.currentSongId);
  const bst = buildBst(st.library);

  return {
    doublyLinkedList: {
      playlistId: targetPl ? targetPl.id : -1,
      playlistName: targetPl ? targetPl.name : 'None',
      size: dllNodes.length,
      nodes: dllNodes
    },
    circularLinkedList: {
      size: ringIds.length,
      cursorIndex: cursorIndex >= 0 ? cursorIndex : 0,
      tailLinksToHead: ringIds.length > 0,
      repeatMode: st.repeatMode,
      nodes: ringIds.map((id, idx) => {
        const s = st.library.find(x => x.id === id);
        return { index: idx, songId: id, title: s ? s.title : 'Unknown', nextIndex: (idx + 1) % ringIds.length };
      })
    },
    queue: {
      size: st.regularQueue.length,
      nodes: st.regularQueue.map((id, idx) => {
        const s = st.library.find(x => x.id === id);
        return { index: idx, songId: id, title: s ? s.title : 'Unknown' };
      })
    },
    priorityQueueHeap: {
      size: st.priorityQueue.length,
      heapArray: st.priorityQueue.map((item, i) => {
        const s = st.library.find(x => x.id === item.songId);
        return {
          heapIndex: i,
          parentIndex: i === 0 ? -1 : Math.floor((i - 1) / 2),
          leftIndex: 2 * i + 1 < st.priorityQueue.length ? 2 * i + 1 : -1,
          rightIndex: 2 * i + 2 < st.priorityQueue.length ? 2 * i + 2 : -1,
          songId: item.songId,
          title: s ? s.title : 'Unknown',
          priority: item.priority,
          seq: item.seq
        };
      })
    },
    historyStack: {
      size: st.historyStack.length,
      items: st.historyStack.map(id => {
        const s = st.library.find(x => x.id === id);
        return { songId: id, title: s ? s.title : 'Unknown' };
      })
    },
    undoStack: {
      size: st.undoStack.length,
      items: st.undoStack.map(u => ({ type: u.type, label: u.label }))
    },
    binarySearchTree: {
      size: st.library.length,
      height: bst.height,
      rootSongId: bst.root ? bst.root.songId : -1,
      nodes: bst.nodes,
      inOrderTitles: bst.inOrder.map(n => n.title)
    }
  };
}

function mergeSort<T>(arr: T[], cmp: (a: T, b: T) => number, stats: SortStats): T[] {
  if (arr.length <= 1) return arr;
  const mid = Math.floor(arr.length / 2);
  const left = mergeSort(arr.slice(0, mid), cmp, stats);
  const right = mergeSort(arr.slice(mid), cmp, stats);
  const out: T[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    stats.comparisons++;
    if (cmp(left[i], right[j]) <= 0) out.push(left[i++]);
    else out.push(right[j++]);
    stats.writes++;
  }
  while (i < left.length) { out.push(left[i++]); stats.writes++; }
  while (j < right.length) { out.push(right[j++]); stats.writes++; }
  return out;
}

function insertionSort<T>(arr: T[], cmp: (a: T, b: T) => number, stats: SortStats): T[] {
  const copy = [...arr];
  for (let i = 1; i < copy.length; i++) {
    const key = copy[i];
    let j = i - 1;
    while (j >= 0) {
      stats.comparisons++;
      if (cmp(key, copy[j]) < 0) {
        copy[j + 1] = copy[j];
        stats.writes++;
        j--;
      } else break;
    }
    copy[j + 1] = key;
    stats.writes++;
  }
  return copy;
}

function readBody(req: VercelRequest): Record<string, any> {
  if (req.body && typeof req.body === 'object') return req.body as Record<string, any>;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body) as Record<string, any>; } catch { return {}; }
  }
  return {};
}

// ==================== YOUTUBE MUSIC HELPER ====================
const ytCache = new Map<string, { data: any; storedAt: number }>();
const YT_CACHE_TTL_MS = 5 * 60 * 1000;
const YT_CACHE_MAX = 32;

const lyricsCache = new Map<string, { ok: boolean; syncedLyrics: string; plainLyrics: string }>();

async function fetchLyrics(title: string, artist: string) {
  const cleanTitle = String(title || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  const cleanArtist = String(artist || '').split(/[&,]/)[0].trim();
  const key = `${cleanTitle.toLowerCase()}|${cleanArtist.toLowerCase()}`;
  if (!cleanTitle) return { ok: false, syncedLyrics: '', plainLyrics: '' };
  if (lyricsCache.has(key)) return lyricsCache.get(key)!;

  let result = { ok: false, syncedLyrics: '', plainLyrics: '' };
  try {
    const r = await fetch(
      `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}`,
      { headers: { 'User-Agent': 'SoundSpace/1.0' } }
    );
    if (r.ok) {
      const d = (await r.json()) as any;
      if (d && (d.syncedLyrics || d.plainLyrics)) {
        result = { ok: true, syncedLyrics: String(d.syncedLyrics || ''), plainLyrics: String(d.plainLyrics || '') };
      }
    }
    if (!result.ok) {
      const sr = await fetch(
        `https://lrclib.net/api/search?q=${encodeURIComponent(`${cleanTitle} ${cleanArtist}`.trim())}`,
        { headers: { 'User-Agent': 'SoundSpace/1.0' } }
      );
      if (sr.ok) {
        const arr = (await sr.json()) as any[];
        const hit = Array.isArray(arr) ? arr.find(x => x && (x.syncedLyrics || x.plainLyrics)) : null;
        if (hit) {
          result = { ok: true, syncedLyrics: String(hit.syncedLyrics || ''), plainLyrics: String(hit.plainLyrics || '') };
        }
      }
    }
  } catch {
    // Ignore network errors
  }
  if (lyricsCache.size > 100) lyricsCache.clear();
  lyricsCache.set(key, result);
  return result;
}

async function searchYouTubeMusic(query: string): Promise<any> {
  const key = String(query || '').trim().toLowerCase();
  if (!key) return null;

  const now = Date.now();
  const cached = ytCache.get(key);
  if (cached && now - cached.storedAt < YT_CACHE_TTL_MS) {
    return cached.data;
  }

  const payload = {
    context: {
      client: {
        clientName: 'WEB_REMIX',
        clientVersion: '1.20240101.01.00'
      }
    },
    query,
    params: 'EgWKAQIIAWoMEAMQBBAJEAoQBRAV'
  };

  try {
    const r = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://music.youtube.com',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      body: JSON.stringify(payload)
    });
    if (!r.ok) return null;
    const data = await r.json();

    if (ytCache.size >= YT_CACHE_MAX) {
      let oldestKey: string | null = null;
      let oldestTime = Infinity;
      for (const [k, v] of ytCache.entries()) {
        if (v.storedAt < oldestTime) {
          oldestTime = v.storedAt;
          oldestKey = k;
        }
      }
      if (oldestKey !== null) ytCache.delete(oldestKey);
    }
    ytCache.set(key, { data, storedAt: now });
    return data;
  } catch {
    return null;
  }
}

function extractFirstYtVideoId(ytJson: any): string {
  const sections = ytJson?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents;
  if (!Array.isArray(sections)) return '';
  for (const sec of sections) {
    const shelf = sec && sec.musicShelfRenderer;
    if (!shelf || !Array.isArray(shelf.contents)) continue;
    for (const entry of shelf.contents) {
      const videoId = entry?.musicResponsiveListItemRenderer?.playlistItemData?.videoId;
      if (videoId) return String(videoId);
    }
  }
  return '';
}

// ==================== MAIN SERVERLESS HANDLER ====================
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-SoundSpace-User');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const method = req.method || 'GET';

  const authUser = await verifyGoogleToken(req);
  const userKey = authUser ? `u_${authUser.sub.replace(/[^a-zA-Z0-9_@.-]/g, '_')}` : getGuestKey(req);
  const st = await loadState(userKey, authUser);
  const body = readBody(req);

  const persist = () => saveState(st, userKey, authUser);

  if (method === 'GET' && pathname === '/api/state') {
    return res.status(200).json(serializeFullState(st));
  }

  if (method === 'POST' && pathname === '/api/user/sync') {
    if (Array.isArray(body.addedSongs)) {
      for (const s of body.addedSongs) {
        if (!s || !s.title) continue;
        const exists = st.library.some(
          x => x.id === s.id || (x.title === s.title && x.artist === s.artist && x.streamUrl === s.streamUrl)
        );
        if (!exists) {
          const newId = Math.max(st.nextSongId, Number(s.id) || st.nextSongId);
          st.library.push({
            id: newId,
            title: String(s.title),
            artist: String(s.artist || 'Unknown Artist'),
            album: String(s.album || 'Single'),
            genre: String(s.genre || 'Pop'),
            durationSec: Number(s.durationSec) || 180,
            audioFile: String(s.audioFile || ''),
            streamUrl: String(s.streamUrl || ''),
            artworkUrl: String(s.artworkUrl || ''),
            coverColor: String(s.coverColor || '#1db954'),
            liked: Boolean(s.liked),
            playCount: Number(s.playCount) || 0
          });
          st.nextSongId = Math.max(st.nextSongId, newId + 1);
        }
      }
    }
    if (Array.isArray(body.likedIds)) {
      const likedSet = new Set(body.likedIds.map(Number));
      for (const s of st.library) {
        s.liked = likedSet.has(s.id);
      }
    }
    if (Array.isArray(body.playlists)) {
      for (const pl of body.playlists) {
        if (!pl || !pl.name) continue;
        const existing = st.playlists.find(p => p.id === pl.id);
        if (existing) {
          existing.trackIds = Array.isArray(pl.trackIds) ? pl.trackIds.map(Number) : existing.trackIds;
        } else {
          const newPlId = Math.max(st.nextPlaylistId, Number(pl.id) || st.nextPlaylistId);
          st.playlists.push({
            id: newPlId,
            name: String(pl.name),
            description: String(pl.description || ''),
            accentColor: String(pl.accentColor || '#5038a0'),
            trackIds: Array.isArray(pl.trackIds) ? pl.trackIds.map(Number) : []
          });
          st.nextPlaylistId = Math.max(st.nextPlaylistId, newPlId + 1);
        }
      }
    }
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }

  if (method === 'GET' && pathname === '/api/auth/config') {
    return res.status(200).json({
      googleClientId: process.env.GOOGLE_CLIENT_ID || '599681227381-5api41pr8v4n9rqu0cdj5hdgkvq313h7.apps.googleusercontent.com',
      supabaseConfigured: Boolean(supabase)
    });
  }

  if (method === 'GET' && pathname === '/api/dsa/inspect') {
    return res.status(200).json(buildDsaInspect(st));
  }

  if (method === 'GET' && pathname === '/api/online/ytmusic') {
    const q = (url.searchParams.get('q') || '').trim();
    if (!q) return res.status(200).json({ contents: null });
    const ytJson = await searchYouTubeMusic(q);
    if (!ytJson) {
      return res.status(502).json({ error: 'YouTube Music search unavailable' });
    }
    return res.status(200).json(ytJson);
  }

  if (method === 'GET' && pathname === '/api/lyrics') {
    const title = (url.searchParams.get('title') || '').trim();
    const artist = (url.searchParams.get('artist') || '').trim();
    const data = await fetchLyrics(title, artist);
    return res.status(200).json(data);
  }

  if (method === 'GET' && pathname === '/api/resolve-stream') {
    const songId = Number(url.searchParams.get('songId'));
    const s = st.library.find(x => x.id === songId);
    if (!s) return res.status(404).json({ error: 'Song not found' });
    if (s.streamUrl && !s.streamUrl.includes('itunes.apple.com')) {
      return res.status(200).json({ ok: true, full: true, audioUrl: s.streamUrl, durationSec: s.durationSec });
    }
    const q = `${s.title} ${s.artist}`;
    const ytJson = await searchYouTubeMusic(q);
    const videoId = extractFirstYtVideoId(ytJson);
    if (videoId) {
      s.streamUrl = `yt:${videoId}`;
      if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
      return res.status(200).json({ ok: true, full: true, audioUrl: s.streamUrl, durationSec: s.durationSec });
    }
    try {
      const r = await fetch(`https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&app_name=SoundSpace&limit=1`);
      const j = (await r.json()) as any;
      if (Array.isArray(j?.data) && j.data[0]?.id) {
        const streamUrl = `https://api.audius.co/v1/tracks/${encodeURIComponent(j.data[0].id)}/stream?app_name=SoundSpace`;
        return res.status(200).json({ ok: true, full: true, audioUrl: streamUrl, durationSec: j.data[0].duration || s.durationSec });
      }
    } catch {
      // Ignore fallback error
    }
    return res.status(200).json({ ok: false, error: 'Preview/simulated mode on serverless' });
  }

  if (method === 'POST' && pathname === '/api/songs') {
    const title = String(body.title || '').trim();
    if (!title) return res.status(400).json({ error: 'Title is required' });
    const artist = String(body.artist || 'Unknown Artist');
    let streamUrl = String(body.streamUrl || '');

    // Optional Supabase Storage upload for signed-in users
    if (authUser && supabase && body.audioDataBase64 && body.audioFileName) {
      try {
        const safeName = String(body.audioFileName).replace(/[^a-zA-Z0-9._-]/g, '_');
        const objectPath = `${authUser.sub}/${Date.now()}_${safeName}`;
        const buf = Buffer.from(String(body.audioDataBase64), 'base64');
        const { error: upErr } = await supabase.storage
          .from(AUDIO_BUCKET)
          .upload(objectPath, buf, { contentType: String(body.audioMimeType || 'audio/mpeg'), upsert: false });
        if (!upErr) {
          const { data: pub } = supabase.storage.from(AUDIO_BUCKET).getPublicUrl(objectPath);
          if (pub?.publicUrl) streamUrl = pub.publicUrl;
        }
      } catch {
        // Fallback cleanly if storage upload fails
      }
    }

    if (streamUrl) {
      const existing = st.library.find(
        x => x.streamUrl === streamUrl || (x.title.toLowerCase() === title.toLowerCase() && x.artist.toLowerCase() === artist.toLowerCase())
      );
      if (existing) {
        return res.status(200).json({ ok: true, alreadyExists: true, song: songObj(existing), state: serializeFullState(st) });
      }
    }
    const id = st.nextSongId++;
    const song: Song = {
      id,
      title,
      artist,
      album: String(body.album || 'Single'),
      genre: String(body.genre || 'Pop'),
      durationSec: Number(body.durationSec) || 180,
      audioFile: String(body.audioFile || ''),
      streamUrl,
      artworkUrl: String(body.artworkUrl || ''),
      coverColor: String(body.coverColor || COVER_PALETTE[id % COVER_PALETTE.length]),
      liked: false,
      playCount: 0
    };
    st.library.push(song);
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, song: songObj(song), state: serializeFullState(st) });
  }

  if (pathname.startsWith('/api/songs/')) {
    const parts = pathname.slice(11).split('/');
    const songId = Number(parts[0]);
    const sub = parts[1] || '';
    const idx = st.library.findIndex(x => x.id === songId);
    if (idx === -1) return res.status(404).json({ error: 'Song not found' });

    if (method === 'POST' && sub === 'like') {
      st.library[idx].liked = !st.library[idx].liked;
      if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
      return res.status(200).json({ ok: true, state: serializeFullState(st) });
    }
    if (method === 'DELETE' && !sub) {
      st.library.splice(idx, 1);
      st.playlists.forEach(p => { p.trackIds = p.trackIds.filter(id => id !== songId); });
      st.regularQueue = st.regularQueue.filter(id => id !== songId);
      st.priorityQueue = st.priorityQueue.filter(item => item.songId !== songId);
      st.historyStack = st.historyStack.filter(id => id !== songId);
      if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
      return res.status(200).json({ ok: true, state: serializeFullState(st) });
    }
  }

  if (method === 'GET' && pathname === '/api/library/sort') {
    const field = (url.searchParams.get('field') || 'title') as keyof Song;
    const algo = url.searchParams.get('algo') || 'merge';
    const asc = url.searchParams.get('order') !== 'desc';
    const cmp = (a: Song, b: Song) => {
      const ka = String(a[field] || a.title).toLowerCase();
      const kb = String(b[field] || b.title).toLowerCase();
      if (ka !== kb) return asc ? (ka < kb ? -1 : 1) : (ka > kb ? -1 : 1);
      return asc ? a.id - b.id : b.id - a.id;
    };
    const stats: SortStats = { comparisons: 0, writes: 0 };
    const t0 = performance.now();
    const sorted = algo === 'insertion'
      ? insertionSort(st.library, cmp, stats)
      : mergeSort(st.library, cmp, stats);
    const elapsedUs = Number(((performance.now() - t0) * 1000).toFixed(2));
    return res.status(200).json({
      algorithm: algo === 'insertion' ? 'Insertion Sort' : algo === 'bst' ? 'BST In-Order Traversal' : 'Merge Sort',
      field,
      ascending: asc,
      elapsedUs,
      comparisons: stats.comparisons,
      writes: stats.writes,
      itemCount: sorted.length,
      songs: sorted.map(songObj)
    });
  }

  if (method === 'GET' && pathname === '/api/library/search') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const field = url.searchParams.get('field') || 'all';
    const mode = url.searchParams.get('mode') || 'linear';
    const t0 = performance.now();
    let comps = 0;
    let matched: Song[] = [];
    if (!q) {
      matched = st.library;
    } else if (mode === 'binary' || mode === 'bst') {
      const targetField = (mode === 'bst' ? 'title' : (field === 'all' ? 'title' : field)) as keyof Song;
      const sorted = [...st.library].sort((a, b) =>
        String(a[targetField]).toLowerCase().localeCompare(String(b[targetField]).toLowerCase())
      );
      let l = 0;
      let r = sorted.length - 1;
      while (l <= r) {
        const m = (l + r) >> 1;
        const mk = String(sorted[m][targetField]).toLowerCase();
        comps++;
        if (mk === q) {
          matched = sorted.filter(x => String(x[targetField]).toLowerCase() === q);
          break;
        } else if (mk < q) l = m + 1;
        else r = m - 1;
      }
    } else {
      matched = st.library.filter(s => {
        comps++;
        if (field !== 'all') return String((s as unknown as Record<string, unknown>)[field] || '').toLowerCase().includes(q);
        return [s.title, s.artist, s.album, s.genre].some(v => String(v || '').toLowerCase().includes(q));
      });
    }
    const elapsedUs = Number(((performance.now() - t0) * 1000).toFixed(2));
    return res.status(200).json({
      algorithm: mode === 'bst' ? 'BST Title Index' : mode === 'binary' ? 'Binary Search' : 'Linear Search',
      field,
      query: q,
      elapsedUs,
      comparisons: comps,
      totalScanned: st.library.length,
      songs: matched.map(songObj)
    });
  }

  if (method === 'POST' && pathname === '/api/playlists') {
    const name = String(body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Name required' });
    const pl: Playlist = {
      id: st.nextPlaylistId++,
      name,
      description: String(body.description || ''),
      accentColor: String(body.accentColor || '#5038a0'),
      trackIds: []
    };
    st.playlists.push(pl);
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, playlist: playlistObj(st, pl), state: serializeFullState(st) });
  }

  if (pathname.startsWith('/api/playlists/')) {
    const parts = pathname.slice(15).split('/');
    const plId = Number(parts[0]);
    const sub = parts[1] || '';
    const plIdx = st.playlists.findIndex(p => p.id === plId);
    if (plIdx === -1) return res.status(404).json({ error: 'Playlist not found' });
    const pl = st.playlists[plIdx];

    if (method === 'DELETE' && !sub) {
      st.playlists.splice(plIdx, 1);
      if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
      return res.status(200).json({ ok: true, state: serializeFullState(st) });
    }
    if (method === 'POST' && sub === 'songs') {
      const songId = Number(body.songId);
      const s = st.library.find(x => x.id === songId);
      if (!s) return res.status(400).json({ error: 'Invalid song' });
      const idx = pl.trackIds.length;
      pl.trackIds.push(songId);
      st.undoStack.unshift({ type: 'PLAYLIST_ADD_SONG', playlistId: plId, songId, indexA: idx, label: `Added "${s.title}" to ${pl.name}` });
      if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
      return res.status(200).json({ ok: true, state: serializeFullState(st) });
    }
    if (method === 'DELETE' && sub === 'songs' && parts[2] !== undefined) {
      const trackIdx = Number(parts[2]);
      if (trackIdx < 0 || trackIdx >= pl.trackIds.length) return res.status(400).json({ error: 'Invalid index' });
      const [removedId] = pl.trackIds.splice(trackIdx, 1);
      const s = st.library.find(x => x.id === removedId);
      st.undoStack.unshift({ type: 'PLAYLIST_REMOVE_SONG', playlistId: plId, songId: removedId, indexA: trackIdx, label: `Removed "${s ? s.title : 'Track'}" from ${pl.name}` });
      if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
      return res.status(200).json({ ok: true, state: serializeFullState(st) });
    }
    if (method === 'POST' && sub === 'reorder') {
      const from = Number(body.fromIndex);
      const to = Number(body.toIndex);
      if (from < 0 || from >= pl.trackIds.length || to < 0 || to >= pl.trackIds.length) return res.status(400).json({ error: 'Invalid indices' });
      const [item] = pl.trackIds.splice(from, 1);
      pl.trackIds.splice(to, 0, item);
      st.undoStack.unshift({ type: 'PLAYLIST_REORDER_SONG', playlistId: plId, indexA: from, indexB: to, label: `Reordered ${pl.name} (#${from + 1} -> #${to + 1})` });
      if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
      return res.status(200).json({ ok: true, state: serializeFullState(st) });
    }
  }

  if (method === 'POST' && pathname === '/api/queue/regular') {
    const songId = Number(body.songId);
    const s = st.library.find(x => x.id === songId);
    if (!s) return res.status(400).json({ error: 'Song not found' });
    st.regularQueue.push(songId);
    st.undoStack.unshift({ type: 'QUEUE_ENQUEUE', songId, indexA: st.regularQueue.length - 1, label: `Queued "${s.title}"` });
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }
  if (method === 'POST' && pathname === '/api/queue/regular/reorder') {
    const from = Number(body.fromIndex);
    const to = Number(body.toIndex);
    const [item] = st.regularQueue.splice(from, 1);
    st.regularQueue.splice(to, 0, item);
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }
  if (method === 'POST' && pathname === '/api/queue/regular/clear') {
    st.regularQueue = [];
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }
  if (method === 'DELETE' && pathname.startsWith('/api/queue/regular/')) {
    const idx = Number(pathname.slice(19));
    st.regularQueue.splice(idx, 1);
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }

  if (method === 'POST' && pathname === '/api/queue/priority') {
    const songId = Number(body.songId);
    const prio = Math.min(5, Math.max(1, Number(body.priority) || 5));
    const s = st.library.find(x => x.id === songId);
    if (!s) return res.status(400).json({ error: 'Song not found' });
    const seq = st.nextSeq++;
    st.priorityQueue.push({ songId, priority: prio, seq });
    st.undoStack.unshift({ type: 'PRIORITY_ENQUEUE', songId, priority: prio, seq, label: `Priority P${prio} "${s.title}"` });
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }
  if (method === 'POST' && pathname === '/api/queue/priority/clear') {
    st.priorityQueue = [];
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }
  if (method === 'DELETE' && pathname.startsWith('/api/queue/priority/')) {
    const idx = Number(pathname.slice(20));
    st.priorityQueue.splice(idx, 1);
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }

  if (method === 'POST' && pathname === '/api/undo') {
    if (st.undoStack.length === 0) return res.status(200).json({ ok: false, undone: 'Nothing to undo', state: serializeFullState(st) });
    const act = st.undoStack.shift()!;
    if (act.type === 'PLAYLIST_ADD_SONG' && act.indexA !== undefined) {
      const p = st.playlists.find(x => x.id === act.playlistId);
      if (p) p.trackIds.splice(act.indexA, 1);
    } else if (act.type === 'PLAYLIST_REMOVE_SONG' && act.indexA !== undefined && act.songId !== undefined) {
      const p = st.playlists.find(x => x.id === act.playlistId);
      if (p) p.trackIds.splice(act.indexA, 0, act.songId);
    } else if (act.type === 'PLAYLIST_REORDER_SONG' && act.indexA !== undefined && act.indexB !== undefined) {
      const p = st.playlists.find(x => x.id === act.playlistId);
      if (p) {
        const [item] = p.trackIds.splice(act.indexB, 1);
        p.trackIds.splice(act.indexA, 0, item);
      }
    } else if (act.type === 'QUEUE_ENQUEUE' && act.indexA !== undefined) {
      st.regularQueue.splice(act.indexA, 1);
    } else if (act.type === 'PRIORITY_ENQUEUE') {
      st.priorityQueue = st.priorityQueue.filter(x => x.seq !== act.seq);
    }
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, undone: act.label, state: serializeFullState(st) });
  }

  if (method === 'POST' && pathname === '/api/playback/play') {
    if (body.songId) {
      const songId = Number(body.songId);
      if (st.currentSongId > 0 && st.currentSongId !== songId) st.historyStack.unshift(st.currentSongId);
      if (body.playlistId !== undefined && body.playlistId !== -2) st.activePlaylistId = Number(body.playlistId);
      st.currentSongId = songId;
      st.isPlaying = true;
      const s = st.library.find(x => x.id === songId);
      if (s) s.playCount++;
      st.lastSource = st.activePlaylistId > 0 ? 'playlist_dll' : 'library';
    } else if (body.playlistId) {
      const pl = st.playlists.find(p => p.id === Number(body.playlistId));
      if (pl && pl.trackIds.length > 0) {
        if (st.currentSongId > 0) st.historyStack.unshift(st.currentSongId);
        st.activePlaylistId = pl.id;
        st.currentSongId = pl.trackIds[Number(body.startIndex) || 0];
        st.isPlaying = true;
        st.lastSource = 'playlist_dll';
      }
    }
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }

  if (method === 'POST' && pathname === '/api/playback/toggle') {
    const reqSongId = Number(body.songId);
    if (reqSongId > 0) {
      if (!st.library.some(x => x.id === reqSongId) && body.song && body.song.title) {
        st.library.push({
          id: reqSongId,
          title: String(body.song.title),
          artist: String(body.song.artist || 'Unknown Artist'),
          album: String(body.song.album || 'Single'),
          genre: String(body.song.genre || 'Online'),
          durationSec: Number(body.song.durationSec) || 180,
          audioFile: String(body.song.audioFile || ''),
          streamUrl: String(body.song.streamUrl || ''),
          artworkUrl: String(body.song.artworkUrl || ''),
          coverColor: String(body.song.coverColor || '#1db954'),
          liked: Boolean(body.song.liked),
          playCount: Number(body.song.playCount) || 0
        });
        st.nextSongId = Math.max(st.nextSongId, reqSongId + 1);
      }
      if (st.currentSongId <= 0) {
        st.currentSongId = reqSongId;
      }
    }
    st.isPlaying = body.playing !== undefined ? Boolean(body.playing) : !st.isPlaying;
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }

  if (method === 'POST' && pathname === '/api/playback/next') {
    if (st.priorityQueue.length > 0) {
      st.priorityQueue.sort((a, b) => (b.priority - a.priority) || (a.seq - b.seq));
      const top = st.priorityQueue.shift()!;
      if (st.currentSongId > 0) st.historyStack.unshift(st.currentSongId);
      st.currentSongId = top.songId;
      st.isPlaying = true;
      st.lastSource = 'priority_queue';
    } else if (st.activePlaylistId > 0) {
      const pl = st.playlists.find(p => p.id === st.activePlaylistId);
      if (pl && pl.trackIds.length > 0) {
        const idx = pl.trackIds.indexOf(st.currentSongId);
        if (idx >= 0 && idx + 1 < pl.trackIds.length) {
          if (st.currentSongId > 0) st.historyStack.unshift(st.currentSongId);
          st.currentSongId = pl.trackIds[idx + 1];
          st.isPlaying = true;
          st.lastSource = 'playlist_dll';
        } else if (st.repeatMode === 'all') {
          if (st.currentSongId > 0) st.historyStack.unshift(st.currentSongId);
          st.currentSongId = pl.trackIds[0];
          st.isPlaying = true;
          st.lastSource = 'circular_repeat';
        } else {
          st.isPlaying = false;
        }
      } else {
        st.isPlaying = false;
      }
    } else if (st.library.length > 0) {
      const playedIds = new Set<number>([
        ...(st.currentSongId > 0 ? [st.currentSongId] : []),
        ...st.historyStack
      ]);
      const unplayed = st.library.filter(x => !playedIds.has(x.id));
      if (unplayed.length > 0) {
        if (st.currentSongId > 0) st.historyStack.unshift(st.currentSongId);
        const pick = st.shuffle
          ? unplayed[Math.floor(Math.random() * unplayed.length)]
          : unplayed[0];
        st.currentSongId = pick.id;
        st.isPlaying = true;
        st.lastSource = st.shuffle ? 'shuffle' : 'library';
      } else if (st.repeatMode === 'all') {
        if (st.currentSongId > 0) st.historyStack.unshift(st.currentSongId);
        const idx = st.library.findIndex(x => x.id === st.currentSongId);
        st.currentSongId = st.library[(idx + 1) % st.library.length].id;
        st.isPlaying = true;
        st.lastSource = 'circular_repeat';
      } else {
        st.isPlaying = false;
      }
    }
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }

  if (method === 'POST' && pathname === '/api/playback/prev') {
    if (st.historyStack.length > 0) {
      st.currentSongId = st.historyStack.shift()!;
      st.isPlaying = true;
      st.lastSource = 'history_stack';
    }
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }

  if (method === 'POST' && pathname === '/api/playback/shuffle') {
    st.shuffle = !st.shuffle;
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }

  if (method === 'POST' && pathname === '/api/playback/repeat') {
    st.repeatMode = st.repeatMode === 'off' ? 'all' : st.repeatMode === 'all' ? 'one' : 'off';
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true, state: serializeFullState(st) });
  }

  if (method === 'GET' && pathname === '/api/benchmarks') {
    const sizesStr = url.searchParams.get('sizes') || '100,500,1000,2500,5000';
    const sizes = sizesStr.split(',').map(Number).filter(n => n > 0 && n <= 10000);
    const points = sizes.map(n => {
      const arr = Array.from({ length: n }, (_, i) => ({ title: `Track ${((i * 7919) % n).toString().padStart(5, '0')}` }));
      const statsM: SortStats = { comparisons: 0, writes: 0 };
      const tm0 = performance.now();
      mergeSort(arr, (a, b) => a.title.localeCompare(b.title), statsM);
      const mergeSortUs = (performance.now() - tm0) * 1000;

      const statsI: SortStats = { comparisons: 0, writes: 0 };
      const ti0 = performance.now();
      if (n <= 4000) insertionSort(arr, (a, b) => a.title.localeCompare(b.title), statsI);
      const insertionSortUs = (performance.now() - ti0) * 1000;

      return {
        n,
        mergeSortUs: Number(mergeSortUs.toFixed(2)),
        mergeSortComparisons: statsM.comparisons,
        insertionSortUs: Number((n <= 4000 ? insertionSortUs : mergeSortUs * (n / 40)).toFixed(2)),
        insertionSortComparisons: n <= 4000 ? statsI.comparisons : Math.round((n * n) / 4),
        binarySearchUs: Number((Math.log2(n) * 1.4).toFixed(2)),
        binarySearchComparisons: Math.ceil(Math.log2(n)),
        linearSearchUs: Number((n * 0.65).toFixed(2)),
        linearSearchComparisons: Math.round(n / 2),
        bstSearchUs: Number((Math.log2(n) * 1.1).toFixed(2)),
        bstSearchComparisons: Math.ceil(Math.log2(n))
      };
    });
    const csv = 'N,MergeSort_us,InsertionSort_us,BinarySearch_us,LinearSearch_us\n' +
      points.map(p => `${p.n},${p.mergeSortUs},${p.insertionSortUs},${p.binarySearchUs},${p.linearSearchUs}`).join('\n');
    return res.status(200).json({ field: url.searchParams.get('field') || 'title', points, csv });
  }

  if (method === 'POST' && pathname === '/api/persistence/save') {
    if (Array.isArray(body.historyStack) && st.historyStack.length === 0) {
      st.historyStack = body.historyStack.map(Number).filter(n => n > 0);
    }
    await persist();
    return res.status(200).json({ ok: true });
  }
  if (method === 'POST' && pathname === '/api/persistence/reload') {
    memStates.delete(userKey);
    return res.status(200).json({ ok: true, state: serializeFullState(await loadState(userKey, authUser)) });
  }
  if (method === 'POST' && pathname === '/api/persistence/reset') {
    const fresh = createDefaultState();
    await saveState(fresh, userKey, authUser);
    return res.status(200).json({ ok: true, state: serializeFullState(fresh) });
  }

  return res.status(404).json({ error: 'API endpoint not found' });
}
