/**
 * Whoever has no person. They get the whole world, but use only what a person would see on the screen, and only after the
 * delay of their grade: a strike, a throw or a fall counts for them once it is so old. What they do about it they decide
 * once, with mistakes, like a person whose finger has already moved.
 *
 * They come to fight. They walk up to somebody, stand there for a moment at the edge of their reach, then go in and strike: a person
 * can see it coming. Going back is short and has a reason (just struck, a strike comes, bare hands), and slower than a person walks
 * forward, so that everybody can be caught. A roll is one answer among several and never comes twice in a row. The grades differ in
 * how soon and how well they attack, less in how much they evade. If only bots are left they are `reckless`: nobody watches for long.
 */
import { lies } from './blows';
import { isOpen } from './edge';
import { CAN, guardOf, strikeOf, strikesWith } from './fighter';
import { hasRoom, wouldTake } from './hands';
import { atan2, cos, hypot, sin } from './math';
import { CATCH, DOWN, FLIGHT, JUMP, PERFECT, PIN, RADIUS, REST, ROLL_UP, SLOWED, STEP, STEPS_PER_SECOND, STONE, TURNS } from './numbers';
import { firstOnTheWay } from './paths';
import { between, createRng, random } from './rng';
import { firstWall, sees, turnTo, wrapDelta } from './space';
import type { Answer, Brain, Fighter, Grade, Input, Point, Thing, WeaponKind, World } from './types';
import { WEAPONS } from './weapons';
import { emptyInput } from './world';

interface Skill {
  delay: number;                                    // seconds until they see something
  strike: number;                                   // how likely in every step in which it makes sense
  answer: number;                                   // how often they do something about what comes at them
  fine: number;                                     // how often they try the difficult: catch, perfect block, knock away
  timing: number;                                   // seconds they are off with it
  error: number; slip: number;                      // metres and radians
  ahead: number;                                    // how much of the way that somebody will go until the blade is there they see: 0 nothing, 1 all of it
  bold: number;
  dozes: number;                                    // how often they have no idea for a moment
  waits: [number, number];                          // seconds they stand in reach until a strike comes
  rests: [number, number];                          // seconds after a strike, hit or miss, until they want to strike again. They stay where they are.
  finishes: number;                                 // how often they strike at somebody on the ground with a blade. Otherwise they wait until that one is up.
  jumps: number; misses: number;                    // how often they jump onto somebody who has fallen, and by how many radians they aim wrong at most
  wary: number;                                     // metres at which somebody who comes makes them get up from whom they sit on
  hopes: number;                                    // what is left of their wish to strike at a raised shield. Good ones wait for its end, or go around.
  guards: number;                                   // how often they think of raising a shield while somebody with a blade is near
  gentle: Gentle | null;                            // so that beginners can win: easy nearly every other round, middle one in eight
}
/** What makes somebody easy to play against without looking stupid: they give the other one time, and come one after the other */
interface Gentle {
  spares: number;                                   // seconds they leave somebody on the ground alone
  crowd: number;                                    // metres that somebody else next to a foe counts, so that they choose another one
  throws: number;                                   // so much rarer
  arms: [number, number];                           // seconds of the fight, somewhere in between, until they care for a blade. Before, they go for others with fists and shields.
  shoves: number;                                   // what is left of their waits and rests as long as they have no blade: a push is no death, so they may push often
  until: [number, number];                          // that, its waits and rests: up to so many seconds of the fight, nothing any more after so many, so that no round drags on
}
const patience = (world: World, { gentle }: Skill): number => (gentle ? Math.max(0, Math.min(1, (gentle.until[1] - world.time) / (gentle.until[1] - gentle.until[0]))) : 1);
const pairLeft = (world: World): boolean => world.fighters.filter((f) => f.state !== 'dead').length === 2;
/** What is left of waits and rests: less with time, and if only two are left, who then go for each other: else the edge would close too often */
const calm = (world: World, skill: Skill): number => patience(world, skill) * (skill.gentle && pairLeft(world) ? 0.7 : 1);
const SKILLS: Readonly<Record<Grade, Skill>> = {
  easy: { delay: 0.45, strike: 0.06, answer: 0.12, fine: 0.03, timing: 0.13, error: 0.7, slip: 0.25, ahead: 0, bold: 0.6, dozes: 0.25, waits: [0.85, 1.8], rests: [2.1, 3.2], finishes: 0.4, jumps: 0.13, misses: 1.2, wary: 2.2, hopes: 0.15, guards: 0.55, gentle: { spares: 1.5, crowd: 6.5, throws: 0.25, arms: [10, 20], shoves: 0.2, until: [30, 55] } },
  middle: { delay: 0.35, strike: 0.15, answer: 0.35, fine: 0.14, timing: 0.08, error: 0.3, slip: 0.12, ahead: 0.5, bold: 0.75, dozes: 0.1, waits: [0.5, 1.2], rests: [1.1, 2], finishes: 0.4, jumps: 0.17, misses: 1, wary: 2.8, hopes: 0.08, guards: 0.7, gentle: { spares: 0.7, crowd: 4, throws: 0.65, arms: [0, 0], shoves: 1, until: [18, 35] } },
  hard: { delay: 0.18, strike: 0.4, answer: 0.6, fine: 0.58, timing: 0.02, error: 0.05, slip: 0.02, ahead: 1, bold: 0.9, dozes: 0, waits: [0.2, 0.5], rests: [0.3, 0.7], finishes: 0.5, jumps: 0.22, misses: 0.8, wary: 3.4, hopes: 0, guards: 1, gentle: null },
};
/** Only bots are left: at the closest one, at once, and hardly a thought for what comes. The rests differ, or two of them would strike at the same moment for ever. */
const recklessly = (skill: Skill): Skill => ({ ...skill, strike: 0.4, answer: skill.answer * 0.3, error: 0.05, ahead: 1, bold: 1, dozes: 0, waits: [0, 0.1], rests: [0, 0.6], finishes: 1, guards: 0, gentle: null });
const RECKLESS: Readonly<Record<Grade, Skill>> = { easy: recklessly(SKILLS.easy), middle: recklessly(SKILLS.middle), hard: recklessly(SKILLS.hard) };
/** Seconds they go back after a strike: a step, and a smaller one if they are after somebody */
const STEP_BACK = { bold: 0.15, other: 0.35 };
/** What is left of their speed when they give way without such a reason, and with bare hands before a blade */
const YIELDS = { other: 0.1, bare: 0.5 };
/** Whoever has decided something about their way stays with it until it is clearly wrong. Decided anew in every step at one sharp limit, they would only step to and fro at it.
 *  Metres at which whoever has no idea begins to walk around the other one, and at which they come after them again */
