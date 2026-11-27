// solve.js — a fast drop-in for makefun-diff 1.0.0.
//
// Built from the competition's own prose rule, nothing else: split each text
// into lines after every "\n" (a "\r" stays part of its line; a final line
// with no "\n" is a line too; two lines are equal only when they are the
// same code units, newline or its absence included), keep the common prefix
// and then the common suffix of what is left, then run Myers's greedy
// search between them — furthest-x on each diagonal, the deletion's path
// when deletion and insertion reach the same point, no edge diagonal
// pruned, every run of equal lines followed to its end — and render the
// makefun-diff/1 patch: 3 lines of context, hunks merged across gaps of
// at most 6 kept lines, deletions before insertions inside a run, and a
// "%" marker after a line that is written without its newline.
//
// Speed comes from interned lines (the search compares small integers, not
// strings), typed arrays, and a common-prefix/suffix trim; the search
// itself is the exact forward greedy the rule states, so its script — and
// therefore every byte of the patch — matches the reference.

export function run(input) {
  const oldLines = splitLines(input.old);
  const newLines = splitLines(input.new);
  const n = oldLines.length;
  const m = newLines.length;

  // Intern every distinct line to a small integer id.
  const ids = new Map();
  let nextId = 1;
  const a = new Int32Array(n);
  const b = new Int32Array(m);
  for (let i = 0; i < n; i++) {
    let id = ids.get(oldLines[i]);
    if (id === undefined) { id = nextId++; ids.set(oldLines[i], id); }
    a[i] = id;
  }
  for (let j = 0; j < m; j++) {
    let id = ids.get(newLines[j]);
    if (id === undefined) { id = nextId++; ids.set(newLines[j], id); }
    b[j] = id;
  }

  // Common prefix, then common suffix of what is left.
  let p = 0;
  while (p < n && p < m && a[p] === b[p]) p++;
  let s = 0;
  while (s < n - p && s < m - p && a[n - 1 - s] === b[m - 1 - s]) s++;
  const an = a.subarray(p, n - s);
  const bn = b.subarray(p, m - s);
  const nn = an.length;
  const mm = bn.length;

  // Middle edit ops: 0 keep, 1 delete, 2 insert.
  let midOps;
  if (nn === 0) {
    midOps = new Uint8Array(mm).fill(2);
  } else if (mm === 0) {
    midOps = new Uint8Array(nn).fill(1);
  } else if (disjoint(an, bn)) {
    // No line in common, so no snake is possible anywhere: every path is
    // the same single run, deletions first once rendered.
    midOps = new Uint8Array(nn + mm);
    midOps.fill(1, 0, nn);
    midOps.fill(2, nn);
  } else {
    midOps = myersOps(an, bn);
  }

  return render(oldLines, newLines, p, s, midOps);
}

// Split after every "\n"; a final line with no "\n" is a line too.
// An empty text has no lines.
function splitLines(text) {
  const out = [];
  let i = 0;
  for (;;) {
    const j = text.indexOf('\n', i);
    if (j < 0) {
      if (i < text.length) out.push(text.slice(i));
      return out;
    }
    out.push(text.slice(i, j + 1));
    i = j + 1;
  }
}

// True when the two id arrays share no value at all.
function disjoint(a, b) {
  const set = new Set(a);
  for (let j = 0; j < b.length; j++) {
    if (set.has(b[j])) return false;
  }
  return true;
}

// Myers's greedy search (forward, deletion preferred on ties), returning
// the middle edit ops. One pass: each d's V row is kept as it is finished,
// so the backtrack can retrace the exact greedy path.
function myersOps(a, b) {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const v = new Int32Array(2 * max + 1);
  const off = max;
  const trace = [];
  let D = -1;
  outer: for (let d = 0; d <= max; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && v[off + k - 1] + 1 < v[off + k + 1])) x = v[off + k + 1];
      else x = v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) { D = d; break outer; }
    }
    // Row d is only needed by the backtrack for d < D.
    trace.push(v.subarray(off - d, off + d + 1).slice());
  }

  // Backtrack from (n, m), filling the ops from the end backwards.
  const ops = new Uint8Array(n + m);
  let w = ops.length;
  let x = n;
  let y = m;
  for (let d = D; d > 0; d--) {
    const k = x - y;
    const row = trace[d - 1];
    const base = d - 1;
    let prevK;
    if (k === -d) prevK = k + 1;
    else if (k === d) prevK = k - 1;
    // The same tie-break as the forward search: the insertion wins only
    // when it reaches strictly further than the deletion does.
    else prevK = (row[(k - 1) + base] + 1 < row[(k + 1) + base]) ? k + 1 : k - 1;
    const prevX = row[prevK + base];
    const prevY = prevX - prevK;
    const isDel = prevK === k - 1;
    const x0 = prevX + (isDel ? 1 : 0);
    // The snake from (x0, y0) to (x, y): kept lines.
    for (let i = x - 1; i >= x0; i--) ops[--w] = 0;
    ops[--w] = isDel ? 1 : 2;
    x = prevX;
    y = prevY;
  }
  // The opening snake from (0, 0).
  for (let i = x - 1; i >= 0; i--) ops[--w] = 0;
  return ops.subarray(w);
}

