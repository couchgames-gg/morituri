/**
 * The state of a round and everything that can happen in it. Metres, seconds, radians. x to the right, y downwards on the
 * screen, 0,0 is the upper left corner of the arena. An angle of 0 looks to the right and grows clockwise.
 *
 * All of it is plain data without functions, so that it can be compared, copied and sent. docs/architecture.md says the same.
 */

export type HandSide = 0 | 1;                       // 0 left, 1 right
export type WeaponKind =
  | 'sword' | 'spear' | 'axe' | 'roundShield' | 'largeShield'
  | 'greatsword' | 'halberd' | 'longSpear' | 'stone';

/** What a device, a bot or the network says for one step. */
export interface Input {
  moveX: number; moveY: number;                     // -1..1, length at most 1
  lookX: number; lookY: number;                     // 0,0: look where one walks
  strike: boolean;
  block: boolean;                                   // held down
  throw: boolean;
  take: boolean;                                    // a tap picks up, held it swaps
  roll: boolean;
  jump: boolean;
}

/** What still counts for a moment after it was pressed */
export type Button = 'strike' | 'throw' | 'take' | 'roll' | 'jump';

export type FighterState =
  | 'rising' | 'free' | 'strike' | 'raise' | 'throw' | 'roll' | 'stagger'
  | 'down' | 'getup' | 'jump' | 'missed' | 'pin' | 'pinned' | 'dead';   // raise: blocks, with fists, a weapon or a shield (guardOf). jump: throws themselves forward, missed: lies there on the belly after it

export type StrikePhase = 'windup' | 'active' | 'recover';

export interface Fighter {
  id: number;                                       // place in world.fighters
  person: string;                                   // id from the lobby, or 'bot-1'
  x: number; y: number; vx: number; vy: number;
  angle: number;
  state: FighterState;
  time: number;                                     // seconds in this state
  lasts: number;                                    // so many seconds long: stagger, down, getup, jump, missed. 0: the state knows it itself
  phase: StrikePhase | null;                        // strike, throw and bash
  hand: HandSide;                                   // the one that does it
  combo: number;                                    // which strike of the row, for the movement: 0, 1, 2 ...
  row: number;                                      // seconds left in which the next strike still belongs to the row
  struck: number[];                                 // whom this strike has met already
  holds: [WeaponKind | null, WeaponKind | null];    // a shield is always in the left hand, a weapon in the right one, something for both hands is the same in both
  low: boolean;                                     // rolling: what flies passes above
  other: number;                                    // the one below or above, else -1
  punches: number;                                  // taken while pinned
  fists: number;                                    // taken while standing, the third knocks down
  fistsFor: number;                                 // seconds left in which they count together
  rollAgain: number;                                // seconds until the next roll
  walked: number;                                   // metres on the feet: a foot touches the sand every numbers.STRIDE
  before: Input;                                    // of the last step: what is new in this one has just been pressed
  early: Record<Button, number>;                    // seconds left in which something pressed still counts
  held: number;                                     // seconds since the button to pick up was pressed, also after it was let go
  fresh: boolean;                                   // that press came after a rest: only then it can catch
  wants: boolean;                                   // that press has not taken anything yet
  blocks: number;                                   // seconds since the block button was pressed, also after it was let go
  sharp: boolean;                                   // that press came after a rest: only then a shield can block perfectly
  lowers: number;                                   // seconds until a hand can strike again after a shield was held up
  spared: number;                                   // seconds until a stone from the stands can hit again
  safe: number;                                     // seconds in which nothing hits: their device has just gone
  mark: Mark | null;                                // only the dead: where their next stone comes down
}

/** Where somebody who is dead aims from the stands. All can see it. */
export interface Mark { x: number; y: number; again: number /* seconds until the next stone */ }

/** Lies on the ground, flies, or sticks in a wall. */
export interface Thing {
  id: number;
  kind: WeaponKind;
  mode: 'ground' | 'air' | 'stuck';
  x: number; y: number; vx: number; vy: number;
  height: number;                                   // above the sand, only for the picture
  angle: number;                                    // where the blade points
  spin: number;                                     // radians per second
  owner: number;                                    // who threw it, -1 nobody
  crossed: number;                                  // edges since the throw
  falls: number;                                    // seconds until it lies on the ground, harmless by then. 0: it flies
  into: number;                                     // who has died of this throw: it is in them until somebody picks it up. -1: nobody
  passed: number[];                                 // who rolled below it: it does not steer to them until the next edge
}