const DOZES = { comes: 2.5, leaves: 3.6 };
/** By how many metres something else has to be better than what they already go to */
const KEPT = 1.5;
/** Steps for which somebody counts as hidden after a wall was between them, and for which they go around something on the same side */
const HIDDEN = 10, BEGUN = 30, ROUND = 45;
/** How much slower they get for every metre that is left to the distance they want to keep. Steeper than the feet can brake, and they walk past it, back, and past it again. */
const SLOWS = 1.2;
/** Metres from a box at which they wait until it opens, and how much stronger it pulls for every metre further away: enough to hold on to it when somebody comes */
const BOX = { keeps: 1.2, pulls: 2 };
/** Metres to the nearest one from which on they turn their back and look where they go, which is quicker, and at which they look at their foe again */
const RUNS = { from: 4.6, until: 3.6 };
/** Seconds from one roll to the next at least, whatever comes */
const ROLL_REST = 2.5;

/** For one round: the steps in it are those of the round */
export function createBrain(grade: Grade, seed: number): Brain {
  const rng = createRng(seed), arms = SKILLS[grade].gentle?.arms;
  return { ...BLANK, grade, rng, noticed: [], arms: arms?.[1] ? between(rng, ...arms) : 0 };
}
const BLANK: Omit<Brain, 'grade' | 'rng' | 'noticed' | 'arms'> = {
  foe: -1, until: 0, side: 1, bold: false, throws: false, dozes: false, open: 0, error: 0, slip: 0, back: 0, ready: 0, rolled: -999, pounce: null, answer: null, via: null, viaTo: null, viaUntil: 0, there: false, wants: '', hidden: 0, bend: 0, bendUntil: 0, turned: 0, runs: false,
};

type Way = [number, number];
const length = ([x, y]: Way): number => hypot(x, y);
const toward = (world: World, a: Point, b: Point): Way => wrapDelta(world, b.x - a.x, b.y - a.y);
const between2 = (world: World, a: Point, b: Point): number => length(toward(world, a, b));
const isBlade = (kind: WeaponKind | null): boolean => !!kind && !WEAPONS[kind].shield && kind !== 'stone';
const armed = (f: Fighter): boolean => isBlade(f.holds[1]);
const shielded = (f: Fighter): boolean => !!f.holds[0] && !!WEAPONS[f.holds[0]].shield;
/** What they strike with now */
const inUse = (f: Fighter): WeaponKind | null => f.holds[strikesWith(f)];
/** Whether a raised shield is no help against it */
const beatsShield = (kind: WeaponKind | null): boolean => !!kind && (WEAPONS[kind].breaksBlock || WEAPONS[kind].tearsShield);
/** What is left of waits and rests for whoever can only push */
const shoving = (f: Fighter, { gentle }: Skill): number => (gentle && !armed(f) ? gentle.shoves : 1);
/** Does not care for a blade yet, and is not afraid of one either */
const brawls = (world: World, f: Fighter, brain: Brain, { gentle }: Skill): boolean => !!gentle && !armed(f) && world.time < brain.arms;
/** How far somebody can strike now, to the middle of the other one */
const range = (f: Fighter): number => strikeOf(inUse(f)).reach + RADIUS;
/** Cannot do anything for a moment */
const helpless = (o: Fighter): boolean => o.phase === 'recover' || ['stagger', 'down', 'missed', 'getup', 'pin'].includes(o.state);

