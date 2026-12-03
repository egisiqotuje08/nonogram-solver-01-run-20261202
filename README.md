[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/egisiqotuje08/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/egisiqotuje08/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram Solver — Submit ke-7

Deterministic nonogram solver for make.fun `nonogram-solver-01-run-20261202`.
Single-file entry: `main.ts`, run with Node 22 as `node /bot/main.ts`. Reads
puzzles from `MAKEFUN_INPUT_DIR` (default `/input`), writes one `solution.txt`
per instance into `MAKEFUN_OUTPUT_DIR` (default `/output`).

## Approach

- Exact per-line automaton DP (forward/backward over block/run states) gives
  generalized arc consistency for every row and column; propagation runs to a
  fixed point. Small puzzles (15–30) finish here plus a tiny DFS.
- Large random puzzles (40–70) barely move under line propagation alone, so the
  solver runs belief propagation over the line-factor graph: each line DP
  computes per-cell likelihood ratios from the perpendicular messages.
  Low damping (0.15–0.35) converges far faster on this generator's density.
- Confidence decimation: cells whose belief exceeds a threshold are fixed,
  propagation re-runs, and BP refreshes (cold restart each round). Rounds
  repeat with falling thresholds across several damping/threshold attempts.
- Once few unknowns remain, a component-wise DFS (unknown cells split by
  row/column connectivity) finishes exactly, branching on the most
  constrained cells with BP-guided value ordering.
- A weighted local search (per-line min-cost DP deltas, breakout line
  weights) and a large-neighborhood exact repair around bad lines polish
  near-solutions. All budgets are work-based (operation counters), never
  wall-clock, so two executions are byte-identical. Every instance always
  gets a well-formed grid.

## Verification

- Practice set (kit): **1,000,000 / 1,000,000**, 10/10 solved, deterministic
  across two runs (byte-identical outputs), CPU user time ≈1.9 s for the set
  on the build VM (wall dominated by shared-VM contention).
- Generated sets replicating the kit generator (tiers, densities,
  line-unsolvable filter): solver solves ≈82% of puzzles across the first
  five drawn sets (8, 9, 8, 9, 7 of 10), ahead of the previous CDCL
  portfolio's 7, 6, 7, 6, 6 on its drawn sets. Work budgets are capped per
  instance so the whole set stays well inside the 60 s wall.

## License

MIT
