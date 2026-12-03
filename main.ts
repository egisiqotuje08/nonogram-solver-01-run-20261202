// Nonogram solver: portfolio of LCG-CDCL (line propagators + lazy explanations + lookahead)
// and CDCL SAT (automaton encoding). Deterministic work budgets (no clock reads).
// Submit ke-5: hard deterministic ops cap 2.6B (server wall 60s; ke-2/3/4 timed out).
// Driver: phase-A harvest + 50M-op slices to a sticky leader puzzle (runner-up 20%
// while spent<1.0B); E2 (K6) engages on trail-stalled puzzles (tier>40) taking 5/6 of
// slices with one-way clause import to E1; per-engine red cut + overflow cap lift.
// Practice 700000; replication set0-4: 700/600/700/600/600 (ke-2 final matched).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [W, H] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return { W, H, rows: lines.slice(1, 1 + H).map(clue), cols: lines.slice(1 + H, 1 + H + W).map(clue) };
}
function verifyGrid(p, g) {
  const clueOf = (cells) => { const o = []; let r = 0; for (const c of cells) { if (c === 1) r++; else if (r) { o.push(r); r = 0; } } if (r) o.push(r); return o; };
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < p.H; y++) if (!same(clueOf(g.subarray(y * p.W, (y + 1) * p.W)), p.rows[y])) return false;
  for (let x = 0; x < p.W; x++) { const col = []; for (let y = 0; y < p.H; y++) col.push(g[y * p.W + x]); if (!same(clueOf(col), p.cols[x])) return false; }
  return true;
}
function beliefGrid(p) {
  const g = new Int8Array(p.W * p.H);
  const rp = [], cp = [];
  for (let y = 0; y < p.H; y++) { const a = new Float32Array(p.W); lineProbs(p.rows[y], p.W, a); rp.push(a); }
  for (let x = 0; x < p.W; x++) { const a = new Float32Array(p.H); lineProbs(p.cols[x], p.H, a); cp.push(a); }
  for (let y = 0; y < p.H; y++) for (let x = 0; x < p.W; x++) {
    const a = Math.min(0.999, Math.max(0.001, rp[y][x])), b = Math.min(0.999, Math.max(0.001, cp[x][y]));
    g[y * p.W + x] = (a * b) / ((a * b) + ((1 - a) * (1 - b))) >= 0.5 ? 1 : 2;
  }
  return g;
}

const _B2 = new Float64Array(256 * 256), _C2 = new Float64Array(256 * 256), _fill2 = new Float64Array(256);
function lineProbs(clue, L, prob) {
  const k = clue.length, W1 = L + 1, W2 = L + 2, CAP = 1e12;
  for (let i = 0; i <= L; i++) _B2[i] = 1;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1], base = j * W1, prev = (j - 1) * W1;
    _B2[base] = 0;
    for (let i = 1; i <= L; i++) {
      let v = _B2[base + i - 1];
      const s = i - len;
      if (s >= 0) v += j === 1 ? _B2[s] : s >= 1 ? _B2[prev + s - 1] : 0;
      _B2[base + i] = v > CAP ? CAP : v;
    }
  }
  const total = _B2[k * W1 + L];
  if (total === 0) { prob.fill(0.5); return 0; }
  for (let i = 0; i <= L; i++) _C2[k * W2 + i] = 1;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j], base = j * W2, next = (j + 1) * W2;
    _C2[base + L] = 0; _C2[base + L + 1] = 0;
    for (let i = L - 1; i >= 0; i--) {
      let v = _C2[base + i + 1];
      const e = i + len;
      if (e <= L) v += j === k - 1 ? _C2[k * W2 + e] : e < L ? _C2[next + e + 1] : 0;
      _C2[base + i] = v > CAP ? CAP : v;
    }
  }
  _fill2.fill(0, 0, L);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      const left = j === 0 ? _B2[s] : s >= 1 ? _B2[j * W1 + s - 1] : 0;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? _C2[k * W2 + e] : e < L ? _C2[(j + 1) * W2 + e + 1] : 0;
      if (!right) continue;
      const w = left * right > CAP ? CAP : left * right;
      for (let c = s; c < e; c++) _fill2[c] += w;
    }
  }
  for (let c = 0; c < L; c++) prob[c] = _fill2[c] / total;
  return total;
}

