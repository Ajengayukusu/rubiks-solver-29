# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A real Rubik's Cube solver for the make.fun bounty
[rubiks-cube-solver-01-run-20261129](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129):
given a scrambled 3x3x3 cube it returns a short move string that solves it,
scored in the half-turn metric.

## How it works

The solver implements Herbert Kociemba's two-phase algorithm from scratch:

- **Phase 1** drives the cube into the subgroup where every corner and edge
  is oriented and the four UD-slice edges sit in the slice, searching over
  the twist (2,187), flip (2,048) and slice (495) coordinates.
- **Phase 2** solves the cube from there using only U/D quarter turns and
  R/L/F/B half turns, searching over corner permutation (40,320), edge
  permutation (40,320) and slice permutation (24).
- Both phases are IDA* searches guided by pruning tables built by
  breadth-first search at start-up. The search is budgeted by node count,
  never by the wall clock, so repeated runs give byte-identical output.

## Running it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` is a single self-contained file (Node 22, no dependencies). It
reads every `cube.txt` under the input directory and writes
`<id>/solution.txt` for each instance.

## Owner

Ajengayukusu — referral `50v8qgc6`