/** Once for every step. May change the brain, never the world. reckless: nobody but bots is left. */
export function botInput(world: World, who: number, brain: Brain, reckless = false): Input {
  const f = world.fighters[who]!, input = emptyInput(), skill = (reckless ? RECKLESS : SKILLS)[brain.grade];
  if (world.phase !== 'fight') return input;
  if (world.step >= brain.until || world.fighters[brain.foe]?.state === 'dead') think(world, f, brain, skill);
  const foe = world.fighters[brain.foe];
  if (!foe) return input;
  switch (f.state) {
    case 'dead': return fromAbove(world, f, foe, brain.grade === 'hard', input);
    case 'pin': return sitting(world, f, skill, input);
    case 'down': return rollUp(world, f, brain, skill, input);
    case 'pinned': case 'getup': case 'jump': case 'missed': case 'rising': return input;
    default: break;
  }
  look(world, brain);
  if (f.state === 'roll' && f.time < 0.1) brain.rolled = world.step;
  if (f.state === 'strike') {
    brain.back = world.step + Math.round((brain.bold ? STEP_BACK.bold : STEP_BACK.other) * STEPS_PER_SECOND);
    brain.ready = world.step + Math.round(between(brain.rng, ...skill.rests) * calm(world, skill) * shoving(f, skill) * STEPS_PER_SECOND);
  }
  if (thingComes(world, f, brain, skill, input) || strikeComes(world, f, brain, skill, input) || shadowAbove(world, f, brain, skill, input)) return input;
  const [x, y] = world.edge && !isOpen(world, f, 0.8) ? inwards(world, f, brain, input) : goal(world, f, foe, brain, skill, input);
  walk(world, f, brain, input, x, y);
  return input;
}

/** Whom they go for: near, not where all the others are, sooner somebody who is busy, and not always the same as everybody else */
function think(world: World, f: Fighter, brain: Brain, skill: Skill): void {
  const { rng } = brain;
  let least = Infinity, foe = -1;
  for (const o of world.fighters) {
    if (o === f || o.state === 'dead') continue;
    const crowd = world.fighters.filter((p) => p !== f && p !== o && p.state !== 'dead' && between2(world, p, o) < 3).length;
    const score = between2(world, f, o) + crowd * (skill.gentle?.crowd ?? 1.5) + between(rng, 0, 4) - (o.id === brain.foe ? 1.5 : 0) + (!armed(f) && armed(o) ? 3 : 0) - (o.time > skill.delay && helpless(o) ? 2 : 0);
    if (score < least) { least = score; foe = o.id; }
  }
  brain.foe = foe;
  brain.until = world.step + Math.round(between(rng, 0.5, 1.3) * STEPS_PER_SECOND);
  if (random(rng) < 0.4) brain.side = brain.side === 1 ? -1 : 1;
  brain.bold = random(rng) < skill.bold + world.time / 150;
  brain.throws = random(rng) < (shielded(f) && armed(f) ? 0.65 : 0.45) * (skill.gentle?.throws ?? 1);
  brain.dozes = random(rng) < skill.dozes;
  if (f.state === 'raise' && f.time > 1 && random(rng) < 0.6) brain.open = world.step + Math.round(between(rng, 0.4, 1) * STEPS_PER_SECOND);
  if (random(rng) >= skill.guards) brain.open = Math.max(brain.open, brain.until);
  brain.error = between(rng, -1, 1) * skill.error;
  brain.slip = between(rng, -1, 1) * skill.slip;
}
/** What flies, from when they could see it: an arm that goes back is seen as well */
function look(world: World, brain: Brain): void {
  const flying = world.things.filter((t) => t.mode === 'air' && !t.falls);
  brain.noticed = flying.map((t) => brain.noticed.find((n) => n.thing === t.id) ?? { thing: t.id, step: world.step - Math.round((t.crossed ? 0 : WEAPONS[t.kind].throw.windup) * STEPS_PER_SECOND) });
}

/** What to do about something is decided once, and comes at its time */
function decide(brain: Brain, skill: Skill, to: string, options: readonly (readonly [how: Answer, share: number, at: number])[]): NonNullable<Brain['answer']> {
  if (brain.answer?.to === to) return brain.answer;
  const { rng } = brain;
  let how: Answer = 'nothing', at = 0;
  if (random(rng) < skill.answer) {
    let dice = random(rng) * options.reduce((sum, [, share]) => sum + share, 0);
    for (const [name, share, when] of options) {
      dice -= share;
      if (dice >= 0) continue;
      how = name;
      at = when + between(rng, -1, 1) * skill.timing;
      break;
    }
  }
  return (brain.answer = { to, how, at });
}

function thingComes(world: World, f: Fighter, brain: Brain, skill: Skill, input: Input): boolean {
  for (const { thing, step } of brain.noticed) {
    if ((world.step - step) * STEP < skill.delay) continue;
    const t = world.things.find((o) => o.id === thing)!;
    if ((t.owner === f.id && !t.crossed) || t.passed.includes(f.id)) continue;
    const [dx, dy] = toward(world, t, f), speed = hypot(t.vx, t.vy), along = (dx * t.vx + dy * t.vy) / speed;
    const left = (along - RADIUS - FLIGHT.radius) / speed;
    if (along <= 0 || left > 0.7 || Math.abs(dx * t.vy - dy * t.vx) / speed > 1 || !sees(world.arena, t, f)) continue;
    const { how, at } = decide(brain, skill, `t${thing}.${t.crossed}`, answersToThing(f, t, skill, rested(world, brain)));
    if (how === 'nothing') continue;
    [input.lookX, input.lookY] = [-t.vx, -t.vy];
    if (left > at) { [input.moveX, input.moveY] = side(t.vx, t.vy, brain.side, 0.5); return true; }
    ANSWERS[how](world, f, brain, input, [-t.vx, -t.vy]);
    return true;
  }
  return false;
}
/** Not again right after the last one */
const rested = (world: World, brain: Brain): boolean => world.step >= brain.rolled + ROLL_REST * STEPS_PER_SECOND;
function answersToThing(f: Fighter, t: Thing, { fine }: Skill, rolls: boolean): [Answer, number, number][] {
  const out: [Answer, number, number][] = [], shield = shielded(f);
  if (rolls && !f.rollAgain) out.push(['roll', shield ? 0.35 : 1, 0.15]);
  if (shield) out.push(['raise', 1 - fine, 0.3], ['raise', fine, PERFECT / 2]);
  if (f.held > REST && hasRoom(f, t.kind)) out.push(['catch', fine, CATCH / 2]);
  if (armed(f)) out.push(['strike', fine / 2, strikeOf(f.holds[1]).windup + 0.03]);
  return out;
}

