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

- Practice set (kit, `grade-local --driver docker`): 800,000 / 1,000,000,
  passed=1, 10/10 answered (8 of 10 instances solved); execution walls
  51.8 s / 50.5 s of the 60 s budget, and the L1 regrade reproduced byte
  for byte (result_sha256
  8e2f1f0093c7f738797f1f5619219b3ea69df7843976f8ed72897bc62ef5a6f6).
  An earlier 800,000 build timed out on the server at 60.02 s; this build
  cuts measured CPU by 12.7% with byte-identical output (NW-unrolled
  bitset steps, fused change detection, O(1) reason lookup).
- `main.ts` is the packed portfolio build (BUDGET=35 work units, binary-search
  explanation shrink, allocation-lean hot loops): 9,190 bytes, sha256
  5f16d4968a6556097a7cc0242ca4917f6d3578e34831f047ff473b49ba16961e.
- Generated-set playoff vs the kit `line-guess` baseline: 50 puzzles,
  12 wins / 0 losses / 38 ties, win rate 1.000, Bradley-Terry 0.962.

## License

MIT
