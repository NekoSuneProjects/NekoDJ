/**
 * Headless AFK DJ simulation: 10 minutes of a session in a fraction of a second.
 * Run with: npm run demo
 */
import { DjSession } from '../src/index.ts';
import type { Track } from '../src/index.ts';

const t = (id: string, title: string, bpm: number, key: string, energy: number, genre = 'House', extra: Partial<Track> = {}): Track =>
  ({ id, title, artist: 'Demo Artist', durationSec: 150, source: 'local', bpm, key, energy, genre, analysisConfidence: 0.8, ...extra });

const session = new DjSession({
  tracks: [
    t('1', 'Neon Fox', 122, '8A', 0.5),
    t('2', 'Tail Lights', 124, '9A', 0.6),
    t('3', 'Midnight Den', 124, '8B', 0.55),
    t('4', 'Kitsune Run', 126, '10A', 0.7),
    t('5', 'Moonlit Paws', 123, '7A', 0.5),
    t('6', 'Hard Bark', 140, '3A', 0.9, 'Techno'),
    t('7', 'Explicit Edit', 124, '8A', 0.6, 'House', { explicit: true }),
    t('8', 'Offline Gem', 124, '8A', 0.6, 'House', { available: false }),
  ],
  autodj: { transitionSec: 12 },
  afk: { durationSec: 600, allowedGenres: ['house'], bpmRange: [118, 130], allowExplicit: false },
});

session.afk.enable();
for (let s = 0; s < 660; s += 0.5) {
  session.tick(0.5);
  await new Promise((r) => setImmediate(r));
}

console.log('— AFK log —');
for (const e of session.afk.log()) console.log(`[${(e.elapsedSec / 60).toFixed(1)} min] ${e.kind}: ${e.message}`);
console.log('\n— AutoDJ log —');
for (const e of session.autodj.log()) console.log(`${e.kind}: ${e.message}`);
console.log('\n— Played —');
for (const tr of session.engine.snapshot().history) console.log(`${tr.title} (${tr.bpm} BPM, ${tr.key})`);
console.log(`\nAFK status: ${session.afk.status}`);