/** Out of the shadow of what comes from the stands. Whoever is busy with a strike has no eyes for it. */
function shadowAbove(world: World, f: Fighter, brain: Brain, skill: Skill, input: Input): boolean {
  if (f.state === 'strike' || f.state === 'throw') return false;
  for (const s of world.stones) {
    if (STONE.shadow - s.landsIn < skill.delay) continue;
    const [x, y] = toward(world, s, f), far = hypot(x, y);
    if (far > STONE.radius[s.kind] + RADIUS + 0.15) continue;
    const { how } = decide(brain, skill, `u${s.from}.${world.step + Math.round(s.landsIn * STEPS_PER_SECOND)}`, [['walk', 1, 0]]);
    if (how === 'nothing') continue;
    const base = far ? atan2(y, x) : atan2(world.arena.height / 2 - f.y, world.arena.width / 2 - f.x);
    const out = pickSafeDir(world, f, base, brain.side);
    walk(world, f, brain, input, out[0], out[1]);
    const foe = toward(world, f, world.fighters[brain.foe]!);
    [input.lookX, input.lookY] = foe;
    return true;
  }
  return false;
}

function strikeComes(world: World, f: Fighter, brain: Brain, skill: Skill, input: Input): boolean {
  if (f.state === 'strike' || f.state === 'throw') return false;
  for (const o of world.fighters) {
    if (o === f || o.state !== 'strike' || o.phase === 'recover' || o.time < skill.delay) continue;
    const kind = o.holds[o.hand], strike = strikeOf(kind), way = toward(world, f, o), far = length(way);
    if (far > strike.reach + RADIUS + 0.5 || Math.abs(turnTo(o.angle, atan2(-way[1], -way[0]))) > strike.arc / 2 + 0.4) continue;
    const left = strike.windup - o.time, started = world.step - Math.round(o.time * STEPS_PER_SECOND);
    const { how, at } = decide(brain, skill, `s${o.id}.${started}`, answersToStrike(f, kind, far, skill, rested(world, brain)));
    if (how === 'nothing') continue;
    [input.lookX, input.lookY] = way;
    if (left > at) {
      // Keep footwork alive while waiting for the block/parry/roll timing instead of freezing
      const [sx, sy] = side(way[0], way[1], brain.side, 0.4);
      walk(world, f, brain, input, sx, sy);
      return true;
    }
    ANSWERS[how](world, f, brain, input, way);
    return true;
  }
  return false;
}
function answersToStrike(f: Fighter, kind: WeaponKind | null, far: number, { fine }: Skill, rolls: boolean): [Answer, number, number][] {
  const out: [Answer, number, number][] = [], shield = shielded(f), breaks = !!kind && WEAPONS[kind].breaksBlock;
  if (rolls && !f.rollAgain) out.push(['roll', !shield || breaks ? 1 : 0.3, 1]);
  if (shield) out.push(['raise', breaks ? 0.1 : 1.5, 1], ['raise', fine, PERFECT / 2]);
  // Without a shield only a fist is stopped by what is held up
  if (!shield && !kind) out.push(['raise', 0.8, 1]);
  if (armed(f) && kind) out.push(['strike', 0.3 + fine, strikeOf(f.holds[1]).windup]);
  if (!armed(f) && far < 1.4) out.push(['punch', 0.5, 1]);
  return out;
}

/** Across a direction, to one side */
const side = (x: number, y: number, which: number, much: number): Way => {
  const far = hypot(x, y) || 1;
  return [(-y / far) * which * much, (x / far) * which * much];
};
const press = (f: Fighter, input: Input, button: 'strike' | 'take'): void => { input[button] = !f.before[button]; };
const ESCAPES = [0, 0.7, -0.7, 1.35, -1.35, 2.0, -2.0, Math.PI];
const clearStep = (world: World, f: Fighter, mx: number, my: number, far: number): boolean =>
  !firstWall(world.arena, f.x, f.y, mx * far, my * far, RADIUS - 0.05, true)
  && (!world.edge || isOpen(world, { x: f.x + mx * far, y: f.y + my * far }, 0.35));
