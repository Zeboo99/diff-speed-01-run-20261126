import { setFlagsFromString } from 'node:v8';
// Turn incremental marking off before solve.js loads, as the house
// baseline does: it keeps the timed run's garbage collection off the
// measured path.
setFlagsFromString('--no-incremental-marking');
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const { run } = await import('./solve.js');

// The harness mounts the cases at /input/cases.json and takes the answers
// from /output/answers.json; the directories may also be given by env.
function findCasesPath() {
  const candidates = [];
  if (process.env.MAKEFUN_INPUT_DIR) candidates.push(join(process.env.MAKEFUN_INPUT_DIR, 'cases.json'));
  candidates.push('/input/cases.json', './input/cases.json', './practice/input/cases.json');
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error('cases.json not found (looked in ' + candidates.join(', ') + ')');
}

const cases = JSON.parse(readFileSync(findCasesPath(), 'utf8'));
const answers = [];
for (const c of cases) answers.push(run(c.input));

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'answers.json'), JSON.stringify(answers));
