import {
  KIT_IDS,
  TICK_RATE,
  createMatch,
  createPlayer,
  stepMatch,
  type MapData,
  type PlayerInput,
} from '@is/sim';
import { botInput, makeBrain } from '../apps/server/src/bot';

const MAP: MapData = {
  size: 32,
  boxes: [],
  spawns: [{ x: 0, z: 0 }],
  kitSpawns: [],
  healSpawns: [],
};

const MATCHES = 200;
const SPAWN_GAP = 9;
const MAX_TICKS = 60 * TICK_RATE;
const BRAIN_TIER = 2;

const PAIRS: { a: string; b: string }[] = [
  { a: KIT_IDS[0], b: KIT_IDS[1] },
  { a: KIT_IDS[0], b: KIT_IDS[2] },
  { a: KIT_IDS[1], b: KIT_IDS[2] },
];

interface DuelResult {
  winner: 'left' | 'right' | null;
  ticks: number;
}

interface Tally {
  wins: number;
  losses: number;
  draws: number;
  matches: number;
  seconds: number;
}

function newTally(): Tally {
  return { wins: 0, losses: 0, draws: 0, matches: 0, seconds: 0 };
}

function runDuel(leftKit: string, rightKit: string): DuelResult {
  const state = createMatch(['left', 'right'], MAP);
  state.players = [
    createPlayer('left', -SPAWN_GAP, 0, leftKit),
    createPlayer('right', SPAWN_GAP, 0, rightKit),
  ];
  state.players[0].yaw = Math.PI / 2;
  state.players[1].yaw = -Math.PI / 2;
  state.players[0].isBot = true;
  state.players[1].isBot = true;

  const brains = [makeBrain('left', BRAIN_TIER), makeBrain('right', BRAIN_TIER)];
  const queues = new Map<string, PlayerInput[]>();
  let seq = 0;
  const nextSeq = () => ++seq;

  while (!state.ended && state.tick < MAX_TICKS) {
    queues.set('left', [botInput(state, brains[0], MAP, nextSeq)]);
    queues.set('right', [botInput(state, brains[1], MAP, nextSeq)]);
    stepMatch(state, queues, MAP, { zone: false, loot: false, end: true });
  }

  const winner =
    state.winner === 'left' ? 'left' : state.winner === 'right' ? 'right' : null;
  return { winner, ticks: state.tick };
}

function format(label: string, tally: Tally): string {
  const winRate = ((tally.wins / tally.matches) * 100).toFixed(1);
  const avg = (tally.seconds / tally.matches).toFixed(1);
  return `${label.padEnd(20)} ${String(tally.wins).padStart(3)}W ${String(tally.losses).padStart(3)}L ${String(tally.draws).padStart(2)}D  ${winRate.padStart(5)}% win  avg ${avg}s`;
}

const startedAt = Date.now();
const totals = new Map<string, Tally>();
for (const kit of KIT_IDS) totals.set(kit, newTally());

console.log(`=== BOT DUELS — ${MATCHES} matches per pair, sides alternate 100/100 ===\n`);

let overallSeconds = 0;

for (const pair of PAIRS) {
  const pairTallies = new Map<string, Tally>([
    [pair.a, newTally()],
    [pair.b, newTally()],
  ]);
  let pairSeconds = 0;
  let pairDraws = 0;

  for (let i = 0; i < MATCHES; i++) {
    const swapped = i % 2 === 1;
    const leftKit = swapped ? pair.b : pair.a;
    const rightKit = swapped ? pair.a : pair.b;
    const result = runDuel(leftKit, rightKit);
    const seconds = result.ticks / TICK_RATE;
    const winnerKit =
      result.winner === 'left' ? leftKit : result.winner === 'right' ? rightKit : null;

    pairSeconds += seconds;
    if (!winnerKit) pairDraws++;
    overallSeconds += seconds;

    for (const kit of [pair.a, pair.b]) {
      for (const tally of [pairTallies.get(kit)!, totals.get(kit)!]) {
        tally.matches++;
        tally.seconds += seconds;
        if (!winnerKit) tally.draws++;
        else if (winnerKit === kit) tally.wins++;
        else tally.losses++;
      }
    }
  }

  const avg = (pairSeconds / MATCHES).toFixed(1);
  console.log(`${pair.a} vs ${pair.b}`);
  console.log(`  ${format(pair.a, pairTallies.get(pair.a)!)}`);
  console.log(`  ${format(pair.b, pairTallies.get(pair.b)!)}`);
  console.log(`  pair avg ${avg}s (${pairDraws} draws/timeouts)\n`);
}

console.log('=== TOTALS ===');
for (const kit of KIT_IDS) console.log(format(kit, totals.get(kit)!));
const totalMatches = PAIRS.length * MATCHES;
const overall = (overallSeconds / totalMatches).toFixed(1);
console.log(
  `\n${totalMatches} matches · overall avg duration ${overall}s · wall ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
);
