# SoundSpace (Raag Studio)

Spotify-inspired music streaming & Data Structures and Algorithms (DSA) studio—featuring a **C++14 DSA Engine** for local execution, a **TypeScript + Node.js** serverless API on Vercel, **Supabase** (PostgreSQL + Storage) for per-user cloud persistence, **LRCLIB** synced lyrics, and a **Spotify-style responsive desktop & mobile UI**.

**Live Demo:** [soundspace-dsa.vercel.app](https://soundspace-dsa.vercel.app/)

<p align="center">
  <img src="docs/screenshots/hero.png" alt="SoundSpace Desktop UI" width="100%" />
</p>

---

## Preview

| Desktop Workspace | Spotify-Style Mobile UI |
| :---: | :---: |
| <img src="docs/screenshots/hero.png" alt="SoundSpace Desktop Workspace" width="100%" /> | <img src="docs/screenshots/mobile.png" alt="SoundSpace Mobile UI" width="240" /> |

---

## Stack

- **Frontend:** HTML5, CSS3, Vanilla JavaScript (`public/index.html`, `public/styles.css`, `public/app.js`) with Spotify-style desktop & mobile layouts, bottom navigation, mini-player, and synced lyrics card
- **Local DSA Engine:** C++14 (`src/`, `soundspace.exe`) using Winsock2 & WinHTTP
- **Cloud Backend:** TypeScript + Node.js (`api/index.ts`) running as a Vercel Serverless Function (`@vercel/node`)
- **Database & Storage:** Supabase PostgreSQL (`public.users`, `public.user_states` JSONB) + Supabase Storage (`soundspace-audio` bucket)
- **Authentication:** Google Identity Services (OAuth2) with server-side token verification; unauthenticated guests run in ephemeral `sessionStorage` sessions
- **Lyrics & Streaming:** LRCLIB (`/api/lyrics`) for synced/plain lyrics, YouTube Music & Audius stream resolution, plus local MP3/WAV/M4A playback
- **Deployment:** Vercel (`vercel.json`)

---

## DSA Structures & Algorithms

| Structure / Algorithm | Usage in SoundSpace |
| :--- | :--- |
| **Doubly Linked List** | Playlist track traversal (`prev` / `next`), insertion, deletion, and drag/button reordering |
| **Circular Linked List** | Continuous Repeat-All playback ring across library/playlist tracks |
| **Binary Search Tree (BST)** | Alphabetical song indexing, in-order traversal, and `O(log n)` title lookup |
| **Max-Heap Priority Queue** | **Next Playing** (`★`) priority scheduling (`P1–P5`) |
| **Stacks (LIFO)** | Playback History Stack (`Prev` button) and Playlist/Queue Undo Stack |
| **Merge Sort & Insertion Sort** | Library sorting by Title, Artist, Album, or Genre with live comparison/write telemetry |
| **Binary & Linear Search** | Search modes with live algorithm benchmarking (`/api/benchmarks`) |

---

## API Routes

| Route | Purpose |
| :--- | :--- |
| `GET /api/state` | Returns full library, playlists, playback state, queues, and DSA stats |
| `POST /api/user/sync` | Syncs signed-in Google user's liked songs, playlists, and history |
| `GET /api/lyrics` | Fetches synced/plain lyrics via LRCLIB (`?title=...&artist=...`) |
| `GET /api/dsa/inspect` | Returns live node/heap/stack/BST structure snapshots |
| `GET /api/benchmarks` | Runs Merge Sort, Insertion Sort, Binary Search, and Linear Search benchmarks |
| `POST /api/songs` | Adds a track (with optional Supabase Storage upload for signed-in users) |
| `POST /api/songs/:id/like` | Toggles liked status for a track |
| `POST /api/playlists` | Creates a new playlist |
| `POST /api/queue/priority` | Adds a track to **Next Playing** (Max-Heap) |
| `POST /api/playback/play` / `toggle` / `next` / `prev` | Playback controls and queue/playlist advancement |

---

## Local Development

### Prerequisites

- **Node.js 18+** & **npm** (for Vercel/TypeScript API)
- **g++ (C++14)** on Windows (optional, for building `soundspace.exe` locally)

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env` (already ignored by `.gitignore`) and fill in your credentials:

```env
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
GOOGLE_CLIENT_ID=your_google_oauth_client_id
```

### 3. Setup Supabase Schema

Run [`supabase/schema.sql`](supabase/schema.sql) in your Supabase **SQL Editor** to create `public.users`, `public.user_states`, and the `soundspace-audio` storage bucket.

### 4. Typecheck & Run

```bash
# TypeScript check for Vercel API
npx tsc --noEmit

# Build & run local C++14 DSA server (Windows)
mingw32-make
./soundspace.exe
```

---

## Project Structure

```text
.
├── api/
│   └── index.ts                # TypeScript + Node.js Vercel serverless API & Supabase adapter
├── public/
│   ├── index.html              # App shell, desktop & mobile Spotify-style navigation
│   ├── styles.css              # Obsidian theme + responsive mobile layout
│   ├── app.js                  # Frontend state, audio/YT player, lyrics, DSA inspector
│   ├── audio/                  # Local sample MP3 tracks
│   └── covers/                 # Album artwork (WebP)
├── src/
│   ├── core/                   # C++14 SoundSpaceEngine, Persistence, Benchmark
│   ├── server/                 # C++14 HTTP server
│   └── main.cpp                # Desktop server entry point
├── supabase/
│   └── schema.sql              # PostgreSQL tables & Storage bucket setup
├── tests/
│   └── dsa_tests.cpp           # C++ DSA unit tests
├── data/                       # Local library & audio files
├── package.json
├── tsconfig.json
└── vercel.json
```

---

## Deployment

Deployed on **Vercel** at [soundspace-dsa.vercel.app](https://soundspace-dsa.vercel.app/).

Required **Vercel Environment Variables** (Production):
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `GOOGLE_CLIENT_ID`