/** Best direction near angle that avoids walls and stays inside the open edge */
function pickSafeDir(world: World, f: Fighter, angle: number, which: number): Way {
  const bend = ESCAPES.find((b) => clearStep(world, f, cos(angle + b * which), sin(angle + b * which), 1.4)) ?? 0;
  return [cos(angle + bend * which), sin(angle + bend * which)];
}
/** way: to where it comes from */
const ANSWERS: Record<Answer, (world: World, f: Fighter, brain: Brain, input: Input, way: Way) => void> = {
  roll(world, f, brain, input, [x, y]) {            // to the side and a little away, avoiding walls and the closing edge
    const far = hypot(x, y) || 1, ways: Way[] = [brain.side, -brain.side].map((s): Way => { const [sx, sy] = side(x, y, s, 0.9); return [sx - (x / far) * 0.4, sy - (y / far) * 0.4]; });
    const extra: Way[] = [[-(x / far), -(y / far)], ...[brain.side, -brain.side].map((s) => side(x, y, s, 1))];
    const picked = [...ways, ...extra].find(([mx, my]) => { const l = hypot(mx, my) || 1; return clearStep(world, f, mx / l, my / l, 2); }) ?? ways[0]!;
    [input.moveX, input.moveY] = picked;
    input.roll = !f.before.roll;
  },
  raise(_, _f, _brain, input) { input.block = true; },
  catch(_, f, _brain, input) { press(f, input, 'take'); },
  strike(_, f, _brain, input) { press(f, input, 'strike'); },
  punch(_, f, _brain, input) { press(f, input, 'strike'); },
  walk: () => {},
  nothing: () => {},
};

/** Whoever throws well aims at where somebody will be, and waits until the mark is there */
function fromAbove(world: World, f: Fighter, foe: Fighter, well: boolean, input: Input): Input {
  if (!f.mark) return input;
  const ahead = well ? STONE.shadow : 0.6, way = toward(world, f.mark, { x: foe.x + foe.vx * ahead, y: foe.y + foe.vy * ahead }), far = length(way);
  if (far > 0.3) { input.moveX = way[0] / far; input.moveY = way[1] / far; }
  input.strike = far < (well ? 0.35 : 0.8) && !f.mark.again && !f.before.strike;
  return input;
}
/** Out of the reach of whoever stands there. Not every time at the first moment. */
function rollUp(world: World, f: Fighter, brain: Brain, skill: Skill, input: Input): Input {
  if (f.time < ROLL_UP + skill.delay / 2 || random(brain.rng) > skill.answer * 0.2) return input;
  const from = world.fighters.reduce((sum: Way, o): Way => {
    const [x, y] = toward(world, f, o), far = hypot(x, y) || 1;
    return o === f || o.state === 'dead' || far > 4 ? sum : [sum[0] + x / far / far, sum[1] + y / far / far];
  }, [0, 0]);
  if (from[0] || from[1]) ANSWERS.roll(world, f, brain, input, from);
  return input;
}
/** Goes on until somebody comes. The last blow is still worth it. */
function sitting(world: World, f: Fighter, { wary }: Skill, input: Input): Input {
  const comes = world.fighters.some((o) => o !== f && o.id !== f.other && CAN[o.state].act && between2(world, o, f) < (armed(o) ? wary + 0.6 : wary - 0.6));
  if (comes && !armed(f) && world.fighters[f.other]!.punches < PIN.kills - 1) { input.jump = !f.before.jump; return input; }
  input.strike = true;
  return input;
}

