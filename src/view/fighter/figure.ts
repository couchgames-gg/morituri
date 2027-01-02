/**
 * What a gladiator does with their body. Every picture: legs and carried weapons from how they walk, then the movement of the
 * state over it, then a short blend from the last pose, then knees and bones.
 */
import { Color, MathUtils, Matrix4, Object3D, Quaternion, Vector3 } from 'three/webgpu';
import { guardOf, numbers, strikeOf, WEAPONS, type Fighter, type HandSide, type WeaponKind } from '../../sim';
import { aimAt, apply, between, type Aim, type Meets } from './aim';
import { ARM, CHEST, frame, HEAD, LEG, NAMES, OFFSETS, PARENTS, RESTS, SKIRT, turned } from './bones';
import { beats, clipOf, timeAt, type Beat } from './clips';
import { fingersAt, Hands, PER_HAND } from './fingers';
import { gripOf } from './grips';
import { Legs, type Place } from './legs';
import { makeBones, makeMesh, SKIRTS } from './model';
import { EMPTY, FISTS, FISTS_UP, MOVES } from './moves';
import { heldFor, mainHand } from './moves/winning';
import { ARM_SIZE, ARMS, FEET, FOOT, mirrorArm, mix, mixOn, mixArm, mixFeet, mixTrunk, newPose, sample, spin, TURNS, turnOf, type Clip, type Pose } from './pose';
import { Reel } from './reel';
import { cleared, Room } from './room';
import { hold, solve, type Hand, type Move } from './solve';
import { Swing } from './swing';
import { Weight } from './weight';
import { Whole, type Wins } from './whole';

export { gripOf } from './grips';
export interface Spot extends Place { rise: number }
/** Everything that is not in the state of the fighter */
export interface Scene {
  wins?: Wins | null;
  /** Where the nearest enemy is, radians as `turn`: whoever stands or walks looks there */
  enemy?: number | null;
  /** So many seconds of the rules go by in one that is seen, `paceOf`: 1, or 2 while only bots are left */
  pace?: number;
  /** Whom their strike has met: the weapon goes there */
  meets?: Meets | null;
  /** From where a blade is about to go into them, in the axes of the arena: a shield in its way gives way */
  threat?: { x: number; z: number } | null;
  thrown?: boolean;                                 // something thrown is in them
  other?: Figure;                                   // of the one below or above, `f.other`: they fit together then
  seen?: readonly Fighter[];                        // everybody in this picture
}

const RAD = MathUtils.DEG2RAD, { clamp, smoothstep } = MathUtils, SIDES: readonly HandSide[] = [0, 1];
const isTwo = (kind: WeaponKind | null): boolean => !!kind && WEAPONS[kind].hands === 2;
const isSharp = (kind: WeaponKind | null): boolean => !!kind && WEAPONS[kind].strike.effect === 'kill';
const isShield = (kind: WeaponKind | null): boolean => !!kind && !!WEAPONS[kind].shield;

// ---------------------------------------------------------------- how somebody stands, for the arms that carry something
const STAND_HIP = [-28, 5, 0] as const, STAND_CHEST = [-6, 13, 0] as const;
const standing = (front: boolean, hand: Hand, kind: WeaponKind | null): Move => {
  const s = front ? -1 : 1, two = kind && MOVES[kind].second;
  return {
    length: 0.1, marks: [0, 0], tilt: kind ? MOVES[kind].tilt : undefined, hip: [[0, [0.02 * s, -0.04, 0.835], [STAND_HIP[0] * s, STAND_HIP[1], 0]]], chest: [[0, [STAND_CHEST[0] * s, STAND_CHEST[1], 0]]],
    head: [[0, [0, 3]]], right: [[0, hand]], left: two ? undefined : [[0, EMPTY.back]], second: two ? { below: two.below, elbow: [[0, two.elbow]] } : undefined,
    feet: [{ steps: [[0, 9, [-0.15, 0.24]]], yaw: [[0, 0]] }, { steps: [[0, 9, [0.17, -0.2]]], yaw: [[0, 0]] }],
  };
};
const arms = new Map<string, Pose>();
/** Out of the way of a blade: the shield is swung back beside the body, or before it if the blade comes from its side */
const ASIDE = { back: hold([0.42, -0.42, 0.96], [-0.05, 0.3, 0.95], [0.75, -0.65, 0.1], [0.4, -0.9, -0.2]), fore: hold([0.24, 0.52, 1.1], [-0.05, -0.2, 0.97], [0.2, 0.95, 0.2], [0.8, -0.4, -0.5]) };
/** Degrees from the front to the side of the shield: within from and to a blade comes past where it is carried. From turns on it gives way to the front, a raised one from up on. Within so many seconds, and back within. */
const OPENS = { from: -40, up: 55, turns: 68, to: 115, within: 0.065, back: 0.14 };
/** Both arms carrying this, solved for the right hand and mirrored for the left one. front: that shoulder is the one in front. */
function carried(kind: WeaponKind | null, side: HandSide, front: boolean, raised = false, aside: keyof typeof ASIDE | null = null): Pose {
  const key = `${kind} ${side} ${front} ${raised} ${aside}`, there = arms.get(key);
  if (there) return there;
  const moves = kind && MOVES[kind], place = front ? 'front' : 'back', hand = aside ? ASIDE[aside] : raised ? (moves ? moves.block : FISTS_UP).hand : (moves ? moves.carry : EMPTY)[place];
  const clip = solve(standing(front, hand, kind)), pose = clip.poses[0]!, made = newPose();
  made.set(pose);
  if (!side && !isTwo(kind)) mirrorArm(made, pose, 1);
  arms.set(key, made);
  return made;
}

// ---------------------------------------------------------------- strikes and throws in the time of the rules
interface Act { clip: Clip; beats: readonly Beat[]; hand: HandSide }
const acts = new Map<string, Act>();
/** Of a throw the rules only know when it leaves the hand: in the middle of the blow, where the arm is quickest */
function throwBeats(clip: Clip, kind: WeaponKind): Beat[] {
  const { windup = numbers.THROW.windup } = WEAPONS[kind].throw as { windup?: number }, [blow, over] = clip.marks, leaves = (blow + over) / 2, rest = over - leaves;
  return beats({ ...clip, marks: [leaves, over] }, windup, rest, numbers.THROW.recover - rest);
}
export function actOf(kind: WeaponKind | null, throws: boolean, combo: number, hand: HandSide): Act {
  const moves = throws ? [MOVES[kind!].throw] : kind ? MOVES[kind].strikes : FISTS, n = combo % moves.length, side = isTwo(kind) ? 1 : hand, key = `${kind} ${throws} ${n} ${side}`;
  let act = acts.get(key);
  if (!act) {
    const clip = cleared(clipOf(moves[n]!), [null, kind], throws ? 'throw' : 'strike'), { windup, active, recover } = strikeOf(kind);
    acts.set(key, act = { clip, beats: throws ? throwBeats(clip, kind!) : beats(clip, windup, active, recover), hand: side });
  }
  return act;
}