class Line {
  constructor(clue, vars) {
    this.clue = clue;
    this.vars = Int32Array.from(vars);
    this.L = vars.length;
    const k = clue.length;
    this.k = k;
    this.states = [];
    this.sIdx = new Map();
    const add = (j, t) => { this.sIdx.set(j * 1024 + t, this.states.length); this.states.push([j, t]); };
    add(0, 0);
    for (let j = 0; j < k; j++) { for (let t = 1; t <= clue[j]; t++) add(j, t); add(j + 1, 0); }
    this.S = this.states.length;
    this.NW = Math.ceil(this.S / 32);
    this.NC = Math.ceil(this.S / 8);
    this.trF = new Int32Array(this.S).fill(-1);
    this.trE = new Int32Array(this.S).fill(-1);
    this.acceptMask = new Int32Array(this.NW);
    for (let s = 0; s < this.S; s++) {
      const [j, t] = this.states[s];
      if ((j === k && t === 0) || (k > 0 && j === k - 1 && t === clue[k - 1])) this.acceptMask[s >> 5] |= 1 << (s & 31);
      if (t === 0) { if (j < k) this.trF[s] = this.sIdx.get(j * 1024 + 1); }
      else if (t < clue[j]) this.trF[s] = this.sIdx.get(j * 1024 + t + 1);
      if (t === 0) this.trE[s] = s;
      else if (t === clue[j]) this.trE[s] = this.sIdx.get((j + 1) * 1024 + 0);
    }
    this.init = this.sIdx.get(0);
    // transition tables per 8-state chunk
    const { NC, NW, S } = this;
    this.tabF = new Int32Array(NC * 256 * NW);
    this.tabE = new Int32Array(NC * 256 * NW);
    this.tabB = new Int32Array(NC * 256 * NW);
    this.predF = new Int32Array(NC * 256 * NW);
    this.predE = new Int32Array(NC * 256 * NW);
    for (let c = 0; c < NC; c++) {
      for (let b = 0; b < 256; b++) {
        const base = (c * 256 + b) * NW;
        for (let t = 0; t < 8; t++) {
          if (!(b & (1 << t))) continue;
          const s = c * 8 + t;
          if (s >= S) continue;
          const qf = this.trF[s]; if (qf >= 0) this.tabF[base + (qf >> 5)] |= 1 << (qf & 31);
          const qe = this.trE[s]; if (qe >= 0) this.tabE[base + (qe >> 5)] |= 1 << (qe & 31);
        }
        for (let w = 0; w < NW; w++) this.tabB[base + w] = this.tabF[base + w] | this.tabE[base + w];
        for (let s = 0; s < S; s++) {
          const qf = this.trF[s];
          if (qf >= 0 && (qf >> 3) === c && (b & (1 << (qf & 7)))) this.predF[base + (s >> 5)] |= 1 << (s & 31);
          const qe = this.trE[s];
          if (qe >= 0 && (qe >> 3) === c && (b & (1 << (qe & 7)))) this.predE[base + (s >> 5)] |= 1 << (s & 31);
        }
      }
    }
    this.Fbits = new Int32Array((this.L + 1) * NW);
    this.Bbits = new Int32Array((this.L + 1) * NW);
    this.Fbits2 = new Int32Array((this.L + 1) * NW);
    this.canF = new Uint8Array(this.L);
    this.canE = new Uint8Array(this.L);
    this.valsCache = new Int8Array(this.L).fill(-1);
    this.feasibleFlag = true;
    this.scratch = new Int32Array(NW);
    this.scratch2 = new Int32Array(NW);
    this.snapArr = new Int32Array(NW);
    this.changed = new Int32Array(this.L);
    this.changedN = 0;
    // unconstrained F0/B0 bitsets for window explanations
    this.F0 = new Int32Array((this.L + 1) * NW);
    this.B0 = new Int32Array((this.L + 1) * NW);
    this.F0[this.init >> 5] |= 1 << (this.init & 31);
    for (let i = 0; i < this.L; i++) this.stepF(this.F0, i * NW, this.F0, (i + 1) * NW, 0);
    for (let w = 0; w < NW; w++) this.B0[this.L * NW + w] = this.F0[this.L * NW + w] & this.acceptMask[w];
    for (let i = this.L - 1; i >= 0; i--) this.stepB(this.F0, i * NW, this.B0, (i + 1) * NW, this.B0, i * NW, 0);
    this.canF0 = new Uint8Array(this.L);
    this.canE0 = new Uint8Array(this.L);
    for (let i = 0; i < this.L; i++) {
      this.stepB(this.F0, i * NW, this.B0, (i + 1) * NW, this.snapArr, 0, 0);
      this.canF0[i] = this._cf; this.canE0[i] = this._ce;
    }
  }
  // out = trans(in, v) ; in/out are bitset arrays with offsets
  stepF(inArr, inOff, outArr, outOff, v) {
    const NC = this.NC, NW = this.NW;
    const tab = v === 1 ? this.tabF : v === 2 ? this.tabE : this.tabB;
    if (NW === 2) {
      let o0 = 0, o1 = 0;
      for (let c = 0; c < NC; c++) {
        const b = (inArr[inOff + (c >> 2)] >>> ((c & 3) * 8)) & 255;
        if (!b) continue;
        const base = (c << 9) + (b << 1);
        o0 |= tab[base]; o1 |= tab[base + 1];
      }
      outArr[outOff] = o0; outArr[outOff + 1] = o1;
      return;
    }
    if (NW === 1) {
      let o0 = 0;
      for (let c = 0; c < NC; c++) {
        const b = (inArr[inOff + (c >> 2)] >>> ((c & 3) * 8)) & 255;
        if (!b) continue;
        o0 |= tab[(c << 8) + b];
      }
      outArr[outOff] = o0;
      return;
    }
    for (let w = 0; w < NW; w++) outArr[outOff + w] = 0;
    for (let c = 0; c < NC; c++) {
      const b = (inArr[inOff + (c >> 2)] >>> ((c & 3) * 8)) & 255;
      if (!b) continue;
      const base = (c * 256 + b) * NW;
      for (let w = 0; w < NW; w++) outArr[outOff + w] |= tab[base + w];
    }
  }
  // out = Fcur & pred(Bnext, v); returns [canF, canE] via this._cf/_ce
  stepB(fArr, fOff, bArr, bOff, outArr, outOff, v) {
    const NC = this.NC, NW = this.NW;
    if (NW === 2) {
      let pf0 = 0, pf1 = 0, pe0 = 0, pe1 = 0;
      const predF = this.predF, predE = this.predE;
      for (let c = 0; c < NC; c++) {
        const b = (bArr[bOff + (c >> 2)] >>> ((c & 3) * 8)) & 255;
        if (!b) continue;
        const base = (c << 9) + (b << 1);
        pf0 |= predF[base]; pf1 |= predF[base + 1];
        pe0 |= predE[base]; pe1 |= predE[base + 1];
      }
      const f0 = fArr[fOff], f1 = fArr[fOff + 1];
      this._cf = (f0 & pf0) || (f1 & pf1) ? 1 : 0;
      this._ce = (f0 & pe0) || (f1 & pe1) ? 1 : 0;
      outArr[outOff] = f0 & ((v !== 2 ? pf0 : 0) | (v !== 1 ? pe0 : 0));
      outArr[outOff + 1] = f1 & ((v !== 2 ? pf1 : 0) | (v !== 1 ? pe1 : 0));
      return;
    }
    if (NW === 1) {
      let pf0 = 0, pe0 = 0;
      const predF = this.predF, predE = this.predE;
      for (let c = 0; c < NC; c++) {
        const b = (bArr[bOff + (c >> 2)] >>> ((c & 3) * 8)) & 255;
        if (!b) continue;
        const base = (c << 8) + b;
        pf0 |= predF[base]; pe0 |= predE[base];
      }
      const f0 = fArr[fOff];
      this._cf = f0 & pf0 ? 1 : 0;
      this._ce = f0 & pe0 ? 1 : 0;
      outArr[outOff] = f0 & ((v !== 2 ? pf0 : 0) | (v !== 1 ? pe0 : 0));
      return;
    }
    const pF = this.scratch, pE = this.scratch2;
    for (let w = 0; w < NW; w++) { pF[w] = 0; pE[w] = 0; }
    for (let c = 0; c < NC; c++) {
      const b = (bArr[bOff + (c >> 2)] >>> ((c & 3) * 8)) & 255;
      if (!b) continue;
      const base = (c * 256 + b) * NW;
      for (let w = 0; w < NW; w++) { pF[w] |= this.predF[base + w]; pE[w] |= this.predE[base + w]; }
    }
    let cf = 0, ce = 0;
    for (let w = 0; w < NW; w++) {
      const f = fArr[fOff + w];
      if (f & pF[w]) cf = 1;
      if (f & pE[w]) ce = 1;
      outArr[outOff + w] = f & ((v !== 2 ? pF[w] : 0) | (v !== 1 ? pE[w] : 0));
    }
    this._cf = cf; this._ce = ce;
  }
  isZero(arr, off) {
    for (let w = 0; w < this.NW; w++) if (arr[off + w]) return false;
    return true;
  }
  eqBits(a, ao, b, bo) {
    for (let w = 0; w < this.NW; w++) if (a[ao + w] !== b[bo + w]) return false;
    return true;
  }
  runInc(vals, counter) {
    const { L, NW, Fbits, Bbits, valsCache } = this;
    let pL = -1, pR = -1;
    for (let i = 0; i < L; i++) if (vals[i] !== valsCache[i]) { if (pL < 0) pL = i; pR = i; }
    if (pL < 0) return this.feasibleFlag;
    let ops = 0;
    if (pL === 0) { for (let w = 0; w < NW; w++) Fbits[w] = 0; Fbits[this.init >> 5] |= 1 << (this.init & 31); }
    let feasible = true;
    let fEnd = pL;
    const snap = this.snapArr;
    for (let i = pL; i < L; i++) {
      const nb = (i + 1) * NW;
      for (let w = 0; w < NW; w++) snap[w] = Fbits[nb + w];
      if (vals[i] === 0 && this.eqBits(Fbits, i * NW, this.F0, i * NW)) {
        for (let w = 0; w < NW; w++) Fbits[nb + w] = this.F0[nb + w];
        ops += NW;
      } else {
        this.stepF(Fbits, i * NW, Fbits, nb, vals[i]);
        ops += NW * 4;
      }
      fEnd = i + 1;
      if (this.isZero(Fbits, nb)) { feasible = false; for (let j = i + 2; j <= L; j++) for (let w = 0; w < NW; w++) Fbits[j * NW + w] = 0; break; }
      if (i >= pR && this.eqBits(Fbits, nb, snap, 0)) break;
    }
    if (feasible) {
      feasible = false;
      for (let w = 0; w < NW; w++) if (Fbits[L * NW + w] & this.acceptMask[w]) { feasible = true; break; }
    }
    this.feasibleFlag = feasible;
    if (!feasible) {
      Bbits.fill(0);
      this.canF.fill(0); this.canE.fill(0);
      valsCache.set(vals);
      if (counter) counter.ops += ops;
      return false;
    }
    for (let w = 0; w < NW; w++) Bbits[L * NW + w] = Fbits[L * NW + w] & this.acceptMask[w];
    const bStart = Math.min(L - 1, Math.max(fEnd - 1, pR));
    for (let j = bStart; j >= 0; j--) {
      const base = j * NW;
      for (let w = 0; w < NW; w++) snap[w] = Bbits[base + w];
      if (vals[j] === 0 && this.eqBits(Fbits, base, this.F0, base) && this.eqBits(Bbits, base + NW, this.B0, base + NW)) {
        for (let w = 0; w < NW; w++) Bbits[base + w] = this.B0[base + w];
        this.canF[j] = this.canF0[j]; this.canE[j] = this.canE0[j];
        ops += NW * 2;
      } else {
        this.stepB(Fbits, base, Bbits, (j + 1) * NW, Bbits, base, vals[j]);
        ops += NW * 6;
        this.canF[j] = this._cf; this.canE[j] = this._ce;
      }
      if (j < pL && this.eqBits(Bbits, base, snap, 0)) break;
    }
    valsCache.set(vals);
    if (counter) counter.ops += ops;
    return true;
  }
  feasible(vals, counter, pos = -1, forceVal = 0) {
    const { L, NW, Fbits2 } = this;
    for (let w = 0; w < NW; w++) Fbits2[w] = 0;
    Fbits2[this.init >> 5] |= 1 << (this.init & 31);
    let ops = 0;
    for (let i = 0; i < L; i++) {
      const v = i === pos ? forceVal : vals[i];
      this.stepF(Fbits2, i * NW, Fbits2, (i + 1) * NW, v);
      ops += NW * 4;
      if (this.isZero(Fbits2, (i + 1) * NW)) { if (counter) counter.ops += ops; return false; }
    }
    if (counter) counter.ops += ops;
    for (let w = 0; w < NW; w++) if (Fbits2[L * NW + w] & this.acceptMask[w]) return true;
    return false;
  }
}

