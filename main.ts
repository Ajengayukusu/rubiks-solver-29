// Rubik's Cube solver: Herbert Kociemba's two-phase algorithm, implemented from
// scratch in this file (Node 22, erasable TypeScript only).
//
// The program answers a set of 10 scrambled 3x3x3 cubes in one run. Each
// instance is cube.txt, a 54-letter facelet string in Kociemba order (faces U,
// R, F, D, L, B). The answer is solution.txt, a whitespace-separated move
// string (U, U2, U' ... B') in the half-turn metric.
//
// Phase 1 drives the cube into the subgroup where every corner and edge is
// oriented and the four UD-slice edges sit in the slice, searching over the
// twist (2,187), flip (2,048) and slice (495) coordinates. Phase 2 then
// solves the cube using only U/D quarter turns and R/L/F/B half turns,
// searching over corner permutation (40,320), edge permutation (40,320) and
// slice permutation (24). Both phases are IDA* searches guided by pruning
// tables built by breadth-first search at start-up: phase 1 uses the
// (flip, slice), (twist, slice) and (twist, flip) distances, phase 2 the
// (corner, slice) and (edge, slice) distances. The search is budgeted by
// node count, never by the wall clock, so repeated runs on the same input
// give byte-identical output.
//
// Usage (as the grader runs it):
//   MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB. Edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR.
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six clockwise quarter turns as cubie permutations and orientation
// deltas. cp[to] is the cubie that moves into corner position `to`;
// co[to] is the orientation added there. Same for edges (eo is mod 2).
// Faces in order U, R, F, D, L, B.
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Axis of each face: U/D = 0, R/L = 1, F/B = 2. Same-axis turns commute,
// so a canonical move order (lower face first) removes duplicate sequences.
const AXIS = [0, 1, 2, 0, 1, 2];

// Move numbers: face * 3 + power, power 0 = quarter turn, 1 = half turn,
// 2 = counter-quarter turn. The 18 move names.
const MOVE_NAMES: string[] = [];
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) MOVE_NAMES.push(FACES[f] + ['', '2', "'"][p]);
}
// Phase 2 moves only: U, U2, U', D, D2, D', R2, L2, F2, B2.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

interface Cubie {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

function identityCube(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCube(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// Applies one basic face turn (face f, clockwise) to the cube in place.
function applyBasic(c: Cubie, f: number): void {
  const bcp = BASIC_CP[f];
  const bco = BASIC_CO[f];
  const bep = BASIC_EP[f];
  const beo = BASIC_EO[f];
  const ncp = new Array<number>(8);
  const nco = new Array<number>(8);
  const nep = new Array<number>(12);
  const neo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    const from = bcp[to];
    ncp[to] = c.cp[from];
    nco[to] = (c.co[from] + bco[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = bep[to];
    nep[to] = c.ep[from];
    neo[to] = (c.eo[from] + beo[to]) % 2;
  }
  c.cp = ncp;
  c.co = nco;
  c.ep = nep;
  c.eo = neo;
}

// The 18 moves as cubie transforms, built by repeating the basic turns.
const MOVES: Cubie[] = [];
for (let f = 0; f < 6; f++) {
  const m = identityCube();
  for (let p = 0; p < 3; p++) {
    applyBasic(m, f);
    MOVES.push(cloneCube(m));
  }
}

// Applies move number m (0..17) to the cube in place.
function applyMoveNum(c: Cubie, m: number): void {
  const mv = MOVES[m];
  const ncp = new Array<number>(8);
  const nco = new Array<number>(8);
  const nep = new Array<number>(12);
  const neo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    const from = mv.cp[to];
    ncp[to] = c.cp[from];
    nco[to] = (c.co[from] + mv.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = mv.ep[to];
    nep[to] = c.ep[from];
    neo[to] = (c.eo[from] + mv.eo[to]) % 2;
  }
  c.cp = ncp;
  c.co = nco;
  c.ep = nep;
  c.eo = neo;
}

// The facelet string of a cubie state (Kociemba order, U R F D L B).
function toFacelets(c: Cubie): string {
  const out: string[] = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
    }
  }
  return out.join('');
}

// The cube a facelet string names, or null when it names no reachable cube.
function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = identityCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (
      ori < 3 &&
      s[CORNER_FACELET[i][ori]] !== 'U' &&
      s[CORNER_FACELET[i][ori]] !== 'D'
    ) {
      ori++;
    }
    if (ori === 3) return null;
    const first = s[CORNER_FACELET[i][ori]];
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      if (
        CORNER_COLOR[k][0] === first &&
        CORNER_COLOR[k][1] === col1 &&
        CORNER_COLOR[k][2] === col2
      ) {
        j = k;
        break;
      }
    }
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = -1;
    let o = 0;
    for (let k = 0; k < 12; k++) {
      if (EDGE_COLOR[k][0] === a && EDGE_COLOR[k][1] === b) {
        j = k;
        break;
      }
    }
    if (j < 0) {
      for (let k = 0; k < 12; k++) {
        if (EDGE_COLOR[k][0] === b && EDGE_COLOR[k][1] === a) {
          j = k;
          break;
        }
      }
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];
// Binomial coefficients C[n][k] for n <= 12.
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= n; k++) {
    CNK[n][k] = k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}
