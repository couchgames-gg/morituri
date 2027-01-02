import { expect, test } from 'vitest';
import { ARENAS, botInput, createBrain, emptyInput, isOpen, numbers, stepWorld, WEAPONS, wrapDelta, type Brain, type GameEvent, type Grade } from '../../../src/sim';
import { fight, go, THROW } from './help';
import { atan2, cos, sin } from '../../../src/sim/math';
import { brainsOf, playBots, start } from './many';

/** Nothing here may fail only because a machine is slow */
const SLOW = { timeout: 120_000 };

test('the same seed twice is exactly the same round, in all arenas and both sizes', SLOW, () => {
  for (const people of [4, 8]) for (let seed = 0; seed < ARENAS.length; seed++) {
    // Step by step in turns, so that nothing one world leaves behind goes unnoticed in the other one
    const both = [0, 1].map(() => { const world = start(people, seed); return { world, brains: brainsOf(world, seed) }; });
    for (let i = 0; i < 1200; i++) for (const { world, brains } of both) stepWorld(world, world.fighters.map((f) => botInput(world, f.id, brains[f.id]!)));
    expect(both[0]).toEqual(both[1]);
  }
});

test('bots never change the world, and nothing in it is anything but plain data', () => {
  const world = start(8, 3), brain = createBrain('hard', 1);
  for (let i = 0; i < 1200; i++) stepWorld(world, []);
  const before = JSON.stringify(world);
  for (const f of world.fighters) botInput(world, f.id, brain);
  expect(JSON.stringify(world)).toBe(before);
  expect(JSON.parse(before)).toEqual(world);
});

/** What the processor needs for it. Compared with a fixed sum and not with a clock: a slow machine is slow at both. */
const cost = (what: () => void): number => { const before = process.cpuUsage().user; what(); return process.cpuUsage().user - before; };
let kept = 0;
const sum = (): void => { for (let i = 0; i < 2e6; i++) kept += atan2(sin(i % 100), cos(i % 77)); };
test('a round of eight takes little time', SLOW, () => {
  const rounds = (from: number): void => { for (let seed = from; seed < from + 5; seed++) playBots(start(8, seed), seed, false); };
  rounds(0);
  sum();
  // In turns and the best of four, because others work beside it. It is 1.1 to 1.4 now.
  const ratios = [5, 10, 15, 20].map((from) => cost(() => rounds(from)) / cost(sum));
  expect(kept).not.toBeNaN();                       // or the sum would be left out
  expect(Math.min(...ratios)).toBeLessThan(8);
});

const DELAYS: [Grade, number][] = [['easy', 0.45], ['middle', 0.35], ['hard', 0.18]];
test.each(DELAYS)('%s bots see a strike only after %f s', (grade, delay) => {
  const inputAt = (time: number, state: 'strike' | 'free', seed: number) => {
    const world = fight([{ x: 5, right: 'roundShield' }, { x: 6.8, angle: Math.PI, both: 'greatsword' }]);
    Object.assign(world.fighters[1]!, state === 'strike' ? { state, time, phase: 'windup' } : { state, time });
    return botInput(world, 0, { ...createBrain(grade, seed), foe: 1, until: 999 });
  };
  const seeds = Array.from({ length: 40 }, (_, i) => i);
  for (const seed of seeds) expect(inputAt(delay - 0.02, 'strike', seed)).toEqual(inputAt(delay - 0.02, 'free', seed));
  expect(seeds.some((seed) => JSON.stringify(inputAt(delay + 0.02, 'strike', seed)) !== JSON.stringify(inputAt(delay + 0.02, 'free', seed)))).toBe(true);
});

test.each(DELAYS)('%s bots do nothing about a throw before %f s have gone since the arm went back', (grade, delay) => {
  for (let seed = 0; seed < 20; seed++) {
    const world = fight([{ x: 3, right: 'spear' }, { x: 12, angle: Math.PI }]), brain: Brain = createBrain(grade, seed);
    for (let i = 0; i / 60 < delay - 0.02; i++) {
      const input = botInput(world, 1, brain);
      expect(brain.answer).toBe(null);
      go(world, 1 / 60, THROW, input);
    }
  }
});