class LcgSolver {
  constructor(p, seed = 1, jitter = false, opts = {}) {
    this._opts = opts;
    this.jitter = jitter;
    this.p = p;
    this.W = p.W; this.H = p.H;
    this.nVars = p.W * p.H;
    this.pool = new Int32Array(1 << 20);
    this.poolLen = 0;
    this.coff = []; this.clen = []; this.learnt = []; this.clauseAct = []; this.clauseLBD = []; this.isExpl = [];
    this.watchHead = new Int32Array(2 * (this.nVars + 2)).fill(-1);
    this.watchCi = new Int32Array(1 << 16);
    this.watchNext = new Int32Array(1 << 16);
    this.watchLen = 0;
    const n = this.nVars + 2;
    this.assigns = new Int8Array(n);
    this.level = new Int32Array(n);
    this.reason = new Int32Array(n).fill(-1);
    this.seen = new Uint8Array(n);
    this.phase = new Int8Array(n).fill(-1);
    this.activity = new Float64Array(n);
    this.heap = new Int32Array(n);
    this.heapLen = 0;
    this.heapPos = new Int32Array(n).fill(-1);
    this.trail = new Int32Array(n);
    this.trailPos = new Int32Array(n).fill(-1);
    this.trailLen = 0;
    this.trailLim = [];
    this.qhead = 0;
    this.varInc = 1.0;
    this.varDecay = opts.decay ?? 0.95;
    this.conflicts = 0; this.decisions = 0; this.propagations = 0; this.maxTrail = 0;
    this.lbdSum = 0; this.lbdQueue = [];
    this.seed = seed >>> 0;
    this.counter = { ops: 0 };
    this.cntP = { ops: 0 };
    this.cntE = { ops: 0 };
    this.explCount = 0;
    // lines
    this.lines = [];
    for (let y = 0; y < p.H; y++) {
      const vars = [];
      for (let x = 0; x < p.W; x++) vars.push(y * p.W + x + 1);
      this.lines.push(new Line(p.rows[y], vars));
    }
    for (let x = 0; x < p.W; x++) {
      const vars = [];
      for (let y = 0; y < p.H; y++) vars.push(y * p.W + x + 1);
      this.lines.push(new Line(p.cols[x], vars));
    }
    this.nLines = this.lines.length;
    this.dirty = new Uint8Array(this.nLines).fill(1);
    this.dirtyQueue = [];
    for (let i = 0; i < this.nLines; i++) this.dirtyQueue.push(i);
    this.vals = new Int8Array(Math.max(p.W, p.H));
    this.rowPosOf = new Int32Array(this.nVars + 1);
    this.colPosOf = new Int32Array(this.nVars + 1);
    for (let v = 1; v <= this.nVars; v++) { const idx = v - 1; this.rowPosOf[v] = idx % p.W; this.colPosOf[v] = (idx / p.W) | 0; }
    this._explCache = new Map();
    for (let v = 1; v <= this.nVars; v++) {
      this.heapPos[v] = this.heapLen; this.heap[this.heapLen++] = v;
    }
    // belief seeding
    const rowProb = [], colProb = [], rowCnt = [], colCnt = [];
    for (let y = 0; y < p.H; y++) { const a = new Float32Array(p.W); rowCnt.push(lineProbs(p.rows[y], p.W, a)); rowProb.push(a); }
    for (let x = 0; x < p.W; x++) { const a = new Float32Array(p.H); colCnt.push(lineProbs(p.cols[x], p.H, a)); colProb.push(a); }
    for (let y = 0; y < p.H; y++) for (let x = 0; x < p.W; x++) {
      const v = y * p.W + x + 1;
      const rp = Math.min(0.999, Math.max(0.001, rowProb[y][x]));
      const cp = Math.min(0.999, Math.max(0.001, colProb[x][y]));
      const belief = (rp * cp) / ((rp * cp) + ((1 - rp) * (1 - cp)));
      this.phase[v] = belief >= 0.5 ? 1 : -1;
      if (opts.phaseFlip && this.rnd() < opts.phaseFlip) this.phase[v] = -this.phase[v];
      (this.targetPhase ??= new Int8Array(this.nVars + 1))[v] = this.phase[v];
      const mc = Math.min(rowCnt[y], colCnt[x]);
      this.activity[v] = (1 + 6 * Math.abs(belief - 0.5) + 3 / (1 + Math.log2(mc + 1))) * (this.jitter ? (1 + this.rnd() * 0.02) : 1);
    }
    for (let i = this.heapLen - 1; i >= 0; i--) this.heapDown(i);
    this.rowProb = rowProb; this.colProb = colProb;
  }
  rnd() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }
  heapUp(i) {
    const h = this.heap, act = this.activity, v = h[i], av = act[v];
    while (i > 0) { const par = (i - 1) >> 1; if (act[h[par]] >= av) break; h[i] = h[par]; this.heapPos[h[i]] = i; i = par; }
    h[i] = v; this.heapPos[v] = i;
  }
  heapDown(i) {
    const h = this.heap, act = this.activity, n = this.heapLen, v = h[i], av = act[v];
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < n && act[h[l]] > av) m = l;
      if (r < n && act[h[r]] > (m === i ? av : act[h[m]])) m = r;
      if (m === i) break;
      h[i] = h[m]; this.heapPos[h[i]] = i; i = m;
    }
    h[i] = v; this.heapPos[v] = i;
  }
  heapRemoveVar(v) {
    const pos = this.heapPos[v];
    if (pos < 0) return;
    this.heapLen--;
    if (pos < this.heapLen) { this.heap[pos] = this.heap[this.heapLen]; this.heapPos[this.heap[pos]] = pos; this.heapUp(pos); this.heapDown(pos); }
    this.heapPos[v] = -1;
  }
  heapInsertVar(v) {
    if (this.heapPos[v] >= 0) return;
    this.heapPos[v] = this.heapLen; this.heap[this.heapLen++] = v; this.heapUp(this.heapLen - 1);
  }
  pickVar() {
    while (this.heapLen > 0) {
      const v = this.heap[0];
      this.heapRemoveVar(v);
      if (this.assigns[v] === 0) return v;
    }
    return 0;
  }
  bumpVar(v) {
    this.activity[v] += this.varInc;
    if (this.activity[v] > 1e100) { for (let i = 1; i <= this.nVars; i++) this.activity[i] *= 1e-100; this.varInc *= 1e-100; }
    if (this.heapPos[v] >= 0) this.heapUp(this.heapPos[v]);
  }
  addClause(lits, learnt = false, expl = false, watch = true) {
    const ci = this.coff.length;
    if (this.poolLen + lits.length > this.pool.length) {
      const np = new Int32Array(this.pool.length * 2);
      np.set(this.pool); this.pool = np;
    }
    this.coff.push(this.poolLen); this.clen.push(lits.length); this.learnt.push(learnt);
    this.clauseAct.push(0); this.clauseLBD.push(0); this.isExpl.push(expl);
    for (const l of lits) this.pool[this.poolLen++] = l;
    if (watch && lits.length >= 2) {
      this.addWatch(lits[0] ^ 1, ci); this.addWatch(lits[1] ^ 1, ci);
    }
    return ci;
  }
  enqueue(lit, reason) {
    const v = lit >> 1;
    const val = (lit & 1) === 0 ? 1 : -1;
    const cur = this.assigns[v];
    if (cur !== 0) return cur === val;
    this.assigns[v] = val;
    this.level[v] = this.trailLim.length;
    this.reason[v] = reason;
    this.trailPos[v] = this.trailLen;
    this.trail[this.trailLen++] = lit;
    this.heapRemoveVar(v);
    const rl = this.colPosOf[v], cl = this.H + this.rowPosOf[v];
    if (!this.dirty[rl]) { this.dirty[rl] = 1; this.dirtyQueue.push(rl); }
    if (!this.dirty[cl]) { this.dirty[cl] = 1; this.dirtyQueue.push(cl); }
    return true;
  }
  fillVals(line) {
    const vals = this.vals;
    for (let i = 0; i < line.L; i++) {
      const a = this.assigns[line.vars[i]];
      vals[i] = a === 1 ? 1 : a === -1 ? 2 : 0;
    }
    return vals.subarray(0, line.L);
  }
  // build refined explanation clause for line li; target: {cellPos, val} forced, or null for conflict
  // beforePos: only cells with trailPos < beforePos may enter the reason (analyze invariant)
  explain(li, targetPos, targetVal, beforePos = Infinity) {
    const line = this.lines[li];
    const vals = this.fillVals(line);
    const NW = line.NW, L = line.L;
    let reason = [];
    const useCache = this.nVars <= 2600;
    let a0 = 0, a1 = 0, a2 = 0, f0 = 0, f1 = 0, f2 = 0;
    for (let i = 0; i < L; i++) if (vals[i] !== 0 && this.trailPos[line.vars[i]] < beforePos) {
      reason.push(i);
      if (useCache) {
        if (i < 32) { a0 |= 1 << i; if (vals[i] === 1) f0 |= 1 << i; }
        else if (i < 64) { a1 |= 1 << (i - 32); if (vals[i] === 1) f1 |= 1 << (i - 32); }
        else { a2 |= 1 << (i - 64); if (vals[i] === 1) f2 |= 1 << (i - 64); }
      }
    }
    let _ck = 0n;
    if (useCache) {
      _ck = (BigInt(a0 >>> 0) | (BigInt(a1 >>> 0) << 32n) | (BigInt(a2) << 64n) | (BigInt(f0 >>> 0) << 70n) | (BigInt(f1 >>> 0) << 102n) | (BigInt(f2) << 134n) | (BigInt(li * 512 + (targetPos + 1) * 4 + targetVal) << 140n));
      const _hit = this._explCache.get(_ck);
      if (_hit) { this._cacheHits = (this._cacheHits ?? 0) + 1; this.cntE.ops += 24; this.explCount++; return this.addClause(_hit, false, true, false); }
      this._cacheMiss = (this._cacheMiss ?? 0) + 1;
    }
    if (!this._W || this._W.length < (L + 1) * NW) this._W = new Int32Array((L + 1) * NW);
    const W = this._W;
    // window feasibility: set positions (indices [skipLo,skipHi) excluded) + opp at tp; boundaries F0[l], B0[r+1]
    const winFeasibleEx = (set, skipLo, skipHi, l, r, tp, opp) => {
      for (let w = 0; w < NW; w++) W[l * NW + w] = line.F0[l * NW + w];
      let si = 0;
      while (si < set.length && ((si >= skipLo && si < skipHi) || set[si] < l)) si++;
      for (let i = l; i <= r; i++) {
        let v = 0;
        if (i === tp) v = opp;
        else if (si < set.length && set[si] === i) {
          v = vals[i]; si++;
          while (si < set.length && si >= skipLo && si < skipHi) si++;
        }
        line.stepF(W, i * NW, W, (i + 1) * NW, v);
        this.cntE.ops += NW * 4;
        if (line.isZero(W, (i + 1) * NW)) return false;
      }
      for (let w = 0; w < NW; w++) if (W[(r + 1) * NW + w] & line.B0[(r + 1) * NW + w]) return true;
      return false;
    };
    if (this.explMode === 'full') {
      // no refinement
    } else if (targetPos >= 0) {
      const opp = targetVal === 1 ? 2 : 1;
      if (!this._valAt || this._valAt.length < L) this._valAt = new Int8Array(L);
      const valAt = this._valAt;
      valAt.fill(0, 0, L);
      for (const i of reason) valAt[i] = vals[i];
      valAt[targetPos] = opp;
      const chain = (l, r) => {
        for (let w = 0; w < NW; w++) W[l * NW + w] = line.F0[l * NW + w];
        for (let i = l; i <= r; i++) {
          line.stepF(W, i * NW, W, (i + 1) * NW, valAt[i]);
          this.cntE.ops += NW * 4;
          if (line.isZero(W, (i + 1) * NW)) return false;
        }
        for (let w = 0; w < NW; w++) if (W[(r + 1) * NW + w] & line.B0[(r + 1) * NW + w]) return true;
        return false;
      };
      let l = targetPos, r = targetPos;
      let feas = chain(l, r);
      while (feas && (l > 0 || r < L - 1)) {
        if (r < L - 1) {
          line.stepF(W, (r + 1) * NW, W, (r + 2) * NW, valAt[r + 1]);
          this.cntE.ops += NW * 4;
          r++;
          feas = !line.isZero(W, (r + 1) * NW) && (() => { for (let w = 0; w < NW; w++) if (W[(r + 1) * NW + w] & line.B0[(r + 1) * NW + w]) return true; return false; })();
          if (!feas) break;
        }
        if (l > 0) { l--; feas = chain(l, r); }
      }
      while (l < targetPos && !chain(l + 1, r)) l++;
      chain(l, r);
      while (r > targetPos) {
        let f = false;
        for (let w = 0; w < NW; w++) if (W[r * NW + w] & line.B0[r * NW + w]) { f = true; break; }
        if (!f) r--; else break;
      }
      reason = reason.filter((i) => i >= l && i <= r);
      if (this.polishFull && reason.length > 1) {
        if (!this._G || this._G.length < (L + 1) * NW) { this._G = new Int32Array((L + 1) * NW); this._W2 = new Int32Array((L + 1) * NW); }
        const G = this._G, W2 = this._W2;
        const inR = new Uint8Array(L);
        for (const i of reason) inR[i] = 1;
        for (let w = 0; w < NW; w++) G[(r + 1) * NW + w] = line.B0[(r + 1) * NW + w];
        for (let i = r; i >= l; i--) { line.stepB(line.F0, i * NW, G, (i + 1) * NW, G, i * NW, valAt[i]); this.cntE.ops += NW * 6; }
        for (let i = r; i >= l; i--) {
          if (i !== targetPos && inR[i]) {
            line.stepF(W, i * NW, W2, 0, 0);
            this.cntE.ops += NW * 4;
            let feas = false;
            for (let w = 0; w < NW; w++) if (W2[w] & G[(i + 1) * NW + w]) { feas = true; break; }
            if (!feas) { inR[i] = 0; valAt[i] = 0; }
          }
          if (i > l) { line.stepB(line.F0, i * NW, G, (i + 1) * NW, G, i * NW, valAt[i]); this.cntE.ops += NW * 6; }
        }
        reason = reason.filter((i) => inR[i]);
      } else if (this.winPolish && reason.length > 10) {
        let checks = 0;
        for (let i = reason.length - 1; i >= 0 && reason.length > 1 && checks < 6; i--) {
          checks++;
          if (!winFeasibleEx(reason, i, i + 1, l, r, targetPos, opp)) reason.splice(i, 1);
        }
      }
    } else if (this.polishFull && reason.length >= 1) {
      if (!this._G || this._G.length < (L + 1) * NW) { this._G = new Int32Array((L + 1) * NW); this._W2 = new Int32Array((L + 1) * NW); }
      const G = this._G, W2 = this._W2;
      const va = new Int8Array(L);
      for (const i of reason) va[i] = vals[i];
      const buildWG = () => {
        const s0 = reason[0], sN = reason[reason.length - 1];
        for (let w = 0; w < NW; w++) W[s0 * NW + w] = line.F0[s0 * NW + w];
        for (let i = s0; i <= sN; i++) { line.stepF(W, i * NW, W, (i + 1) * NW, va[i]); this.cntE.ops += NW * 4; }
        for (let w = 0; w < NW; w++) G[(sN + 1) * NW + w] = line.B0[(sN + 1) * NW + w];
        for (let i = sN; i >= s0; i--) { line.stepB(line.F0, i * NW, G, (i + 1) * NW, G, i * NW, va[i]); this.cntE.ops += NW * 6; }
      };
      buildWG();
      const holdsChunk = (a, b) => {
        if (reason.length - (b - a) <= 0) return false;
        if (a === 0) return line.isZero(G, reason[b] * NW);
        if (b === reason.length) {
          for (let w = 0; w < NW; w++) if (W[(reason[a - 1] + 1) * NW + w] & line.B0[(reason[a - 1] + 1) * NW + w]) return false;
          return true;
        }
        const p = reason[a], q = reason[b];
        for (let w = 0; w < NW; w++) W2[p * NW + w] = W[p * NW + w];
        for (let i = p; i < q; i++) { line.stepF(W2, i * NW, W2, (i + 1) * NW, 0); this.cntE.ops += NW * 4; }
        for (let w = 0; w < NW; w++) if (W2[q * NW + w] & G[q * NW + w]) return false;
        return true;
      };
      if (reason.length > 2) {
        let n = 2, checks = 0;
        while (reason.length >= 2 && checks < 80) {
          const chunk = Math.ceil(reason.length / n);
          let reduced = false;
          for (let i = 0; i < reason.length && checks < 80; i += chunk) {
            const b = Math.min(reason.length, i + chunk);
            checks++;
            if (holdsChunk(i, b)) {
              for (let k = i; k < b; k++) va[reason[k]] = 0;
              reason = reason.filter((_, idx) => idx < i || idx >= b);
              buildWG();
              reduced = true; break;
            }
          }
          if (reduced) n = Math.max(2, n - 1);
          else { if (n >= reason.length) break; n = Math.min(reason.length, n * 2); }
        }
      }
      {
        const inR = new Uint8Array(L);
        for (const i of reason) inR[i] = 1;
        const s0 = reason[0], sN = reason[reason.length - 1];
        for (let i = sN; i >= s0; i--) {
          if (inR[i]) {
            line.stepF(W, i * NW, W2, 0, 0);
            this.cntE.ops += NW * 4;
            let feas = false;
            for (let w = 0; w < NW; w++) if (W2[w] & G[(i + 1) * NW + w]) { feas = true; break; }
            if (!feas) { inR[i] = 0; va[i] = 0; }
          }
          if (i > s0) { line.stepB(line.F0, i * NW, G, (i + 1) * NW, G, i * NW, va[i]); this.cntE.ops += NW * 6; }
        }
        reason = reason.filter((i) => inR[i]);
      }
    } else if (reason.length > 2) {
      let n = 2, checks = 0;
      while (reason.length >= 2 && checks < 24) {
        const chunk = Math.ceil(reason.length / n);
        let reduced = false;
        for (let i = 0; i < reason.length && checks < 24; i += chunk) {
          const b = Math.min(reason.length, i + chunk);
          checks++;
          const tLen = reason.length - (b - i);
          let holds = false;
          if (tLen > 0) {
            const tFirst = i > 0 ? reason[0] : reason[b];
            const tLast = b < reason.length ? reason[reason.length - 1] : reason[i - 1];
            holds = !winFeasibleEx(reason, i, b, tFirst, tLast, -1, 0);
          }
          if (holds) { reason = reason.filter((_, idx) => idx < i || idx >= b); reduced = true; break; }
        }
        if (reduced) n = Math.max(2, n - 1);
        else { if (n >= reason.length) break; n = Math.min(reason.length, n * 2); }
      }
    }
    const lits = [];
    if (targetPos >= 0) lits.push(targetVal === 1 ? 2 * line.vars[targetPos] : 2 * line.vars[targetPos] + 1);
    for (const i of reason) {
      const v = line.vars[i];
      lits.push(vals[i] === 1 ? 2 * v + 1 : 2 * v);
    }
    if (lits.length === 0) lits.push(2 * line.vars[0], 2 * line.vars[0] + 1);
    if (useCache && this._explCache.size < 40000) this._explCache.set(_ck, lits);
    this.explCount++;
    return this.addClause(lits, false, true, false);
  }
  materialize(v) {
    const r = this.reason[v];
    if (r >= 0) return r;
    if (r === -1) return -1;
    const li = -r - 2;
    const line = this.lines[li];
    const pos = li < this.H ? this.rowPosOf[v] : this.colPosOf[v];
    const val = this.assigns[v] === 1 ? 1 : 2;
    const ci = this.explain(li, pos, val, this.trailPos[v]);
    this.reason[v] = ci;
    return ci;
  }

  addWatch(lit, ci) {
    if (this.watchLen >= this.watchCi.length) {
      const nc = new Int32Array(this.watchCi.length * 2); nc.set(this.watchCi); this.watchCi = nc;
      const nn = new Int32Array(this.watchNext.length * 2); nn.set(this.watchNext); this.watchNext = nn;
    }
    this.watchCi[this.watchLen] = ci;
    this.watchNext[this.watchLen] = this.watchHead[lit];
    this.watchHead[lit] = this.watchLen++;
  }
  rebuildWatches() {
    this.watchHead.fill(-1);
    this.watchLen = 0;
    for (let ci = 0; ci < this.coff.length; ci++) {
      const off = this.coff[ci];
      if (off < 0 || this.clen[ci] < 2) continue;
      this.addWatch(this.pool[off] ^ 1, ci);
      this.addWatch(this.pool[off + 1] ^ 1, ci);
    }
  }
  propagateClauses() {
    const assigns = this.assigns, coff = this.coff, clen = this.clen;
    let confl = -1;
    while (this.qhead < this.trailLen) {
      const p = this.trail[this.qhead++];
      this.propagations++;
      const pool = this.pool;
      const falseLit = p ^ 1;
      let prev = -1;
      let cur = this.watchHead[p];
      while (cur !== -1) {
        const ci = this.watchCi[cur];
        const nxt = this.watchNext[cur];
        const off = coff[ci];
        if (off < 0) {
          if (prev === -1) this.watchHead[p] = nxt; else this.watchNext[prev] = nxt;
          cur = nxt; continue;
        }
        const len = clen[ci];
        if (pool[off] === falseLit) { pool[off] = pool[off + 1]; pool[off + 1] = falseLit; }
        const first = pool[off];
        const fv = assigns[first >> 1];
        if (fv !== 0 && (fv === 1) === ((first & 1) === 0)) { prev = cur; cur = nxt; continue; }
        let found = false;
        for (let k = 2; k < len; k++) {
          const lk = pool[off + k];
          const av = assigns[lk >> 1];
          if (av === 0 || (av === 1) === ((lk & 1) === 0)) {
            pool[off + k] = pool[off + 1]; pool[off + 1] = lk;
            if (prev === -1) this.watchHead[p] = nxt; else this.watchNext[prev] = nxt;
            this.addWatch(lk ^ 1, ci);
            found = true; break;
          }
        }
        if (found) { cur = nxt; continue; }
        prev = cur; cur = nxt;
        if (fv !== 0) { confl = ci; break; }
        if (!this.enqueue(first, ci)) { confl = ci; break; }
      }
      if (confl !== -1) break;
    }
    return confl;
  }

  propagate(probeCap = -1) {
    const startOps = this.cntP.ops;
    for (;;) {
      const confl = this.propagateClauses();
      if (confl !== -1) return confl;
      if (!this.dirtyQueue.length) return -1;
      let anyNew = false;
      while (this.dirtyQueue.length) {
        if (probeCap >= 0 && this.cntP.ops - startOps > probeCap) return -2;
        const li = this.dirtyQueue.pop();
        this.dirty[li] = 0;
        const line = this.lines[li];
        const vals = this.fillVals(line);
        const ok = line.runInc(vals, this.cntP);
        if (!ok) return this.explain(li, -1, 0);
        for (let i = 0; i < line.L; i++) {
          if (vals[i] !== 0) continue;
          const cf = line.canF[i], ce = line.canE[i];
          if (cf && ce) continue;
          const v = line.vars[i];
          const lit = cf ? 2 * v : 2 * v + 1;
          if (!this.enqueue(lit, -2 - li)) return this.explain(li, -1, 0);
          anyNew = true;
        }
      }
      if (!anyNew && this.qhead >= this.trailLen) return -1;
    }
  }
  cancelUntil(level) {
    if (this.trailLim.length <= level) return;
    const target = this.trailLim[level];
    for (let i = this.trailLen - 1; i >= target; i--) {
      const v = this.trail[i] >> 1;
      this.phase[v] = this.assigns[v];
      this.assigns[v] = 0;
      this.reason[v] = -1;
      this.heapInsertVar(v);
    }
    this.trailLen = target;
    this.trailLim.length = level;
    if (this.qhead > target) this.qhead = target;
    // lines may need reprocessing only on new assignments; dirty flags persist correctly
  }
  analyze(confl) {
    const learnt = [0];
    let idx = this.trailLen - 1;
    let pathC = 0;
    let p = -1;
    let ci = confl;
    const curLevel = this.trailLim.length;
    let backLevel = 0;
    do {
      const pool = this.pool, coff = this.coff, clen = this.clen;
      const off = coff[ci], len = clen[ci];
      if (this.learnt[ci]) this.clauseAct[ci] += 1;
      const start = p === -1 ? 0 : 1;
      for (let j = start; j < len; j++) {
        const q = pool[off + j], v = q >> 1;
        if (!this.seen[v] && this.level[v] > 0) {
          this.bumpVar(v);
          this.seen[v] = 1;
          if (this.level[v] >= curLevel) pathC++;
          else { learnt.push(q); if (this.level[v] > backLevel) backLevel = this.level[v]; }
        }
      }
      while (idx >= 0 && !this.seen[this.trail[idx] >> 1]) idx--;
      p = this.trail[idx--];
      this.seen[p >> 1] = 0;
      pathC--;
      ci = this.materialize(p >> 1);
    } while (pathC > 0);
    learnt[0] = p ^ 1;
    for (let j = 1; j < learnt.length; j++) this.seen[learnt[j] >> 1] = 0;
    const levels = new Set();
    for (const q of learnt) levels.add(this.level[q >> 1]);
    const lbd = levels.size;
    const minimized = this.noMin ? learnt : this.minimize(learnt);
    return { learnt: minimized, backLevel, lbd };
  }
  litRedundant(lit) {
    const stack = this._lrStack ??= [];
    stack.length = 0; stack.push(lit);
    const seen2 = this._lrSeen ??= [];
    seen2.length = 0;
    let budget = this._opts.minBudget ?? 60;
    while (stack.length) {
      const l = stack.pop();
      const ci = this.materialize(l >> 1);
      if (ci < 0) { for (const s of seen2) this.seen[s] = 0; return false; }
      const pool = this.pool, coff = this.coff, clen = this.clen;
      const off = coff[ci], len = clen[ci];
      for (let j = 1; j < len; j++) {
        const q = pool[off + j], v = q >> 1;
        if (!this.seen[v] && this.level[v] > 0) {
          if (this.reason[v] !== -1 && budget > 0) { this.seen[v] = 1; seen2.push(v); stack.push(q); }
          else { for (const s of seen2) this.seen[s] = 0; return false; }
        }
      }
      budget--;
    }
    for (const s of seen2) this.seen[s] = 0;
    return true;
  }
  minimize(learnt) {
    if (learnt.length <= 2) return learnt;
    for (const q of learnt) this.seen[q >> 1] = 1;
    const out = [learnt[0]];
    for (let j = 1; j < learnt.length; j++) {
      const q = learnt[j];
      this.seen[q >> 1] = 0;
      if (!this.litRedundant(q)) { out.push(q); this.seen[q >> 1] = 1; }
    }
    for (const q of out) this.seen[q >> 1] = 0;
    return out;
  }
  reduceDB() {
    const idxs = [];
    for (let i = 0; i < this.coff.length; i++)
      if (this.learnt[i] && this.coff[i] >= 0) idxs.push(i);
    idxs.sort((a, b) => {
      if (this.clauseLBD[a] !== this.clauseLBD[b]) return this.clauseLBD[a] - this.clauseLBD[b];
      if (this.clen[a] !== this.clen[b]) return this.clen[a] - this.clen[b];
      return this.clauseAct[b] - this.clauseAct[a];
    });
    const keep = Math.floor(idxs.length / 2);
    for (let i = keep; i < idxs.length; i++) {
      const ci = idxs[i];
      if (this.clen[ci] <= 2) continue;
      if (this.clauseLBD[ci] <= 6) continue;
      if (this.reason[this.pool[this.coff[ci]] >> 1] === ci) continue;
      this.coff[ci] = -1;
    }
    for (let i = 0; i < this.clauseAct.length; i++) this.clauseAct[i] *= 0.5;
    // GC explanation clauses not currently reasons
    const keepSet = new Set();
    for (let i = 0; i < this.trailLen; i++) { const r = this.reason[this.trail[i] >> 1]; if (r >= 0) keepSet.add(r); }
    for (let i = 0; i < this.coff.length; i++)
      if (this.isExpl[i] && this.coff[i] >= 0 && !keepSet.has(i)) this.coff[i] = -1;
    this.compactPool();
    if (this.watchLen > 1000000) this.rebuildWatches();
  }
  compactPool() {
    if (this.poolLen < 1000000) return;
    let live = 0;
    for (let i = 0; i < this.coff.length; i++) if (this.coff[i] >= 0) live += this.clen[i];
    if (live > this.poolLen * 0.6) return;
    const np = new Int32Array(Math.max(1 << 20, live * 2));
    let nl = 0;
    for (let i = 0; i < this.coff.length; i++) {
      if (this.coff[i] < 0) continue;
      const off = this.coff[i], len = this.clen[i];
      this.coff[i] = nl;
      for (let k = 0; k < len; k++) np[nl++] = this.pool[off + k];
    }
    this.pool = np;
    this.poolLen = nl;
  }
  lookaheadDecide(conflictBudget, opsBudget) {
    // collect top-K candidates
    const cands = [];
    while (cands.length < this.lookK) {
      const v = this.pickVar();
      if (v === 0) break;
      cands.push(v);
    }
    if (!cands.length) return 'sat';
    const curLevel = this.trailLim.length;
    let bestV = cands[0], bestScore = -1;
    for (const v of cands) {
      let scoreProd = 1;
      for (const val of [1, -1]) {
        const mark = this.trailLen;
        this.trailLim.push(this.trailLen);
        this.enqueue(val === 1 ? 2 * v : 2 * v + 1, -1);
        const confl = this.propagate(this.probeCap ?? -1);
        if (confl !== -1 && confl !== -2) {
          this.conflicts++;
          const { learnt, backLevel, lbd } = this.analyze(confl);
          this.cancelUntil(backLevel);
          if (learnt.length === 1) { if (!this.enqueue(learnt[0], -1)) { console.error('UNSAT look unit', learnt[0], 'assigns', this.assigns[learnt[0]>>1]); return 'unsat'; } }
          else { const ci = this.addClause(learnt, true); this.clauseLBD[ci] = lbd; this.enqueue(learnt[0], ci); }
          this.varInc *= 1 / this.varDecay;
          this.lbdSum += lbd;
          this.lbdQueue.push(lbd);
          if (this.lbdQueue.length > 50) this.lbdQueue.shift();
          for (const u of cands) if (this.assigns[u] === 0) this.heapInsertVar(u);
          return 'conflict';
        }
        const forced = this.trailLen - mark - 1;
        scoreProd *= (forced + 1);
        this.cancelUntil(curLevel);
      }
      if (scoreProd > bestScore) { bestScore = scoreProd; bestV = v; }
    }
    for (const u of cands) if (u !== bestV && this.assigns[u] === 0) this.heapInsertVar(u);
    this.decisions++;
    this.trailLim.push(this.trailLen);
    this.enqueue(this.phase[bestV] === 1 ? 2 * bestV : 2 * bestV + 1, -1);
    return 'decided';
  }

  exportClauses(maxLbd, cap) {
    const out = [];
    for (let ci = 0; ci < this.coff.length && out.length < cap; ci++) {
      if (!this.learnt[ci] || this.coff[ci] < 0 || this.clauseLBD[ci] > maxLbd) continue;
      const off = this.coff[ci], len = this.clen[ci];
      const lits = [];
      for (let k = 0; k < len; k++) lits.push(this.pool[off + k]);
      out.push(lits);
    }
    return out;
  }
  importClauses(clauses) {
    this._imported = this._imported ?? 0;
    this._impKeys = this._impKeys ?? new Set();
    let n = 0;
    for (const lits of clauses) {
      if (this._imported >= 20000) break;
      if (lits.length < 2) continue;
      const k = lits.slice().sort((a, b) => a - b).join(',');
      if (this._impKeys.has(k)) continue;
      this._impKeys.add(k);
      this.addClause(lits, true, false, true); n++; this._imported++;
    }
    return n;
  }
  solve(conflictBudget, opsBudget) {
    let conflictsAtRestart = this._car ?? 0;
    let lubyIdx = this._luby ?? 1;
    const luby = (i) => { let k = 1; while ((1 << k) - 1 < i) k++; if (i === (1 << k) - 1) return 1 << (k - 1); return luby(i - (1 << (k - 1)) + 1); };
    let nextReduce = this._nextReduce ?? (this._opts.reduceInt ?? 2000);
    for (;;) {
      if (this.trailLen > this.maxTrail) this.maxTrail = this.trailLen;
      const confl = this._pendingConfl !== undefined && this._pendingConfl !== -2 ? this._pendingConfl : this.propagate();
      this._pendingConfl = -2;
      if (confl !== -1) {
        this.conflicts++;
        if (this.trailLim.length === 0) { console.error('UNSAT main level0 confl', confl, 'trail', this.trailLen); return false; }
        if (this.conflicts > conflictBudget || this.cntP.ops + this.cntE.ops > opsBudget) { this._car = conflictsAtRestart; this._luby = lubyIdx; this._nextReduce = nextReduce; this._pendingConfl = confl; return null; }
        const { learnt, backLevel, lbd } = this.analyze(confl);
        this.cancelUntil(backLevel);
        let ci = -1;
        if (learnt.length === 1) { if (!this.enqueue(learnt[0], -1)) { console.error('UNSAT main unit'); return false; } }
        else { ci = this.addClause(learnt, true); this.clauseLBD[ci] = lbd; this.enqueue(learnt[0], ci); }
        this.varInc *= 1 / this.varDecay;
        this.lbdSum += lbd; if (lbd <= 3) this.glue = (this.glue ?? 0) + 1;
          
        this.lbdQueue.push(lbd);
        if (this.lbdQueue.length > 50) this.lbdQueue.shift();
        const sinceRestart = this.conflicts - conflictsAtRestart;
        let doRestart = false;
        if (sinceRestart >= 100 && this.lbdQueue.length >= 50) {
          let s = 0; for (const x of this.lbdQueue) s += x;
          if (s / 50 > (this.lbdSum / this.conflicts) * (this._opts.lbdFactor ?? 1.2)) doRestart = true;
        }
        if (sinceRestart >= (this._opts.lubyBase ?? 400) * luby(lubyIdx)) doRestart = true;
        if (doRestart) {
          if (this.maxTrail > (this.bestTrail ?? 0)) {
            this.bestTrail = this.maxTrail;
            if (!this.targetPhase) this.targetPhase = new Int8Array(this.nVars + 1);
            for (let i = 0; i < this.trailLen; i++) { const tv = this.trail[i] >> 1; this.targetPhase[tv] = this.assigns[tv]; }
          }
          this.cancelUntil(0); conflictsAtRestart = this.conflicts; lubyIdx++;
          if (this.targetPhase && lubyIdx % 2 === 0) for (let v = 1; v <= this.nVars; v++) if (this.targetPhase[v] !== 0) this.phase[v] = this.targetPhase[v];
        }
        if (this.conflicts >= nextReduce) { this.reduceDB(); nextReduce = this.conflicts + (this._opts.reduceInt ?? 2000); }
      } else {
        if (this.cntP.ops + this.cntE.ops > opsBudget) { this._car = conflictsAtRestart; this._luby = lubyIdx; this._nextReduce = nextReduce; this._pendingConfl = -2; return null; }
        if (this.lookK) {
          const r = this.lookaheadDecide(conflictBudget, opsBudget);
          if (r === 'sat') return true;
          if (r === 'unsat') return false;
          if (r === 'budget') { this._car = conflictsAtRestart; this._luby = lubyIdx; this._nextReduce = nextReduce; this._pendingConfl = -2; this.cancelUntil(0); return null; }
          continue;
        }
        const v = this.pickVar();
        if (v === 0) return true;
        this.decisions++;
        this.trailLim.push(this.trailLen);
        this.enqueue(this.phase[v] === 1 ? 2 * v : 2 * v + 1, -1);
      }
    }
  }
}
// ---------- portfolio driver (persistent engines, resumable) ----------
// Submit ke-5: hard deterministic ops cap (server wall 60s; ke-2 timed out at 4.39B ops).
// Phase A harvests cheap solves + probes. Phase B: 50M-op slices to a sticky leader
// puzzle (80%) + runner-up (20%). Signals: lbdAvg (cumulative), hard=maxTrail/cells,
// slopeW = trail growth over trailing >=300M ops. E2 (K6) engages on stalled puzzles
// (tier>40) with one-way clause import to E1. Red cut + early exit save CPU.
// Counted ops only (no wall clock) -> byte-identical runs.
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const DBG = !!process.env.NONO_DEBUG;
const log = (...a) => { if (DBG) console.error(...a); };
const ids = readdirSync(I).sort();
const puzzles = ids.map((id) => ({ id, p: readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8')), grid: null, done: false, spent: 0, engines: {}, score: 0 }));
for (const z of puzzles) z.grid = beliefGrid(z.p);
const CAP = 2.6e9;
let spent = 0;
function writeOut(z) {
  mkdirSync(join(O, z.id), { recursive: true });
  const rows = [];
  for (let y = 0; y < z.p.H; y++) {
    let s = '';
    for (let x = 0; x < z.p.W; x++) s += z.grid[y * z.p.W + x] === 1 ? '#' : '.';
    rows.push(s);
  }
  writeFileSync(join(O, z.id, 'solution.txt'), rows.join('\n') + '\n');
}
for (const z of puzzles) writeOut(z);
function makeLcg(z, seed, lookK, jitter, opts = {}) {
  const solver = new LcgSolver(z.p, seed, !!jitter, opts);
  solver.explMode = 'win';
  solver.noMin = false;
  solver.lookK = lookK;
  solver.winPolish = 1;
  solver.probeCap = -1;
  return { solver, target: 0, spent: 0, slopeW: 0.05, growth: 1e9, lbdAvg: 6.5, hard: 0, red: false, score: 0, markOps: -1, markTrail: 0 };
}
function updEng(z, e) {
  const s = e.solver;
  const ops = s.cntP.ops + s.cntE.ops;
  if (e.markOps < 0) { e.markOps = ops; e.markTrail = s.maxTrail; }
  else if (ops - e.markOps >= 250e6) {
    e.growth = s.maxTrail - e.markTrail;
    e.slopeW = Math.max(0, e.growth) / (ops - e.markOps) * 1e8 / (z.p.W * z.p.H);
    e.markOps = ops; e.markTrail = s.maxTrail;
  }
  e.lbdAvg = s.conflicts >= 50 ? s.lbdSum / s.conflicts : 6.5;
  e.hard = s.maxTrail / (z.p.W * z.p.H);
  e.score = (9 - e.lbdAvg) * 3 + e.hard * 10 + Math.min(e.slopeW, 0.4) * 10;
  e.red = e.spent >= 600e6 && e.growth < 0.01 * (z.p.W * z.p.H) && e.lbdAvg > 7.0;
}
function updZ(z) { z.score = Math.max(...Object.values(z.engines).map((e) => e.score), -1e9); }
function runEng(z, eng, inc) {
  if (z.done || spent >= CAP) return;
  const eff = Math.min(inc, CAP - spent);
  if (eff <= 0) return;
  eng.target += eff;
  const s = eng.solver;
  const before = s.cntP.ops + s.cntE.ops;
  const r = s.solve(500000, eng.target);
  const dc = s.cntP.ops + s.cntE.ops - before;
  spent += dc; z.spent += dc; eng.spent += dc;
  if (r === true) {
    const g = new Int8Array(z.p.W * z.p.H);
    for (let i = 0; i < z.p.W * z.p.H; i++) g[i] = s.assigns[i + 1] === 1 ? 1 : 2;
    if (verifyGrid(z.p, g)) { z.grid = g; z.done = true; z.engines = {}; writeOut(z); log('SOLVED', z.id, 'zSpent', Math.round(z.spent / 1e6) + 'M', 'total', Math.round(spent / 1e6) + 'M'); return; }
  }
  updEng(z, eng); updZ(z);
}
function exchange(z) {
  const a = z.engines.lcg1;
  if (!a || z.done) return;
  if (z.engines.lcg2) a.solver.importClauses(z.engines.lcg2.solver.exportClauses(6, 2500));
}
const tier = (z) => Math.max(z.p.W, z.p.H);
// Phase A
const order = puzzles.slice().sort((a, b) => tier(a) - tier(b) || (a.id < b.id ? -1 : 1));
for (const z of order) {
  z.engines.lcg1 = makeLcg(z, 1, 4, false);
  const t = tier(z);
  runEng(z, z.engines.lcg1, t <= 30 ? 25e6 : t <= 50 ? 160e6 : 100e6);
  const e = z.engines.lcg1;
  if (e) log('A', z.id, 'tier', t, 'done', z.done, 'spent', Math.round(z.spent / 1e6) + 'M', 'lbdAvg', e.lbdAvg.toFixed(2), 'hard', e.hard.toFixed(2), 'score', e.score.toFixed(2));
}
// Phase B
const SLICE = 50e6, E1CAP = 1.3e9, E2CAP = 1.35e9;
let leader = null, sliceNo = 0, overflow = false;
const eLive = (e, cap) => e && !e.red && (overflow || e.spent < cap);
while (spent < CAP) {
  const alive = puzzles.filter((z) => !z.done);
  if (!alive.length) break;
  for (const z of alive) {
    const e1 = z.engines.lcg1;
    if (tier(z) > 40 && !z.engines.lcg2 && e1 && !e1.red && ((e1.spent >= 400e6 && e1.growth < 0.006 * (z.p.W * z.p.H) && e1.lbdAvg > 5.2) || e1.spent >= E1CAP)) {
      z.engines.lcg2 = makeLcg(z, 1, 6, false);
      log('E2-ENGAGE', z.id, 'slice', sliceNo, 'e1Spent', Math.round(e1.spent / 1e6) + 'M', 'lbdAvg', e1.lbdAvg.toFixed(2), 'growth', e1.growth, 'slopeW', e1.slopeW.toFixed(4), 'hard', e1.hard.toFixed(2));
    }
  }
  const live = alive.filter((z) => eLive(z.engines.lcg1, E1CAP) || eLive(z.engines.lcg2, E2CAP));
  if (!live.length) {
    if (!overflow && alive.some((z) => (z.engines.lcg1 && !z.engines.lcg1.red) || (z.engines.lcg2 && !z.engines.lcg2.red))) { overflow = true; log('OVERFLOW lift caps at', Math.round(spent / 1e6) + 'M'); continue; }
    log('EARLY-EXIT all red at', Math.round(spent / 1e6) + 'M'); break;
  }
  const ranked = live.slice().sort((a, b) => (b.score + (b === leader ? 4 : 0)) - (a.score + (a === leader ? 4 : 0)) || (a.id < b.id ? -1 : 1));
  leader = ranked[0];
  const runner = ranked[1] ?? null;
  let z = leader;
  if (runner && sliceNo % 5 === 4 && spent < 1.0e9) z = runner;
  let eng;
  if (z.engines.lcg2 && eLive(z.engines.lcg2, E2CAP) && (!eLive(z.engines.lcg1, E1CAP) || sliceNo % 6 !== 5)) eng = z.engines.lcg2;
  else if (eLive(z.engines.lcg1, E1CAP)) eng = z.engines.lcg1;
  else eng = z.engines.lcg2;
  runEng(z, eng, SLICE);
  if (eng === z.engines.lcg2) exchange(z);
  sliceNo++;
  if (sliceNo % 6 === 0) log('B slice', sliceNo, 'total', Math.round(spent / 1e6) + 'M', 'leader', leader.id, 'pick', z.id, 'eng', eng === z.engines.lcg2 ? 'E2' : 'E1', 'zSpent', Math.round(z.spent / 1e6) + 'M', 'score', z.score.toFixed(2), 'runner', runner?.id);
}
log('END spent', Math.round(spent / 1e6) + 'M', 'slices', sliceNo, 'solved', puzzles.filter((z) => z.done).map((z) => z.id).join(','));
// ke-5 evidence (local VM, CPU user+sys): practice 38.8s, set0 39.9s, set1 42.0s,
// set2 41.0s, set3 40.6s, set4 41.7s at the 2.6B ops cap; vm-3-108 equivalent
// ~24s via the measured 1.65x local/vm-3 CPU ratio. Packed form (terser+brotli,
// 11796 B) verified byte-identical output vs this source on practice.
