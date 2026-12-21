# NekoDJ

An open-source four-deck DJ workstation, built around stable playback first and optional AI assistance second.

> **Status: early core (v0.1).** This repository currently contains the headless control core: deck/mixer state, a permission-gated action system, AutoDJ, AI AFK mode and track compatibility scoring. **There is no audio output, UI, streaming provider or broadcasting yet.** See [TODO.md](TODO.md) for the roadmap.

## What works today

| Module | What it does |
|---|---|
| `src/engine` | Headless four-deck engine (A–D): load, play/pause, seek, cue points, tempo, channel gain, 3-band EQ, crossfader with constant-power curve and per-deck side assignment, track history. Validates every value. |
| `src/actions` | **Permission-based action system.** Every change from the UI, AutoDJ or AI goes through `ActionGateway`: permission check → validation → apply → audit log. The AI starts with **no** permissions. Recommendations are a separate type and change nothing until a user accepts them. |
| `src/autodj` | Deterministic two-deck AutoDJ: plays the queue, crossfades, beatmatches within a pitch limit (half/double time aware), skips unavailable tracks, takes over a playing deck without interrupting it. Works with no AI at all. |
| `src/ai/afk.ts` | **AFK DJ mode.** An AI planner curates the queue within user limits (providers, genres, BPM range, energy range, explicit content, no-repeat window, duration, max transition length) while AutoDJ performs the mix. Includes emergency stop, manual takeover hotkey, planner timeouts, validation of AI picks, an action log, and automatic fallback to plain AutoDJ when the AI fails. |
| `src/ai/planner.ts` | Backend-independent `AiPlanner` interface, plus a local, offline `HeuristicPlanner`. No cloud AI is required. |
| `src/analysis` | BPM and Camelot-wheel key compatibility, energy matching, transition warnings. Every score carries a **confidence** value that drops when analysis data is missing or uncertain. |

## Quick start

Requires Node.js 23.6+ (runs TypeScript directly; no build step).

```sh
npm install
npm test          # 35 tests: engine, routing, permissions, AutoDJ, AFK, recovery
npm run typecheck
npm run demo      # simulates 10 minutes of AFK DJing headlessly
```

```ts
import { DjSession } from './src/index.ts';

const s = new DjSession({ tracks, afk: { allowedGenres: ['house'], bpmRange: [118, 130] } });
s.afk.enable();
setInterval(() => s.tick(0.05), 50); // control-rate scheduler, never the audio callback
// s.afk.emergencyStop();  s.afk.handleHotkey('Ctrl+Shift+T');
```

## Design rules

- **Playback beats AI.** If the AI times out, errors or suggests something outside the user's limits, AFK mode hands over to AutoDJ and the music continues.
- **AI never touches the engine directly.** It submits actions as actor `ai` through the gateway, and only with permissions it has been granted. In AFK mode that is `queue.edit` only; AutoDJ performs the mix.
- **Sensitive permissions** (`playlist.edit`, `broadcast.control`, `microphone.control`) are never granted to automation by default.
- **No blocking work on the audio path.** Planners are asynchronous with timeouts; `tick()` never waits on them.
- **Uncertain analysis is labelled as uncertain.** Scores come with confidence and reasons.

## Known limitations

- No audio backend: the engine tracks state and time but does not decode or output sound yet.
- No UI, music providers, broadcasting, microphone, sampler, recording or radio scheduling yet.
- AutoDJ uses decks A and B only. It mixes on a fixed crossfade with no phrase alignment, EQ or filter transitions.
- AFK settings for microphone announcements, playlist changes and broadcast changes are stored but not yet enforced, because those subsystems don't exist yet.
- The only bundled planner is heuristic. LLM-backed planners plug into `AiPlanner` but none ships yet.
- Compatibility scoring depends on BPM/key/energy metadata. There is no audio analysis yet.

## License

MIT
