# NekoDJ TODO

## Advanced AI DJ, Microphone, Automation & DJ Academy Expansion

Extend NekoDJ into an advanced AI-assisted DJ and broadcasting platform.

These features must work with the existing four-deck audio engine, AutoDJ, streaming provider architecture, music library and broadcasting subsystem. Do not build disconnected mockups.

---

### Progress

**v0.1:** headless four-deck engine, permission-gated `ActionGateway` with audit log, deterministic AutoDJ, AFK mode with emergency stop, takeover hotkey and AutoDJ fallback, BPM/key/energy compatibility scoring with confidence.

**v0.2:** playable browser app (`npm start`). Web Audio output with per-deck EQ, fader, crossfader and master limiter; local file library with drag and drop; local BPM detection; waveforms; four deck UIs (play, cue, seek, tempo, sync, EQ, volume, crossfader side); Queue & AutoDJ, AI Assistant (accept/queue suggestions), AFK DJ and Action Log tabs. 52 tests plus a headless-browser smoke test.

**v0.3:** add files, whole folders (recursive) or a typed folder path; drag and drop folders; the library is saved in IndexedDB and restored without re-analysis; duplicates are skipped; folder rescan imports only new files; reconnect flow for browser folder access; remove tracks/folders, clear library; local server with path-import API and security tests.

**Next up (core):**
- [x] Persist the library between sessions (IndexedDB)
- [ ] Persist cues, queue and settings
- [ ] Headphone cue / second output device (`AudioContext.setSinkId`)
- [ ] Key detection
- [ ] Beat grids and phase-aligned sync
- [ ] Desktop wrapper (Electron or Tauri)
- [ ] Hot cues and loops
- [ ] Move BPM analysis into a Web Worker

---

### A. AI DJ Assistant

Build a modular AI DJ assistant that understands the current DJ session and helps with real-time mixing decisions.

**Authorised application state it can read:**
- [x] Current tracks on all four decks
- [x] Playback positions
- [x] BPM
- [x] Musical key
- [ ] Beat grids
- [x] Cue points
- [ ] Current playlist
- [x] Track history
- [x] Music source availability
- [x] Mixer state
- [ ] Broadcasting status
- [x] Audio levels

**Capabilities:**
- [x] Recommend the next track (local heuristic ranking with reasons and confidence)
- [ ] Search connected music providers
- [x] Compare track BPM and musical key
- [ ] Analyse transitions
- [ ] Recommend cue points
- [x] Prepare tracks on available decks (accepted suggestions load on a free deck and match tempo)
- [ ] Recommend loops
- [ ] Suggest EQ adjustments
- [ ] Recommend effects
- [x] Detect unsuitable transitions
- [ ] Assist with playlist management
- [ ] Explain DJ techniques
- [ ] Respond to natural-language commands

**Rules:**
- [x] Clearly separate recommendations from actions the AI actually performs
- [x] Never run sensitive actions without the right user permission

---

### B. AI AFK DJ Mode

A dedicated AFK DJ mode. When it is on, the AI assistant may operate the DJ engine within configurable permissions.

**Capabilities:**
- [x] Select upcoming tracks
- [x] Load tracks onto available decks
- [ ] Analyse tracks
- [ ] Set temporary cue points
- [x] Prepare transitions
- [x] Beatmatch tracks
- [x] Perform automatic mixing
- [x] Adjust channel levels
- [x] Control crossfading
- [x] Manage the AutoDJ queue
- [x] Recover from unavailable tracks
- [x] Maintain continuous playback

**User-configurable settings:**
- [x] AFK duration
- [x] Allowed music providers
- [x] Allowed genres
- [x] BPM range
- [x] Energy range
- [x] Maximum transition duration
- [x] Explicit tracks allowed (yes/no)
- [ ] Microphone announcements allowed (yes/no) (setting stored, enforced once the microphone subsystem exists)
- [ ] AI may change playlists (yes/no) (setting stored, not enforced yet)
- [ ] AI may change broadcast settings (yes/no) (setting stored, not enforced yet)
- [x] Manual takeover hotkey

**Safety:**
- [x] Emergency stop button
- [x] AI monitors its own actions and keeps a history of changes
- [x] If AI fails, hand over safely to ordinary AutoDJ

---

### C. AI Voice Assistant

Optional voice interaction.

Example commands:
- "Find the next song."
- "Prepare Deck B."
- "Make the transition smoother."
- "Switch to a faster genre."
- "Enable AFK mode."
- "Pause the microphone."
- "Start broadcasting."
- "Show me my current BPM."

- [ ] Speech recognition
- [ ] Optional text-to-speech
- [ ] Voice input off by default; must be explicitly enabled
- [ ] Respect microphone permissions

---

### D. Microphone Studio

A professional microphone subsystem with support for multiple input devices.

**Features:**
- [ ] Input selection
- [ ] Input gain
- [ ] Three-band EQ
- [ ] Compressor
- [ ] Limiter
- [ ] Noise gate
- [ ] Noise suppression
- [ ] Reverb
- [ ] Echo
- [ ] Delay
- [ ] Voice monitoring
- [ ] Push-to-talk
- [ ] Configurable hotkeys
- [ ] Automatic microphone ducking
- [ ] Independent microphone volume
- [ ] Microphone recording
- [ ] Multiple microphone profiles

**Independent routing to:**
- [ ] Main output
- [ ] Headphones
- [ ] Icecast
- [ ] Shoutcast
- [ ] OBS
- [ ] Virtual audio devices
- [ ] VRChat-compatible audio routing

- [ ] Prevent audio feedback and microphone loops