export interface Box { x: number; y: number; inside: WeaponKind; opensIn: number }
export interface Stone { x: number; y: number; from: number; landsIn: number; kind: 'stone' | 'spear' }

export interface World {
  step: number;
  arena: Arena;
  phase: 'rise' | 'fight' | 'over';
  time: number;                                     // seconds in this phase
  fighters: Fighter[];
  things: Thing[];
  boxes: Box[];
  stones: Stone[];                                  // on their way down
  leaving: string[];                                // who has gone and dies at the beginning of the next step
  winner: number;                                   // -1: nobody yet, or nobody at all
  events: GameEvent[];                              // of the last step only
  nextThing: number;                                // the id of the next thing
  nextBox: number;                                  // seconds of the fight at which the next box is thought about
  nextSpear: number;                                // the same for the next spear from the stands
  quiet: number;                                    // seconds since the last two have met. Only counts while two are left.
  edge: number;                                     // this share of the width and the height is closed, half of it on each side: openGround(world). 0: nothing
  rng: Rng;
}

export type GameEvent = { x: number; y: number } & (
  | { type: 'step'; who: number }                                        // a foot touches the sand
  | { type: 'swing'; who: number; kind: WeaponKind | 'fist' }            // the active time begins
  | { type: 'hit'; who: number; by: number; kind: WeaponKind | 'fist'; angle: number; thrown: boolean; kills: boolean }
  | { type: 'clash'; a: number; b: number }                              // two weapons meet
  | { type: 'block'; who: number; by: number; kind: WeaponKind | 'fist'; perfect: boolean; broken: boolean }
  | { type: 'throw'; who: number; thing: number; kind: WeaponKind }
  | { type: 'deflect'; who: number; thing: number }                      // hit out of the air
  | { type: 'catch'; who: number; thing: number }
  | { type: 'edge'; thing: number }                                      // flies through an open edge
  | { type: 'wall'; thing: number; kind: WeaponKind; sticks: boolean }
  | { type: 'land'; thing: number; kind: WeaponKind }
  | { type: 'pickup'; who: number; kind: WeaponKind; hand: HandSide }
  | { type: 'drop'; who: number; kind: WeaponKind }
  | { type: 'roll'; who: number }
  | { type: 'down'; who: number }
  | { type: 'jump'; who: number }                                        // forward onto the ground, wherever that ends
  | { type: 'lands'; who: number; on: number }                           // after it: on whom, -1 missed
  | { type: 'punch'; who: number; on: number; left: number }             // while sitting on somebody
  | { type: 'death'; who: number; by: number; kind: WeaponKind | 'fist' | 'stone'; angle: number }
  | { type: 'box'; kind: WeaponKind }
  | { type: 'stoneThrown'; from: number; landsIn: number; kind: 'stone' | 'spear' }  // x, y: where it will land
  | { type: 'stoneLands'; from: number; kind: 'stone' | 'spear' }
  | { type: 'twoLeft' }
  | { type: 'roundStart' } | { type: 'roundOver'; winner: number }
);

export interface Point { x: number; y: number }
export interface Circle { x: number; y: number; radius: number }
/** low: broken off, 0.9 m high. It stops feet, but neither what flies nor a strike. */
export interface Column extends Circle { low: boolean }
/** x and y are the upper left corner */
export interface Rect { x: number; y: number; width: number; height: number }

export interface Arena {
  id: string;
  width: number; height: number;
  shape?: number;                                   // width by height, only if it is not 16:9: then everything is as it is written down
  walls: Rect[];
  columns: Column[];
  places: Point[];                                  // where gladiators rise, as many as people at most, in the order around the middle
  boxes: Point[];                                   // the first one is the middle, for the heavy things. Then around it, each of them twice: a shield first, later a blade. What lies opposite is half the list further.
}
/** One file in src/sim/arenas/: the same arena for up to four people and for up to eight, at 16:9. make: in another shape. Ask `arenaOf()`, which knows those that are there. */
export interface ArenaPlan { id: string; small: Arena; large: Arena; make(size: 'small' | 'large', shape: number): Arena }

/** Only the number the next one is made of. src/sim/rng.ts has the functions. */
export interface Rng { state: number }