test('the better grade wins most duels', SLOW, () => {
  const wins: Record<string, number> = { easy: 0, middle: 0, hard: 0 };
  const duel = (a: Grade, b: Grade, seed: number): void => {
    const world = start(2, seed), grades = seed % 2 ? [a, b] : [b, a], brains = grades.map((g, i) => createBrain(g, seed * 10 + i));
    while (world.phase !== 'over') stepWorld(world, brains.map((brain, i) => botInput(world, i, brain)));
    if (world.winner >= 0) wins[grades[world.winner]!]!++;
  };
  for (const [worse, better] of [['easy', 'middle'], ['middle', 'hard'], ['easy', 'hard']] as const) {
    wins.easy = wins.middle = wins.hard = 0;
    for (let seed = 0; seed < 80; seed++) duel(worse, better, seed);
    expect(wins[better], `${worse} : ${better}`).toBeGreaterThan(wins[worse]! * 1.5);
  }
});

test.each(['easy', 'middle', 'hard'] as const)('%s bots keep moving, do not run against walls or into the closing edge, and miss as well', SLOW, (grade) => {
  let steps = 0, against = 0, closing = 0, outside = 0, longest = 0, swings = 0, hits = 0;
  for (let seed = 0; seed < 10 * ARENAS.length; seed++) {
    const world = start(4, seed), brains = world.fighters.map((f) => createBrain(grade, seed * 10 + f.id)), still = world.fighters.map(() => 0);
    while (world.phase !== 'over') {
      const inputs = world.fighters.map((f) => botInput(world, f.id, brains[f.id]!)), was = world.fighters.map(({ x, y }) => ({ x, y }));
      stepWorld(world, inputs);
      if (world.phase !== 'fight') continue;
      for (const e of world.events) { if (e.type === 'swing') swings++; if (e.type === 'hit' && !e.thrown) hits++; }
      for (const f of world.fighters) {
        if (f.state === 'dead') continue;
        if (world.edge) { closing++; if (!isOpen(world, f)) outside++; }
        const [dx, dy] = wrapDelta(world, f.x - was[f.id]!.x, f.y - was[f.id]!.y), stands = f.state === 'free' && Math.hypot(dx, dy) * 60 < 0.4;
        still[f.id] = stands ? still[f.id]! + 1 / 60 : 0;
        longest = Math.max(longest, still[f.id]!);
        steps++;
        if (stands && Math.hypot(inputs[f.id]!.moveX, inputs[f.id]!.moveY) > 0.5) against++;
      }
    }
  }
  expect(longest).toBeLessThan(2.5);                // seconds
  expect(against / steps).toBeLessThan(0.02);
  expect(outside / Math.max(1, closing)).toBeLessThan(0.05);
  expect(hits / swings).toBeLessThan(0.7);
});

test.each(['easy', 'middle', 'hard'] as const)('%s bots stay with what they have decided, and their bodies do not shake (#68)', SLOW, (grade) => {
  let steps = 0, wavers = 0, shakes = 0;
  for (let seed = 0; seed < 4 * ARENAS.length; seed++) {
    const world = start(4, seed), brains = world.fighters.map((f) => createBrain(grade, seed * 10 + f.id));
    const last = world.fighters.map(() => ({ moveX: 0, moveY: 0, toX: 0, toY: 0, at: -99, vx: 0, vy: 0, dx: 0, dy: 0, turns: [] as number[] }));
    while (world.phase !== 'over') {
      const inputs = world.fighters.map((f) => botInput(world, f.id, brains[f.id]!));
      stepWorld(world, inputs);
      for (const f of world.fighters) {
        const was = last[f.id]!, { moveX, moveY } = inputs[f.id]!, toX = moveX - was.moveX, toY = moveY - was.moveY, dx = f.vx - was.vx, dy = f.vy - was.vy, walks = f.state === 'free' || f.state === 'raise';
        if (walks) steps++;
        // Wants to go somewhere else, and a third of a second later back again
        if (Math.hypot(toX, toY) > 0.5) {
          if (walks && world.step - was.at <= 20 && toX * was.toX + toY * was.toY < 0) wavers++;
          Object.assign(was, { toX, toY, at: world.step });
        }
        // Three times in a third of a second another way than just before
        if (Math.hypot(dx, dy) > 0.3) {
          if (walks && dx * was.dx + dy * was.dy < 0) was.turns = [...was.turns, world.step].filter((n) => world.step - n < 20);
          if (was.turns.length > 2 && was.turns[was.turns.length - 1] === world.step) shakes++;
          Object.assign(was, { dx, dy });
        }
        Object.assign(was, { moveX, moveY, vx: f.vx, vy: f.vy });
      }
    }
  }
  // Each second. They were 1.5 to 2.1 and 0.7 to 1.9. Hard ones are at 0.80 to 0.92 now, depending on the seeds.
  expect(wavers / (steps / 60)).toBeLessThan(0.95);
  expect(shakes / (steps / 60)).toBeLessThan(0.45);
});

