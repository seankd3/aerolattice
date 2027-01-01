#!/bin/sh
set -eu
clang --target=wasm32 -O3 -nostdlib -fno-builtin -Wall -Wextra -Werror \
  -Wl,--no-entry,--strip-all,--export=allocate,--export=fields,--export=populations,--export=initialize,--export=advance,--export=forces \
  -o src/volume/lattice.wasm src/volume/lattice.c