function cnk(n: number, k: number): number {
  if (k < 0 || k > n || n < 0) return 0;
  return CNK[n][k];
}

// Corner twist, 0..2186 (base-3 digits of co[0..6]; co[7] is forced).
function twistOf(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function twistToCo(t: number, co: number[]): void {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    s += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
}

// Edge flip, 0..2047 (bits of eo[0..10]; eo[11] is forced).
function flipOf(eo: number[]): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function flipToEo(f: number, eo: number[]): void {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f % 2;
    s += eo[i];
    f = (f / 2) | 0;
  }
  eo[11] = s % 2;
}

// UD-slice coordinate, 0..494: which 8 of the 12 edge positions hold the
// non-slice edges (UR..DB), ranked in combinadic order. Solved = 0 (the
// non-slice edges sit in positions 0..7, the slice edges in 8..11).
function sliceOf(ep: number[]): number {
  let idx = 0;
  let j = 0;
  for (let p = 0; p < 12; p++) {
    if (ep[p] < 8) {
      idx += cnk(p, j + 1);
      j++;
    }
  }
  return idx;
}
function sliceToEp(s: number, ep: number[]): void {
  const pos: number[] = [];
  let rem = s;
  for (let j = 8; j >= 1; j--) {
    let p = j - 1;
    while (cnk(p + 1, j) <= rem) p++;
    pos.push(p);
    rem -= cnk(p, j);
  }
  pos.sort((a, b) => a - b);
  let ni = 0;
  let si = 0;
  for (let p = 0; p < 12; p++) {
    if (ni < 8 && pos[ni] === p) {
      ep[p] = ni;
      ni++;
    } else {
      ep[p] = 8 + si;
      si++;
    }
  }
}

// Corner permutation, 0..40319 (Lehmer code of cp).
function permOf8(cp: number[]): number {
  let idx = 0;
  for (let i = 0; i < 8; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (cp[j] < cp[i]) c++;
    idx = idx * (8 - i) + c;
  }
  return idx;
}
function permFrom8(idx: number, cp: number[]): void {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const c = (idx / f) | 0;
    idx -= c * f;
    cp[i] = avail.splice(c, 1)[0];
  }
}

// Permutation of the 8 non-slice edges (UR..DB) over positions 0..7.
function edgePermOf(ep: number[]): number {
  let idx = 0;
  for (let i = 0; i < 8; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (ep[j] < ep[i]) c++;
    idx = idx * (8 - i) + c;
  }
  return idx;
}
function edgePermToEp(idx: number, ep: number[]): void {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const c = (idx / f) | 0;
    idx -= c * f;
    ep[i] = avail.splice(c, 1)[0];
  }
  ep[8] = 8;
  ep[9] = 9;
  ep[10] = 10;
  ep[11] = 11;
}

// Permutation of the 4 slice edges over positions 8..11.
function slicePermOf(ep: number[]): number {
  let idx = 0;
  for (let i = 0; i < 4; i++) {
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (ep[8 + j] < ep[8 + i]) c++;
    idx = idx * (4 - i) + c;
  }
  return idx;
}
function slicePermToEp(idx: number, ep: number[]): void {
  const avail = [8, 9, 10, 11];
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const c = (idx / f) | 0;
    idx -= c * f;
    ep[8 + i] = avail.splice(c, 1)[0];
  }
  for (let i = 0; i < 8; i++) ep[i] = i;
}