test.each(['easy', 'middle', 'hard'] as const)('whoever walks straight at %s bots gets at them (#51)', (grade) => {
  let soon = 0;
  for (let seed = 0; seed < 40; seed++) {
    const world = fight([{ x: 3, right: 'sword' }, { x: 9, angle: Math.PI, right: seed % 2 ? 'sword' : 'axe' }]), brain = createBrain(grade, seed), [me, bot] = world.fighters;
    for (let i = 0; i < 2 * 60; i++) {
      const [x, y] = wrapDelta(world, bot!.x - me!.x, bot!.y - me!.y), far = Math.hypot(x, y);
      if (far < 2) { soon++; break; }
      me!.safe = numbers.SAFE;
      stepWorld(world, [{ ...emptyInput(), moveX: x / far, moveY: y / far }, botInput(world, 1, brain)]);
    }
  }
  expect(soon).toBeGreaterThan(36);
});

test('rolling away is one answer among several, and never comes twice in a row (#51)', SLOW, () => {
  let rolls = 0, minutes = 0;
  for (let seed = 0; seed < 20; seed++) {
    const world = start(4, seed), brains = world.fighters.map((f) => createBrain('hard', seed * 10 + f.id)), last = world.fighters.map(() => -Infinity);
    while (world.phase !== 'over') {
      const lay = world.fighters.map((f) => f.state === 'down');
      stepWorld(world, world.fighters.map((f) => botInput(world, f.id, brains[f.id]!)));
      minutes += world.fighters.filter((f) => f.state !== 'dead').length / 3600;
      for (const e of world.events) {
        if (e.type !== 'roll') continue;
        if (!lay[e.who]) { rolls++; expect(world.step - last[e.who]!).toBeGreaterThan(2 * 60); }
        last[e.who] = world.step;
      }
    }
  }
  expect(rolls).toBeGreaterThan(0);
  expect(rolls / minutes).toBeLessThan(2);          // about 0.8, it was 2.5
});

test.each(['easy', 'middle', 'hard'] as const)('%s bots seldom jump onto somebody who has fallen, never next to a blade, and get up when one comes', (grade) => {
  const jumps = (guard: number): number => {
    let count = 0;
    for (let seed = 0; seed < 200; seed++) {
      const world = fight([{ x: 5 }, { x: 7 }, { x: guard, right: 'sword' }]), brain = { ...createBrain(grade, seed), foe: 1, until: 9999 };
      Object.assign(world.fighters[1]!, { state: 'down', lasts: numbers.DOWN });
      for (let i = 0; i < 150 && world.fighters[0]!.state === 'free'; i++) stepWorld(world, [botInput(world, 0, brain)]);
      if (world.fighters[0]!.state === 'jump') count++;
    }
    return count;
  };
  expect(jumps(14)).toBeGreaterThan(4);
  expect(jumps(14)).toBeLessThan(70);
  expect(jumps(8)).toBe(0);
  const sits = (guard: number): boolean => {
    const world = fight([{ x: 5 }, { x: 5 }, { x: guard, right: 'sword' }]);
    Object.assign(world.fighters[0]!, { state: 'pin', other: 1, lasts: numbers.PIN.every, time: 1 });
    Object.assign(world.fighters[1]!, { state: 'pinned', other: 0 });
    return botInput(world, 0, { ...createBrain(grade, 1), foe: 1, until: 9999 }).jump;
  };
  expect([sits(14), sits(7)]).toEqual([false, true]);
});

