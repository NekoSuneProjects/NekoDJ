# NekoDJ

An open-source four-deck DJ workstation, built around stable playback first and optional AI assistance second.

> **Status: early (v0.2).** You can load local music, play and mix it on four decks in the browser, run AutoDJ and AI AFK mode. There's no streaming, broadcasting, microphone or recording yet. See [TODO.md](TODO.md) for the roadmap.

## Try it

Requires Node.js 23.6+ and Chrome or Edge.

```sh
npm install
npm start         # opens a dev server at http://localhost:5173
```

1. Click **Click to start audio** (browsers need a click before playing sound).
2. **Library**: add music in any of these ways (subfolders are included):
   - **Add files…**: pick one or more files.
   - **Add folder…**: pick a folder in the browser.
   - **Folder path**: type a path such as `D:\Music` and press Enter (needs `npm start`).
   - Drag files or folders onto the page.

   Files stay on your computer, and BPM is detected locally. The library is **saved in the browser** (IndexedDB), so it comes back after a reload without re-analysing. Adding the same files or folder again skips what's already there, and **Rescan** imports only new files.
3. Press **A** / **B** on a track to load it on a deck, then ▶. Use tempo, EQ, volume, the crossfader, **SYNC** and **CUE/SET**. Click the waveform to seek.
4. **Queue & AutoDJ**: queue tracks and start AutoDJ for automatic crossfades.
5. **AI Assistant**: ranked next-track suggestions with reasons, warnings and confidence. Nothing changes until you press **Accept**.
6. **AFK DJ**: set limits, enable AFK mode, and walk away. **Stop AI** (or Ctrl+Shift+X) locks the AI out while the music keeps playing; the takeover hotkey (default Ctrl+Shift+T) hands everything back to you.
7. **Action Log**: every change, who made it (you, AutoDJ or AI), and whether it was allowed.

`npm run build` produces a static build; open `ui/index.html` directly.

Other scripts: `npm test` (55 tests), `npm run typecheck`, `npm run demo` (headless 10-minute AFK simulation).

## What's inside

| Module | What it does |
|---|---|
| `src/engine` | Headless four-deck engine (A–D): load, play/pause, seek, cue points, tempo, channel gain, 3-band EQ, crossfader with constant-power curve and per-deck side assignment, buffering state, track history. Validates every value. |
| `src/audio` | Web Audio renderer that follows the engine: per-deck EQ → fader → meter chain, master limiter, drift/seek resync (`sync.ts`, pure and tested), and a local track store that keeps only a few decoded tracks in memory. |
| `src/actions` | **Permission-based action system.** Every change from the UI, AutoDJ or AI goes through `ActionGateway`: permission check → validation → apply → audit log. The AI starts with **no** permissions. Recommendations are a separate type and change nothing until a user accepts them. |
| `src/autodj` | Deterministic two-deck AutoDJ: plays the queue, crossfades, beatmatches within a pitch limit (half/double time aware), skips unavailable tracks, takes over a playing deck without interrupting it. Works with no AI at all. |
| `src/ai/afk.ts` | **AFK DJ mode.** An AI planner curates the queue within user limits while AutoDJ performs the mix. Emergency stop, takeover hotkey, planner timeouts, validation of AI picks, activity log, automatic fallback to AutoDJ. |
| `src/ai/planner.ts` | Backend-independent `AiPlanner` interface plus a local, offline `HeuristicPlanner`. No cloud AI is required. |
| `src/analysis` | Local BPM detection (onset envelope + autocorrelation) with confidence, waveform overviews, BPM/Camelot key/energy compatibility scoring and transition warnings. |
| `ui/` | Plain TypeScript + DOM interface, bundled with esbuild. Saved library in IndexedDB (`ui/persist.ts`). |
| `scripts/server.ts` | Local server used by `npm start`. Serves the UI and imports music by folder path. Listens on 127.0.0.1 only, requires an app header and a localhost Host header, and serves only audio files inside folders you added. |

## Design rules

- **Playback beats AI.** If the AI times out, errors or suggests something outside the user's limits, AFK mode hands over to AutoDJ and the music continues.
- **AI never touches the engine directly.** It submits actions as actor `ai` through the gateway, and only with permissions it has been granted. In AFK mode that is `queue.edit` only; AutoDJ performs the mix.
- **Sensitive permissions** (`playlist.edit`, `broadcast.control`, `microphone.control`) are never granted to automation by default.
- **No blocking work on the audio path.** Planners are asynchronous with timeouts; `tick()` never waits on them.
- **Uncertain analysis is labelled as uncertain.** Scores come with confidence and reasons.

## Known limitations

- Runs in the browser (Chrome/Edge). No desktop wrapper yet, and only one audio output, so there is **no headphone cueing** yet.
- Local files only. The library (tracks, BPM, waveforms, keys, genres, folders) is saved; cue points, queue and settings are not yet.
- Folders picked in the browser may need one click on **Reconnect** after a browser restart (a browser security rule). Folder-path imports reconnect automatically while `npm start` is running. In browsers without the File System Access API (e.g. Firefox), picked files are remembered but must be added again to play; they are re-linked, not re-analysed.
- **Key is not detected**: type keys into the Library to get harmonic suggestions. Genre and energy are also manual or missing.
- BPM detection can report half or double tempo (e.g. 87 for a 174 DnB track) and assumes a steady tempo. There are no beat grids, so **SYNC matches tempo, not phase**.
- AutoDJ uses decks A and B with a fixed-length crossfade: no phrase alignment, EQ or filter transitions.
- AFK settings for microphone, playlist and broadcast control are stored but have nothing to act on yet.
- The only bundled planner is heuristic. LLM-backed planners can plug into `AiPlanner`, but none ships yet.
- No streaming providers, broadcasting (Icecast/Shoutcast), microphone, sampler, recording, scheduling or MIDI yet.

## License

MIT