const footTurn = new Quaternion(), qa = new Quaternion(), qb = new Quaternion(), qc = new Quaternion(), qd = new Quaternion(), qe = new Quaternion(), va = new Vector3(), vb = new Vector3(), vc = new Vector3(), vd = new Vector3(), ve = new Vector3(), m4 = new Matrix4(), ONE = new Vector3(1, 1, 1);
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const BACK_OF_FOOT = SIDES.map((s) => RESTS[LEG[s] + 2]!.clone().sub(RESTS[LEG[s] + 3]!)), THIGH = OFFSETS[LEG[0] + 1]!.length(), CALF = OFFSETS[LEG[0] + 2]!.length();
/** The knee bends backwards: around this axis in the rest */
const HINGE = new Vector3(-1, 0, 0), restThigh = new Matrix4(), restCalf = new Matrix4();
frame(OFFSETS[LEG[0] + 1]!, HINGE, restThigh).transpose();
frame(OFFSETS[LEG[0] + 2]!, HINGE, restCalf).transpose();
const put = (pose: Pose, joint: number, q: Quaternion): void => { q.toArray(pose, turnOf(joint)); };
const get = (pose: Pose, joint: number, q: Quaternion): Quaternion => q.fromArray(pose, turnOf(joint));

const HURT = new Set(['stagger', 'down', 'dead']), LAY = new Set(['down', 'missed', 'pinned']);
/** Time goes twice as quick, or no longer: the trunk gets used to it within about so many seconds */
const EASES = 0.05;
/** Whoever was held back until a blow lands has turned on meanwhile. They are there within about so many seconds, and not at once. */
const OWES = 0.07, TURNS_ITSELF = new Set(['free', 'strike', 'throw', 'raise', 'stagger']);
/** Whoever only walks begins and ends a turn softly: what is more than such a part of the quickest there is comes after */
const SOFT_TURN = 0.6;
/** Seconds: the same state once more begins at 0. When the last kill makes time slow it goes back by less than a step, and that is nothing new. */
const AGAIN = 0.03;
const shortWay = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
/** Seconds since the weapon is in whoever it has met: it goes on, has caught up, and the body is back where the movement wants it */
const STAYS = 0.06, ON = 0.19, BACK = 0.31;
/** Seconds from one punch into the next: a shield turns so far that it has to be done before it lands */
const PUNCHES = { fist: 0.07, shield: 0.05 };
/** Whoever was to be met and is not there any more is let go within so many seconds */
const LETS_GO = 0.12;
/** The movement was ahead of its time for them, and gives back so much of it in each second: slowly, or a blow would stop in the middle */
const GIVES_BACK = 0.45;
/** Whoever rested in somebody and is behind the movement catches up within about so many seconds, also if nobody is met any more */
const LATER = 0.05;
/** Whoever goes so many metres elsewhere than it looked is aimed at anew */
const STRAYS = 0.08;
/** So much of what is still missing at the hit the movement makes up for before it, and so much more while time goes twice as quick: or the head would jump */
const EARLY = 0.48, EARLIER = 0.06;
/** Two weapons that meet stop each other wherever they are: whoever is still in the windup then does so much of the blow, in seconds of the movement, and not all of it at once */
const CLASHES = 0.05;
/** Seconds before a hit: whoever is seen then is no surprise */
const SEEN_EARLY = 0.08;
/** The weapon goes into the last bit of its way to them quicker and quicker, as a blow does. 1: evenly. Into another weapon it is the other way round: both come at full speed and stop each other. */
const INTO = 1.6;
/** When the weapon is where the other one stands: a sweep in its middle, a thrust near its end. For two weapons that meet. */
const contact = ({ marks: [blow, over] }: Clip, kind: WeaponKind | null): number => blow + (over - blow) * (kind && strikeOf(kind).arc > 0.8 && !WEAPONS[kind].shield ? 0.5 : 0.85);
/** Walking sideways the hip turns so much of the way along, so that the legs go past each other. The back twists so far, in degrees. */
const SIDEWAYS = 0.8, TWIST = 62;
/** Each second the hip comes nearer to where it should be by such a part, and never quicker than so many degrees. The same for how a body feels its speed. */
const HIP_TURNS = 24, HIP_MOST = 750, FEELS = { sure: 200, doubts: 7 };
/** Seconds for which somebody counts as undecided */
const DOUBTS = 0.25;
/** No joint turns quicker, radians per second. A blade that hits is still slower, and so is one that catches up afterwards. */
const QUICKEST = 34 * RAD * 60, CATCHES_UP = 26 * RAD * 60, KNEE = 24 * RAD * 60, BENDS = 20 * RAD * 60, TOES = 18 * RAD * 60;
/** Seconds */
const LEAVES_OUT = 0.025;
/** By such a part each second a shield that is on its way up or down gets used to another way */
const TURNS_ROUND = 45;
/** Radians, a little less than half a turn */
const BEHIND = 2.4;
/** Whoever stands, walks or strikes takes steps */
const STEPS = new Set(['free', 'strike', 'throw', 'raise', 'getup', 'rising', 'stagger', 'roll']);
/** The ball of a foot, seen from the body */
function ballOf(p: Pose, side: HandSide, out: Vector3): Vector3 {
  const i = FEET + side * FOOT;
  return out.copy(BACK_OF_FOOT[side]!).negate().applyQuaternion(qa.fromArray(p, i + 3)).add(vc.set(p[i]!, p[i + 1]!, p[i + 2]!));
}
/** How far around the hip is turned */
const yawOf = (p: Pose): number => 2 * Math.atan2(p[TURNS + 1]!, p[TURNS + 3]!);
/** Four numbers of a rotation, no further from the last one than that */
function slower(p: Pose, last: Pose, i: number, most: number): void {
  qa.fromArray(last, i);
  qb.fromArray(p, i);
  if (qa.angleTo(qb) > most) qa.rotateTowards(qb, most).toArray(p, i);
}
/** An empty hand of a winner: a fist where it is strong, otherwise relaxed */
function palmsOf({ holds }: Fighter, { way }: Wins): [number, number] {
  const side = mainHand(holds), other = way === 'roar' || way === 'joy' ? 0 : 0.5;
  return side ? [other, 0] : [0, other];
}
/** How long the last pose goes over into what comes now */
function fadeInto(f: Fighter, last: string, killed: boolean, over: boolean, wins: boolean, thrown: boolean): number {
  if (over || (f.state === 'free' && wins)) return 0.25;
  if (killed) return 0.16;
  if (last === 'pin' && f.state !== 'pin') return f.state === 'getup' ? 0.12 : 0.3;
  if (last === 'jump') return 0.05;
  if (f.state === 'jump') return 0.08;
  if (f.state === 'roll') return 0.16;
  // Slowly enough to see how it turns the body
  if (f.state === 'dead' && thrown) return 0.24;
  // Out of the middle of a blow it is a long way back
  if (f.state === 'stagger' && last === 'strike') return 0.12;
  // Whoever is hit in a roll is head down, and has further to go than somebody who stands
  if (last === 'roll' && HURT.has(f.state)) return 0.2;
  if (HURT.has(f.state)) return 0.07;
  if (last === 'roll' && f.state === 'free') return 0.16;
  if (last === 'strike' && f.state === 'free') return 0.18;
  // The arm has a longer way back than for a blow
  if (f.state === 'throw') return 0.09;
  return f.state === 'strike' || f.state === 'pin' ? 0.07 : 0.11;
}

/** So far a thigh turns until it reaches the skirt, which is wider than the legs */
const ROOM_FORE = 0.22, ROOM_SIDE = 0.12;
/** How far a thigh turns the cloth that lies on it. The higher it is, the closer the cloth lies. */
const pushes = (thigh: number, room: number): number => Math.min(thigh, thigh - room + 0.3 * Math.max(0, thigh - room));

