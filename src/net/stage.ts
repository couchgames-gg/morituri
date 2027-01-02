/**
 * All that has to be the same on every device: the match, the round, the bots and the inputs that are held. It goes on in ticks, sixty in
 * a real second, always. After the last kill a tick is only a part of a step of the rules, and once only bots are left it is several, so
 * slow motion and hurrying are the same everywhere as well.
 *
 * Plain data without functions. The same stage and the same orders give the same stage, on the server, on every device, and at one screen.
 */
import { botInput, createBrain, createMatch, endRound, leave, numbers, shelter, startRound, stepWorld, type Before, type Brain, type GameEvent, type Grade, type Input, type Match, type MatchOptions, type Person, type World } from '../sim';

/** Real seconds between two rounds, to see who has how many */
export const SCORE_TIME = 2;
/** So close before a step is due it is done: slow motion adds up fractions */
const ALMOST = 1e-9;

export type Act =
  /** kept: this one goes on, with a new round. shape: of its arenas, only at one screen */
  | { t: 'start'; match: Omit<MatchOptions, 'people'>; people: Person[]; grade: Grade; kept?: Match; shape?: number }
  /** Somebody has come or left. Newcomers play from the next round on, whoever has left dies at once. */
  | { t: 'people'; people: Person[] }
  /** Somebody has been away for long: a bot plays for them, until they are back */
  | { t: 'away'; person: string; on: boolean }
  /** The device of somebody is gone at this moment: nothing hits them, until the pause comes */
  | { t: 'shelter'; person: string }
  /** The match ends without a winner */
  | { t: 'stop' };
/** What is new in a tick. Whoever is not in `inputs` goes on doing what they did. */
export interface Order { inputs?: Readonly<Record<string, number>>; acts?: readonly Act[] }

export interface Stage {
  tick: number;
  /** Goes up with every round, also of another match */
  round: number;
  match: Match | null;
  world: World | null;
  /** Of this round. Once it is counted the match names the next one. */
  arena: string;
  /** Who plays from the next round on, and who is in this one, also when they have left since */
  people: Person[];
  inRound: Person[];
  away: string[];
  grade: Grade;
  /** Of this round: what bots remember counts in its steps, and every round begins at step 0 */
  brains: Record<string, Brain>;
  inputs: Record<string, number>;
  /** The part of a step that is left over */
  rest: number;
  /** Ticks since the last kill */
  over: number;
  /** The round is over and counted */
  counted: boolean;
}

/** What the picture gets. The world is not changed by anybody. */
export interface Shown { stage: Stage; world: World; before: Before; blend: number; slow: number }
/** Where a fight comes from: this page or a server */
export interface Source {
  /** What cannot be taken back */
  readonly sure: Stage;
  /** Is called after every tick of the sure stage */
  turned: () => void;
  /** Everything that has happened since the last question */
  happened(): GameEvent[];
  shown(): Shown | null;
}

export const createStage = (): Stage => ({
  tick: 0, round: 0, match: null, world: null, arena: '', people: [], inRound: [], away: [], grade: 'middle', brains: {}, inputs: {}, rest: 0, over: 0, counted: false,
});

// An input in one number that JSON keeps: four directions with 11 bits each, below them six buttons
const FINE = 1000, SIZE = 2048, BUTTONS = 64;
/** Towards zero, so that a stick never gets longer than it was */
const whole = (v: number): number => Math.trunc(Math.max(-1, Math.min(1, v)) * FINE) + FINE;
export function pack({ moveX, moveY, lookX, lookY, strike, block, throw: throws, take, roll, jump }: Input): number {
  const buttons = [strike, block, throws, take, roll, jump].reduce((sum, on, i) => sum + (on ? 1 << i : 0), 0);
  return [moveX, moveY, lookX, lookY].reduce((sum, v) => sum * SIZE + whole(v), 0) * BUTTONS + buttons;
}
export const NOTHING = (((FINE * SIZE + FINE) * SIZE + FINE) * SIZE + FINE) * BUTTONS;
export function unpack(packed: number): Input {
  const buttons = packed % BUTTONS, on = (i: number): boolean => !!(buttons & (1 << i));
  let rest = Math.floor(packed / BUTTONS);
  const next = (): number => { const v = rest % SIZE; rest = Math.floor(rest / SIZE); return (v - FINE) / FINE; };
  const lookY = next(), lookX = next(), moveY = next(), moveX = next();
  return { moveX, moveY, lookX, lookY, strike: on(0), block: on(1), throw: on(2), take: on(3), roll: on(4), jump: on(5) };
}
/** Could it have come from pack()? For what the network brings. */
export const isPacked = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < SIZE ** 4 * BUTTONS;
export const buttonsOf = (packed: number): number => packed % BUTTONS;
export const withButtons = (packed: number, buttons: number): number => packed - buttonsOf(packed) + (buttonsOf(packed) | buttons);

/**
 * The last blow is seen slowly, then time gets faster again, so that somebody has fallen before the round is over. So many real ticks for
 * one step of the rules, one after the other, and then always the last number. Always whole ones: a step that would be due between two
 * ticks is only there with the next one, and every picture until then would stand still.
 */