/** Whoever walks around something and comes to a wall turns round and goes the other way, once, and not at every step again */
function turnsRound(world: World, f: Fighter, brain: Brain, at: Point): void {
  if (world.step < brain.turned) return;
  const way = toward(world, f, at), isClear = (which: number): boolean => { const [x, y] = side(way[0], way[1], which, 1); return clearStep(world, f, x, y, 0.7); };
  if (isClear(brain.side) || !isClear(-brain.side)) return;
  brain.side = brain.side === 1 ? -1 : 1;
  brain.turned = world.step + ROUND;
}
/** Takes what they came for: a tap if there is room for it, else the button is held until it is in the hand */
function takeIt(world: World, f: Fighter, input: Input, t: Thing): void {
  if (f.state !== 'free') return;
  const { tap, swap } = wouldTake(world, f);
  if (tap === t) press(f, input, 'take');
  if (swap === t) input.take = f.wants || !f.before.take;
}
/** Where they want to go now. Presses what belongs to it. */
function goal(world: World, f: Fighter, foe: Fighter, brain: Brain, skill: Skill, input: Input): Way {
  const way = toward(world, f, foe), far = length(way), fled = away(world, f, foe);
  if (far > 2 && far < 5) turnsRound(world, f, brain, foe);
  [input.lookX, input.lookY] = way;
  // Without an idea: they come as well, but then only walk around. These moments are what beginners win by.
  brain.there = brain.dozes && far < (brain.there ? DOZES.leaves : DOZES.comes);
  if (brain.dozes && !brain.there) return onTheWay(world, f, brain, foe);
  if (brain.dozes) { const [x, y] = side(way[0], way[1], brain.side, 0.5); return [x + fled[0], y + fled[1]]; }
  const lying = wanted(world, f, brain, far, skill.fine > 0.1 && shielded(foe), brawls(world, f, brain, skill));
  brain.runs = !!lying && !world.fighters.some((o) => o !== f && o.state !== 'dead' && between2(world, f, o) < (brain.runs ? RUNS.until : RUNS.from));
  if (lying) {
    const to = onTheWay(world, f, brain, lying.at);
    const dist = between2(world, f, lying.at), [x, y] = away(world, f, null), step = Math.max(1, length(to));
    if (brain.runs) [input.lookX, input.lookY] = to;
    if (lying.thing) takeIt(world, f, input, lying.thing);
    if (lying.thing) return [(to[0] / step) * 2 + x, (to[1] / step) * 2 + y];
    // The pull of a box fades with the distance and has no edge: at one, whoever is pushed by others would be sent in and out again
    if (dist < 2.5) turnsRound(world, f, brain, lying.at);
    const pull = Math.max(-1, Math.min(2, (dist - BOX.keeps) * BOX.pulls)) / (length(to) || 1), around = (brain.side * 0.6 * Math.max(0, Math.min(1, 1 + BOX.keeps - dist))) / (length(to) || 1);
    return [to[0] * pull - to[1] * around + x, to[1] * pull + to[0] * around + y];
  }
  if (!sees(world.arena, f, foe)) brain.hidden = world.step + HIDDEN;
  if (world.step < brain.hidden) { const to = onTheWay(world, f, brain, foe); [input.lookX, input.lookY] = to; return to; }
  const [x, y] = attack(world, f, foe, way, brain, skill, input);
  return [x + fled[0], y + fled[1]];
}
/** The edge closes: to the middle, before anything else (grabbing a weapon right beside the path if empty-handed) */
function inwards(world: World, f: Fighter, brain: Brain, input: Input): Way {
  if (!armed(f)) {
    const near = wanted(world, f, brain, 99);
    if (near?.thing && isOpen(world, near.at, 0.5) && between2(world, f, near.at) < 2) {
      takeIt(world, f, input, near.thing);
      const to = onTheWay(world, f, brain, near.at);
      [input.lookX, input.lookY] = to;
      return to;
    }
  }
  const way = onTheWay(world, f, brain, { x: world.arena.width / 2, y: world.arena.height / 2 });
  [input.lookX, input.lookY] = way;
  return way;
}
function onTheWay(world: World, f: Fighter, brain: Brain, to: Point): Way {
  if (!world.arena.walls.length && !world.arena.columns.length) return toward(world, f, to);
  const other = !brain.viaTo || between2(world, to, brain.viaTo) > 1.5;
  if (world.step >= brain.viaUntil || !brain.via || other || between2(world, f, brain.via) < 0.4) {
    const { x, y } = firstOnTheWay(world.arena, f, to, other ? null : brain.via);
    brain.via = { x, y };
    brain.viaTo = { x: to.x, y: to.y };
    brain.viaUntil = world.step + 12;
  }
  const way = toward(world, f, brain.via), far = length(way);
  // Past a corner at a walk, not slower and slower up to it
  return far > 0 && far < 1 && between2(world, brain.via, to) > 0.5 ? [way[0] / far, way[1] / far] : way;
}

/** Away from everybody else who could strike, so that nobody stands in a queue. Whoever has no blade keeps far from those who have one. */
function away(world: World, f: Fighter, foe: Fighter | null): Way {
  let x = 0, y = 0;
  const bare = !armed(f);
  for (const o of world.fighters) {
    if (o === f || o === foe || o.state === 'dead' || lies(o)) continue;
    const [dx, dy] = toward(world, f, o), far = hypot(dx, dy) || 1, flees = bare && armed(o), near = range(o) + (flees ? 0.8 : 0.4) - far, much = near * (flees ? 1.2 : 0.8);
    if (near > 0) { x -= (dx / far) * much; y -= (dy / far) * much; }
  }
  return [x, y];
}

/** What is worth how many metres to them, with what they have already. against: whom they are after has a shield */
function worth(f: Fighter, kind: WeaponKind, against: boolean): number {
  const { hands, shield } = WEAPONS[kind], blade = armed(f), covered = shielded(f), mine = f.holds[1];
  if (!hasRoom(f, kind)) {
    if (shield) return 0;
    if (!blade) return hands === 2 ? 4 : isBlade(kind) ? 8 : 0;          // a stone, or only a shield, for something better
    return against && beatsShield(kind) && !beatsShield(mine) && !(covered && hands === 2) ? 3 : 0;
  }
  if (kind === 'stone') return covered ? 1.5 : 3;
  if (hands === 2) return 9;
  if (shield) return blade ? 5 : 7;
  return 10;
}
/** Nobody sees what is in a box: something that is missing */
const boxWorth = (f: Fighter): number => (armed(f) ? (f.holds[0] ? 0 : 3) : 10);
interface Wanted { at: Point; thing: Thing | null }
/** What lies there or comes out of a box soon, if it is of use and nobody with a blade is much nearer to it */
function wanted(world: World, f: Fighter, brain: Brain, foeFar: number, against = false, brawling = false): Wanted | null {
  if (f.state === 'raise') return null;
  let best: Wanted | null = null, most = 0, wants = '';
  const consider = (p: Point, value: number, later: number, thing: Thing | null): void => {
    const far = between2(world, f, p), place = `${p.x}.${p.y}`, kept = place === brain.wants;
    if (!value || (armed(f) && foeFar < (kept ? 2.5 : 3) && far > (kept ? 1.5 : 1.2)) || (world.edge && !isOpen(world, p, 0.3))) return;
    const taken = world.fighters.some((o) => o !== f && o.state !== 'dead' && armed(o) && between2(world, o, p) < Math.min(2.5, far - (kept ? 0.9 : 0.5)));
    const score = value + 4 - far * (armed(f) ? 1.6 : 0.85) - later * 2.2 - (taken ? 6 : 0) + (kept ? KEPT : 0);
    if (score > most) { most = score; best = { at: p, thing }; wants = place; }
  };
  for (const t of world.things) if (t.mode !== 'air' || t.falls) consider(t, brawling && isBlade(t.kind) ? 0 : worth(f, t.kind, against), 0, t);
  for (const b of world.boxes) if (b.opensIn < 1.5) consider(b, brawling && f.holds[0] ? 0 : boxWorth(f), b.opensIn, null);
  brain.wants = wants;
  return best;
}