// Render the makefun-diff/1 patch for the full op sequence:
// p keeps, then midOps, then s keeps.
function render(oldLines, newLines, p, s, midOps) {
  const n = oldLines.length;
  const m = newLines.length;
  const ops = new Uint8Array(p + midOps.length + s);
  ops.set(midOps, p);

  // Scan once: totals, and the change runs with their old/new positions.
  let totalDel = 0;
  let totalIns = 0;
  const runs = [];
  let oldPos = 0;
  let newPos = 0;
  let i = 0;
  const total = ops.length;
  while (i < total) {
    // Keeps up to the next run.
    while (i < total && ops[i] === 0) { i++; oldPos++; newPos++; }
    if (i >= total) break;
    const start = i;
    const runOld = oldPos;
    const runNew = newPos;
    while (i < total && ops[i] !== 0) {
      if (ops[i] === 1) { totalDel++; oldPos++; }
      else { totalIns++; newPos++; }
      i++;
    }
    runs.push({ start, end: i, oldStart: runOld, newStart: runNew, oldEnd: oldPos, newEnd: newPos });
  }

  // Merge runs at most 6 kept lines apart into hunks.
  const hunks = [];
  for (const run of runs) {
    const last = hunks[hunks.length - 1];
    if (last && run.start - last.end <= 6) {
      last.runs.push(run);
      last.end = run.end;
    } else {
      hunks.push({ start: run.start, end: run.end, runs: [run] });
    }
  }

  const out = [];
  out.push(`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${totalDel} inserted=${totalIns}\n`);
  if (hunks.length === 0) return out.join('');

  // Walk the ops a second time, emitting hunks with 3 lines of context.
  let opIndex = 0;
  let oPos = 0;
  let nPos = 0;
  for (let h = 0; h < hunks.length; h++) {
    const hunk = hunks[h];
    const before = Math.min(3, hunk.start - (h > 0 ? hunks[h - 1].end : 0));
    const after = Math.min(3, (h + 1 < hunks.length ? hunks[h + 1].start : total) - hunk.end);
    const hunkOpStart = hunk.start - before;
    const hunkOpEnd = hunk.end + after;
    // Advance cursors to the hunk's first op.
    while (opIndex < hunkOpStart) {
      if (ops[opIndex] === 0) { oPos++; nPos++; }
      else if (ops[opIndex] === 1) oPos++;
      else nPos++;
      opIndex++;
    }
    const hunkOldStart = oPos;
    const hunkNewStart = nPos;
    // Old/new lines covered by the hunk.
    let hunkOldEnd = oPos;
    let hunkNewEnd = nPos;
    for (let j = hunkOpStart; j < hunkOpEnd; j++) {
      if (ops[j] === 0) { hunkOldEnd++; hunkNewEnd++; }
      else if (ops[j] === 1) hunkOldEnd++;
      else hunkNewEnd++;
    }
    out.push(`@ ${hunkOldStart + 1} ${hunkOldEnd - hunkOldStart} ${hunkNewStart + 1} ${hunkNewEnd - hunkNewStart}\n`);
    // Emit the hunk's ops: keeps in place, each run's deletions first.
    while (opIndex < hunkOpEnd) {
      const op = ops[opIndex];
      if (op === 0) {
        emitLine(out, '=', oldLines[oPos]);
        oPos++;
        nPos++;
        opIndex++;
      } else {
        // A change run: collect its deletions, then its insertions.
        const runStart = opIndex;
        while (opIndex < hunkOpEnd && ops[opIndex] !== 0) opIndex++;
        for (let j = runStart; j < opIndex; j++) {
          if (ops[j] === 1) emitLine(out, '-', oldLines[oPos++]);
        }
        for (let j = runStart; j < opIndex; j++) {
          if (ops[j] === 2) emitLine(out, '+', newLines[nPos++]);
        }
      }
    }
  }
  return out.join('');
}

// Emit one patch line: prefix + line; a line with no trailing newline is
// written with one, then followed by a "%" line.
function emitLine(out, prefix, line) {
  if (line.endsWith('\n')) {
    out.push(prefix + line);
  } else {
    out.push(prefix + line + '\n');
    out.push('%\n');
  }
}