const FALL = [8, 8, 8, 8, 8, 8, 8, 7, 6, 5, 4, 3, 2];
/** Steps of the rules in a tick once only bots are left. A whole number, so that every picture goes equally far. */
export const HURRY = 2;
/** Somebody has played in this round, and only bots are alive: nobody wants to wait for them. A round of bots alone is there to be watched. */
export function onlyBots({ world, inRound }: Stage): boolean {
  if (world?.phase !== 'fight') return false;
  const people = inRound.filter((p) => !p.bot);
  return people.length > 0 && people.every((p) => world.fighters.find((f) => f.person === p.id)?.state === 'dead');
}
/** Steps of the rules in a tick: a part of one after the last kill, several while only bots are left */
export function slowOf(stage: Stage): number {
  const { world, over } = stage;
  if (world?.phase !== 'over') return onlyBots(stage) ? HURRY : 1;
  // The first tick of it is the one with the last kill
  let left = over - 1, i = 0;
  while (i < FALL.length - 1 && left >= FALL[i]!) left -= FALL[i++]!;
  return i ? 1 / FALL[i]! : numbers.LAST_KILL.slow;
}

/** One sixtieth of a real second. `before` is called when the rules are about to do a step, `first` if it is the first one of this tick, `tell` with everything that has happened. */
export function tick(stage: Stage, order: Order, tell?: (event: GameEvent) => void, before?: (world: World, first: boolean) => void): void {
  stage.tick++;
  for (const act of order.acts ?? []) follow(stage, act);
  Object.assign(stage.inputs, order.inputs);
  forget(stage);
  const { world, match } = stage;
  if (!world || !match) return;
  stage.rest += slowOf(stage);
  for (let first = true; stage.rest >= 1 - ALMOST; first = false) {
    // The last kill was in this tick: what is left of it is not hurried through
    if (!first && world.phase === 'over') { stage.rest = 0; break; }
    stage.rest = Math.max(0, stage.rest - 1);
    before?.(world, first);
    const reckless = onlyBots(stage);
    stepWorld(world, world.fighters.map((f) => inputOf(stage, world, f.id, f.person, reckless)));
    if (tell) world.events.forEach(tell);
  }
  if (world.phase !== 'over') return;
  stage.over++;
  if (!stage.counted && stage.over >= numbers.LAST_KILL.time * numbers.STEPS_PER_SECOND) { stage.counted = true; endRound(match, world); }
  if (!match.winner && stage.over >= (numbers.LAST_KILL.time + SCORE_TIME) * numbers.STEPS_PER_SECOND) nextRound(stage);
}

/** Somebody of this match, or still in this round */
export const isIn = ({ people, inRound }: Stage, person: string): boolean => people.some((p) => p.id === person) || inRound.some((p) => p.id === person);
/** Nothing stays of those who are gone, or the stage would grow with everybody who ever came by */
function forget(stage: Stage): void {
  for (const of of [stage.inputs, stage.brains]) for (const person in of) if (!isIn(stage, person)) delete of[person];
  if (stage.away.some((p) => !isIn(stage, p))) stage.away = stage.away.filter((p) => isIn(stage, p));
}

export function follow(stage: Stage, act: Act): void {
  switch (act.t) {
    case 'start':
      Object.assign(stage, { people: act.people, grade: act.grade, brains: {}, match: act.kept ?? createMatch({ ...act.match, people: act.people.map((p) => p.id) }) });
      if (act.shape) stage.match!.shape = act.shape;
      nextRound(stage);
      return;
    case 'people': {
      const { match, world } = stage;
      stage.people = act.people;
      if (!match || !world) return;
      match.people = act.people.map((p) => p.id);
      for (const p of stage.inRound) if (!p.bot && !match.people.includes(p.id) && !world.leaving.includes(p.id)) leave(world, p.id);
      return;
    }
    case 'shelter': if (stage.world) shelter(stage.world, act.person); return;
    case 'stop': Object.assign(stage, { match: null, world: null }); return;
    default:
      stage.away = stage.away.filter((p) => p !== act.person);
      if (act.on) stage.away.push(act.person);
  }
}
/** So far apart are the seeds of the bots of two rounds: more than can fight in one */
const ROUND_APART = 64;
function inputOf(stage: Stage, world: World, who: number, person: string, reckless: boolean): Input {
  if (!stage.inRound.find((p) => p.id === person)?.bot && !stage.away.includes(person)) return unpack(stage.inputs[person] ?? NOTHING);
  return botInput(world, who, stage.brains[person] ??= createBrain(stage.grade, stage.match!.options.seed + stage.match!.round * ROUND_APART + who), reckless);
}
function nextRound(stage: Stage): void {
  const world = startRound(stage.match!);
  Object.assign(stage, { world, arena: world.arena.id, inRound: stage.people.slice(), brains: {}, rest: 0, over: 0, counted: false, round: stage.round + 1 });
}