/** Whether a weapon that turns comes with its blade first at this distance. Only good players see that. */
function bladeFirst(kind: WeaponKind, far: number): boolean {
  const { way, speed } = WEAPONS[kind].throw, turned = (((far - RADIUS) / speed) * TURNS) % 1;
  return way !== 'turning' || turned < 0.22 || turned > 0.78;
}

function attack(world: World, f: Fighter, foe: Fighter, way: Way, brain: Brain, skill: Skill, input: Input): Way {
  const { rng } = brain, far = length(way), known = foe.time >= skill.delay, blade = armed(f), shield = shielded(f), weak = known && helpless(foe);
  if (skill.gentle && (foe.state === 'down' || foe.state === 'getup') && foe.time < skill.gentle.spares * patience(world, skill)) return waits(way, 2.4, brain);
  if (known && lies(foe) && (!blade || !minds(world, foe, brain, skill, skill.finishes))) return overWhoLies(world, f, foe, way, brain, skill, input);

  const kind = inUse(f), strike = strikeOf(kind), reach = strike.reach + RADIUS, theirs = range(foe);
  const aims = Math.abs(turnTo(f.angle, atan2(way[1], way[0]))) < Math.min(0.2, strike.arc * 0.42);
  // A shield in front of them: only what breaks or tears it makes sense, or going around
  const guard = known ? guardOf(foe) : null, covered = !!guard && (guard.by === 'shield' || strike.effect === 'push') && Math.abs(turnTo(foe.angle, atan2(-way[1], -way[0]))) < guard.arc / 2;
  const breaks = beatsShield(kind);
  const throwWay = tryThrow(f, foe, way, weak, covered, brain, skill, input);
  if (throwWay) return throwWay;
  const useful = covered && !breaks ? skill.hopes : 1, hits = strike.effect === 'kill' || !lies(foe);
  const bare = armed(foe) && !blade && !brawls(world, f, brain, skill), resting = world.step < brain.back && !weak;
  const bold = !resting && (weak || (covered && breaks) || (brain.bold && !bare));
  // How far away the other one will be when the blade is there, as far as they can tell. Only nearer and further counts: two who circle stay as far apart as they are.
  const leaves = (o: Fighter): number => (o.vx * way[0] + o.vy * way[1]) / (far || 1), then = far + (leaves(foe) - leaves(f) * SLOWED.strike) * strike.windup * skill.ahead;
  // Whoever runs into their blade is an opening as well, for those who see it
  const runsIn = random(rng) < skill.ahead && armed(foe) && leaves(foe) < -2.5;
  const near = hits && aims && then < reach - 0.1 + brain.error && (bold || far < reach - 0.3);
  if (near && dares(world, f, brain, skill, weak, runsIn) && random(rng) < skill.strike * useful * (weak ? 3 : 1)) press(f, input, 'strike');

  // Whoever goes for them stands at the edge of their own reach. Whoever waits stays just out of reach of the other one, with the shield up.
  const keeps = bold ? reach - 0.35 : Math.max(theirs, armed(foe) ? reach : 0) + (bare && !shield ? 0.9 : 0.35);
  const guards = shield && world.step >= brain.open && !weak && armed(foe) && far < theirs + 0.5 && (blade || !bold) && !input.strike && !f.early.strike;
  if (guards) input.block = true;
  // A step back after a strike or before one that comes. Otherwise they only give way a little: whoever wants to get at them does.
  const reason = resting || (known && foe.state === 'strike' && foe.phase !== 'recover'), least = reason ? -1 : -(bare ? YIELDS.bare : YIELDS.other);
  const k = Math.max(least, Math.min(1, (far - keeps) * SLOWS)) / (far || 1), around = far < keeps + 1.5 ? (brain.side * (covered ? 1.0 : bold ? 0.3 : 0.6)) / (far || 1) : 0;
  return [way[0] * k - way[1] * around, way[1] * k + way[0] * around];
}

