[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/egisiqotuje08/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/egisiqotuje08/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram Solver

A deterministic nonogram solver for the make.fun `nonogram-solver-01-run-20261202`
competition. Single file entry point: `main.ts`, run with Node 22 as
`node /bot/main.ts`. Reads puzzles from `MAKEFUN_INPUT_DIR` (default `/input`),
writes one `solution.txt` per instance into `MAKEFUN_OUTPUT_DIR` (default
`/output`).

## Approach

- Per-line automaton propagation: each row/column clue is compiled into a
  small DFA over (block index, run length) states; forward/backward bitset
  dynamic programming yields generalized arc consistency for every line.
- LCG-CDCL search over cell variables only: conflict-driven clause learning
  with lazy explanations extracted from the line propagators (smallest
  infeasible window, polished by delta-debugging), learnt-clause
  minimization, LBD-based restarts, VSIDS with belief-seeded phases, target
  phases, and lookahead decisions that probe the top VSIDS candidates.
- Portfolio driver: a short probe phase ranks instances by search slope,
  then work is concentrated on the most promising instances first. All
  budgets are work-based (operation counts), never wall-clock based, so two
  executions produce byte-identical output.
- Every instance always gets a well-formed grid: a belief-grid fallback is
  written first and replaced whenever a verified solution is found.

## Verification

- Practice set (kit, `grade-local --driver process`): 700,000 / 1,000,000,
  passed=1, 10/10 answered (7 of 10 instances solved); the two executions
  took 17.4 s and 17.6 s of the 60 s wall budget, and the L1 regrade
  reproduced byte for byte (result_sha256
  95f93a00727d1d544802e4edb9b51dcfca91f7e8d3f75cd13b352efdd56decf2).
- `main.ts` is the packed portfolio build: 8,468 bytes, sha256
  cfc990e95fcab7c9cacb4505dc6fd1acffe472a59980ca2dbcf97aca36def73a.
- Generated-set playoff vs the kit `line-guess` baseline: 50 puzzles,
  12 wins / 0 losses / 38 ties, win rate 1.000, Bradley-Terry 0.962.

## License

MIT