---

### E. DJ Academy

A dedicated learning and training section.

**Structured lessons:**
- [ ] DJ software basics
- [x] BPM
- [ ] Beat grids
- [ ] Beatmatching
- [ ] Phrase matching
- [ ] EQ
- [ ] Crossfading
- [ ] Hot cues
- [ ] Loops
- [ ] Effects
- [ ] Four-deck mixing
- [ ] Radio broadcasting
- [ ] Microphone techniques
- [ ] Playlist preparation

**Includes:**
- [ ] Interactive lessons
- [ ] Practice sessions
- [ ] Tutorial overlays
- [ ] Track alignment exercises
- [ ] Transition challenges
- [ ] BPM exercises
- [ ] Cue-point exercises
- [ ] Progress tracking
- [ ] Training achievements
- [ ] Beginner, intermediate and advanced difficulty

- [ ] Practice mode that never broadcasts or changes real playlists
- [ ] AI assistant explains why particular mixing decisions work

---

### F. Advanced Music Analysis

An optional music analysis subsystem.

- [ ] Research suitable open-source audio analysis libraries

**Features:**
- [x] BPM detection
- [ ] Beat detection (tempo only so far, no beat positions)
- [ ] Beat-grid generation
- [ ] Key detection
- [ ] Genre classification
- [ ] Mood classification
- [ ] Energy analysis
- [ ] Vocal detection
- [ ] Instrumental detection
- [ ] Intro detection
- [ ] Outro detection
- [ ] Drop detection
- [ ] Breakdown detection
- [ ] Phrase analysis
- [x] Track compatibility scoring

**Rules:**
- [x] Show confidence scores
- [x] Never present uncertain AI analysis as guaranteed truth
- [ ] Prefer local processing where practical
- [ ] Make resource-heavy AI features optional

---

### G. Sampler and Soundboard

A professional sampler subsystem.

- [ ] Multiple sample slots
- [ ] Independent volume
- [ ] Sample looping
- [ ] One-shot playback
- [ ] Trigger controls
- [ ] Hotkeys
- [ ] MIDI triggers
- [ ] Sound effect libraries
- [ ] Custom samples
- [ ] Jingles
- [ ] Station IDs
- [ ] Transition sounds
- [ ] Load samples from authorised local and remote sources

---

### H. Recording Studio

- [ ] Record complete DJ sessions
- [ ] Record master output
- [ ] Optional microphone recording
- [ ] Configurable audio formats
- [ ] Configurable bitrate
- [ ] Recording duration
- [ ] Recording file management
- [ ] Track history integration
- [ ] Metadata tagging

**Rules:**
- [ ] Keep recording permission separate from playback permission for protected streaming sources
- [ ] Never record DRM-protected content through an interception workaround

---

### I. Radio Automation and Scheduling

A dedicated radio automation system.

- [ ] Scheduled playlists
- [ ] Scheduled DJ sessions
- [ ] Scheduled station announcements
- [ ] Automatic track rotation
- [ ] Time-based music categories
- [ ] Radio jingles
- [ ] Station IDs
- [ ] Emergency backup playlists
- [ ] Automatic recovery after crashes
- [ ] Broadcasting health monitoring
- [ ] Integrate with Icecast 2
- [ ] Integrate with Shoutcast v1/v2

---

### J. Listener Interaction

Optional listener interaction features.

- [ ] Track requests
- [ ] Request queue
- [ ] Song voting
- [ ] Listener messages
- [ ] DJ announcements
- [ ] Currently playing metadata
- [ ] Public track history
- [ ] Optional web request interface
- [ ] Permission-controlled API for external integrations

---

### K. Session Management

- [ ] Saved DJ sessions
- [ ] Deck restoration
- [ ] Mixer profiles
- [ ] Audio routing profiles
- [ ] Effects presets
- [ ] MIDI mapping profiles
- [ ] AutoDJ configurations
- [ ] Broadcasting profiles
- [ ] User-defined workspace layouts
- [ ] Safe recovery after application crashes

---

### L. AI Architecture

- [ ] Provider-independent AI architecture (`AiPlanner` interface + local heuristic planner done; model backends to do)
- [ ] Configurable backend: local AI models
- [ ] Configurable backend: compatible remote AI APIs
- [ ] Configurable backend: optional speech recognition
- [ ] Configurable backend: optional text-to-speech
- [x] Cloud AI is never mandatory
- [x] DJ engine keeps working with all AI providers disconnected
- [x] No blocking AI operations inside audio callbacks
- [x] Permission-based action system that validates actions before they reach the audio engine

---

### M. User Experience

New navigation sections:
- [x] AI DJ Assistant
- [x] AFK DJ
- [ ] DJ Academy
- [ ] Microphone Studio
- [ ] Sampler
- [ ] Recording Studio
- [ ] Radio Automation
- [ ] Listener Requests
- [ ] Session Manager

- [x] Keep the original four-deck workspace accessible

---

### N. Implementation Requirements

- [x] Inspect the existing architecture before implementing (none existed; started from a headless core)
- [ ] Don't rewrite working subsystems unnecessarily
- [x] Build features as independent modules
- [ ] Automated tests: audio routing
- [x] Automated tests: deck control
- [x] Automated tests: automation
- [x] Automated tests: permissions
- [x] Automated tests: recovery
- [x] Document limitations honestly
- [x] Put stable playback and safe broadcasting ahead of advanced AI features

---

**Final objective:** a complete open-source DJ workstation with human-operated mixing, automated DJ operation, AI assistance, educational tools, microphone processing, recording and professional radio automation.
