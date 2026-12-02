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

- Practice set (kit, `grade-local --driver docker`, two independent grades):
  800,000 / 1,000,000, passed=1, 10/10 answered (8 of 10 instances solved);
  execution walls 58.4 s / 55.7 s and 57.5 s / 56.1 s of the 60 s budget on a
  shared grading host, and the L1 regrade reproduced byte for byte
  (result_sha256
  c7e9e4be1e9e55f24126b341393e04cade18d7b37f0f92042490a3aa257b85e4).
- `main.ts` is the packed portfolio build (BUDGET=35 work units, binary-search
  explanation shrink, allocation-lean hot loops): 8,610 bytes, sha256
  af193b2e0317e92caa0bf0d5427a53774436b227e9c67e996feca4795eb327ae.
- Generated-set playoff vs the kit `line-guess` baseline: 50 puzzles,
  12 wins / 0 losses / 38 ties, win rate 1.000, Bradley-Terry 0.962.

## License

MIT
