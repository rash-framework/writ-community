#!/bin/sh
# The browser tests against a running Writ (pnpm dev, or OPEN_ACCESS=1 on the server) and rocs; one file after another.
# The report goes to the screen and to e2e/output/report.txt, with a screenshot of each browser in a failed test.
#   e2e/run.sh                     every *.test.mjs
#   e2e/run.sh e2e/roles.test.mjs  one file
set -eu
cd "$(dirname "$0")/.." && mkdir -p e2e/output
[ $# -gt 0 ] || set -- e2e/*.test.mjs
exec node --test --test-concurrency=1 --test-reporter=spec --test-reporter-destination=stdout \
  --test-reporter=spec --test-reporter-destination=e2e/output/report.txt "$@"