// ---------------------------------------------------------------------------
// Move tables and pruning tables (built once at start-up)
// ---------------------------------------------------------------------------

const TWIST_N = 2187;
const FLIP_N = 2048;
const SLICE_N = 495;
const CP_N = 40320;
const EP_N = 40320;
const SP_N = 24;

let twistMove: Uint16Array;
let flipMove: Uint16Array;
let sliceMove: Uint16Array;
let cpMove: Uint16Array;
let epMove: Uint16Array;
let spMove: Uint8Array;

// flipSlicePrun[flip * 495 + slice]: phase-1 distance of (flip, slice).
let flipSlicePrun: Int8Array;
// twistSlicePrun[twist * 495 + slice]: phase-1 distance of (twist, slice).
let twistSlicePrun: Int8Array;
// cpSlicePrun[cornerPerm * 24 + slicePerm]: phase-2 distance of (corners, slice).
let cpSlicePrun: Int8Array;
// epSlicePrun[edgePerm * 24 + slicePerm]: phase-2 distance of (edges, slice).
let epSlicePrun: Int8Array;
// twistFlipPrun[twist * 2048 + flip]: phase-1 distance of (twist, flip).
let twistFlipPrun: Int8Array;

function buildMoveTables(): void {
  twistMove = new Uint16Array(TWIST_N * 18);
  flipMove = new Uint16Array(FLIP_N * 18);
  sliceMove = new Uint16Array(SLICE_N * 18);
  cpMove = new Uint16Array(CP_N * 10);
  epMove = new Uint16Array(EP_N * 10);
  spMove = new Uint8Array(SP_N * 10);
  const c = identityCube();
  for (let t = 0; t < TWIST_N; t++) {
    twistToCo(t, c.co);
    c.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMoveNum(d, m);
      twistMove[t * 18 + m] = twistOf(d.co);
    }
  }
  for (let f = 0; f < FLIP_N; f++) {
    flipToEo(f, c.eo);
    c.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    c.co = [0, 0, 0, 0, 0, 0, 0, 0];
    c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMoveNum(d, m);
      flipMove[f * 18 + m] = flipOf(d.eo);
    }
  }
  for (let s = 0; s < SLICE_N; s++) {
    sliceToEp(s, c.ep);
    c.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    c.co = [0, 0, 0, 0, 0, 0, 0, 0];
    c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMoveNum(d, m);
      sliceMove[s * 18 + m] = sliceOf(d.ep);
    }
  }
  for (let p = 0; p < CP_N; p++) {
    permFrom8(p, c.cp);
    c.co = [0, 0, 0, 0, 0, 0, 0, 0];
    c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let k = 0; k < 10; k++) {
      const d = cloneCube(c);
      applyMoveNum(d, PHASE2_MOVES[k]);
      cpMove[p * 10 + k] = permOf8(d.cp);
    }
  }
  for (let p = 0; p < EP_N; p++) {
    edgePermToEp(p, c.ep);
    c.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    c.co = [0, 0, 0, 0, 0, 0, 0, 0];
    c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let k = 0; k < 10; k++) {
      const d = cloneCube(c);
      applyMoveNum(d, PHASE2_MOVES[k]);
      epMove[p * 10 + k] = edgePermOf(d.ep);
    }
  }
  for (let p = 0; p < SP_N; p++) {
    slicePermToEp(p, c.ep);
    c.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    c.co = [0, 0, 0, 0, 0, 0, 0, 0];
    c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let k = 0; k < 10; k++) {
      const d = cloneCube(c);
      applyMoveNum(d, PHASE2_MOVES[k]);
      spMove[p * 10 + k] = slicePermOf(d.ep);
    }
  }
}