export class Figure {
  /** Belongs into the scene as it is, at 0,0,0: the bones know where in the arena they are */
  readonly object = new Object3D();
  /** Where the things in the hands are, in the arena, as docs/style.md says where their origin is. For a heavy weapon: hands[1]. */
  readonly hands: [Matrix4, Matrix4] = [new Matrix4(), new Matrix4()];
  /** Where a helmet sits */
  readonly head = new Matrix4();
  /** The same for its crest, which swings */
  readonly crest = new Matrix4();
  ready = false;

  private readonly bones = makeBones();
  private readonly legs = new Legs();
  private readonly pose = newPose();
  private readonly walkPose = newPose();
  private readonly actPose = newPose();
  private readonly from = newPose();
  private readonly last = newPose();
  /** What the fade goes to, as it was in the last picture. begins: there was none yet */
  private readonly toward = newPose();
  private begins = true;
  /** It comes out of a roll, head down */
  private rolled = false;
  private fade = 1;
  private fadeTime = 0.1;
  /** From one movement into the next, and how quickly a joint turns at most: that takes as long as it is seen, however quickly the rules go by */
  private pace = 1;
  /** So far the trunk and the arms swing: twice as quick as far as always would take four times the force, and they would shake */
  private ease = 1;
  /** So many seconds the joints are behind just now */
  private late = 0;
  private shown = false;
  private state = '';
  private time = 0;
  private lasts = 0;
  private punches = false;                          // it was seen how this punch began
  private held = '';
  private stance = 1;
  /** 1: arms and shoulders swing against the legs as if walking forward, -1: backwards */
  private against = 1;
  private hipYaw = 0;
  /** Where the rules had them in the last picture, and how far they are still from there, radians */
  private faced = 0;
  private owes = 0;
  private turned = 0;                               // the way it turned last
  /** How much of it is walking: whoever turns back does not stand in between */
  private walks = 0;
  private hipSpeed = 0;
  private raised = 0;
  private rises = 0;                                // how quickly just now, each second
  /** How far the shield has given way to a blade that kills */
  private opens = 0;
  private opensTo: keyof typeof ASIDE = 'back';
  /** What is held up, or was a moment ago: the shield alone, or whatever is in both hands */
  private guard: { by: 'fists' | 'weapon' | 'shield'; hand: HandSide } = { by: 'fists', hand: 1 };
  private goes = { x: 0, z: 0 };                    // the speed as a body feels it: somebody who changes their mind every few steps does not wag
  private readonly push = { x: 0, z: 0 };           // what is missing of it
  private changed = 0;                              // how often it went the other way a moment ago
  private doubts = 0;
  private slow = { x: 0, z: 0 };                    // the speed a moment ago: whoever speeds up leans into it
  private thrown: WeaponKind | null = null;
  private readonly whole = new Whole();
  private readonly at: Spot = { x: 0, z: 0, turn: 0, rise: 0 };
  private readonly reel = new Reel();
  private readonly weight = new Weight();
  private readonly palms = new Hands();
  private readonly room = new Room();
  private seconds = 0;
  private readonly stood = { x: 0, z: 0 };
  private readonly lift: [number, number] = [0, 0];
  private readonly knees = [new Vector3(), new Vector3()];
  private wins: Wins | null = null;
  private gaze = 0;
  private readonly skirt = new Swing(0.035, 0.2, 260, 11);
  private readonly comb = new Swing(0.11, 0.42, 420, 12);
  /**
   * Whom the strike meets, or soft: will meet. part: how much of the way to them is done. clip, ahead, had: how far the movement was, how
   * far ahead of its time, and how much of the aim there was, when this began. early: this was no surprise. goal: what it is aimed at, for somebody who is there: right, fore.
   */
  private met: { who: number; since: number; there: number; soft: boolean; part: number; clip: number; ahead: number; had: number; goal: Aim | null; right: number; fore: number; early: boolean } | null = null;
  /** What the body does for whoever is met, how much of it, and how far the movement is ahead of its time */
  private aim: Aim | null = null;
  private aims = 0;
  private ahead = 0;
  private readonly turns = NAMES.map(() => new Quaternion());
  private readonly wrists = [new Quaternion(), new Quaternion()];
  private readonly places = NAMES.map(() => new Vector3());

  /** breath: seconds, where in it they begin, so that not all breathe at once */
  constructor(color: Color, private breath = 0) {
    void makeMesh(this.bones, color).then((mesh) => { this.object.add(mesh); this.ready = true; });
  }

  /** seconds: since the last picture, 0 while time stands still. rest: so many seconds of the rules it is before the last step. */
  show(rules: Fighter, spot: Spot, seconds: number, rest = 0, scene: Scene = {}): void {
    const f = scene.wins && isTwo(rules.holds[1]) ? { ...rules, holds: heldFor(rules.holds, scene.wins.way) } : rules, { at } = this, before = at.turn;
    const time = Math.max(0, f.time - rest);
    this.pace = scene.pace ?? 1;
    this.ease += (1 / this.pace ** 2 - this.ease) * (this.shown ? 1 - Math.exp(-seconds / this.pace / EASES) : 1);
    this.whole.notice(f, time, spot.turn, seconds, scene.other?.whole, scene.thrown, scene.seen);
    at.x = spot.x;
    at.z = spot.z;
    at.rise = spot.rise;
    at.turn = this.turnsIn(f, seconds);
    if (seconds > 0 || !this.shown) this.think(f, at, before, seconds, time, scene);
    this.palms.next(f, this.shown ? seconds : 9, scene.wins ? palmsOf(f, scene.wins) : null);
    this.seconds = this.shown ? seconds / this.pace : 0;
    this.place(f, at);
    this.swing(seconds);
    this.shown = true;
  }

  /** Whoever was held back until a blow lands has turned on meanwhile: what is more than anybody can turn in this picture is made up for softly */
  private turnsIn(f: Fighter, seconds: number): number {
    const { turn } = this.whole, far = shortWay(turn - this.faced), most = (f.state === 'free' || f.state === 'stagger' ? SOFT_TURN : 1.05) * numbers.TURN.free * seconds;
    // Whoever looks here and there from one step to the next cannot decide, and does not wag: a turn back begins softly
    const back = f.state === 'free' && far * this.turned < 0;
    this.faced = turn;
    if (far) this.turned = far;
    this.owes = this.shown && TURNS_ITSELF.has(f.state) && this.state.startsWith(f.state) ? (this.owes - (seconds > 0 ? far - (back ? 0 : clamp(far, -most, most)) : 0)) * Math.exp(-seconds / OWES) : 0;
    return turn + this.owes;
  }

