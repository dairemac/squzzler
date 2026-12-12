(() => {
  "use strict";

  const GAME_VERSION = "56";
  // After an update, a cached older page can load newer game code; load the matching page once.
  const pageScript = document.currentScript;
  if (pageScript && new URL(pageScript.src, location.href).searchParams.get("v") !== GAME_VERSION) {
    const fresh = new URL(location.href);
    if (fresh.searchParams.get("updated") === GAME_VERSION) {
      document.body.textContent = "Squaroku has been updated. Please refresh the page.";
    } else {
      fresh.searchParams.set("updated", GAME_VERSION);
      location.replace(fresh);
    }
    return;
  }

  const PUZZLE = window.SQUAROKU_PUZZLE;
  const N = PUZZLE.size;
  const MAX_DOTS = 18; // including the puzzle's starting dots
  // "minimum": some puzzles need more starting dots than this to have one answer.
  const DIFFICULTIES = {
    beginner: { label: "Beginner", clues: 18 },
    easy: { label: "Easy", clues: 14 },
    medium: { label: "Medium", clues: 10 },
    hard: { label: "Hard", clues: 7, minimum: true },
    expert: { label: "Expert", clues: 5, minimum: true },
  };
  // A dot total belongs to the easiest level that starts with no more dots than that.
  function levelForDots(total) {
    return Object.keys(DIFFICULTIES).find((level) => DIFFICULTIES[level].clues <= total) ?? Object.keys(DIFFICULTIES).at(-1);
  }
  const DIFFICULTY_KEY = "squaroku-difficulty-v1";
  const DOUBLE_TAP_MS = 280;
  const DRAG_THRESHOLD = 6;
  const CB_KEY = "squaroku-colorblind";
  const ROTATION_TIP_KEY = "squaroku-hide-rotation-tip";
  const COMPLETED_KEY = "squaroku-completed-puzzles-v1";
  const MAX_PUZZLE_NO = 0x100000000;
  const CURRENT_VERSION = 3;
  const QUERY = new URLSearchParams(location.search);
  const START_PREVIEW = QUERY.get("first-run") === "1";
  const PREVIEW = START_PREVIEW || QUERY.get("first-run") === "preview";
  const BLOCKED_MODE = false;
  const RESULTS_KEY = "squaroku-dot-results-v1";
  const ATTEMPTS_KEY = "squaroku-attempts-v1";
  const MODE = BLOCKED_MODE ? "blocked" : "classic";
  const HASH_NUMBER = location.hash ? location.hash.slice(1) : null;
  const REQUESTED_NUMBER = START_PREVIEW ? "1" : HASH_NUMBER || QUERY.get("p");
  const AUTO_PUZZLE = REQUESTED_NUMBER === null;
  const VERSION = CURRENT_VERSION;

  let localStorage;
  try {
    if (PREVIEW) {
      const previewStore = window.sessionStorage;
      const previewKey = "squaroku-first-run-preview-v1";
      if (START_PREVIEW) previewStore.removeItem(previewKey);
      localStorage = {
        getItem(key) {
          const data = JSON.parse(previewStore.getItem(previewKey) || "{}");
          return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
        },
        setItem(key, value) {
          const data = JSON.parse(previewStore.getItem(previewKey) || "{}");
          data[key] = String(value);
          previewStore.setItem(previewKey, JSON.stringify(data));
        },
      };
    } else {
      localStorage = window.localStorage;
    }
  } catch (error) {
    console.warn("Could not access game storage", error);
    document.body.textContent = "The game could not access browser storage. Please check your browser's storage settings and reload.";
    return;
  }

  // Keep old keys for existing tabs; copy only when the new key does not exist.
  try {
    for (const suffix of ["colorblind", "hide-rotation-tip", "mode-history-v1",
      "completed-puzzles-v1", "stats-v1", "blocked-stats-v1"]) {
      const newKey = `squaroku-${suffix}`;
      const oldValue = localStorage.getItem(`squzzler-${suffix}`);
      if (oldValue !== null && localStorage.getItem(newKey) === null) {
        localStorage.setItem(newKey, oldValue);
      }
    }
  } catch (error) {
    console.warn("Could not migrate saved game data", error);
    document.body.textContent = "Saved game data could not be migrated. Please check your browser's storage settings and reload.";
    return;
  }

  let colorblind = localStorage.getItem(CB_KEY) === "1";
  const pal = (i) => PUZZLE.palettes[colorblind ? "colorblind" : "normal"][i];

  const $ = (s) => document.querySelector(s);
  const requestedDifficulty = QUERY.get("difficulty");
  const savedDifficulty = localStorage.getItem(DIFFICULTY_KEY);
  const DIFFICULTY = START_PREVIEW ? "easy"
    : requestedDifficulty || (Object.hasOwn(DIFFICULTIES, savedDifficulty) ? savedDifficulty : "easy");
  if ((QUERY.has("v") && !["1", "2", "3"].includes(QUERY.get("v")))
      || (requestedDifficulty !== null && !Object.hasOwn(DIFFICULTIES, requestedDifficulty))
      || (!AUTO_PUZZLE && (!/^[1-9]\d*$/.test(REQUESTED_NUMBER)
        || !Number.isSafeInteger(Number(REQUESTED_NUMBER))
        || Number(REQUESTED_NUMBER) > MAX_PUZZLE_NO))) {
    document.body.textContent = "This puzzle link is invalid or uses an unsupported version.";
    return;
  }
  function loadCompleted() {
    let value;
    try {
      value = JSON.parse(localStorage.getItem(COMPLETED_KEY) || "{}");
      if (!value || Array.isArray(value) || typeof value !== "object"
          || Object.values(value).some((entry) => entry !== true && typeof entry !== "string")) {
        throw new Error("Invalid completed puzzle data");
      }
    } catch (error) {
      console.warn("Could not load completed puzzles", error);
      toast("Completed puzzles could not be loaded");
      return null;
    }
    if (Object.values(value).some((entry) => typeof entry === "string")) {
      value = Object.fromEntries(Object.keys(value).map((key) => [key, true]));
      try {
        localStorage.setItem(COMPLETED_KEY, JSON.stringify(value));
      } catch (error) {
        console.warn("Could not update completed puzzle history", error);
        toast("Completed puzzle history could not be updated");
      }
    }
    return value;
  }
  let completed = loadCompleted() || {};
  const puzzleKey = (mode, version, number) => `${mode}:${version}:${DIFFICULTY}:${number}`;
  const legacyPuzzleKey = (mode, version, number) => `${mode}:${version}:${number}`;
  const isCompleted = (mode, version, number) =>
    Object.prototype.hasOwnProperty.call(completed, puzzleKey(mode, version, number));
  const play = $("#play");
  const boardEl = $("#board");
  const trayEl = $("#tray");
  const overlay = $("#overlay");
  const modal = $("#modal");
  const helpBtn = $("#helpBtn");
  const helpIconBtn = $("#helpIconBtn");
  const hintBtn = $("#hintBtn");
  const startOverBtn = $("#startOverBtn");
  const difficultyWrap = $("#difficultyWrap");
  const difficultySelect = $("#difficultySelect");
  const toolsEl = $("#tools");
  const finishedNewGameBtn = $("#finishedNewGameBtn");

  // ---------- geometry helpers ----------
  const normalize = (cells) => {
    const mr = Math.min(...cells.map((p) => p[0]));
    const mc = Math.min(...cells.map((p) => p[1]));
    return cells.map(([r, c]) => [r - mr, c - mc]);
  };
  // dir = 1 clockwise, -1 counter-clockwise (screen coords: row down, col right)
  const rotateCells = (cells, dir) =>
    normalize(cells.map(([r, c]) => (dir === 1 ? [c, -r] : [-c, r])));
  const dims = (cells) => ({
    h: Math.max(...cells.map((p) => p[0])) + 1,
    w: Math.max(...cells.map((p) => p[1])) + 1,
  });
  const cellKey = (cells) => cells.map(([r, c]) => r * N + c).sort((a, b) => a - b).join(",");

  function orientations(cells) {
    const out = [], seen = new Set();
    let c = normalize(cells);
    for (let k = 0; k < 4; k++) {
      const key = cellKey(c);
      if (!seen.has(key)) { seen.add(key); out.push(c); }
      c = rotateCells(c, 1);
    }
    return out;
  }

  function solve(defs, blocked) {
    const shapes = {};
    defs.forEach((p) => {
      shapes[p.shape] = shapes[p.shape] || { n: 0, orients: orientations(p.cells) };
      shapes[p.shape].n++;
    });
    const g = Array(N * N).fill(false), cur = [], out = [];
    blocked.forEach((i) => (g[i] = true));
    (function go() {
      const i = g.indexOf(false);
      if (i < 0) return out.push(cur.slice());
      const r = Math.floor(i / N), c = i % N;
      for (const s in shapes) {
        const sh = shapes[s];
        if (!sh.n) continue;
        for (const o of sh.orients) {
          const a = o.reduce((m, x) => (x[0] < m[0] || (x[0] === m[0] && x[1] < m[1]) ? x : m));
          const cells = o.map(([y, x]) => [r + y - a[0], c + x - a[1]]);
          if (!cells.every(([y, x]) => y >= 0 && y < N && x >= 0 && x < N && !g[y * N + x])) continue;
          cells.forEach(([y, x]) => (g[y * N + x] = true));
          sh.n--;
          cur.push({ shape: s, key: cellKey(cells), cells });
          go();
          cur.pop();
          sh.n++;
          cells.forEach(([y, x]) => (g[y * N + x] = false));
        }
      }
    })();
    return out;
  }

  function mulberry32(a) {
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(items, rand) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  function variedPieces(number, blockedMode) {
    const rand = mulberry32(number * 9973 + 193);
    // Alternate square-free and square-containing sets so adjacent puzzles visibly differ.
    const defs = [...new Map(PUZZLE.pieces.map((piece) => [piece.shape, piece])).values()]
      .filter((def) => number % 2 === 0 || def.shape !== "O");
    const shapes = defs.map((def) => ({ def, count: 0, orients: orientations(def.cells) }));
    const filled = Array(N * N).fill(false), placed = [];
    function fill() {
      const i = filled.indexOf(false);
      if (i < 0) return number % 2 !== 0 || placed.some((entry) => entry.shape.def.shape === "O");
      const r = Math.floor(i / N), c = i % N, choices = [];
      for (const shape of shapes) {
        if (shape.count >= 2) continue;
        for (const orient of shape.orients) {
          const anchor = orient.reduce((a, b) => b[0] < a[0] || (b[0] === a[0] && b[1] < a[1]) ? b : a);
          const cells = orient.map(([y, x]) => [r + y - anchor[0], c + x - anchor[1]]);
          if (cells.every(([y, x]) => y >= 0 && y < N && x >= 0 && x < N && !filled[y * N + x])) {
            choices.push({ shape, cells });
          }
        }
      }
      for (const choice of shuffle(choices, rand)) {
        choice.cells.forEach(([y, x]) => { filled[y * N + x] = true; });
        choice.shape.count++;
        placed.push(choice);
        if (fill()) return true;
        placed.pop();
        choice.shape.count--;
        choice.cells.forEach(([y, x]) => { filled[y * N + x] = false; });
      }
      return false;
    }
    if (!fill()) throw new Error("Could not generate a solvable puzzle");
    shuffle(placed, rand);
    let omitted = [];
    if (blockedMode) {
      if (number % 2 === 0) {
        omitted = placed.filter((entry) => entry.shape.def.shape !== "O").slice(0, 2);
        for (const entry of omitted) placed.splice(placed.indexOf(entry), 1);
      } else {
        omitted = placed.splice(7);
      }
    }
    return { defs: placed.map((entry) => entry.shape.def), blocked: omitted.flatMap((entry) => entry.cells) };
  }

  const permutations = (a) =>
    a.length <= 1 ? [a] : a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p]));

  function makePuzzle(number, mode) {
    const blockedMode = mode === "blocked";
    const { defs, blocked } = variedPieces(number, blockedMode);
    const blockedKeys = new Set(blocked.map(([r, c]) => r * N + c));
    const solutions = solve(defs, blockedKeys);
    const byShape = {};
    defs.forEach((p, i) => (byShape[p.shape] = byShape[p.shape] || []).push(i));
    const owners = [];
    for (const sol of solutions) {
      let partial = [Array(N * N).fill(-1)];
      for (const s in byShape) {
        const entries = sol.filter((e) => e.shape === s);
        partial = partial.flatMap((own) =>
          permutations(byShape[s]).map((perm) => {
            const o = own.slice();
            entries.forEach((e, j) => e.cells.forEach(([r, c]) => (o[r * N + c] = perm[j])));
            return o;
          })
        );
      }
      owners.push(...partial);
    }
    if (!owners.length) throw new Error("Generated puzzle has no solution");
    const rand = mulberry32(number * 9973 + 17);
    const owner = owners[Math.floor(rand() * owners.length)];
    const unique = (clues) => owners.filter((o) => clues.every((i) => o[i] === owner[i])).length === 1;
    const order = shuffle([...Array(N * N).keys()].filter((i) => owner[i] !== -1), rand);
    let clues = order.slice();
    for (const i of order) {
      if (clues.length <= PUZZLE.clues) break;
      const without = clues.filter((x) => x !== i);
      if (unique(without)) clues = without;
    }
    const target = DIFFICULTIES[DIFFICULTY].clues;
    while (clues.length < target) {
      const counts = Array(defs.length).fill(0);
      clues.forEach((i) => counts[owner[i]]++);
      const remaining = order.filter((i) => !clues.includes(i));
      const fewest = Math.min(...remaining.map((i) => counts[owner[i]]));
      clues.push(remaining.find((i) => counts[owner[i]] === fewest));
    }
    return { defs, blocked, blockedKeys, answer: { owner, clues, order } };
  }

  function findUncompleted(mode, start) {
    for (let number = start; number <= MAX_PUZZLE_NO; number++) {
      if (!isCompleted(mode, CURRENT_VERSION, number)) return number;
    }
    throw new Error("No more puzzle numbers are available");
  }

  const PUZZLE_NO = AUTO_PUZZLE ? findUncompleted(MODE, 1) : Number(REQUESTED_NUMBER);
  const { defs: PIECE_DEFS, blocked: BLOCKED_CELLS, blockedKeys: BLOCKED_KEYS, answer: ANSWER } =
    makePuzzle(PUZZLE_NO, MODE);
  const PLAYABLE_CELLS = N * N - BLOCKED_CELLS.length;
  const canonical = new URL(location.href);
  canonical.searchParams.delete("p");
  canonical.searchParams.delete("v");
  canonical.searchParams.delete("mode");
  canonical.searchParams.delete("level-change");
  canonical.searchParams.delete("updated");
  canonical.searchParams.set("difficulty", DIFFICULTY);
  if (PREVIEW) canonical.searchParams.set("first-run", "preview");
  canonical.hash = String(PUZZLE_NO);
  history.replaceState(null, "", canonical);

  // ---------- state ----------
  let occ; // occ[r][c] = piece index, -1 (empty), or -2 (blocked)
  let pieces = [];
  let state = "ready"; // ready | running | won
  let pausedAt = null;
  let rotationTipFocus = null;
  let moves = 0;
  let rotations = 0;
  const touchedPieces = new Set();
  let rotationTipSeen = false;
  let hints = 0;
  let showMeHints = 0;
  let showMeMarkers = [];
  let shownPiece = null;
  let attemptId = null;
  let bestFilled = 0;
  let attemptsWithoutProgress = 0;
  let dotReminderShown = false;
  let wrongPlaceTipShown = false;
  let L = {}; // layout metrics
  let drag = null;
  let tap = { piece: null, t: 0, timer: 0 };

  // ---------- build DOM ----------
  const boardCells = [];
  for (let r = 0; r < N; r++) {
    boardCells.push([]);
    for (let c = 0; c < N; c++) {
      const d = document.createElement("div");
      d.className = "bcell";
      if (BLOCKED_KEYS.has(r * N + c)) d.classList.add("blocked");
      boardEl.appendChild(d);
      boardCells[r].push(d);
    }
  }

  const slotEls = PIECE_DEFS.map(() => {
    const s = document.createElement("div");
    s.className = "slot";
    trayEl.appendChild(s);
    return s;
  });

  pieces = PIECE_DEFS.map((def, i) => {
    const el = document.createElement("div");
    el.className = "piece";
    el.dataset.shape = def.shape;
    const cellEls = def.cells.map(() => {
      const pc = document.createElement("div");
      pc.className = "pc";
      el.appendChild(pc);
      return pc;
    });
    play.appendChild(el);
    const p = { i, def, cells: normalize(def.cells), pos: null, el, cellEls };
    el.addEventListener("pointerdown", (e) => onPointerDown(e, p));
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    return p;
  });

  // ---------- layout ----------
  function layout() {
    const PW = play.clientWidth;
    const PH = play.clientHeight;
    const gap = 6;
    const trayGap = 12;
    const pieceCount = pieces.length;
    let chosen = null;
    for (let cell = 76; cell >= 22; cell--) {
      const tcell = Math.floor(cell * 0.48);
      const slot = 4 * tcell + 8;
      const boardOuter = N * cell + 12;
      let cols = Math.min(5, Math.floor((PW + gap) / (slot + gap)));
      if (cols < 3 || boardOuter > PW) continue;
      const rows = Math.ceil(pieceCount / cols);
      cols = Math.ceil(pieceCount / rows);
      const total = boardOuter + trayGap + rows * slot + (rows - 1) * gap;
      chosen = { cell, tcell, slot, boardOuter, cols, rows, gap, total };
      if (total <= PH) break;
    }
    const { cell, tcell, slot, boardOuter, cols, rows, total } = chosen;
    const top = Math.max(0, Math.floor((PH - total) / 3));
    const boardLeft = Math.round((PW - boardOuter) / 2);
    document.documentElement.style.setProperty("--cell", cell + "px");
    boardEl.style.left = boardLeft + "px";
    boardEl.style.top = top + "px";

    const trayW = cols * slot + (cols - 1) * gap;
    const trayLeft = Math.round((PW - trayW) / 2);
    const trayTop = top + boardOuter + trayGap;
    trayEl.style.left = trayLeft + "px";
    trayEl.style.top = trayTop + "px";
    trayEl.style.width = trayW + "px";
    trayEl.style.height = rows * slot + (rows - 1) * gap + "px";

    const slots = slotEls.map((s, i) => {
      const row = Math.floor(i / cols);
      const inRow = Math.min(cols, pieceCount - row * cols);
      const rowOffset = ((cols - inRow) * (slot + gap)) / 2;
      const x = rowOffset + (i % cols) * (slot + gap);
      const y = row * (slot + gap);
      s.style.left = x + "px";
      s.style.top = y + "px";
      s.style.width = s.style.height = slot + "px";
      return { x: trayLeft + x, y: trayTop + y };
    });

    L = { cell, tcell, slot, gx: boardLeft + 6, gy: top + 6, boardLeft, boardTop: top, boardOuter, slots };
    pieces.forEach((p) => p !== drag?.piece && render(p));
    CLUES.forEach(positionClue);
    showMeMarkers.forEach(({ el, i }) => {
      el.style.left = L.gx + (i % N) * L.cell + "px";
      el.style.top = L.gy + Math.floor(i / N) * L.cell + "px";
      el.style.width = el.style.height = L.cell + "px";
    });
  }

  function positionClue(cl) {
    const m = Math.round(L.cell * 0.42);
    const s = cl.el.style;
    s.width = s.height = s.lineHeight = m + "px";
    s.fontSize = Math.round(m * 0.6) + "px";
    s.left = L.gx + cl.c * L.cell + (L.cell - m) / 2 + "px";
    s.top = L.gy + cl.r * L.cell + (L.cell - m) / 2 + "px";
  }

  // Ring colour for a matched dot: black on light pieces, white on dark ones.
  function clueOutline(bg) {
    const rgb = bg.slice(1).match(/../g).map((hex) => {
      const channel = parseInt(hex, 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    return luminance > 0.179 ? "#000" : "#fff";
  }

  function paintClue(cl) {
    const { bg, fg, sym } = pal(cl.k);
    cl.el.style.background = bg;
    cl.el.style.color = fg || "#fff";
    const correct = cl.el.classList.contains("ok");
    if (correct) cl.el.style.setProperty("--clue-outline", clueOutline(bg));
    cl.el.textContent = cl.el.classList.contains("bad") ? "✕" : correct ? "" : sym || "";
  }

  function applyPalette() {
    pieces.forEach((p) => {
      const { bg, fg, sym } = pal(p.i);
      p.cellEls.forEach((pc) => {
        pc.style.background = bg;
        pc.style.color = fg || "";
        pc.textContent = sym || "";
      });
    });
    CLUES.forEach(paintClue);
    document.body.classList.toggle("cb", colorblind);
    $("#cbBtn").setAttribute("aria-pressed", colorblind);
  }

  // Clue markers show whether the piece covering the dot matches its owner.
  function updateClues() {
    let ok = 0;
    CLUES.forEach((cl) => {
      const v = occ[cl.r][cl.c];
      cl.el.classList.toggle("ok", v === cl.k);
      cl.el.classList.toggle("bad", v !== -1 && v !== cl.k);
      paintClue(cl);
      if (v === cl.k) ok++;
    });
    return ok === CLUES.length;
  }

  function drawPiece(p, x, y, cs) {
    const { h, w } = dims(p.cells);
    const inset = cs >= 30 ? 2 : 1;
    p.el.style.left = x + "px";
    p.el.style.top = y + "px";
    p.el.style.width = w * cs + "px";
    p.el.style.height = h * cs + "px";
    p.cells.forEach(([r, c], k) => {
      const s = p.cellEls[k].style;
      s.left = c * cs + inset + "px";
      s.top = r * cs + inset + "px";
      s.width = s.height = cs - inset * 2 + "px";
    });
  }

  function render(p) {
    if (p.pos) {
      drawPiece(p, L.gx + p.pos.c * L.cell, L.gy + p.pos.r * L.cell, L.cell);
      p.el.classList.add("placed");
    } else {
      const { h, w } = dims(p.cells);
      const s = L.slots[p.i];
      drawPiece(p, s.x + (L.slot - w * L.tcell) / 2, s.y + (L.slot - h * L.tcell) / 2, L.tcell);
      p.el.classList.remove("placed");
    }
  }

  // ---------- board logic ----------
  const fits = (cells, r0, c0) =>
    cells.every(([r, c]) => {
      const R = r0 + r, C = c0 + c;
      return R >= 0 && R < N && C >= 0 && C < N && occ[R][C] === -1;
    });

  function setOcc(p, val) {
    if (!p.pos) return;
    p.cells.forEach(([r, c]) => (occ[p.pos.r + r][p.pos.c + c] = val));
  }

  function place(p, pos) {
    p.pos = pos;
    setOcc(p, p.i);
  }

  function lift(p) {
    setOcc(p, -1);
    p.pos = null;
  }

  function filledCount() {
    return occ.flat().filter((v) => v >= 0).length;
  }

  const absCells = (p) => p.cells.map(([r, c]) => [p.pos.r + r, p.pos.c + c]);

  const TARGET = PIECE_DEFS.map((_, k) =>
    [...Array(N * N).keys()].filter((i) => ANSWER.owner[i] === k).map((i) => [Math.floor(i / N), i % N])
  );

  function makeClue(i) {
    const el = document.createElement("div");
    el.className = "clue";
    play.appendChild(el);
    return { i, r: Math.floor(i / N), c: i % N, k: ANSWER.owner[i], el };
  }

  const BASE_CLUES = ANSWER.clues.length;
  const CLUES = ANSWER.clues.map(makeClue);

  // Remove dots bought during the last game.
  function resetClues() {
    CLUES.splice(BASE_CLUES).forEach((cl) => cl.el.remove());
  }

  function refresh() {
    updateDead();
    updateClues();
    updateControls();
  }

  // Added dots can bring a game into an easier level's range; it never shows as harder than chosen.
  function currentLevel() {
    if (CLUES.length === BASE_CLUES) return DIFFICULTY; // a puzzle may need extra starting dots
    const levels = Object.keys(DIFFICULTIES);
    const byDots = levelForDots(CLUES.length);
    return levels.indexOf(byDots) < levels.indexOf(DIFFICULTY) ? byDots : DIFFICULTY;
  }

  // e.g. "Expert → Hard" when added dots moved the game into an easier level.
  function levelText(name = (level) => DIFFICULTIES[level].label) {
    const level = currentLevel();
    return name(DIFFICULTY) + (level === DIFFICULTY ? "" : ` → ${name(level)}`);
  }

  const levelName = (level) => `<span class="level-name band-${level}">${DIFFICULTIES[level].label}</span>`;

  // The level is locked from the first move until Start over, Play again or another puzzle.
  function updateControls() {
    const locked = state !== "ready";
    const level = locked ? currentLevel() : DIFFICULTY;
    startOverBtn.disabled = state !== "running";
    difficultySelect.disabled = locked;
    difficultySelect.value = level;
    difficultyWrap.classList.toggle("locked", locked);
    $("#difficultyLabel").textContent = DIFFICULTIES[level].label;
  }

  // Clear the board and added dots and unlock the level; the attempt continues, so it isn't counted as a loss.
  function startOver() {
    if (state !== "running" || pausedAt !== null || drag) return;
    const attempt = attemptId;
    reset();
    attemptId = attempt;
  }

  // Mark empty regions that can never be filled: size not a multiple of 4,
  // or a 4-cell gap no remaining piece can match.
  function updateDead() {
    const looseKeys = new Set();
    pieces.forEach((p) => !p.pos && orientations(p.cells).forEach((o) => looseKeys.add(cellKey(o))));
    const wasDead = new Set();
    boardCells.flat().forEach((d, i) => {
      if (d.classList.contains("dead")) wasDead.add(i);
      d.classList.remove("dead", "fresh");
    });
    const seen = Array(N * N).fill(false);
    const bad = [], deadRegions = [];
    let maxRegion = 0;
    for (let i = 0; i < N * N; i++) {
      if (seen[i] || occ[Math.floor(i / N)][i % N] !== -1) continue;
      const region = [], stack = [i];
      seen[i] = true;
      while (stack.length) {
        const j = stack.pop(), r = Math.floor(j / N), c = j % N;
        region.push([r, c]);
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const R = r + dr, C = c + dc, k = R * N + C;
          if (R < 0 || R >= N || C < 0 || C >= N || seen[k] || occ[R][C] !== -1) continue;
          seen[k] = true;
          stack.push(k);
        }
      }
      maxRegion = Math.max(maxRegion, region.length);
      if (region.length % 4 !== 0) bad.push(region);
      else if (region.length === 4 && !looseKeys.has(cellKey(normalize(region)))) deadRegions.push(region);
    }
    // If the main open area is "bad" only because small gaps were cut off it,
    // flag just the small gaps: they're the real mistake.
    bad.sort((a, b) => b.length - a.length);
    if (bad.length > 1 && bad[0].length === maxRegion && bad[0].length > bad[1].length) bad.shift();
    deadRegions.push(...bad);

    deadRegions.forEach((region) => {
      const isNew = region.some(([r, c]) => !wasDead.has(r * N + c));
      region.forEach(([r, c]) => boardCells[r][c].classList.add("dead", ...(isNew ? ["fresh"] : [])));
    });
  }

  const inBounds = (cells, r0, c0) =>
    cells.every(([r, c]) => r0 + r >= 0 && r0 + r < N && c0 + c >= 0 && c0 + c < N);

  const avoidsBlocked = (cells, r0, c0) =>
    cells.every(([r, c]) => !BLOCKED_KEYS.has((r0 + r) * N + c0 + c));

  function blockersAt(cells) {
    return [...new Set(cells.map(([r, c]) => occ[r][c]).filter((v) => v >= 0))].map((v) => pieces[v]);
  }

  function sendToTray(q) {
    lift(q);
    render(q);
  }

  function updateDotButton() {
    if (DIFFICULTY === "beginner") {
      hintBtn.disabled = false;
      hintBtn.classList.remove("has-count");
      $("#dotCount").textContent = "Show me";
      $("#dotAnnouncement").textContent = "";
      hintBtn.setAttribute("aria-label", "Show me where a piece goes");
      hintBtn.title = "Show me where a piece goes";
      return;
    }
    const full = CLUES.length >= MAX_DOTS;
    const count = `${hints} added dot${hints === 1 ? "" : "s"}`;
    hintBtn.disabled = full;
    hintBtn.classList.toggle("has-count", hints > 0);
    $("#dotCount").textContent = hints ? String(hints) : "Add dot";
    $("#dotAnnouncement").textContent = `${count}${full ? "; maximum dots reached" : ""}`;
    hintBtn.setAttribute("aria-label", `${full ? "Maximum dots reached" : "Add a clue dot"}; ${count}`);
    hintBtn.title = full ? "Maximum dots reached" : "Add dot";
  }

  function clearShowMe() {
    showMeMarkers.forEach(({ el }) => el.remove());
    showMeMarkers = [];
    if (shownPiece) shownPiece.el.classList.remove("show-me-piece");
    shownPiece = null;
  }

  function showMe() {
    if (pausedAt !== null || drag || state === "won") return;
    if (state === "ready") startGame();
    const piece = pieces.find((p) => !p.pos || absCells(p).some(([r, c]) => ANSWER.owner[r * N + c] !== p.i));
    if (!piece) return;
    clearShowMe();
    shownPiece = piece;
    piece.el.classList.add("show-me-piece");
    TARGET[piece.i].forEach(([r, c]) => {
      const el = document.createElement("div");
      el.className = "show-me-cell";
      play.appendChild(el);
      showMeMarkers.push({ el, i: r * N + c });
    });
    showMeHints++;
    layout();
    toast("Place the outlined piece in the outlined squares");
  }

  // Reveal one more clue dot. Prefer a piece that has no dot yet and isn't already placed correctly.
  function addDot() {
    if (state === "ready") startGame();
    if (state !== "running" || pausedAt !== null || CLUES.length >= MAX_DOTS) return;
    const isRight = (k) => pieces[k].pos && absCells(pieces[k]).every(([r, c]) => ANSWER.owner[r * N + c] === k);
    const dotsFor = (k) => CLUES.filter((cl) => cl.k === k).length;
    const taken = new Set(CLUES.map((cl) => cl.i));
    const cands = ANSWER.order.filter((i) => !taken.has(i) && !isRight(ANSWER.owner[i]));
    if (!cands.length) return toast("No more dots needed!");
    const best = Math.min(...cands.map((i) => dotsFor(ANSWER.owner[i])));
    const cl = makeClue(cands.find((i) => dotsFor(ANSWER.owner[i]) === best));
    cl.el.classList.add("shimmer");
    setTimeout(() => cl.el.classList.remove("shimmer"), 500);
    const levelBefore = currentLevel();
    CLUES.push(cl);
    positionClue(cl);
    hints++;
    const level = currentLevel();
    toast(level === levelBefore ? "Extra dot added" : `Extra dot added · now ${DIFFICULTIES[level].label}`);
    updateDotButton();
    refresh();
    checkWin();
  }

  function rotate(p, dir) {
    if (state !== "running") return;
    const next = rotateCells(p.cells, dir);
    if (!p.pos) {
      p.cells = next;
      rotations++;
      render(p);
      return;
    }
    const a = dims(p.cells), b = dims(next);
    const r0 = p.pos.r + Math.round((a.h - b.h) / 2);
    const c0 = p.pos.c + Math.round((a.w - b.w) / 2);
    setOcc(p, -1);
    const kicks = [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [-1, 1], [1, -1], [1, 1], [0, -2], [0, 2], [-2, 0], [2, 0]];
    for (const [dr, dc] of kicks) {
      if (fits(next, r0 + dr, c0 + dc)) {
        p.cells = next;
        p.pos = { r: r0 + dr, c: c0 + dc };
        setOcc(p, p.i);
        rotations++;
        render(p);
        refresh();
        checkWin();
        return;
      }
    }
    setOcc(p, p.i);
    shake(p);
  }

  function shake(p) {
    p.el.classList.remove("shake");
    void p.el.offsetWidth;
    p.el.classList.add("shake");
    if (navigator.vibrate) navigator.vibrate(30);
  }

  function clearHints() {
    boardCells.flat().forEach((d) => d.classList.remove("hint"));
    pieces.forEach((q) => q.el.classList.remove("bumping"));
  }

  // ---------- input ----------
  function onPointerDown(e, p) {
    if (e.button !== undefined && e.button !== 0) return;
    if (drag) return;
    if (state === "ready") startGame();
    if (state !== "running" || pausedAt !== null) return;
    touchedPieces.add(p.i);
    e.preventDefault();
    const rect = p.el.getBoundingClientRect();
    const cs = p.pos ? L.cell : L.tcell;
    drag = {
      piece: p,
      id: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      fx: (e.clientX - rect.left) / cs,
      fy: (e.clientY - rect.top) / cs,
      moved: false,
      from: p.pos,
      touch: e.pointerType !== "mouse",
      target: null,
    };
    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    const p = drag.piece;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < DRAG_THRESHOLD) return;
      drag.moved = true;
      flushPendingTap();
      lift(p);
      refresh();
      p.el.classList.add("dragging");
      p.el.classList.remove("placed");
      // Keep the grab point under the finger after the piece is scaled up from the tray.
      drag.fx = Math.min(drag.fx, dims(p.cells).w - 0.01);
      drag.fy = Math.min(drag.fy, dims(p.cells).h - 0.01);
    }
    const pr = play.getBoundingClientRect();
    const liftY = drag.touch ? L.cell * 0.8 : 0;
    const x = e.clientX - pr.left - drag.fx * L.cell;
    const y = e.clientY - pr.top - drag.fy * L.cell - liftY;
    drawPiece(p, x, y, L.cell);

    const r = Math.round((y - L.gy) / L.cell);
    const c = Math.round((x - L.gx) / L.cell);
    clearHints();
    drag.target = null;
    if (inBounds(p.cells, r, c) && avoidsBlocked(p.cells, r, c)) {
      const abs = p.cells.map(([dr, dc]) => [r + dr, c + dc]);
      const bump = blockersAt(abs);
      drag.target = { r, c, bump };
      abs.forEach(([R, C]) => boardCells[R][C].classList.add("hint"));
      bump.forEach((q) => q.el.classList.add("bumping"));
    }
    drag.overBoard = overBoard(e, pr);
  }

  function overBoard(e, pr) {
    const x = e.clientX - pr.left, y = e.clientY - pr.top;
    return x >= L.boardLeft && x <= L.boardLeft + L.boardOuter && y >= L.boardTop && y <= L.boardTop + L.boardOuter;
  }

  function endDrag() {
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
    const p = drag.piece;
    p.el.classList.remove("dragging");
    clearHints();
    drag = null;
    return p;
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const { moved, target, from, overBoard: over } = drag;
    const p = endDrag();
    if (!moved) {
      handleTap(p);
      return;
    }
    if (state !== "running") {
      if (from && fits(p.cells, from.r, from.c)) place(p, from);
      render(p);
      refresh();
      return;
    }
    if (target && avoidsBlocked(p.cells, target.r, target.c)) {
      target.bump.forEach(sendToTray); // swap: displaced pieces go back to the tray
      place(p, { r: target.r, c: target.c });
      moves++;
    } else if (over) {
      if (from && fits(p.cells, from.r, from.c)) place(p, from); // invalid drop: snap back
      shake(p);
    }
    render(p);
    refresh();
    checkWin();
    if (p === shownPiece) clearShowMe();
    maybeShowRotationTip();
    if (state !== "running") return;
    const filled = filledCount();
    if (filled > bestFilled) {
      bestFilled = filled;
      attemptsWithoutProgress = 0;
    } else {
      attemptsWithoutProgress++;
    }
    if (maybeShowWrongPlaceTip()) return;
    if (hints === 0 && !dotReminderShown && attemptsWithoutProgress >= 6 && !overlay.classList.contains("show")) {
      dotReminderShown = true;
      toast(DIFFICULTY === "beginner" ? "Stuck? Use Show me for a hint." : "Stuck? Use Add dot to reveal a clue.");
    }
  }

  // New players often trust a matched dot. Once per game, when they seem stuck and a piece
  // sits on its own dot in the wrong place, explain that a matched dot isn't enough.
  function maybeShowWrongPlaceTip() {
    if (wrongPlaceTipShown || state !== "running" || pausedAt !== null || drag
        || overlay.classList.contains("show") || Object.keys(completed).length >= 5) return false;
    const stuck = attemptsWithoutProgress >= 3 || boardCells.flat().some((d) => d.classList.contains("dead"));
    const misplaced = pieces.some((p) => p.pos && CLUES.some((cl) => cl.k === p.i && occ[cl.r][cl.c] === p.i)
      && absCells(p).some(([r, c]) => ANSWER.owner[r * N + c] !== p.i));
    if (!stuck || !misplaced) return false;
    wrongPlaceTipShown = true;
    attemptsWithoutProgress = 0; // give the tip a chance before suggesting an added dot
    toast("A piece can cover its dot and still be in the wrong place. Try moving it.", 5000);
    return true;
  }

  function onPointerCancel(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const { from } = drag;
    const p = endDrag();
    if (from && fits(p.cells, from.r, from.c)) place(p, from);
    render(p);
    refresh();
    maybeShowRotationTip();
  }

  function handleTap(p) {
    const now = performance.now();
    if (tap.piece === p && now - tap.t < DOUBLE_TAP_MS) {
      clearTimeout(tap.timer);
      tap.piece = null;
      rotate(p, -1);
      maybeShowRotationTip();
      maybeShowWrongPlaceTip();
      return;
    }
    flushPendingTap();
    tap.piece = p;
    tap.t = now;
    tap.timer = setTimeout(() => {
      tap.piece = null;
      rotate(p, 1);
      maybeShowRotationTip();
      maybeShowWrongPlaceTip();
    }, DOUBLE_TAP_MS);
  }

  function flushPendingTap() {
    if (!tap.piece) return;
    clearTimeout(tap.timer);
    const p = tap.piece;
    tap.piece = null;
    rotate(p, 1);
  }

  function trackEvent(name, parameters = {}) {
    if (PREVIEW || typeof window.gtag !== "function") return;
    try {
      window.gtag("event", name, parameters);
    } catch (error) {
      console.warn("Could not send analytics event", error);
    }
  }

  function startGame() {
    state = "running";
    updateControls();
    if (attemptId) return; // after Start over
    trackEvent("puzzle_started", { difficulty: DIFFICULTY });
    const history = loadAttempts();
    if (!history) return;
    const storedCompleted = loadCompleted();
    const key = puzzleKey(MODE, VERSION, PUZZLE_NO);
    if (storedCompleted) {
      const identity = (puzzle) => {
        const parts = puzzle.split(":");
        return `${parts[0]}:${parts[1]}:${parts[parts.length - 1]}`;
      };
      const previousPuzzles = new Set([...history.map((entry) => identity(entry.puzzle)), ...Object.keys(storedCompleted).map(identity)]);
      if (previousPuzzles.size === 1 && !previousPuzzles.has(identity(key))) {
        trackEvent("second_puzzle_started");
      }
    }
    attemptId = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16)).join("-");
    history.push({ id: attemptId, puzzle: key, dots: null, startDots: BASE_CLUES });
    saveAttempts(history);
  }

  function stopGame() {
    clearTimeout(tap.timer);
    tap.piece = null;
  }

  // ---------- end states ----------
  function checkWin() {
    if (state !== "running" || filledCount() !== PLAYABLE_CELLS) return;
    if (!updateClues()) {
      toast("Full, but some clues don't match");
      return;
    }
    stopGame();
    state = "won";
    trackEvent("puzzle_completed", { added_dots: hints, difficulty: DIFFICULTY, show_me_hints: showMeHints });
    toolsEl.hidden = true;
    finishedNewGameBtn.hidden = false;
    helpIconBtn.classList.remove("attention");
    const storedCompleted = loadCompleted();
    if (storedCompleted) {
      completed = storedCompleted;
      completed[puzzleKey(MODE, VERSION, PUZZLE_NO)] = true;
      try {
        localStorage.setItem(COMPLETED_KEY, JSON.stringify(completed));
      } catch (error) {
        console.warn("Could not save completed puzzle", error);
        toast("Completed puzzle could not be saved");
      }
    } else {
      completed[puzzleKey(MODE, VERSION, PUZZLE_NO)] = true;
      toast("Completed puzzle could not be saved");
    }
    updatePuzzleStatus();
    recordResult();
    boardEl.classList.add("won");
    confetti();
    if (navigator.vibrate) navigator.vibrate([40, 40, 80]);
    setTimeout(showResult, 900);
  }

  function reset() {
    stopGame();
    state = "ready";
    attemptId = null;
    toolsEl.hidden = false;
    finishedNewGameBtn.hidden = true;
    occ = Array.from({ length: N }, () => Array(N).fill(-1));
    BLOCKED_CELLS.forEach(([r, c]) => (occ[r][c] = -2));
    pieces.forEach((p) => {
      p.pos = null;
      p.cells = normalize(p.def.cells);
      p.el.classList.remove("placed", "dragging", "shake", "bumping");
    });
    moves = 0;
    rotations = 0;
    touchedPieces.clear();
    rotationTipSeen = false;
    hints = 0;
    showMeHints = 0;
    clearShowMe();
    bestFilled = 0;
    attemptsWithoutProgress = 0;
    dotReminderShown = false;
    wrongPlaceTipShown = false;
    resetClues();
    updateDotButton();
    boardEl.classList.remove("won");
    refresh();
    layout();
  }

  // Each puzzle contributes once, using its best result across replays.
  function loadResults() {
    try {
      const results = JSON.parse(localStorage.getItem(RESULTS_KEY) || "{}");
      if (!results || Array.isArray(results) || typeof results !== "object"
          || Object.values(results).some((n) => !Number.isSafeInteger(n) || n < 0 || n > MAX_DOTS)) {
        throw new Error("Invalid dot results");
      }
      return results;
    } catch (error) {
      console.warn("Could not load dot results", error);
      toast("Dot results could not be loaded");
      return null;
    }
  }

  function recordResult() {
    const history = loadAttempts();
    if (history) {
      const attempt = history.find((entry) => entry.id === attemptId);
      if (attempt) {
        attempt.dots = hints;
        if (DIFFICULTY === "beginner") attempt.showMeHints = showMeHints;
        attempt.completedDay = localDay();
        saveAttempts(history);
      } else {
        toast("This attempt could not be recorded");
      }
    }
    const results = loadResults();
    if (!results) return;
    const key = puzzleKey(MODE, VERSION, PUZZLE_NO);
    results[key] = key in results ? Math.min(results[key], hints) : hints;
    try {
      localStorage.setItem(RESULTS_KEY, JSON.stringify(results));
    } catch (error) {
      console.warn("Could not save dot result", error);
      toast("Dot result could not be saved");
    }
  }

  function loadAttempts() {
    try {
      const raw = localStorage.getItem(ATTEMPTS_KEY);
      if (raw === null) {
        const results = loadResults();
        if (!results) return null;
        return Object.entries(results).map(([puzzle, dots]) => ({
          id: `imported:${puzzle}`, puzzle, dots,
        }));
      }
      const history = JSON.parse(raw);
      if (!Array.isArray(history) || history.some((entry) =>
        !entry || typeof entry.id !== "string" || typeof entry.puzzle !== "string"
          || (entry.dots !== null && (!Number.isSafeInteger(entry.dots) || entry.dots < 0 || entry.dots > MAX_DOTS))
          || (entry.startDots !== undefined && (!Number.isSafeInteger(entry.startDots) || entry.startDots < 0 || entry.startDots > MAX_DOTS))
          || (entry.showMeHints !== undefined && (!Number.isSafeInteger(entry.showMeHints) || entry.showMeHints < 0))
          || (entry.completedDay !== undefined && !Number.isSafeInteger(entry.completedDay)))
          || new Set(history.map((entry) => entry.id)).size !== history.length) {
        throw new Error("Invalid attempt history");
      }
      return history;
    } catch (error) {
      console.warn("Could not load attempt history", error);
      toast("Attempt history could not be loaded");
      return null;
    }
  }

  function saveAttempts(history) {
    try {
      localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(history));
    } catch (error) {
      console.warn("Could not save attempt history", error);
      toast("Attempt history could not be saved");
    }
  }

  function resultLabel(dots) {
    if (dots <= 4) return ["Dotless Expert", "Puzzle Pro", "Sharp Thinker", "Clever Solver", "Nicely Done"][dots];
    if (dots <= 6) return "Looking Good";
    if (dots <= 9) return "Keep It Rolling";
    if (dots <= 12) return "Way to Go";
    return "Good Job";
  }

  function localDay() {
    const now = new Date();
    return Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
  }

  // Attempts saved before starting dots were recorded use their level's count at that time;
  // before levels, puzzles started with the fewest.
  const LEGACY_START_DOTS = { beginner: 18, easy: 14, medium: 7, hard: 5 };
  function startingDots(entry) {
    if (entry.startDots !== undefined) return entry.startDots;
    const level = entry.puzzle.split(":")[2];
    return Object.hasOwn(LEGACY_START_DOTS, level) ? LEGACY_START_DOTS[level] : PUZZLE.clues;
  }

  function statsHTML(verdict = "") {
    const history = loadAttempts();
    if (!history) return `<p class="stats-note">Statistics are unavailable.</p>${verdict}`;
    const attempts = history.filter((entry) => entry.puzzle.startsWith(`${MODE}:${VERSION}:`));
    const counts = Array(MAX_DOTS + 1).fill(0);
    let wins = 0;
    const solvedDays = new Set();
    attempts.forEach((entry) => {
      if (entry.dots !== null) {
        counts[Math.min(MAX_DOTS, startingDots(entry) + entry.dots)]++;
        wins++;
        if (entry.completedDay !== undefined) solvedDays.add(entry.completedDay);
      }
    });
    const today = localDay();
    const days = [...solvedDays].filter((day) => day <= today).sort((a, b) => a - b);
    let run = 0, maxStreak = 0;
    days.forEach((day, i) => {
      run = i && day === days[i - 1] + 1 ? run + 1 : 1;
      maxStreak = Math.max(maxStreak, run);
    });
    const streak = days.length && days[days.length - 1] >= today - 1 ? run : 0;
    const peak = Math.max(1, ...counts);
    const fewest = Math.min(...Object.values(DIFFICULTIES).map((level) => level.clues));
    const firstSolved = counts.findIndex((count) => count > 0);
    const current = state === "won" ? Math.min(MAX_DOTS, BASE_CLUES + hints) : null;
    const bands = [];
    for (let n = firstSolved < 0 ? fewest : Math.min(fewest, firstSolved); n <= MAX_DOTS; n++) {
      const level = levelForDots(n), count = counts[n];
      if (bands.at(-1)?.level !== level) bands.push({ level, rows: [] });
      bands.at(-1).rows.push(`<div class="distribution-row${n === current ? " current" : ""}" role="listitem"
        aria-label="${n} total dots, ${DIFFICULTIES[level].label}: ${count} solve${count === 1 ? "" : "s"}">
        <span class="dot-axis">${n}</span>
        <div class="bar-track">${count ? `<div class="bar" style="width:${count / peak * 100}%"><span>${count}</span></div>` : ""}</div>
      </div>`);
    }
    const chart = bands.map(({ level, rows }) => `<div class="dot-band band-${level}">
        <div class="band-rows">${rows.join("")}</div>
        <span class="band-name" aria-hidden="true">${DIFFICULTIES[level].label}</span>
      </div>`).join("");
    return `<div class="stats">
        <div><b>${attempts.length}</b><span>Played</span></div>
        <div><b>${attempts.length ? Math.round(wins / attempts.length * 100) : 0}%</b><span>Win %</span></div>
        <div title="Consecutive days with a solve"><b>${streak}</b><span>Daily streak</span></div>
        <div title="Most consecutive days with a solve"><b>${maxStreak}</b><span>Max streak</span></div>
      </div>
      ${verdict}
      <h3>Total dots per solve</h3>
      <div class="distribution" role="list" aria-label="Solves by total dots, coloured by level">${chart}</div>`;
  }

  // ---------- modals ----------
  function openModal(html, onBind) {
    overlay.classList.remove("results-screen", "guide-screen");
    modal.innerHTML = html;
    overlay.classList.add("show");
    onBind && onBind();
  }
  function closeModal() {
    overlay.classList.remove("show");
    overlay.classList.remove("results-screen", "guide-screen");
    statsView = null;
    if (resultsOpen) {
      resultsOpen = false;
      $("#app").inert = false;
      modal.removeAttribute("role");
      modal.removeAttribute("aria-modal");
      modal.removeAttribute("aria-label");
      modal.removeAttribute("tabindex");
      $("#menuBtn").focus();
    }
    if (helpOpen) {
      helpOpen = false;
      $("#app").inert = false;
      modal.removeAttribute("role");
      modal.removeAttribute("aria-modal");
      modal.removeAttribute("aria-labelledby");
      helpFocus?.focus();
      helpFocus = null;
    }
    if (guideOpen) {
      guideOpen = false;
      clearTimeout(guideScrollTimer);
      $("#app").inert = false;
      modal.removeAttribute("role");
      modal.removeAttribute("aria-modal");
      modal.removeAttribute("aria-labelledby");
      guideFocus?.focus();
      guideFocus = null;
    }
    if (pausedAt !== null) {
      pausedAt = null;
      $("#app").inert = false;
      modal.removeAttribute("role");
      modal.removeAttribute("aria-modal");
      modal.removeAttribute("aria-labelledby");
      rotationTipFocus?.focus();
      rotationTipFocus = null;
    }
  }
  function maybeShowRotationTip() {
    if (state !== "running" || pausedAt !== null || drag || tap.piece || rotations || rotationTipSeen
        || touchedPieces.size < 5 || overlay.classList.contains("show")) return;
    rotationTipSeen = true;
    try {
      if (localStorage.getItem(ROTATION_TIP_KEY) === "1") return;
    } catch (error) {
      console.warn("Could not load rotation reminder preference", error);
      toast("Rotation reminder preference could not be loaded");
    }
    pausedAt = performance.now();
    rotationTipFocus = document.activeElement;
    $("#app").inert = true;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "rotationTipTitle");
    openModal(
      `<h2 id="rotationTipTitle">Rotate pieces</h2>
       <p>Tap ↻ or double-tap ↺ a piece to rotate it.</p>
       <p class="sub">Your game is paused.</p>
       <button class="btn" id="rotationTipOk">OK</button>
       <button class="btn ghost" id="rotationTipNever">DON'T SHOW AGAIN</button>`,
      () => {
        $("#rotationTipOk").onclick = closeModal;
        $("#rotationTipNever").onclick = () => {
          try {
            localStorage.setItem(ROTATION_TIP_KEY, "1");
          } catch (error) {
            console.warn("Could not save rotation reminder preference", error);
            closeModal();
            toast("Could not save rotation reminder preference");
            return;
          }
          closeModal();
        };
        $("#rotationTipOk").focus();
      }
    );
  }
  function changeGame(mode, number, confirmed = false, difficulty = DIFFICULTY) {
    if (!confirmed && state === "running" && !window.confirm("Leave this game? Your progress will be lost.")) return;
    if (difficulty !== DIFFICULTY) {
      try {
        localStorage.setItem(DIFFICULTY_KEY, difficulty);
      } catch (error) {
        console.warn("Could not save difficulty preference", error);
        toast("Difficulty preference could not be saved");
        return;
      }
    }
    const next = new URL(location.href);
    next.searchParams.delete("mode");
    next.searchParams.delete("v");
    next.searchParams.delete("p");
    next.searchParams.set("difficulty", difficulty);
    next.hash = String(number);
    location.href = next;
  }
  function nextGame() {
    if (state === "running" && !window.confirm("Leave this game? Your progress will be lost.")) return;
    try {
      const latest = loadCompleted();
      if (latest) completed = latest;
      const number = findUncompleted(MODE, PUZZLE_NO + 1);
      changeGame(MODE, number, true);
    } catch (error) {
      console.warn("Could not find another puzzle", error);
      toast("Could not find another puzzle");
    }
  }
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeModal();
  });

  const exampleColors = ["#3d8fd6", "#c9b458", "#f0913a", "#9a5fc4", "#e26aa0", "#6aaa64", "#e4664f", "#27b3a7", "#3b4a6b"];
  const exampleBoard = [5,6,6,2,2,2, 5,5,6,6,7,2, 5,8,8,8,7,7,
    3,8,4,4,1,7, 3,4,4,1,1,1, 3,3,0,0,0,0]
    .map((i) => `<i style="background:${exampleColors[i]}"></i>`).join("");
  const rulesHTML = `
    <p>Fit all <b>9 pieces</b> into the square. Every Squaroku has <b>exactly one correct answer</b>.</p>
    <p>Choose a difficulty above the puzzle before you start. Easier levels have more starting dots.</p>
    <p>Tap <b>?</b> at the top for a picture guide.</p>
    <div class="example-board" role="img" aria-label="Illustration of a filled six by six board">${exampleBoard}</div>
    <ul>
      <li><b>Drag</b> pieces onto the board. <b>Tap</b> to rotate ↻ or <b>double-tap</b> to rotate ↺.</li>
      <li>Cover each clue dot <span class="clue-swatch"></span> with the matching coloured piece. An outlined circle means it matches; a red ✕ means the colour is wrong.</li>
      <li>A piece can cover its dot and still be in the wrong place. If other pieces won't fit, move it.</li>
      <li>Stuck? Use <b>Add dot</b> to add a clue dot. The button then shows how many you have added; tap it again to add another. Enough added dots move you to an easier level. You can have up to ${MAX_DOTS} dots in total.</li>
      <li>In Beginner, use <b>Show me</b> to see where a piece belongs.</li>
      <li><span class="dead-swatch"></span> Stripes mark gaps that can't be filled. Move pieces to fix them.</li>
      <li><b>Start over</b> clears the board and added dots, and lets you change the difficulty.</li>
      <li>Colour-blind colours and symbols are available in the menu.</li>
    </ul>`;

  let helpOpen = false;
  let helpFocus = null;
  let resultsOpen = false;
  let statsView = null;
  function showHelp() {
    helpOpen = true;
    helpFocus = document.activeElement;
    $("#app").inert = true;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "helpTitle");
    openModal(`<h2 id="helpTitle">How to play</h2>${rulesHTML}<button class="btn alt" id="okBtn">GOT IT</button>`, () => {
      $("#okBtn").onclick = closeModal;
      $("#okBtn").focus();
    });
  }

  // ---------- picture guide ----------
  // Each step is a small 4×4 scene animated by CSS ("Picture guide" in style.css). Pieces and
  // dots are placed on a 32px grid; the board's top-left cell starts at (56, 18).
  const GUIDE_SEEN_KEY = "squaroku-guide-seen-v1";
  const GUIDE_STEPS = 6;
  const GUIDE_SHAPES = {
    o: [[0, 0], [0, 1], [1, 0], [1, 1]],
    i: [[0, 0], [0, 1], [0, 2], [0, 3]],
    t: [[0, 0], [0, 1], [0, 2], [1, 1]],
    lFlat: [[0, 2], [1, 0], [1, 1], [1, 2]],
    lHook: [[0, 0], [0, 1], [1, 1], [2, 1]],
    lFoot: [[0, 0], [1, 0], [1, 1], [1, 2]],
    jFlat: [[0, 0], [0, 1], [0, 2], [1, 2]],
  };
  const guidePiece = (cls, shape, k) => {
    const { bg, fg, sym } = pal(k);
    return `<div class="gp ${cls}" style="--pc:${bg};--pf:${fg || "#fff"}">${GUIDE_SHAPES[shape]
      .map(([r, c]) => `<b style="left:${c * 32 + 2}px;top:${r * 32 + 2}px">${sym || ""}</b>`).join("")}</div>`;
  };
  const guideDot = (cls, k, r, c) => {
    const { bg, fg, sym } = pal(k);
    return `<div class="gd ${cls}" style="left:${65 + c * 32}px;top:${27 + r * 32}px;`
      + `--dc:${bg};--df:${fg || "#fff"};--do:${clueOutline(bg)}"><span class="gd-sym">${sym || ""}</span>`
      + `<span class="gd-x">✕</span></div>`;
  };
  const guideBoard = (cls = "", marks = {}) => `<div class="gb ${cls}">${Array.from({ length: 16 },
    (_, i) => `<i${marks[i] ? ` class="${marks[i]}"` : ""}></i>`).join("")}</div>`;
  const guideTouch = (cls) => `<div class="gt ${cls}"></div>`;
  const guideCheck = (cls) => `<div class="g-check ${cls}">✓</div>`;

  function guideSlides() {
    const stuck = DIFFICULTY === "beginner" ? {
      title: "Stuck? Tap Show me",
      text: "It outlines a piece and the squares where it goes.",
      label: "Tapping Show me outlines a piece and the squares where it goes.",
      scene: guideBoard() + guidePiece("g6-i", "i", 0) + guideDot("", 1, 2, 1) + guidePiece("g6-y", "o", 1)
        + [[2, 0], [2, 1], [3, 0], [3, 1]].map(([r, c]) =>
          `<div class="g6-sq" style="left:${56 + c * 32}px;top:${18 + r * 32}px"></div>`).join("")
        + `<div class="g-btn g6-btn g6-show">Show me</div>` + guideTouch("g6-t g6-show-t"),
    } : {
      title: "Stuck? Tap Add dot",
      text: "You get an extra clue. Easier levels start with more dots.",
      label: "Tapping Add dot shows a new dot on the board.",
      scene: guideBoard() + guidePiece("g6-i", "i", 0) + guideDot("", 1, 2, 1) + guideDot("g6-new", 7, 1, 3)
        + `<div class="g-btn g6-btn"><span class="g6-label">Add dot</span><span class="g6-count">1</span></div>`
        + guideTouch("g6-t"),
    };
    return [{
      title: "Drag pieces onto the board",
      text: "Pick one up from below and drop it in.",
      label: "A piece is dragged from below into an empty space on the board.",
      scene: guideBoard("", { 5: "g1-hl", 6: "g1-hl", 9: "g1-hl", 10: "g1-hl" })
        + guidePiece("g1-o", "o", 2) + guideTouch("g1-t"),
    }, {
      title: "Fill the whole board",
      text: "Fit every piece in, with no gaps.",
      label: "Four pieces are placed until the board is full.",
      scene: guideBoard("g2-b") + guidePiece("g2-i", "i", 0) + guidePiece("g2-o", "o", 1)
        + guidePiece("g2-l", "lFlat", 3) + guidePiece("g2-j", "lHook", 7) + guideCheck("g2-c"),
    }, {
      title: "Match the dots",
      text: "Cover each dot with the piece of the same colour. ✕ means wrong colour.",
      label: "Pieces cover dots of their own colour. A piece on a dot of another colour shows a cross.",
      scene: guideBoard() + guidePiece("g3-i", "i", 0) + guidePiece("g3-p", "lFlat", 3)
        + guidePiece("g3-o", "o", 1) + guideDot("g3-d1", 0, 0, 1) + guideDot("g3-d2", 1, 2, 1),
    }, {
      title: "Tap to turn",
      text: "Tap a piece to rotate it. Double-tap turns it back.",
      label: "A piece turns a quarter turn each time it is tapped.",
      scene: `<div class="g-slot"></div>${guidePiece("g4-t", "t", 4)}${guideTouch("g4-r")}<div class="g4-arrow">↻</div>`,
    }, {
      title: "Right dot, wrong place?",
      text: "A piece can cover its dot and still be wrong. If others won't fit, move it.",
      label: "A piece covers its dot but leaves gaps, so the last piece cannot fit. Sliding it over makes room.",
      scene: guideBoard("g5-b", { 0: "g5-gap", 3: "g5-gap", 4: "g5-gap", 7: "g5-gap" })
        + guidePiece("g5-teal", "lFoot", 7) + guidePiece("g5-navy", "jFlat", 8) + guidePiece("g5-y", "o", 1)
        + guidePiece("g5-o", "o", 2) + guideDot("g5-d is-ok", 1, 0, 1) + guideTouch("g5-t") + guideCheck("g5-c"),
    }, stuck];
  }

  // Beginner and Easy spell out "How to play" beside the ? until it is first tapped in this
  // browser session. Previews keep this with their other data, so a restart shows it again.
  const HELP_LABEL_KEY = "squaroku-help-label-used";
  function setHelpLabel(show) {
    helpIconBtn.classList.toggle("labelled", show);
    $("header").classList.toggle("help-labelled", show);
  }
  function helpLabelUsed() {
    try {
      return (PREVIEW ? localStorage : window.sessionStorage).getItem(HELP_LABEL_KEY) === "1";
    } catch (error) {
      console.warn("Could not check whether the ? button was used this session", error);
      return false;
    }
  }
  function markHelpLabelUsed() {
    setHelpLabel(false);
    try {
      (PREVIEW ? localStorage : window.sessionStorage).setItem(HELP_LABEL_KEY, "1");
    } catch (error) {
      console.warn("Could not save that the ? button was used this session", error);
    }
  }

  let guideOpen = false;
  let guideStep = 0;
  let guideFinished = false;
  let guideFocus = null;
  let guideScrollTimer = 0;
  function showGuide() {
    const slides = guideSlides();
    guideOpen = true;
    guideFinished = false;
    guideFocus = document.activeElement;
    $("#app").inert = true;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "guideTitle");
    openModal(`<div class="guide-head"><h2 id="guideTitle">How to play</h2>
        <button class="guide-close" id="guideClose" aria-label="Close guide">×</button></div>
      <div class="guide-track" id="guideTrack">${slides.map((slide, k) => `
        <section class="guide-slide" id="guideSlide${k}" aria-roledescription="slide" aria-label="${k + 1} of ${GUIDE_STEPS}">
          <div class="guide-stage" role="img" aria-label="${slide.label}"><div class="g-scene g${k + 1}">${slide.scene}</div></div>
          <h3>${slide.title}</h3>
          <p>${slide.text}</p>
        </section>`).join("")}</div>
      <div class="guide-dots">${slides.map((_, k) => `<button id="guideDot${k}" aria-label="Step ${k + 1}"></button>`).join("")}</div>
      <div class="guide-nav"><button class="btn ghost" id="guideBack">BACK</button><button class="btn alt" id="guideNext">NEXT</button></div>`,
    () => {
      const track = $("#guideTrack");
      // Keep the step in sync when the player swipes between pictures.
      track.addEventListener("scroll", () => {
        clearTimeout(guideScrollTimer);
        guideScrollTimer = setTimeout(() => {
          if (!guideOpen || !track.clientWidth) return;
          const step = Math.round(track.scrollLeft / track.clientWidth);
          if (step !== guideStep) setGuideStep(step, false);
        }, 80);
      });
      for (let k = 0; k < GUIDE_STEPS; k++) $(`#guideDot${k}`).onclick = () => setGuideStep(k, true);
      $("#guideBack").onclick = () => setGuideStep(guideStep - 1, true);
      $("#guideNext").onclick = () => guideStep === GUIDE_STEPS - 1 ? closeModal() : setGuideStep(guideStep + 1, true);
      $("#guideClose").onclick = closeModal;
      setGuideStep(0, false);
      $("#guideNext").focus();
    });
    overlay.classList.add("guide-screen");
    helpIconBtn.classList.remove("attention");
    try {
      localStorage.setItem(GUIDE_SEEN_KEY, "1");
    } catch (error) {
      console.warn("Could not save that the picture guide was seen", error);
    }
    trackEvent("guide_opened", { difficulty: DIFFICULTY });
  }

  function setGuideStep(step, scroll) {
    guideStep = Math.max(0, Math.min(GUIDE_STEPS - 1, step));
    for (let k = 0; k < GUIDE_STEPS; k++) {
      const current = k === guideStep;
      $(`#guideSlide${k}`).classList.toggle("active", current);
      $(`#guideSlide${k}`).setAttribute("aria-hidden", String(!current));
      if (current) $(`#guideDot${k}`).setAttribute("aria-current", "step");
      else $(`#guideDot${k}`).removeAttribute("aria-current");
    }
    const back = $("#guideBack");
    const next = $("#guideNext");
    if (guideStep === 0 && document.activeElement === back) next.focus();
    back.disabled = guideStep === 0;
    back.classList.toggle("is-hidden", guideStep === 0);
    next.textContent = guideStep === GUIDE_STEPS - 1 ? "LET'S PLAY" : "NEXT";
    if (guideStep === GUIDE_STEPS - 1 && !guideFinished) {
      guideFinished = true;
      trackEvent("guide_finished", { difficulty: DIFFICULTY });
    }
    const track = $("#guideTrack");
    if (scroll && track.scrollTo) {
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      track.scrollTo({ left: guideStep * track.clientWidth, behavior: still ? "auto" : "smooth" });
    }
  }

  function showStats() {
    openModal(`<h2>Statistics</h2><div id="statisticsContent">${statsHTML()}</div><button class="btn alt" id="okBtn">CLOSE</button>`, () => {
      $("#okBtn").onclick = closeModal;
    });
    statsView = "stats";
    showFullScreen("Statistics");
  }

  function showFullScreen(label) {
    resultsOpen = true;
    overlay.classList.add("results-screen");
    $("#app").inert = true;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", label);
    modal.setAttribute("tabindex", "-1");
    modal.scrollTop = 0;
    modal.focus();
  }

  function resultVerdict() {
    if (DIFFICULTY === "beginner") {
      return `<div class="result-verdict"><h2>Well done!</h2>
        <p>${levelName("beginner")} · ${showMeHints} Show me hint${showMeHints === 1 ? "" : "s"}</p></div>`;
    }
    return `<div class="result-verdict"><h2>${resultLabel(hints)}!</h2>
       <p>${levelText(levelName)}</p>
       <p>You used <strong class="result-dot-count">${hints}</strong> added dot${hints === 1 ? "" : "s"}</p></div>`;
  }

  function showResult() {
    openModal(
      `<div id="statisticsContent">${statsHTML(resultVerdict())}</div>
       <div class="result-actions"><button class="btn" id="shareBtn">SHARE 📤</button>
       <button class="btn alt" id="nextBtn">NEW GAME ▶</button>
       <button class="btn ghost" id="againBtn">PLAY AGAIN</button>
       <button class="btn ghost" id="viewBoardBtn">VIEW PUZZLE</button></div>`,
      () => {
        $("#shareBtn").onclick = share;
        $("#nextBtn").onclick = nextGame;
        $("#viewBoardBtn").onclick = closeModal;
        $("#againBtn").onclick = () => {
          reset();
          closeModal();
        };
      }
    );
    statsView = "result";
    showFullScreen("Puzzle results");
  }

  function shareUrl() {
    const url = new URL(location.href);
    if (PREVIEW) url.searchParams.delete("first-run");
    return url.href;
  }

  function shareText() {
    if (DIFFICULTY === "beginner") {
      return `Squaroku #${PUZZLE_NO} · Beginner ✅ ${showMeHints} Show me hint${showMeHints === 1 ? "" : "s"}\n${shareUrl()}`;
    }
    return `Squaroku #${PUZZLE_NO} · ${levelText()} ✅ ${hints} added dot${hints === 1 ? "" : "s"}\n${resultLabel(hints)}!\n${shareUrl()}`;
  }

  async function share() {
    await shareMessage(shareText(), "Copied results to clipboard");
  }

  async function shareMessage(text, successMessage) {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      try {
        await navigator.share({ text });
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      toast(successMessage);
    } catch {
      toast("Couldn't copy – sorry!");
    }
  }

  function toast(msg, ms = 1800) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove("show"), ms);
  }

  function confetti() {
    const colors = PIECE_DEFS.map((_, i) => pal(i).bg);
    for (let i = 0; i < 90; i++) {
      const d = document.createElement("div");
      d.className = "confetti";
      d.style.left = Math.random() * 100 + "vw";
      d.style.background = colors[i % colors.length];
      d.style.animationDuration = 1.4 + Math.random() * 1.6 + "s";
      d.style.animationDelay = Math.random() * 0.4 + "s";
      d.style.borderRadius = Math.random() < 0.5 ? "50%" : "2px";
      document.body.appendChild(d);
      setTimeout(() => d.remove(), 3600);
    }
  }

  // ---------- boot ----------
  const menuBtn = $("#menuBtn");
  const gameMenu = $("#gameMenu");
  $("#puzzleNumber").textContent = `Puzzle #${PUZZLE_NO}`;
  for (const [difficulty, options] of Object.entries(DIFFICULTIES)) {
    const option = document.createElement("option");
    option.value = difficulty;
    option.textContent = `${options.label} · ${options.clues}${options.minimum ? "+" : ""} starting dots`;
    difficultySelect.appendChild(option);
  }
  difficultySelect.onchange = () => {
    if (state === "ready" && difficultySelect.value !== DIFFICULTY) changeGame(MODE, PUZZLE_NO, false, difficultySelect.value);
    updateControls();
  };
  // A disabled select ignores taps, so its wrapper explains how to unlock it.
  difficultyWrap.onclick = () => {
    if (state !== "ready") toast(state === "won" ? "Start a new game to change the level" : "Tap Start over to change the level");
  };
  function updatePuzzleStatus() {
    const current = state === "won" || isCompleted(MODE, VERSION, PUZZLE_NO);
    const legacy = Object.hasOwn(completed, legacyPuzzleKey(MODE, VERSION, PUZZLE_NO));
    $("#puzzleStatus").hidden = !current && !legacy;
    $("#puzzleStatus").textContent = current ? "Completed" : "Completed before levels";
    $(".puzzle-label").title = $("#puzzleNumber").textContent
      + ($("#puzzleStatus").hidden ? "" : ` · ${$("#puzzleStatus").textContent}`);
  }
  updatePuzzleStatus();
  $("#prevPuzzleBtn").disabled = PUZZLE_NO <= 1;
  $("#nextPuzzleBtn").disabled = PUZZLE_NO >= MAX_PUZZLE_NO;
  $("#prevPuzzleBtn").onclick = () => { if (PUZZLE_NO > 1) changeGame(MODE, PUZZLE_NO - 1); };
  $("#nextPuzzleBtn").onclick = () => {
    if (PUZZLE_NO < MAX_PUZZLE_NO) changeGame(MODE, PUZZLE_NO + 1);
  };
  function setMenuOpen(open) {
    gameMenu.hidden = !open;
    menuBtn.setAttribute("aria-expanded", String(open));
  }
  menuBtn.onclick = () => setMenuOpen(gameMenu.hidden);
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".menu-wrap")) setMenuOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (guideOpen && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      e.preventDefault();
      setGuideStep(guideStep + (e.key === "ArrowRight" ? 1 : -1), true);
      return;
    }
    if (e.key === "Escape" && (pausedAt !== null || helpOpen || resultsOpen || guideOpen)) {
      closeModal();
      return;
    }
    if (e.key === "Escape" && !gameMenu.hidden) {
      setMenuOpen(false);
      menuBtn.focus();
    }
  });
  $("#newGameBtn").onclick = () => { setMenuOpen(false); nextGame(); };
  $("#sharePuzzleBtn").onclick = () => {
    setMenuOpen(false);
    return shareMessage(`Squaroku #${PUZZLE_NO} · ${DIFFICULTIES[DIFFICULTY].label}\n${shareUrl()}`, "Copied puzzle link to clipboard");
  };
  finishedNewGameBtn.onclick = nextGame;
  helpBtn.onclick = () => { setMenuOpen(false); showHelp(); };
  helpIconBtn.onclick = () => {
    markHelpLabelUsed();
    showGuide();
  };
  hintBtn.onclick = DIFFICULTY === "beginner" ? showMe : addDot;
  startOverBtn.onclick = startOver;
  $("#statsBtn").onclick = () => { setMenuOpen(false); showStats(); };
  $("#cbBtn").onclick = () => {
    colorblind = !colorblind;
    try { localStorage.setItem(CB_KEY, colorblind ? "1" : "0"); } catch (error) {
      console.warn("Could not save colour-blind preference", error);
      toast("Colour-blind preference could not be saved");
    }
    applyPalette();
  };
  window.addEventListener("storage", (event) => {
    if (event.storageArea !== localStorage) return;
    if (event.key === COMPLETED_KEY || event.key === null) {
      const latest = loadCompleted();
      if (latest) {
        completed = latest;
        updatePuzzleStatus();
      }
    }
    if (statsView && (event.key === ATTEMPTS_KEY || event.key === RESULTS_KEY || event.key === null)) {
      $("#statisticsContent").innerHTML = statsHTML(statsView === "result" ? resultVerdict() : "");
    }
  });
  window.addEventListener("hashchange", () => location.reload());
  window.addEventListener("resize", layout);
  window.visualViewport && window.visualViewport.addEventListener("resize", () => {
    if (window.visualViewport.scale === 1) layout();
  });

  applyPalette();
  reset();
  // Help never opens by itself; the ? button is highlighted until a new player opens the guide or solves a puzzle.
  let guideSeen = false;
  try {
    guideSeen = localStorage.getItem(GUIDE_SEEN_KEY) === "1";
  } catch (error) {
    console.warn("Could not check whether the picture guide was seen", error);
  }
  helpIconBtn.classList.toggle("attention", !guideSeen && Object.keys(completed).length === 0);
  setHelpLabel((DIFFICULTY === "beginner" || DIFFICULTY === "easy") && !helpLabelUsed());

  // Test hook (used by automated tests; harmless in production).
  window.__squaroku = { get state() { return state; }, pieces, get occ() { return occ; }, get layout() { return L; }, ANSWER, CLUES, TARGET, refresh, boardCells };
})();