/** How well a bot plays, and what it remembers. The bot may add what it needs, as plain data. */
export type Grade = 'easy' | 'middle' | 'hard';
export interface Brain {
  grade: Grade; rng: Rng;
  foe: number;                                      // whom they are after, -1 nobody
  until: number;                                    // the step in which they think again
  arms: number;                                     // seconds of the fight until they care for a blade
  side: 1 | -1;                                     // which way they walk around somebody
  bold: boolean;                                    // they go for them, else they keep away and wait
  throws: boolean;                                  // they look for a moment to throw
  dozes: boolean;                                   // a moment without an idea: they only walk about
  open: number;                                     // until this step the shield stays down, nobody hides for ever
  error: number;                                    // metres by which they misjudge a distance now
  slip: number;                                     // radians by which they miss
  back: number;                                     // until this step they step back after a strike
  ready: number;                                    // from this step on they dare to strike
  rolled: number;                                   // the step of their last roll
  noticed: { thing: number; step: number }[];       // what flies, and when they saw it first
  pounce: { to: string; on: boolean; off: number } | null; // somebody has fallen: whether they jump on or strike, decided once, and by how many radians a jump misses
  answer: { to: string; how: Answer; at: number } | null; // what they do about something that comes at them, so many seconds before it is there
  via: Point | null; viaTo: Point | null; viaUntil: number;              // the corner they walk to now
  there: boolean;                                   // without an idea: they have come close and walk around
  wants: string;                                    // the place of the thing or box they go to, which is the same before and after a box opens
  hidden: number;                                   // until this step they look for a way to somebody behind a wall
  bend: number; bendUntil: number;                  // on which side they go around what is in the way, and until when they stay with it
  turned: number;                                   // until this step they do not turn round before a wall again
  runs: boolean;                                    // nobody is near: they look where they go, and are quicker
}
export type Answer = 'roll' | 'raise' | 'catch' | 'strike' | 'punch' | 'walk' | 'nothing';

export interface MatchOptions {
  people: string[];
  /** first: whoever has so many rounds first. fixed: so many rounds, and one more between those who are level. */
  goal: { kind: 'first' | 'fixed'; rounds: number };
  arenas: string[];                                 // ids to choose from
  seed: number;
}
export interface Match {
  options: MatchOptions;
  people: string[];                                 // whoever plays the next round. Can change between rounds.
  round: number;                                    // finished rounds
  wins: Record<string, number>;                     // by person, also of those who have left
  left: string[];                                   // arenas that have not been there yet
  arena: string;                                    // of this round, or of the next one between two
  shape?: number;                                   // of the arena of the next round, only at one screen. Else it is 16:9.
  winner: string | null;                            // the match is over
  rng: Rng;
}

/** Who somebody is, for the picture, the sound and the menus. The rules know only the id. */
export interface Person { id: string; name: string; color: string; bot: boolean }

/** Where everybody was, and how they went: all of it goes on evenly, so between two steps a picture blends it (`midway` in world.ts) */
export type Going = Pick<Fighter, 'x' | 'y' | 'angle' | 'vx' | 'vy' | 'walked'>;
/** Where everything was one step ago, or two while only bots are left, for blending. Things by their id. */
export interface Before {
  step: number;
  fighters: Going[];
  things: Map<number, { x: number; y: number; angle: number; height: number }>;
}

/**
 * Whom a strike has met, how long ago in seconds, and after how many the weapon is seen there. src/landing.ts knows more.
 * They are seconds of the rules, but while only bots are left and everything goes at double speed they are those of the picture.
 * A weapon that got there in half the time would tear the whole body along.
 */
export interface Meeting { who: number; since: number; there: number }
/** What the picture, the sound and the signs get for every picture. Nobody changes anything in it. */
export interface Frame {
  world: World;
  before: Before;
  blend: number;                                    // 0: as in before, 1: as in world
  slow: number;                                     // 1: real time, 0.12: after the last kill, 2: only bots are left
  seconds: number;                                  // real time since the last picture
  events: readonly GameEvent[];                     // of all steps since the last picture, often none, sometimes of several
  soon?: readonly GameEvent[];                      // has just happened in the rules and comes in `events` when the weapon is seen there
  end?: { seed: number; match: boolean };           // once it is decided: the same number for everybody who sees this round, and whether the match is won as well
  meets?: ReadonlyMap<number, Meeting>;             // by who strikes
}

/** The picture, the sound, the music and the signs all have this form. game.ts calls them. */
export interface Part {
  /** For src/report.ts. What draws is called `picture`. */
  readonly name?: string;
  begin(world: World, people: readonly Person[]): void;      // a new round
  show(frame: Frame): void;
}
