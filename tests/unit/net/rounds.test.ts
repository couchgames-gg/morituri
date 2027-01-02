/** Every round begins at step 0, and what bots remember counts in steps: nothing of it may come along from the round before. */
import { expect, test } from 'vitest';
import { ARENAS, numbers, type Person } from '../../../src/sim';
import { createStage, tick } from '../../../src/net/stage';

test('in every round of a match bots look for somebody anew, and strike as soon as in the first one', { timeout: 120_000 }, () => {
  const people = Array.from({ length: 4 }, (_, i): Person => ({ id: `bot-${i}`, name: '', color: '#000000', bot: true }));
  /** Strikes and rounds: the first one of a match, and all others */
  const strikes = [0, 0], rounds = [0, 0], seeds = new Set<number>();
  let latest = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const stage = createStage();
    let round = 0;
    tick(stage, { acts: [{ t: 'start', match: { goal: { kind: 'first', rounds: 3 }, arenas: ARENAS.map((a) => a.id), seed: seed * 1000 }, people, grade: 'middle' }] });
    while (!stage.match!.winner) {
      const later = stage.match!.round ? 1 : 0;
      tick(stage, {}, (e) => { if (e.type === 'swing') strikes[later]!++; });
      const { world, brains } = stage;
      if (world!.phase !== 'fight') continue;
      if (stage.round !== round) { round = stage.round; rounds[later]!++; seeds.add(brains['bot-0']!.rng.state); }
      for (const f of world!.fighters) if (f.state !== 'dead') latest = Math.max(latest, brains[f.person]!.until - world!.step);
    }
  }
  expect(latest).toBeLessThanOrEqual(1.3 * numbers.STEPS_PER_SECOND);      // the longest time between two thoughts
  expect(strikes[1]! / rounds[1]!).toBeGreaterThan((strikes[0]! / rounds[0]!) * 0.7);
  expect(seeds.size).toBe(rounds[0]! + rounds[1]!);                        // not the same thoughts in every round either
});