// Breadth-first distances over a pair of coordinates (a, b), indexed
// a * sizeB + b, under nMoves moves from the two move tables.
function bfsPair(
  sizeA: number,
  sizeB: number,
  moveA: Uint16Array | Uint8Array,
  moveB: Uint16Array | Uint8Array,
  nMoves: number,
): Int8Array {
  const n = sizeA * sizeB;
  const depth = new Int8Array(n).fill(-1);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  depth[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / sizeB) | 0;
    const b = s % sizeB;
    const d = depth[s] + 1;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (depth[ns] < 0) {
        depth[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return depth;
}

function initTables(): void {
  buildMoveTables();
  flipSlicePrun = bfsPair(FLIP_N, SLICE_N, flipMove, sliceMove, 18);
  twistSlicePrun = bfsPair(TWIST_N, SLICE_N, twistMove, sliceMove, 18);
  cpSlicePrun = bfsPair(CP_N, SP_N, cpMove, spMove, 10);
  epSlicePrun = bfsPair(EP_N, SP_N, epMove, spMove, 10);
  twistFlipPrun = bfsPair(TWIST_N, FLIP_N, twistMove, flipMove, 18);
}

// ---------------------------------------------------------------------------
// Search (budgeted by node count only, so runs are deterministic)
// ---------------------------------------------------------------------------

// Work budget per cube, in search nodes. Tuned so a 10-cube set finishes
// well inside the 60 second wall on one CPU.
let NODE_LIMIT = 5000000;
// How many phase-1 solutions are tried at one phase-1 depth.
const P1_CAP = 1000000;
// How many nodes one phase-2 attempt may spend.
const P2_ATTEMPT_CAP = 200000;

let NODES = 0;
let ABORTED = false;
let BEST_LEN = 23;
let BEST_MOVES: number[] | null = null;
let P1_TRIED = 0;
let P2_ATTEMPT_START = 0;
let START_CUBE: Cubie;

// Phase 2 IDA*: returns 1 when a solution of length d2 was found (moves
// holds it), 0 when the tree to depth d2 is exhausted, -1 when the attempt
// ran out of its node budget.
function phase2DFS(
  cp: number,
  ep: number,
  sp: number,
  depth: number,
  d2: number,
  prev: number,
  moves: number[],
): number {
  NODES++;
  if (NODES >= NODE_LIMIT) {
    ABORTED = true;
    return -1;
  }
  if (NODES - P2_ATTEMPT_START >= P2_ATTEMPT_CAP) return -1;
  const rem = d2 - depth;
  if (rem === 0) return cp === 0 && ep === 0 && sp === 0 ? 1 : 0;
  const pf = prev < 0 ? -1 : (prev / 3) | 0;
  for (let k = 0; k < 10; k++) {
    const m = PHASE2_MOVES[k];
    const mf = (m / 3) | 0;
    // Skip the same face as the previous move, and the earlier face of a
    // shared axis (U before D, R before L, F before B): same-axis turns
    // commute, so the other order is a duplicate sequence.
    if (mf === pf) continue;
    if (pf >= 0 && AXIS[mf] === AXIS[pf] && mf < pf) continue;
    const ncp = cpMove[cp * 10 + k];
    const nep = epMove[ep * 10 + k];
    const nsp = spMove[sp * 10 + k];
    if (
      Math.max(cpSlicePrun[ncp * 24 + nsp], epSlicePrun[nep * 24 + nsp]) >
      rem - 1
    ) {
      continue;
    }
    moves.push(m);
    const r = phase2DFS(ncp, nep, nsp, depth + 1, d2, m, moves);
    if (r !== 0) return r;
    moves.pop();
  }
  return 0;
}

// Tries to finish one phase-1 solution with a phase-2 search, keeping the
// best total found so far.
function tryPhase2(moves1: number[]): void {
  const d2max = BEST_LEN - 1 - moves1.length;
  if (d2max < 0) return;
  const c = cloneCube(START_CUBE);
  for (let i = 0; i < moves1.length; i++) applyMoveNum(c, moves1[i]);
  const cp = permOf8(c.cp);
  const ep = edgePermOf(c.ep);
  const sp = slicePermOf(c.ep);
  const h2 = Math.max(cpSlicePrun[cp * 24 + sp], epSlicePrun[ep * 24 + sp]);
  if (h2 > d2max) return;
  P2_ATTEMPT_START = NODES;
  const moves2: number[] = [];
  for (let d2 = h2; d2 <= d2max; d2++) {
    const r = phase2DFS(cp, ep, sp, 0, d2, -1, moves2);
    if (r === 1) {
      BEST_LEN = moves1.length + d2;
      BEST_MOVES = moves1.concat(moves2);
      return;
    }
    if (r === -1 || ABORTED) return;
  }
}

// Enumerates phase-1 solutions of exactly length d1, trying phase 2 for
// each, until the node budget or the per-level solution cap runs out.
function phase1DFS(
  t: number,
  f: number,
  s: number,
  depth: number,
  d1: number,
  prev: number,
  moves: number[],
): void {
  if (ABORTED || P1_TRIED >= P1_CAP) return;
  NODES++;
  if (NODES >= NODE_LIMIT) {
    ABORTED = true;
    return;
  }
  const rem = d1 - depth;
  if (rem === 0) {
    if (t === 0 && f === 0 && s === 0) {
      P1_TRIED++;
      tryPhase2(moves);
    }
    return;
  }
  const pf = prev < 0 ? -1 : (prev / 3) | 0;
  for (let m = 0; m < 18; m++) {
    const mf = (m / 3) | 0;
    // Same duplicate-sequence rule as phase 2 (see above).
    if (mf === pf) continue;
    if (pf >= 0 && AXIS[mf] === AXIS[pf] && mf < pf) continue;
    const nt = twistMove[t * 18 + m];
    const nf = flipMove[f * 18 + m];
    const ns = sliceMove[s * 18 + m];
    // Short-circuit: the twist/flip bound usually decides alone.
    if (twistFlipPrun[nt * 2048 + nf] > rem - 1) continue;
    if (flipSlicePrun[nf * 495 + ns] > rem - 1) continue;
    if (twistSlicePrun[nt * 495 + ns] > rem - 1) continue;
    moves.push(m);
    phase1DFS(nt, nf, ns, depth + 1, d1, m, moves);
    moves.pop();
    if (ABORTED || P1_TRIED >= P1_CAP) return;
  }
}

// Solves one cube, returning the move numbers of the best solution found
// inside the node budget, or null when none was found.
function solveOne(cube: Cubie): number[] | null {
  START_CUBE = cube;
  NODES = 0;
  ABORTED = false;
  BEST_LEN = 23;
  BEST_MOVES = null;
  const t0 = twistOf(cube.co);
  const f0 = flipOf(cube.eo);
  const s0 = sliceOf(cube.ep);
  const h1 = Math.max(
    flipSlicePrun[f0 * 495 + s0],
    twistSlicePrun[t0 * 495 + s0],
    twistFlipPrun[t0 * 2048 + f0],
  );
  const moves: number[] = [];
  for (let d1 = h1; d1 <= 13; d1++) {
    if (d1 >= BEST_LEN) break;
    P1_TRIED = 0;
    phase1DFS(t0, f0, s0, 0, d1, -1, moves);
    if (ABORTED) break;
  }
  return BEST_MOVES;
}

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

function main(): void {
  initTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(text);
    if (cube === null) throw new Error(id + '/cube.txt names no cube');
    let moves = solveOne(cube);
    if (moves === null) {
      // Second chance with a doubled budget; an empty answer still counts
      // as answered (0 points) rather than failing the run.
      NODE_LIMIT *= 2;
      moves = solveOne(cube);
      NODE_LIMIT /= 2;
    }
    const line = (moves ?? []).map((m) => MOVE_NAMES[m]).join(' ') + '\n';
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), line);
  }
}

// Run only when this file is the entry point, so tests may import it.
const argv1 = process.argv[1] ?? '';
if (
  argv1 === 'main.ts' ||
  argv1.endsWith('/main.ts') ||
  argv1.endsWith('\\main.ts')
) {
  main();
}

// Exports for local testing only; the grader runs main() above.
export {
  MOVES,
  applyMoveNum,
  cloneCube,
  cpMove,
  cpSlicePrun,
  edgePermOf,
  epMove,
  epSlicePrun,
  flipMove,
  flipOf,
  flipSlicePrun,
  fromFacelets,
  identityCube,
  initTables,
  permOf8,
  sliceMove,
  sliceOf,
  slicePermOf,
  solveOne,
  spMove,
  toFacelets,
  twistFlipPrun,
  twistMove,
  twistOf,
  twistSlicePrun,
};
