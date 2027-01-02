/** Easy has to be easy: somebody on their first evening against three bots. The exact numbers come from npm run balance -- --beginner. */
import { expect, test } from 'vitest';
import { ARENAS, botInput, createBrain, stepWorld, type Grade } from '../../../src/sim';
import { beginnerInput, createBeginner } from '../../../tools/beginner';
import { start } from './many';

const ROUNDS = 40 * ARENAS.length;
function evening(grade: Grade): { wins: number; seconds: number; hunted: number } {
  const lasted: number[] = [];
  let wins = 0, hunted = 0, steps = 0;
  for (let seed = 0; seed < ROUNDS; seed++) {
    const world = start(4, seed), me = createBeginner(seed), brains = world.fighters.map((f) => createBrain(grade, seed * 10 + f.id));
    while (world.phase !== 'over') {
      stepWorld(world, world.fighters.map((f) => (f.id ? botInput(world, f.id, brains[f.id]!) : beginnerInput(world, 0, me))));
      if (world.phase !== 'fight' || world.fighters.some((f) => f.state === 'dead')) continue;
      steps++;
      if (brains.slice(1).every((b) => b.foe === 0)) hunted++;
    }
    lasted.push(world.step / 60 - 2.5);
    if (world.winner === 0) wins++;
  }
  return { wins: wins / ROUNDS, seconds: lasted.sort((a, b) => a - b)[ROUNDS / 2]!, hunted: hunted / steps };
}

test('a beginner wins nearly every other round against three easy bots, and does not wait for long', { timeout: 120_000 }, () => {
  const { wins, seconds, hunted } = evening('easy');
  expect(wins).toBeGreaterThan(0.38);
  expect(wins).toBeLessThan(0.58);
  expect(seconds).toBeLessThan(33);
  expect(hunted).toBeLessThan(0.05);                // never all of them after the same one
});

test('middle is the step in between, and against hard bots a beginner hardly ever wins', { timeout: 120_000 }, () => {
  const { wins } = evening('middle');
  expect(wins).toBeGreaterThan(0.08);
  expect(wins).toBeLessThan(0.2);
  expect(evening('hard').wins).toBeLessThan(0.05);
});

test('two easy bots go for each other: the edge seldom closes', { timeout: 120_000 }, () => {
  let closed = 0;
  for (let seed = 0; seed < ROUNDS; seed++) {
    const world = start(2, seed), brains = world.fighters.map((f) => createBrain('easy', seed * 10 + f.id));
    while (world.phase !== 'over') stepWorld(world, world.fighters.map((f) => botInput(world, f.id, brains[f.id]!)));
    if (world.edge) closed++;
  }
  expect(closed / ROUNDS).toBeLessThan(0.3);        // about 0.2
});