  private think(f: Fighter, spot: Spot, before: number, seconds: number, time: number, scene: Scene): void {
    const held = `${f.holds[0]} ${f.holds[1]}`, state = `${f.state} ${f.hand} ${f.state === 'strike' ? f.combo : ''} ${this.whole.last} ${scene.wins?.way ?? ''}`, last = this.state.split(' ')[0] ?? '';
    this.wins = scene.wins ?? null;
    if (!this.shown) { this.stance = this.wantedStance(f); this.legs.reset(spot, this.stance); }
    if (this.shown && (state !== this.state || f.time < this.time - AGAIN)) this.changes(f, last, before, !!scene.thrown);
    if (this.shown && state === this.state && held !== this.held && f.state !== 'throw') this.begin(0.14);
    // Another punch: they do not wait for it exactly as it begins
    const punches = this.shown && f.state === 'pin' && last === 'pin' && f.lasts !== this.lasts;
    if (punches && !isSharp(f.holds[f.hand])) this.begin(f.holds[f.hand] ? PUNCHES.shield : PUNCHES.fist);
    this.punches = f.state === 'pin' && !isSharp(f.holds[f.hand]) && (punches || this.punches);
    this.lasts = f.lasts;
    this.state = state;
    this.held = held;
    this.time = f.time;
    this.breath += seconds / this.pace;
    // The pose it comes from stays as it was in the arena while the body turns
    if (before !== spot.turn) { if (this.fade < 1) spin(this.from, before - spot.turn); spin(this.last, before - spot.turn); this.weight.spin(before - spot.turn); }
    this.reel.next(seconds);

    const speed = this.walk(f, spot, seconds, scene), act = this.act(f, spot, time, seconds, scene);
    if (!act) this.pose.set(this.walkPose);
    else this.over(f, act, speed);
    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + seconds / this.pace / this.fadeTime);
      const e = this.fade * this.fade * (3 - 2 * this.fade);
      if (!this.rolled) this.comesAlong();
      if (this.rolled) mixOn(this.pose, this.from, this.pose, e, this.toward, this.begins);
      else mix(this.pose, this.from, this.pose, e);
      this.begins = false;
    }
    if (seconds > 0 && this.shown) this.calm(seconds / this.pace, (f.state === 'strike' && f.phase === 'active') || this.meeting(f), this.goesOn(f) ? CATCHES_UP : QUICKEST);
    if (seconds > 0 && this.shown && this.pace > 1) this.leavesOut(this.meeting(f) ? 0 : LEAVES_OUT * (this.pace - 1), seconds / this.pace);
    if (seconds > 0) { this.weight.next(this.pose, f.state, seconds / this.pace, !!this.met && this.met.early); this.steps(f, spot, seconds); }
    this.last.set(this.pose);
    // In a movement the feet belong to it. Afterwards they go on from where they are then.
    if (act && speed < 0.5) for (const side of SIDES) this.giveBack(side, spot);
  }
  /** The weapon hurries to whoever it meets, and nothing may hold it back. Only the feet take their time. */
  private meeting(f: Fighter): boolean { return f.state === 'strike' && !!this.met && this.met.since >= 0 && this.met.since < this.met.there + STAYS; }
  /** It has been in them and catches up with the movement of the rules */
  private goesOn(f: Fighter): boolean { return f.state === 'strike' && !!this.met && this.met.since >= this.met.there + STAYS && this.met.since < BACK; }
  /** It is in them. As soon as it goes on, arms make way for the own body again. */
  private sticks(f: Fighter): boolean { return f.state === 'strike' && !!this.met && this.met.since < this.met.there + STAYS; }
  /** Two poses far from each other may change from one picture to the next which way around is the shorter one: then a joint takes its time. feet: only those */
  private calm(seconds: number, feet: boolean, quickest: number): void {
    const { pose, last } = this;
    if (!feet) for (let i = TURNS + 4; i < FEET; i += 4) slower(pose, last, i, quickest * seconds);
    for (const side of SIDES) {
      const i = FEET + side * FOOT, toes = i + 7, most = TOES * seconds;
      slower(pose, last, i + 3, QUICKEST * seconds);
      pose[toes] = clamp(pose[toes]!, last[toes]! - most, last[toes]! + most);
    }
  }
  /** At double speed the small movements in a strike would come twice as often as well, and it would look like shaking: the joints of the trunk and the arms follow so many seconds later, and those are not seen */
  private leavesOut(late: number, seconds: number): void {
    const { pose, last } = this;
    // The weapon is where it has to be when it meets somebody, and gets there softly
    this.late += (late - this.late) * (1 - Math.exp(-seconds / LEAVES_OUT));
    if (this.late < 0.001) return;
    const part = Math.exp(-seconds / this.late);
    for (let i = TURNS; i < FEET; i += 4) qb.fromArray(pose, i).slerp(qa.fromArray(last, i), part).toArray(pose, i);
    for (let i = 0; i < 3; i++) pose[i]! += (last[i]! - pose[i]!) * part;
  }
  /** A foot on the sand never slides: whatever wants it somewhere else, it is lifted and gets there in a step */
  private steps(f: Fighter, spot: Spot, seconds: number): void {
    const { pose, last, stood } = this, c = Math.cos(spot.turn), s = Math.sin(spot.turn), x = spot.x - stood.x, z = spot.z - stood.z, moved = Math.hypot(x, z) < 1;
    // How far the body went, seen from it
    const right = moved ? x * c - z * s : 0, fore = moved ? x * s + z * c : 0, walks = STEPS.has(f.state);
    stood.x = spot.x;
    stood.z = spot.z;
    for (const side of SIDES) {
      const i = FEET + side * FOOT;
      ballOf(pose, side, va);
      ballOf(last, side, vb);
      const dx = va.x - vb.x + right, dz = va.z - vb.z + fore, far = Math.hypot(dx, dz), most = (Math.hypot(f.vx, f.vy) > 1.5 ? 12 : 6.5) * seconds, late = walks && f.state !== 'roll' && far > most ? 1 - most / far : 0;
      pose[i]! -= dx * late;
      pose[i + 2]! -= dz * late;
      const speed = (far * (1 - late)) / seconds, up = this.lift[side], wanted = (walks || f.state === 'jump') && speed > 0.3 ? Math.min(0.06, speed * 0.022) : 0;
      this.lift[side] = clamp(wanted, up - 0.7 * seconds, up + 1.6 * seconds);
      // Whatever is in the air already needs no more
      pose[i + 1]! += Math.max(0, this.lift[side] - Math.max(0, va.y - 0.015));
    }
  }
  /** A bone in the arena, for whatever sticks in it */
  joint(i: number): Readonly<Matrix4> { return this.bones.bones[i]!.matrixWorld; }
  /** Where the chest is, in the arena */
  get chest(): Readonly<Vector3> { return this.places[CHEST]!; }
  /** A block that holds is felt as well. x, z: the way of the blow in the arena. */
  jar(f: Fighter, x: number, z: number): void { this.reel.jar(x, z, this.at.turn, f.hand); }
  /** Another state, or the same one again */
  private changes(f: Fighter, last: string, turn: number, thrown: boolean): void {
    // How far a block is raised is a blend already: a second one over it would hold the arm back and let it go again
    const raises = (last === 'free' && f.state === 'raise') || (last === 'raise' && f.state === 'free' && !this.wins);
    // The last punch goes on as it is, only the rules let go already
    if (!raises && !(this.whole.last && this.punches)) this.begin(this.whole.last ? 0.04 : fadeInto(f, last, this.state.includes(' true'), this.whole.turnsOver, !!this.wins, thrown));
    // Turned over it is half a turn as well, and there is no shorter way around
    this.rolled = (last === 'roll' && HURT.has(f.state)) || (f.state === 'roll' && LAY.has(last)) || this.whole.turnsOver;
    if (f.state !== 'strike' || last !== 'strike' || f.time < 0.03) { this.met = this.aim = null; this.aims = this.ahead = 0; }
    if (f.state === 'stagger') this.reel.begin(f, turn);
  }
  /** The pose they come from stays as it was in the arena while the body turns, but never as far around as BEHIND from the new one: at half a turn the short way between the two is the one around the other side, and they would flip */
  private comesAlong(): void {
    const far = yawOf(this.from) - yawOf(this.pose), behind = Math.atan2(Math.sin(far), Math.cos(far));
    if (Math.abs(behind) > BEHIND) spin(this.from, Math.sign(behind) * BEHIND - behind);
  }
  private begin(seconds: number): void {
    this.weight.begin(this.state.split(' ')[0] ?? '');
    this.from.set(this.pose);
    this.begins = true;
    this.rolled = false;
    this.fade = 0;
    this.fadeTime = seconds;
  }

  /** 1: the left side in front, as for a weapon in the right hand. A shield is in front, a weapon behind. */
  private wantedStance(f: Fighter): number {
    if (guardOf(f)?.by === 'shield') return f.hand ? -1 : 1;
    const [left, right] = f.holds;
    if (left && isTwo(left)) return MOVES[left].leads ? -1 : 1;
    if (isShield(right) && !isShield(left)) return -1;
    return left && !isShield(left) && !right ? -1 : 1;
  }

  /** Whoever starts or stops is pushed one way. Whoever goes to and fro from one step to the next cannot decide, and the body hardly follows. */
  private feel(f: Fighter, seconds: number): void {
    const { goes, push } = this, x = f.vx - goes.x, z = f.vy - goes.z;
    // Once is nothing: somebody runs, and raises a shield
    this.changed = Math.min(3, this.changed * Math.exp(-seconds / DOUBTS) + (x * push.x + z * push.z < 0 && this.shown ? 1 : 0));
    this.doubts = clamp(this.changed - 1, 0, 1);
    push.x = x;
    push.z = z;
    const feels = this.shown ? 1 - Math.exp(-seconds * MathUtils.lerp(FEELS.sure, FEELS.doubts, this.doubts)) : 1;
    goes.x += x * feels;
    goes.z += z * feels;
  }
  /** Fills walkPose, gives how much of it is walking: 0 to 1 */
  private walk(f: Fighter, spot: Spot, seconds: number, scene: Scene): number {
    this.feel(f, seconds);
    const enemy = scene.enemy ?? null, p = this.walkPose, speed = MathUtils.lerp(Math.hypot(f.vx, f.vy), Math.hypot(this.goes.x, this.goes.z), this.doubts), moves = ['free', 'strike', 'raise', 'throw'].includes(f.state), wanted = moves ? smoothstep(speed, 0.3, 1.8) : 0, w = this.walks = moves ? clamp(wanted, this.walks - 7 * seconds, this.walks + 14 * seconds) : 0;
    this.stance = this.wantedStance(f);
    const guard = guardOf(f);
    if (guard) this.guard = { by: guard.by, hand: f.hand };
    // Lowered a shield still stops a blow for a moment, and sinks for as long. A weapon has more time, and a longer way
    const rises = this.guard.by !== 'shield' && (f.state === 'raise' ? f.lowers : f.state === 'free') ? -8 : f.state !== 'raise' ? -14 : f.lowers ? -11 : this.guard.by === 'shield' ? 14 : 12;
    // Whoever changes their mind on the way slows down first
    this.rises = this.guard.by === 'shield' && this.raised > 0 && this.raised < 1 ? this.rises + (rises - this.rises) * (1 - Math.exp(-seconds * TURNS_ROUND)) : rises;
    this.raised = clamp(this.raised + seconds * this.rises, 0, 1);
    const { threat } = scene, from = threat ? Math.atan2(threat.x * Math.cos(spot.turn) - threat.z * Math.sin(spot.turn), -threat.x * Math.sin(spot.turn) - threat.z * Math.cos(spot.turn)) / RAD : 0, aside = f.holds.findIndex(isShield) ? from : -from;
    if (threat && !this.opens) this.opensTo = aside < (this.raised > 0 ? OPENS.up : OPENS.turns) ? 'back' : 'fore';
    this.opens = clamp(this.opens + (threat && aside > OPENS.from && aside < OPENS.to ? seconds / OPENS.within : -seconds / OPENS.back), 0, 1);
    // Seen from the body: forward and to the right
    const c = Math.cos(spot.turn), s = Math.sin(spot.turn), right = this.goes.x * c - this.goes.z * s, fore = -this.goes.x * s - this.goes.z * c;
    const way = Math.atan2(right, fore) / RAD, back = Math.abs(way) > (this.hipYaw * way > 0 ? 75 : 105), along = back ? way - Math.sign(way) * 180 : way;
    const hipWanted = MathUtils.lerp(STAND_HIP[0] * this.stance, -along * SIDEWAYS, w);
    // Like a weight on a spring that never swings over: it neither begins nor ends suddenly
    const hips = this.hipYaw, pull = hipWanted - hips, tight = Math.exp(-seconds * HIP_TURNS), goes = this.hipSpeed - HIP_TURNS * pull;
    this.hipYaw = hipWanted + (goes * seconds - pull) * tight;
    this.hipSpeed = (this.hipSpeed - HIP_TURNS * goes * seconds) * tight;
    // From forwards to backwards it is a long way, and the back would drag the chest along
    const far = this.hipYaw - hips, most = HIP_MOST * seconds;
    if (Math.abs(far) > most && this.shown) { this.hipYaw = hips + Math.sign(far) * most; this.hipSpeed = Math.sign(far) * HIP_MOST; }
    const kx = this.goes.x - this.slow.x, kz = this.goes.z - this.slow.z;
    this.slow.x += kx * (1 - Math.exp(-seconds * 9));
    this.slow.z += kz * (1 - Math.exp(-seconds * 9));
    const pushRight = kx * c - kz * s, pushFore = -kx * s - kz * c;

    const phase = f.walked / numbers.STRIDE, beat = Math.cos(Math.PI * phase) * w * this.ease, sign = this.against += ((back ? -1 : 1) - this.against) * (1 - Math.exp(-seconds * 12)), low = this.raised * (MOVES[f.holds[this.guard.hand] ?? 'sword'].block.low), breath = Math.sin(this.breath * 1.9) * (1 - w * 0.6), shift = (Math.sin(this.breath * 0.83) + 0.5 * Math.sin(this.breath * 0.37 + 1)) * (1 - w);
    const bob = Math.cos(2 * Math.PI * (phase - 0.2)) * w * this.ease * Math.min(1, speed / 4);
    p[0] = 0.02 * this.stance * (1 - w) + 0.012 * beat + 0.022 * shift;
    p[1] = MathUtils.lerp(0.832, 0.895, w) - 0.03 * bob - low + breath * 0.006 - 0.006 * Math.abs(shift);
    p[2] = 0.04 * (1 - w) + 0.012 * shift * this.stance;
    const pitch = MathUtils.lerp(5, 5 + fore * 1.2, w) + pushFore * 1.6, roll = right * 1.1 * w + pushRight * 1.6, hipYaw = this.hipYaw - 8 * beat * sign;
    put(p, 0, turned(hipYaw + 1.6 * shift, pitch, roll + 1.4 * shift, qa));
    // The chest looks where the eyes look, whatever the hip does
    const chestYaw = clamp(MathUtils.lerp(-34 * this.stance, -13 * this.stance, w) + 9 * beat * sign - hipYaw, -TWIST, TWIST), chestPitch = 13 - 3 * w + pushFore * 0.8 - breath * 2;
    put(p, 1, turned(chestYaw * 0.28, chestPitch * 0.28, 0, qa));
    put(p, 2, turned(chestYaw * 0.34, chestPitch * 0.34, 0, qa));
    put(p, 3, turned(chestYaw * 0.38, chestPitch * 0.38, 0, qa));
    this.reel.body(p);
    // Whoever is too far around is not looked at: the eyes stay in front
    const seen = enemy === null || this.reel.much ? 0 : Math.atan2(Math.sin(enemy - spot.turn), Math.cos(enemy - spot.turn)) / RAD, turns = Math.abs(seen) > 120 ? 0 : clamp(seen, -62, 62);
    this.gaze += (turns - this.gaze) * (1 - Math.exp(-seconds * 9));
    this.look(p, this.gaze + this.reel.yaw, 3 + this.reel.pitch + breath);
    for (const side of SIDES) this.carry(f, side, beat * sign, w);
    // Shoulders go up with the breath
    for (const side of SIDES) put(p, ARM[side], turned(0, 0, (side ? -2.2 : 2.2) * breath, qb).multiply(get(p, ARM[side], qa)));
    this.reel.arms(p);

    this.legs.next(spot, f.vx, f.vy, f.walked, spot.turn + this.hipYaw * RAD, this.stance, seconds);
    for (const side of SIDES) this.foot(p, side, spot);
    return w;
  }
  /** Turns neck and head so that the eyes look there, in degrees from the body */
  private look(p: Pose, yaw: number, pitch: number): void {
    get(p, 0, qb);
    for (let i = 1; i <= CHEST; i++) qb.multiply(get(p, i, qc));
    qb.invert().multiply(turned(yaw, pitch, 0, qa));             // the gaze against the chest
    qa.identity().slerp(qb, 0.45);
    put(p, 4, qa);
    put(p, HEAD, qa.invert().multiply(qb));
  }
  private carry(f: Fighter, side: HandSide, beat: number, w: number): void {
    const kind = f.holds[side], front = side === 0 ? this.stance > 0 : this.stance < 0, two = isTwo(kind), p = this.walkPose, at = ARMS[side];
    const arm = carried(kind, two ? 1 : side, two ? !!MOVES[kind!].leads : front);
    p.set(arm.subarray(at, at + ARM_SIZE), at);
    const { guard } = this, up = guard.by === 'shield' ? isShield(kind) && side === guard.hand : !isShield(kind);
    if (this.raised > 0 && up) mixArm(p, p, carried(kind, two ? 1 : side, two ? !!MOVES[kind!].leads : front, true), side, this.raised * (guard.by === 'shield' ? this.raised * (3 - 2 * this.raised) : 2 - this.raised));
    if (this.opens > 0 && isShield(kind)) mixArm(p, p, carried(kind, side, front, false, this.opensTo), side, this.opens * this.opens * (3 - 2 * this.opens));
    const swing = (kind ? MOVES[kind].swings : 1) * beat * w * (side ? 1 : -1) * (1 - this.raised);
    if (!swing) return;
    // Against the leg of the same side, around the shoulder from left to right
    get(p, ARM[side], qa);
    qb.setFromAxisAngle(X, swing * 0.62);
    qc.copy(qa).invert().multiply(qb).multiply(qa);
    put(p, ARM[side] + 1, qc.multiply(get(p, ARM[side] + 1, qb)));
  }
  /** From the arena into the pose */
  private foot(p: Pose, side: HandSide, spot: Spot): void {
    const foot = this.legs.feet[side], i = FEET + side * FOOT, c = Math.cos(spot.turn), s = Math.sin(spot.turn), dx = foot.x - spot.x, dz = foot.z - spot.z, off = foot.yaw - spot.turn, yaw = Math.atan2(Math.sin(off), Math.cos(off)) / RAD;
    turned(yaw, foot.heel, 0, qa);
    va.copy(BACK_OF_FOOT[side]!).applyQuaternion(qa);
    p[i] = dx * c - dz * s + va.x;
    p[i + 1] = foot.up + 0.015 + va.y;
    p[i + 2] = dx * s + dz * c + va.z;
    qa.toArray(p, i + 3);
    p[i + 7] = (0.7 * clamp(foot.up / 0.08, 0, 1) - 1) * foot.heel * RAD;
    const knee = (yaw + this.hipYaw) / 2 * RAD, wide = (side ? 1 : -1) * 0.3;
    p[i + 8] = -Math.sin(knee) + wide;
    p[i + 9] = 0;
    p[i + 10] = -Math.cos(knee);
  }
  private giveBack(side: HandSide, spot: Spot): void {
    const i = FEET + side * FOOT, p = this.pose, c = Math.cos(spot.turn), s = Math.sin(spot.turn);
    qa.fromArray(p, i + 3);
    va.copy(BACK_OF_FOOT[side]!).applyQuaternion(qa);
    const x = p[i]! - va.x, z = p[i + 2]! - va.z, up = p[i + 1]! - va.y - 0.015;
    vb.set(0, 0, -1).applyQuaternion(qa);
    this.legs.take(side, spot.x + x * c + z * s, spot.z - x * s + z * c, spot.turn + Math.atan2(-vb.x, -vb.z), up);
  }

  /** The movement of the state into actPose. null: only walking. */
  private act(f: Fighter, spot: Spot, time: number, seconds: number, scene: Scene): Pick<Act, 'hand'> & { clip?: Clip } | null {
    const hand = this.whole.pose(this.actPose, f, time, scene.wins ?? null);
    if (hand !== null) return { hand };
    if (f.state !== 'strike' && f.state !== 'throw') return null;
    // What is thrown is not in the hand any more when it flies
    if (f.state === 'throw' && f.holds[f.hand]) this.thrown = f.holds[f.hand];
    const throws = f.state === 'throw', act = actOf(throws ? this.thrown : f.holds[f.hand], throws && !!this.thrown, f.combo, f.hand);
    const at = timeAt(act.beats, time);
    sample(this.actPose, act.clip, throws ? at : this.meets(f, spot, act, time, at, scene.meets ?? null, this.shown ? seconds : 0), act.hand);
    return act;
  }
  /**
   * src/landing.ts says whom a strike has met and since when. The weapon is there at once, wherever they are, rests in them for a
   * moment, and only then goes on, quicker. Whoever will be met is known a little before: the step towards them begins then.
   */
  private meets(f: Fighter, spot: Spot, { clip, beats, hand }: Act, time: number, at: number, now: Meets | null, seconds: number): number {
    if (!now) {
      this.met = null;
      this.aims = Math.max(0, this.aims - seconds / LETS_GO);
      this.ahead = this.ahead < 0 ? this.ahead * Math.exp(-seconds / LATER) : Math.max(0, this.ahead - seconds * GIVES_BACK);
      return at + this.ahead;
    }
    const kind = f.holds[f.hand], c = Math.cos(spot.turn), s = Math.sin(spot.turn), right = now.x * c - now.z * s, fore = -now.x * s - now.z * c, { met: was } = this;
    // Somebody who is only foreseen may come a little later than it looked: that is no other one. With the hit the weapon has to be there.
    const other = !was || was.who !== now.who || (now.since < was.since && was.since >= 0) || (now.since >= 0 && was.soft);
    const met = this.met = other ? { who: now.who, since: 0, there: now.there, soft: now.since < 0, part: 0, clip: at + this.ahead, ahead: this.ahead, had: this.aims, goal: null, right: 0, fore: 0, early: now.how !== 'clash' && (now.since < -SEEN_EARLY || (!!was?.early && was.who === now.who)) } : was;
    met.since = now.since;
    if (other || (met.soft && Math.hypot(right - met.right, fore - met.fore) > STRAYS)) {
      // No sooner in the movement than the blow gets to them by itself
      const from = Math.max(at + this.ahead, now.since < 0 ? timeAt(beats, time - now.since * this.pace) : 0);
      Object.assign(met, { right, fore, goal: now.how === 'clash' ? null : aimAt(clip, kind, hand, gripOf(kind, hand), right, fore, now.how, from, this.aims > 0 ? this.aim : null) });
    }
    // As much of the rest of the way as this picture is of the rest of the time: so it is there when it has to be, also if that turns out
    // to be sooner or later, and goes on in the picture in which the hit is known instead of standing still in it
    const left = now.there - now.since, after = -left, seen = seconds / this.pace, share = left <= 0 ? 1 : seen / (left + seen);
    if (!other || now.since >= 0) met.part += (1 - met.part) * share;
    if (met.goal) this.aim = this.aim && this.aims > 0 ? between(this.aim, met.goal, share) : met.goal;
    const { part, goal } = met, there = Math.max(met.clip, goal?.clip ?? Math.min(contact(clip, kind), met.clip + CLASHES)), rests = there + 0.02 * smoothstep(after, 0, STAYS);
    // Before the hit it begins softly
    const eased = met.soft ? part * part * (3 - 2 * part) : part;
    this.aims = (met.had + ((goal ? 1 : 0) - met.had) * eased) * (1 - smoothstep(after, STAYS, BACK));
    const shows = now.since < 0 ? at + met.ahead + (Math.max(0, there - at) * (EARLY + EARLIER * (this.pace - 1)) - met.ahead) * part * part : this.reaches(at, met.clip, there, rests, after, now.how === 'clash' ? part ** (1 / INTO) : part ** INTO);
    this.ahead = shows - at;
    return shows;
  }
  /** How far the movement is from the hit on: until the weapon is there, and then until it has caught up */
  private reaches(at: number, from: number, there: number, rests: number, after: number, part: number): number {
    if (after < 0) return from + (there - from) * part;
    return after > ON ? at : rests + (Math.max(at, rests) - rests) * smoothstep(after, STAYS, ON);
  }
  /** The movement over the walking: feet go on walking if they do, and the other hand goes on holding what it holds */
  private over(f: Fighter, act: { hand: HandSide; clip?: Clip }, speed: number): void {
    const p = this.pose, other: HandSide = act.hand ? 0 : 1;
    p.set(this.actPose);
    if (speed > 0) {
      mixFeet(p, this.actPose, this.walkPose, speed);
      p[1]! += (Math.max(this.actPose[1]!, this.walkPose[1]! - 0.08) - p[1]!) * speed;
      p[0]! *= 1 - speed * 0.7;
      p[2]! *= 1 - speed * 0.35;
    }
    if (f.state !== 'roll' && f.state !== 'free' && !act.clip?.both && f.holds[other] && !isTwo(f.holds[other])) mixArm(p, p, this.walkPose, other, 1);
    // At double speed the head would be half a metre further at once
    if (f.state === 'throw' && this.ease < 1) mixTrunk(p, p, this.walkPose, 1 - this.ease);
    // What was thrown is gone, and the arms go back to how empty hands are held, not to where the handle was
    if (f.state === 'throw' && !f.holds[act.hand]) {
      // The left hand on a long handle lets go first
      const since = this.time - numbers.THROW.windup;
      for (const side of SIDES) mixArm(p, p, this.walkPose, side, act.clip?.both && !side ? smoothstep(since, 0, 0.16) : smoothstep(since, 0.12, 0.28));
    }
    if (f.state === 'strike' && this.aim && this.aims > 0) apply(p, this.actPose, this.aim, this.aims);
  }

  /** From the pose to the bones, in the arena */
  private place(f: Fighter, spot: Spot): void {
    const p = this.pose, { turns, places } = this;
    qa.setFromAxisAngle(Y, spot.turn);
    va.set(spot.x, spot.rise, spot.z);
    for (let i = 0; i < LEG[0]; i++) {
      const parent = PARENTS[i]!, q = get(p, i, turns[i]!), o = places[i]!;
      if (parent < 0) { q.premultiply(qa); o.set(p[0]!, p[1]!, p[2]!).applyQuaternion(qa).add(va); continue; }
      q.premultiply(turns[parent]!);
      o.copy(OFFSETS[i]!).applyQuaternion(turns[parent]!).add(places[parent]!);
    }
    // Mixing two poses that are far from each other can push a hand or the head into the sand: everything comes up then
    let deep = 0;
    for (let i = 0; i < LEG[0]; i++) deep = Math.max(deep, va.y + (i === HEAD ? 0.08 : 0.04) - places[i]!.y);
    if (deep > 0) for (let i = 0; i < LEG[0]; i++) places[i]!.y += deep;
    for (const side of SIDES) this.leg(side);
    this.room.make(f, places, turns, [gripOf(f.holds[0], 0), gripOf(f.holds[1], 1)], va.y, this.seconds, this.sticks(f) ? (isTwo(f.holds[f.hand]) ? 1 : f.hand) : null);
    for (const side of SIDES) this.bends(side, va.y, !f.holds[side]);
    const { bones } = this.bones;
    for (let i = 0; i < SKIRT; i++) bones[i]!.matrixWorld.compose(places[i]!, turns[i]!, ONE);
    for (const side of SIDES) {
      const first = SKIRT + 1 + side * PER_HAND, hand = bones[ARM[side] + 3]!.matrixWorld;
      fingersAt(side, this.palms.open[side]).forEach((m, i) => bones[first + i]!.matrixWorld.multiplyMatrices(hand, m));
    }
    for (const side of SIDES) this.hands[side].multiplyMatrices(bones[ARM[side] + 3]!.matrixWorld, gripOf(f.holds[side], side));
    this.head.multiplyMatrices(bones[HEAD]!.matrixWorld, HELMET);
  }
  /** A wrist bends for the sand within a few pictures, not at once */
  private bends(side: HandSide, sand: number, empty: boolean): void {
    const turn = this.turns[ARM[side] + 3]!, last = this.wrists[side]!, was = qd.copy(turn);
    if (empty) this.rests(side, sand);
    // How much it is bent now, seen from the hand as it was
    qe.copy(was).invert().multiply(turn);
    if (this.seconds > 0) last.rotateTowards(qe, BENDS * this.seconds); else last.copy(qe);
    turn.copy(was).multiply(last);
  }
  /** An empty hand that would be in the sand lies on it: the wrist bends until the lowest finger is up, as little as it takes */
  private rests(side: HandSide, sand: number): void {
    const j = ARM[side] + 3, wrist = this.places[j]!, turn = this.turns[j]!, high = wrist.y - sand;
    if (high > 0.22) return;
    const fingers = fingersAt(side, this.palms.open[side]);
    for (let again = 0; again < 4; again++) {
      let least = ON_SAND - high - 0.001;
      vb.set(0, 0, 0);
      for (const m of fingers) {
        vc.setFromMatrixPosition(m).applyQuaternion(turn);
        if (vc.y < least) { least = vc.y; vb.copy(vc); }
      }
      const long = vb.length();
      if (!long) return;
      // Around what lies flat and across the finger
      vc.set(-vb.z, 0, vb.x);
      if (vc.lengthSq() < 1e-6) vc.set(1, 0, 0);
      turn.premultiply(qb.setFromAxisAngle(vc.normalize(), Math.asin(clamp((ON_SAND - high) / long, -1, 1)) - Math.asin(least / long)));
    }
  }
  /** The skirt comes after the hip and lies on a lifted thigh, the crest comes after the head */
  private swing(seconds: number): void {
    const { skirt, comb } = this, hip = this.places[0]!, turn = this.turns[0]!;
    skirt.next(hip, seconds);
    // Only while it hangs. Seen from the hip: where down is, and how far the hem swings forward and to the right of that.
    const hangs = Math.max(0, va.set(0, 1, 0).applyQuaternion(turn).y);
    qc.copy(turn).invert();
    va.set(skirt.x, -1, skirt.z).applyQuaternion(qc).multiplyScalar(hangs);
    const downFore = clamp(-va.z, -0.6, 0.6), downRight = clamp(va.x, -0.6, 0.6);
    for (const side of SIDES) {
      const j = LEG[side], way = vb.set(0, -1, 0).applyQuaternion(this.turns[j]!).applyQuaternion(qc), fore = Math.atan2(-way.z, Math.max(-way.y, -0.2)), right = Math.asin(clamp(way.x, -1, 1));
      // It falls down by its weight, and only a thigh that reaches the cloth pushes it: forward in front, back behind, to the side at the side,
      // the cloth behind less when it is lifted forward as well, and the other way around
      for (const back of SIDES) {
        const pitch = back ? -Math.max(-downFore, pushes(-fore, ROOM_FORE)) : Math.max(downFore, pushes(fore, ROOM_FORE)), room = ROOM_SIDE + 0.55 * Math.max(0, back ? fore : -fore), aside = side ? Math.max(downRight, pushes(right, room)) : -Math.max(-downRight, pushes(-right, room));
        qa.setFromAxisAngle(X, pitch).multiply(qb.setFromAxisAngle(Z, aside)).premultiply(turn);
        this.bones.bones[SKIRTS[back][side]]!.matrixWorld.compose(this.places[j]!, qa, ONE);
      }
    }
    comb.next(va.setFromMatrixPosition(this.head), seconds);
    // Seen from the helmet: the higher a hair is, the further it goes
    qa.setFromRotationMatrix(this.head).invert();
    va.set(comb.x, 0, comb.z).applyQuaternion(qa);
    const { x, z } = va;
    this.crest.copy(this.head).multiply(m4.set(1, x, 0, -x * ROOT, 0, 1, 0, 0, 0, z, 1, -z * ROOT, 0, 0, 0, 1));
  }
  /** A knee goes around the leg no quicker than that, also when the leg is nearly straight or the body turns at once */
  private kneeTo(side: HandSide, pole: Vector3, way: Vector3): void {
    const was = this.knees[side]!;
    if (was.lengthSq() && this.seconds > 0) {
      was.addScaledVector(way, -was.dot(way)).normalize();
      const turn = Math.atan2(vd.crossVectors(was, pole).dot(way), was.dot(pole)), most = KNEE * this.seconds;
      if (was.lengthSq() > 0.5 && Math.abs(turn) > most) pole.copy(was).applyAxisAngle(way, Math.sign(turn) * most);
    }
    if (!was.lengthSq()) was.copy(pole);
  }
  /** Hip and ankle are given, the knee follows. qa and va: how the body stands in the arena. */
  private leg(side: HandSide): void {
    const p = this.pose, { turns, places } = this, i = FEET + side * FOOT, j = LEG[side], hip = places[j]!.copy(OFFSETS[j]!).applyQuaternion(turns[0]!).add(places[0]!);
    const ankle = places[j + 2]!.set(p[i]!, p[i + 1]!, p[i + 2]!).applyQuaternion(qa).add(va), pole = vb.set(p[i + 8]!, p[i + 9]!, p[i + 10]!).applyQuaternion(qa);
    // The sole never goes into the sand, whatever two poses are mixed: heel, ball and toes
    footTurn.fromArray(p, i + 3).premultiply(qa);
    const ball = vd.copy(OFFSETS[j + 3]!).applyQuaternion(footTurn).y, heel = vc.copy(HEEL).applyQuaternion(footTurn).y;
    const tip = ball + vc.copy(TIP).applyQuaternion(qb.setFromAxisAngle(X, -p[i + 7]!).premultiply(footTurn)).y;
    ankle.y = Math.max(ankle.y, va.y + 0.012 - Math.min(0, ball), va.y - heel, va.y - tip);
    const way = vc.copy(ankle).sub(hip), wants = way.length(), far = Math.max(0.1, wants < SOFTLY ? wants : SOFTLY + (LONGEST - SOFTLY) * (1 - Math.exp((SOFTLY - wants) / (LONGEST - SOFTLY))));
    way.normalize();
    ankle.copy(hip).addScaledVector(way, far);
    const c = clamp((THIGH * THIGH + far * far - CALF * CALF) / (2 * THIGH * far), -1, 1);
    pole.addScaledVector(way, -pole.dot(way)).normalize();
    ve.copy(pole);
    this.kneeTo(side, pole, way);
    const wide = THIGH * Math.sqrt(1 - c * c), knee = places[j + 1]!.copy(hip).addScaledVector(way, THIGH * c);
    // A knee that would be in the sand turns around the line from hip to ankle, as little as it takes
    vd.crossVectors(way, pole);
    const up = Math.hypot(pole.y, vd.y), need = (va.y + 0.05 - knee.y) / Math.max(1e-6, wide * up);
    if (pole.y < need * up) {
      // There are two ways out of it: rather the one the pose wants, else the one it has taken. From one to the other it goes over the top.
      const top = Math.atan2(vd.y, pole.y), out = Math.acos(clamp(need, -1, 1)), was = this.knees[side]!, around = (to: Vector3): number => { const a = Math.atan2(vd.dot(to), pole.dot(to)) - top; return Math.atan2(Math.sin(a), Math.cos(a)); };
      const now = clamp(around(was), -out, out), best = around(ve) * 3 + now > 0 ? out : -out, most = this.seconds > 0 && was.lengthSq() ? KNEE * this.seconds : 9;
      const a = top + now + clamp(best - now, -most, most);
      pole.multiplyScalar(Math.cos(a)).addScaledVector(vd, Math.sin(a));
    }
    if (this.seconds > 0 || !this.knees[side]!.lengthSq()) this.knees[side]!.copy(pole);
    knee.addScaledVector(pole, wide);
    // The hinge of the knee: across the way of the leg
    vd.crossVectors(pole, way);
    basis(vb.copy(knee).sub(hip), vd, m4).multiply(restThigh);
    turns[j]!.setFromRotationMatrix(m4);
    basis(vb.copy(ankle).sub(knee), vd, m4).multiply(restCalf);
    turns[j + 1]!.setFromRotationMatrix(m4);
    turns[j + 2]!.fromArray(p, i + 3).premultiply(qa);
    turns[j + 3]!.copy(turns[j + 2]!).multiply(qb.setFromAxisAngle(X, -p[i + 7]!));
    places[j + 3]!.copy(OFFSETS[j + 3]!).applyQuaternion(turns[j + 2]!).add(ankle);
  }
}
/** A leg is never quite straight: the last bit comes slower and slower, or the knee would snap */
const LONGEST = (THIGH + CALF) * 0.9985, SOFTLY = (THIGH + CALF) * 0.94;
/** From the ankle to the lower edge of the heel, from the ball to that of the toes */
const HEEL = new Vector3(0, -0.083, 0.045), TIP = new Vector3(0, -0.012, -0.075);
/** So high above the sand the joints of a finger lie */
const ON_SAND = 0.012;
/** So high above the middle of the helmet the crest begins */
const ROOT = 0.1;
const HELMET = new Matrix4().makeTranslation(new Vector3(0, 1.7, -0.006).sub(RESTS[HEAD]!)), bx = new Vector3(), by = new Vector3(), bz = new Vector3();
/** frame() of bones.ts without garbage */
function basis(up: Vector3, to: Vector3, out: Matrix4): Matrix4 {
  by.copy(up).normalize();
  bz.crossVectors(to, by).normalize();
  bx.crossVectors(by, bz);
  return out.makeBasis(bx, by, bz);
}