/** Whether they want to do something about somebody who has fallen: decided once for every fall */
function minds(world: World, foe: Fighter, brain: Brain, { misses }: Skill, share: number): boolean {
  const to = `${foe.id}.${world.step - Math.round(foe.time * STEPS_PER_SECOND)}`;
  if (foe.state === 'down' && brain.pounce?.to !== to) brain.pounce = { to, on: random(brain.rng) < share, off: between(brain.rng, -1, 1) * misses };
  return !!brain.pounce?.on;
}
/** Somebody is on the ground. With bare hands they seldom jump on, as well as they aim, and only if nobody else is close. Otherwise they wait until that one is up. */
function overWhoLies(world: World, f: Fighter, foe: Fighter, way: Way, brain: Brain, skill: Skill, input: Input): Way {
  const far = length(way), wants = !armed(f) && minds(world, foe, brain, skill, skill.jumps);
  const alone = !world.fighters.some((o) => o !== f && o !== foe && o.state !== 'dead' && !lies(o) && between2(world, o, foe) < (armed(o) ? skill.wary + 1.2 : skill.wary));
  if (!wants || !brain.pounce || !alone || foe.state !== 'down' || foe.time > DOWN - JUMP.time) return waits(way, 2.4, brain);
  const near = far < JUMP.far - JUMP.near + 0.2, angle = atan2(way[1], way[0]) + brain.pounce.off;
  [input.lookX, input.lookY] = [cos(angle), sin(angle)];
  input.jump = !near && far < JUMP.far + 0.3 && Math.abs(turnTo(f.angle, angle)) < 0.1 && !f.before.jump;
  if (input.jump) brain.pounce.on = false;          // once, whatever comes of it
  return near ? [-way[0], -way[1]] : way;
}

/** Around somebody at a distance */
function waits([x, y]: Way, keeps: number, brain: Brain): Way {
  const far = hypot(x, y) || 1, k = Math.max(-1, Math.min(1, (far - keeps) * SLOWS)) / far, around = (brain.side * 0.6) / far;
  return [x * k - y * around, y * k + x * around];
}
/** From the first chance until they strike there is a moment, for all to see. After a while without a chance it begins anew. An opening is quicker. */
function dares(world: World, f: Fighter, brain: Brain, skill: Skill, weak: boolean, runsIn: boolean): boolean {
  if ((weak && !skill.gentle) || runsIn) return true;
  if (world.step > brain.ready + STEPS_PER_SECOND) brain.ready = world.step + Math.round(between(brain.rng, ...skill.waits) * calm(world, skill) * shoving(f, skill) * (weak ? 0.5 : 1) * STEPS_PER_SECOND);
  return world.step >= brain.ready;
}

/** At somebody who is far away or busy, or to tear a raised shield away. What is left over goes first. Returns spacing while turning to aim. */
function tryThrow(f: Fighter, foe: Fighter, way: Way, weak: boolean, covered: boolean, brain: Brain, skill: Skill, input: Input): Way | null {
  const far = length(way), kind = f.holds[1], spare = kind === 'stone';
  if (!kind || f.state !== 'free' || lies(foe) || !(brain.throws || ((weak || covered) && spare)) || far < (covered ? 1.3 : 2.5) || far > 9) return null;
  // Do not throw away the only blade straight into a raised shield unless it can tear the shield
  if (covered && !spare && !WEAPONS[kind].tearsShield) return null;
  if (skill.fine > 0.15 && !covered && isBlade(kind) && !bladeFirst(kind, far)) return null;
  const ahead = (far / WEAPONS[kind].throw.speed) * (1 - skill.error * 2), angle = atan2(way[1] + foe.vy * ahead, way[0] + foe.vx * ahead) + brain.slip;
  [input.lookX, input.lookY] = [cos(angle), sin(angle)];
  if (Math.abs(turnTo(f.angle, angle)) > 0.1) return waits(way, far, brain);
  input.throw = !f.before.throw;
  brain.throws = false;
  return waits(way, far, brain);
}

/** Whoever hardly wants to go anywhere stands. From there on they begin slowly, or they would take single steps on the spot. */
const STANDS = 0.05;
/** Radians by which they try to bend their way, one after the other */
const BENDS = Array.from({ length: 12 }, (_, i) => i * 0.2);
/** Around what is in the way right now, preferring open ground when the edge closes. Whoever has begun to go around it on one side stays on that side, or they would only step to and fro before it. */
function walk(world: World, f: Fighter, brain: Brain, input: Input, x: number, y: number): void {
  const far = hypot(x, y);
  if (far < STANDS) return;
  const angle = atan2(y, x), much = Math.min(1, far * 2, (far - STANDS) * 3), begun = world.step < brain.bendUntil, first = begun ? brain.bend : brain.side;
  const isClear = (bend: number): boolean => clearStep(world, f, cos(angle + bend), sin(angle + bend), 0.85);
  const isFree = (bend: number): boolean => !firstWall(world.arena, f.x, f.y, cos(angle + bend) * 0.5, sin(angle + bend) * 0.5, RADIUS - 0.05, true);
  const ways = [...BENDS.map((b) => b * first), ...BENDS.map((b) => -b * first)];
  let bend = ways.find(isClear) ?? ways.find(isFree) ?? 0;
  if (bend) {
    const which = bend > 0 ? 1 : -1;
    // Not longer each time: two who meet at a wall and both stay on their side would stand there for ever
    if (!begun || which !== brain.bend) brain.bendUntil = world.step + BEGUN;
    brain.bend = which;
    // As little as possible, to a hundredth: along a wall they walk in a line and not in zigzags
    for (let part = 0.1; part > 0.01; part /= 2) if (isClear(bend - part * brain.bend)) bend -= part * brain.bend;
  }
  input.moveX = cos(angle + bend) * much;
  input.moveY = sin(angle + bend) * much;
}