test('easy bots come with fists and shields first, and take a blade later than others', SLOW, () => {
  const first = { easy: [] as number[], middle: [] as number[] }, pushes = { easy: 0, middle: 0 }, minutes = { easy: 0, middle: 0 };
  for (const grade of ['easy', 'middle'] as const) for (let seed = 0; seed < 30; seed++) {
    const world = start(4, seed), brains = world.fighters.map((f) => createBrain(grade, seed * 10 + f.id)), has = new Set<number>();
    while (world.phase !== 'over') {
      stepWorld(world, world.fighters.map((f) => botInput(world, f.id, brains[f.id]!)));
      minutes[grade] += world.fighters.filter((f) => f.state !== 'dead').length / 3600;
      for (const e of world.events) {
        if (e.type === 'swing' && (e.kind === 'fist' || WEAPONS[e.kind].shield)) pushes[grade]++;
        if (e.type === 'pickup' && e.hand === 1 && e.kind !== 'stone' && !has.has(e.who)) { has.add(e.who); first[grade].push(world.time); }
      }
    }
  }
  const median = (list: number[]): number => list.sort((a, b) => a - b)[Math.floor(list.length / 2)]!;
  expect(median(first.easy)).toBeGreaterThan(median(first.middle) + 2);
  expect(pushes.easy / minutes.easy).toBeGreaterThan(pushes.middle / minutes.middle);
});

test('once only bots are left the round is soon over', SLOW, () => {
  const lasts: number[] = [];
  for (let seed = 0; seed < 60; seed++) {
    const world = start(4, seed), brains = world.fighters.map((f) => createBrain('easy', seed * 10 + f.id)), alone = (): boolean => world.phase === 'fight' && world.time > 10;
    while (world.phase !== 'over' && !alone()) stepWorld(world, world.fighters.map((f) => botInput(world, f.id, brains[f.id]!)));
    const from = world.step;
    while (world.phase !== 'over') stepWorld(world, world.fighters.map((f) => botInput(world, f.id, brains[f.id]!, true)));
    lasts.push((world.step - from) / 60);
  }
  expect(lasts.sort((a, b) => a - b)[53]).toBeLessThan(12);    // nine in ten, about 6 s
});

test('bots do everything the rules offer', SLOW, () => {
  const seen = new Set<string>();
  for (let seed = 0; seed < 30; seed++) {
    const world = start(8, seed), brains = world.fighters.map((f) => createBrain('hard', seed * 10 + f.id)), look = (e: GameEvent): string => (e.type === 'block' && e.perfect ? 'perfect' : e.type);
    while (world.phase !== 'over') { stepWorld(world, world.fighters.map((f) => botInput(world, f.id, brains[f.id]!))); for (const e of world.events) seen.add(look(e)); }
  }
  for (const what of ['throw', 'block', 'perfect', 'catch', 'deflect', 'clash', 'roll', 'jump', 'punch', 'edge', 'stoneThrown']) expect(seen, what).toContain(what);
});

test('easy bots raise their shield less often than better ones, hard ones know the right moment, and all of them take blade and shield (#73)', SLOW, () => {
  const blocks = { easy: 0, middle: 0, hard: 0 }, perfect = { ...blocks }, near = { ...blocks };
  for (const grade of ['easy', 'middle', 'hard'] as const) {
    let both = 0, alive = 0;
    for (let seed = 0; seed < 30; seed++) {
      const world = start(4, seed), brains = world.fighters.map((f) => createBrain(grade, seed * 10 + f.id)), up = world.fighters.map(() => false);
      while (world.phase !== 'over') {
        stepWorld(world, world.fighters.map((f) => botInput(world, f.id, brains[f.id]!)));
        for (const f of world.fighters) {
          const raised = f.state === 'raise';
          if (raised && !up[f.id]) blocks[grade]++;
          // Steps with a shield in the hand and somebody with a blade within 3 m
          if (f.holds[0] && WEAPONS[f.holds[0]].shield && world.fighters.some((o) => o !== f && o.state !== 'dead' && o.holds[1] && Math.hypot(...wrapDelta(world, o.x - f.x, o.y - f.y)) < 3)) near[grade]++;
          up[f.id] = raised;
          // 15 s: everybody had the time to find both
          if (world.time > 15 && f.state === 'free') { alive++; if (f.holds[0] && f.holds[1]) both++; }
        }
        for (const e of world.events) if (e.type === 'block' && e.perfect) perfect[grade]++;
      }
    }
    expect(both / alive, grade).toBeGreaterThan(0.5);
  }
  console.log(blocks, perfect, near);
  expect(blocks.easy / near.easy).toBeLessThan(blocks.middle / near.middle);
  expect(perfect.easy / blocks.easy).toBeLessThan(perfect.middle / blocks.middle);
  expect(perfect.middle / blocks.middle).toBeLessThan(perfect.hard / blocks.hard);
});
