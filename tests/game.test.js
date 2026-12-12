const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PAGE_GAME_VERSION = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8")
  .match(/<script src="game\.js\?v=(\d+)"><\/script>/)[1];
// Black Squares is hidden in production but its code is kept, so tests enable it unless told otherwise.
function startGame(search, store = new Map(), { blackSquares = false, firstVisit = false, clock = null, previewStore = new Map(), pageVersion = PAGE_GAME_VERSION } = {}) {
  class Element {
    constructor() {
      this.style = { setProperty(name, value) { this[name] = String(value); } };
      this.dataset = {};
      this.children = [];
      this.listeners = {};
      this.attributes = {};
      this.hidden = false;
      this.clientWidth = 800;
      this.clientHeight = 750;
      const classes = new Set();
      this.classList = {
        add: (...names) => names.forEach((name) => classes.add(name)),
        remove: (...names) => names.forEach((name) => classes.delete(name)),
        contains: (name) => classes.has(name),
        toggle: (name, force) => {
          const enabled = force === undefined ? !classes.has(name) : force;
          if (enabled) classes.add(name); else classes.delete(name);
          return enabled;
        },
      };
    }
    appendChild(child) { this.children.push(child); }
    remove() {}
    setAttribute(name, value) { this.attributes[name] = String(value); }
    removeAttribute(name) { delete this.attributes[name]; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    removeEventListener(type, fn) {
      this.listeners[type] = (this.listeners[type] || []).filter((listener) => listener !== fn);
    }
    dispatch(type, data) {
      for (const listener of this.listeners[type] || []) listener(data);
    }
    getBoundingClientRect() {
      return { left: parseFloat(this.style.left) || 0, top: parseFloat(this.style.top) || 0 };
    }
    focus() {}
  }
  const elements = new Map();
  const documentListeners = {};
  const document = {
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, new Element());
      return elements.get(selector);
    },
    createElement() { return new Element(); },
    currentScript: { src: `https://example.test/game.js?v=${pageVersion}` },
    documentElement: new Element(),
    body: new Element(),
    addEventListener(type, fn) { (documentListeners[type] ||= []).push(fn); },
  };
  document.querySelector("#gameMenu").hidden = true;
  const window = new Element();
  window.confirm = () => true;
  const location = new URL(`https://example.test/${search}`);
  location.replace = (url) => { location.href = String(url); };
  const history = {
    replaceState(_state, _title, url) {
      location.href = String(url);
    },
  };
  const localStorage = {
    getItem: (key) => store.has(key) ? store.get(key) : null,
    setItem: (key, value) => store.set(key, value),
  };
  window.localStorage = localStorage;
  window.sessionStorage = {
    getItem: (key) => previewStore.has(key) ? previewStore.get(key) : null,
    setItem: (key, value) => previewStore.set(key, value),
    removeItem: (key) => previewStore.delete(key),
  };
  let shared;
  let now = 1000, frame;
  const timeouts = [];
  const context = vm.createContext({
    window, document, location, history, localStorage, URL, URLSearchParams, crypto: require("node:crypto").webcrypto,
    Date: clock ? class extends Date {
      constructor(...args) { super(...(args.length ? args : [clock.now])); }
      static now() { return clock.now; }
    } : Date,
    navigator: { clipboard: { writeText: async (text) => { shared = text; } } },
    performance: { now: () => now },
    requestAnimationFrame: (fn) => { frame = fn; return 1; }, cancelAnimationFrame() { frame = null; },
    setTimeout: (fn, delay) => { timeouts.push({ fn, delay }); return timeouts.length; },
    clearTimeout() {}, console,
  });
  for (const file of ["puzzle.js", "game.js"]) {
    if (file === "game.js") window.SQUAROKU_PUZZLE.blackSquares = blackSquares;
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context, { filename: file });
  }
  const click = (id) => document.querySelector(id).onclick();
  const move = (piece, row, col) => {
    const game = window.__squaroku;
    const rect = piece.el.getBoundingClientRect();
    const cs = piece.pos ? game.layout.cell : game.layout.tcell;
    const event = (clientX, clientY) => ({
      button: 0, pointerId: 1, pointerType: "mouse", clientX, clientY, preventDefault() {},
    });
    piece.el.dispatch("pointerdown", event(rect.left + cs / 2, rect.top + cs / 2));
    const x = game.layout.gx + (col + 0.5) * game.layout.cell;
    const y = game.layout.gy + (row + 0.5) * game.layout.cell;
    window.dispatch("pointermove", event(x, y));
    window.dispatch("pointerup", event(x, y));
  };
  const tap = (piece) => {
    const rect = piece.el.getBoundingClientRect();
    const event = { button: 0, pointerId: 1, pointerType: "mouse",
      clientX: rect.left + 5, clientY: rect.top + 5, preventDefault() {} };
    piece.el.dispatch("pointerdown", event);
    window.dispatch("pointerup", event);
  };
  if (!firstVisit && document.querySelector("#overlay").classList.contains("show")) click("#okBtn");
  return {
    game: window.__squaroku, window, document, location, localStorage, click, move, tap,
    press: (key) => (documentListeners.keydown || []).forEach((fn) => fn({ key, preventDefault() {} })),
    advanceTime: (ms) => { now += ms; if (frame) { const fn = frame; frame = null; fn(); } },
    runTimeout: (delay) => timeouts.find((timer) => timer.delay === delay).fn(),
    getShared: () => shared,
  };
}


test("cancelling a touch drag restores the piece without rotating it", () => {
  const { game, window, move } = startGame("?v=3&p=1");
  const piece = game.pieces[0];
  move(piece, 0, 0);
  const before = JSON.stringify({ pos: piece.pos, cells: piece.cells, occ: game.occ });
  const rect = piece.el.getBoundingClientRect();
  const event = (x, y) => ({
    button: 0, pointerId: 7, pointerType: "touch", clientX: x, clientY: y, preventDefault() {},
  });
  piece.el.dispatch("pointerdown", event(rect.left + 5, rect.top + 5));
  window.dispatch("pointermove", event(rect.left + 60, rect.top + 60));
  window.dispatch("pointercancel", event(rect.left + 60, rect.top + 60));
  assert.equal(JSON.stringify({ pos: piece.pos, cells: piece.cells, occ: game.occ }), before);
  assert.equal(piece.el.classList.contains("dragging"), false);
});


function countClueSolutions(game) {
  const N = 6;
  const blocked = game.occ.flat().reduce((mask, value, i) => value === -2 ? mask | (1n << BigInt(i)) : mask, 0n);
  const all = (1n << 36n) - 1n;
  const possibilities = game.pieces.map((piece) => {
    let cells = piece.def.cells;
    const seen = new Set(), placements = [];
    for (let turn = 0; turn < 4; turn++) {
      const minR = Math.min(...cells.map(([r]) => r));
      const minC = Math.min(...cells.map(([, c]) => c));
      const shape = cells.map(([r, c]) => [r - minR, c - minC]);
      const key = shape.map(([r, c]) => `${r},${c}`).sort().join(";");
      if (!seen.has(key)) {
        seen.add(key);
        for (let row = 0; row < N; row++) for (let col = 0; col < N; col++) {
          const abs = shape.map(([r, c]) => [r + row, c + col]);
          if (abs.some(([r, c]) => r >= N || c >= N)) continue;
          const mask = abs.reduce((m, [r, c]) => m | (1n << BigInt(r * N + c)), 0n);
          if (mask & blocked) continue;
          if (game.CLUES.some((clue) => Boolean(mask & (1n << BigInt(clue.i))) !== (clue.k === piece.i))) continue;
          placements.push(mask);
        }
      }
      cells = cells.map(([r, c]) => [c, -r]);
    }
    return placements;
  });
  let count = 0;
  function visit(occupied, used) {
    if (occupied === all) { count++; return; }
    let first = 0;
    while (occupied & (1n << BigInt(first))) first++;
    const bit = 1n << BigInt(first);
    for (let i = 0; i < possibilities.length && count < 2; i++) {
      if (used & (1 << i)) continue;
      for (const mask of possibilities[i]) {
        if ((mask & bit) && !(mask & occupied)) visit(occupied | mask, used | (1 << i));
        if (count >= 2) return;
      }
    }
  }
  visit(blocked, 0);
  return count;
}

test("previously saved data migrates without overwriting newer data", () => {
  const suffixes = ["colorblind", "hide-rotation-tip", "mode-history-v1",
    "completed-puzzles-v1", "stats-v1", "blocked-stats-v1"];
  const store = new Map([
    ["squzzler-colorblind", "1"],
    ["squzzler-hide-rotation-tip", "1"],
    ["squzzler-mode-history-v1", JSON.stringify({ mode: "classic", count: 2, prompted: 0 })],
    ["squzzler-completed-puzzles-v1", JSON.stringify({ "classic:3:1": true })],
    ["squzzler-stats-v1", JSON.stringify({ played: 2, wins: 2 })],
    ["squzzler-blocked-stats-v1", JSON.stringify({ played: 1, wins: 1 })],
  ]);
  const first = startGame("", store);
  assert.equal(first.location.href, "https://example.test/?difficulty=easy#1");
  for (const suffix of suffixes) {
    assert.equal(store.get(`squaroku-${suffix}`), store.get(`squzzler-${suffix}`));
  }
  store.set("squaroku-colorblind", "0");
  startGame("?p=2", store);
  assert.equal(store.get("squaroku-colorblind"), "0");
  assert.equal(store.get("squzzler-colorblind"), "1");
});

test("storage migration failure is reported without deleting previous data", () => {
  const store = new Map([["squzzler-colorblind", "1"]]);
  store.set = (key, value) => {
    if (key === "squaroku-colorblind") throw new Error("Storage unavailable");
    return Map.prototype.set.call(store, key, value);
  };
  const session = startGame("?p=1", store);
  assert.match(session.document.body.textContent, /could not be migrated/);
  assert.equal(store.get("squzzler-colorblind"), "1");
  assert.equal(store.has("squaroku-colorblind"), false);
});

test("legacy puzzle links are normalized to the current generation rules", () => {
  const examples = [
    "?p=1",
    "?v=1&p=1",
    "?v=2&p=1",
    "?mode=blocked&p=1",
    "?mode=blocked&v=1&p=1",
    "?mode=blocked&v=2&p=1",
  ];
  for (const search of examples) {
    const legacy = startGame(search);
    const mode = search.includes("mode=blocked") ? "mode=blocked&" : "";
    const current = startGame(`?${mode}v=3&p=1`);
    const snapshot = (game) => JSON.stringify({
      shapes: game.pieces.map((p) => p.def.shape), occ: game.occ, answer: game.ANSWER,
    });
    assert.equal(snapshot(legacy.game), snapshot(current.game));
    assert.equal(new URL(legacy.location.href).hash, "#1");
    assert.equal(new URL(legacy.location.href).search, "?difficulty=easy");
    assert.doesNotMatch(legacy.document.querySelector("#puzzleNumber").textContent, /Original/);
  }
});

test("varied puzzles have reproducible piece sets and a unique clue solution", () => {
  for (const mode of ["classic"]) {
    const sets = new Set(), layouts = new Set();
    let previousSet;
    for (let number = 1; number <= 12; number++) {
      const search = `?v=3&p=${number}${mode === "blocked" ? "&mode=blocked" : ""}`;
      const { game } = startGame(search);
      const pieceSet = game.pieces.map((p) => p.def.shape).sort().join("");
      sets.add(pieceSet);
      assert.notEqual(pieceSet, previousSet);
      assert.equal(pieceSet.includes("O"), number % 2 === 0);
      previousSet = pieceSet;
      const blocked = game.occ.flat().map((v, i) => v === -2 ? i : -1).filter((i) => i >= 0);
      layouts.add(blocked.join(","));
      assert.equal(blocked.length, mode === "blocked" ? 8 : 0);
      assert.equal(game.pieces.length, mode === "blocked" ? 7 : 9);
      assert.equal(countClueSolutions(game), 1);
      if (number === 1 || number === 12) {
        const repeat = startGame(search).game;
        assert.equal(JSON.stringify(repeat.pieces.map((p) => p.def)), JSON.stringify(game.pieces.map((p) => p.def)));
        assert.equal(JSON.stringify(repeat.occ), JSON.stringify(game.occ));
        assert.equal(JSON.stringify(repeat.ANSWER), JSON.stringify(game.ANSWER));
      }
    }
    assert.ok(sets.size >= 8, `only ${sets.size} different piece sets in ${mode}`);
    if (mode === "blocked") assert.ok(layouts.size >= 8);
  }
});

test("difficulty levels add deterministic clues without changing the original solutions", () => {
  const originalClues = [
    [0, 34, 13, 15, 22], [7, 2, 28, 0, 17], [35, 20, 25, 3, 12],
    [29, 33, 5, 12, 6], [19, 30, 2, 17, 10],
  ];
  for (let number = 1; number <= 5; number++) {
    let owner;
    for (const [level, count] of [["beginner", 18], ["easy", 14], ["medium", 10], ["hard", 7], ["expert", 5]]) {
      const session = startGame(`?difficulty=${level}#${number}`);
      const game = session.game;
      assert.equal(game.CLUES.length, count);
      assert.ok(originalClues[number - 1].every((index) => game.CLUES.some((clue) => clue.i === index)));
      assert.ok(game.CLUES.every((clue) => game.ANSWER.owner[clue.i] === clue.k));
      assert.equal(countClueSolutions(game), 1);
      if (owner) assert.equal(JSON.stringify(game.ANSWER.owner), owner);
      owner = JSON.stringify(game.ANSWER.owner);
      assert.equal(JSON.stringify(startGame(`?difficulty=${level}#${number}`).game.ANSWER), JSON.stringify(game.ANSWER));
    }
  }
  assert.deepEqual(Array.from(startGame("?difficulty=expert#6").game.ANSWER.clues), [13, 0, 24, 2, 21, 15]);
});

test("difficulty selection is accessible, locks during play until Start over, remembers the choice, and links override it", async () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  const session = startGame("#3", store);
  const selector = session.document.querySelector("#difficultySelect");
  const locked = () => [selector.disabled, session.document.querySelector("#difficultyWrap").classList.contains("locked")];
  assert.equal(selector.value, "easy");
  assert.equal(session.document.querySelector("#difficultyLabel").textContent, "Easy");
  assert.deepEqual(locked(), [false, false]);
  assert.deepEqual(selector.children.map((option) => [option.value, option.textContent]), [
    ["beginner", "Beginner · 18 starting dots"],
    ["easy", "Easy · 14 starting dots"],
    ["medium", "Medium · 10 starting dots"],
    ["hard", "Hard · 7+ starting dots"],
    ["expert", "Expert · 5+ starting dots"],
  ]);
  const select = (value) => { selector.value = value; selector.onchange(); };
  session.tap(session.game.pieces[0]);
  assert.deepEqual(locked(), [true, true]);
  select("hard");
  assert.equal(session.location.href, "https://example.test/?difficulty=easy#3");
  assert.equal(selector.value, "easy");
  assert.equal(session.document.querySelector("#difficultyLabel").textContent, "Easy");
  assert.equal(store.has("squaroku-difficulty-v1"), false);
  session.click("#difficultyWrap");
  assert.equal(session.document.querySelector("#toast").textContent, "Tap Start over to change the level");
  session.click("#startOverBtn");
  assert.deepEqual(locked(), [false, false]);
  session.window.confirm = () => false;
  select("hard");
  assert.equal(session.location.href, "https://example.test/?difficulty=hard#3");
  assert.equal(store.get("squaroku-difficulty-v1"), "hard");
  const switched = startGame("?difficulty=hard#3", store, { firstVisit: true });
  assert.equal(switched.document.querySelector("#overlay").classList.contains("show"), false);
  const oldSwitchLink = startGame("?difficulty=hard&level-change=1#3", store, { firstVisit: true });
  assert.equal(oldSwitchLink.location.href, "https://example.test/?difficulty=hard#3");
  assert.equal(startGame("", store).location.href, "https://example.test/?difficulty=hard#1");
  const linked = startGame("?difficulty=medium#3", store);
  await linked.click("#sharePuzzleBtn");
  assert.equal(linked.getShared(), "Squaroku #3 · Medium\nhttps://example.test/?difficulty=medium#3");
  assert.equal(store.get("squaroku-difficulty-v1"), "hard");
  assert.match(startGame("?difficulty=invalid#3").document.body.textContent, /invalid/);
});

test("an older cached page with newer game code reloads the current page once instead of breaking the board", () => {
  const gameVersion = fs.readFileSync(path.join(__dirname, "..", "game.js"), "utf8")
    .match(/const GAME_VERSION = "(\d+)";/)[1];
  assert.equal(PAGE_GAME_VERSION, gameVersion, "index.html must load the game.js version declared in game.js");
  const stale = startGame("?difficulty=beginner&level-change=1#3", new Map(), { firstVisit: true, pageVersion: "50" });
  assert.equal(stale.game, undefined);
  const refreshUrl = `https://example.test/?difficulty=beginner&level-change=1&updated=${gameVersion}#3`;
  assert.equal(stale.location.href, refreshUrl);
  const refreshed = startGame(`?difficulty=beginner&level-change=1&updated=${gameVersion}#3`, new Map(), { firstVisit: true });
  assert.equal(refreshed.location.href, "https://example.test/?difficulty=beginner#3");
  assert.equal(refreshed.game.pieces.length, 9);
  assert.equal(refreshed.document.querySelector("#overlay").classList.contains("show"), false);
  const stillStale = startGame(`?difficulty=beginner&level-change=1&updated=${gameVersion}#3`, new Map(), { pageVersion: "50" });
  assert.equal(stillStale.location.href, refreshUrl);
  assert.match(stillStale.document.body.textContent, /updated\. Please refresh/);
});

test("beginner Show me highlights the answer, works during a drag, and records its use", async () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  const session = startGame("?difficulty=beginner#1", store);
  const { game, document, window } = session;
  assert.equal(game.CLUES.length, 18);
  assert.equal(document.querySelector("#dotCount").textContent, "Show me");
  assert.equal(document.querySelector("#hintBtn").disabled, false);
  session.click("#hintBtn");
  const piece = game.pieces[0];
  assert.equal(piece.el.classList.contains("show-me-piece"), true);
  const markers = document.querySelector("#play").children.filter((child) => child.className === "show-me-cell");
  assert.equal(markers.length, 4);
  assert.match(document.querySelector("#toast").textContent, /outlined piece/);
  const rect = piece.el.getBoundingClientRect();
  const event = (x, y) => ({ button: 0, pointerId: 1, pointerType: "mouse", clientX: x, clientY: y, preventDefault() {} });
  piece.el.dispatch("pointerdown", event(rect.left + 5, rect.top + 5));
  window.dispatch("pointermove", event(rect.left + 30, rect.top + 30));
  assert.equal(piece.el.classList.contains("show-me-piece"), true);
  window.dispatch("pointerup", event(rect.left + 30, rect.top + 30));
  assert.equal(piece.el.classList.contains("show-me-piece"), false);
  session.click("#hintBtn");
  assert.equal(game.CLUES.length, 18);
  solveGame(session);
  session.runTimeout(900);
  assert.match(document.querySelector("#modal").innerHTML, /<span class="level-name band-beginner">Beginner<\/span> · 2 Show me hints/);
  assert.doesNotMatch(document.querySelector("#modal").innerHTML, /Dotless Expert|added dot/);
  assert.match(document.querySelector("#modal").innerHTML, /distribution-row current"[^>]*aria-label="18 total dots, Beginner: 1 solve"/);
  assert.equal(JSON.parse(store.get("squaroku-attempts-v1"))[0].showMeHints, 2);
  await session.click("#shareBtn");
  assert.match(session.getShared(), /Beginner ✅ 2 Show me hints/);
});

test("progress and puzzle navigation are separated by difficulty while statistics combine every level", () => {
  const store = new Map([
    ["squaroku-hide-rotation-tip", "1"],
    ["squaroku-completed-puzzles-v1", JSON.stringify({ "classic:3:8": true })],
    ["squaroku-dot-results-v1", JSON.stringify({ "classic:3:8": 2 })],
  ]);
  solveGame(startGame("?difficulty=easy#1", store));
  const hard = startGame("?difficulty=hard#1", store);
  assert.equal(hard.document.querySelector("#puzzleStatus").hidden, true);
  hard.click("#statsBtn");
  const stats = hard.document.querySelector("#modal").innerHTML;
  assert.doesNotMatch(stats, /Before difficulty levels|<h3>Hard<\/h3>/);
  assert.match(stats, /<b>2<\/b><span>Played/);
  assert.match(stats, /aria-label="7 total dots, Hard: 1 solve"/);
  assert.match(stats, /aria-label="14 total dots, Easy: 1 solve"/);
  hard.click("#okBtn");
  solveGame(hard);
  assert.equal(startGame("?difficulty=easy", store).location.hash, "#2");
  assert.equal(startGame("?difficulty=hard", store).location.hash, "#2");
  assert.equal(startGame("?difficulty=medium", store).location.hash, "#1");
  const legacy = startGame("?difficulty=hard#8", store);
  assert.equal(legacy.document.querySelector("#puzzleStatus").textContent, "Completed before levels");
  const completed = JSON.parse(store.get("squaroku-completed-puzzles-v1"));
  assert.deepEqual(completed, { "classic:3:8": true, "classic:3:easy:1": true, "classic:3:hard:1": true });
});

test("playing the same puzzle at another level is not a second distinct puzzle", () => {
  const store = new Map();
  const events = [];
  for (const search of ["?difficulty=easy#1", "?difficulty=hard#1", "?difficulty=hard#2"]) {
    const session = startGame(search, store);
    session.window.gtag = (...args) => events.push(args[1]);
    session.tap(session.game.pieces[0]);
  }
  assert.deepEqual(events, ["puzzle_started", "puzzle_started", "puzzle_started", "second_puzzle_started"]);
});

test("legacy completion records do not count as completed current-version puzzles", () => {
  const store = new Map([
    ["squaroku-completed-puzzles-v1", JSON.stringify({ "classic:2:1": true })],
  ]);
  const old = startGame("?v=2&p=1", store);
  assert.equal(new URL(old.location.href).hash, "#1");
  assert.equal(old.document.querySelector("#puzzleStatus").hidden, true);
  old.click("#newGameBtn");
  assert.equal(String(old.location.href), "https://example.test/?difficulty=easy#2");
  const home = startGame("", store);
  assert.equal(home.location.href, "https://example.test/?difficulty=easy#1");
  assert.equal(home.document.querySelector("#puzzleStatus").hidden, true);
  assert.deepEqual(JSON.parse(store.get("squaroku-completed-puzzles-v1")), { "classic:2:1": true });
});

function solveGame(session) {
  session.game.pieces.forEach((piece, i) => {
    const cells = session.game.TARGET[i];
    const row = Math.min(...cells.map(([r]) => r));
    const col = Math.min(...cells.map(([, c]) => c));
    piece.cells = cells.map(([r, c]) => [r - row, c - col]);
    session.move(piece, row, col);
    if (session.document.querySelector("#overlay").classList.contains("show")) session.click("#rotationTipOk");
  });
  assert.equal(session.game.state, "won");
}

test("first-run preview isolates progress, persists across puzzles, and restarts fresh", async () => {
  const store = new Map([
    ["squaroku-completed-puzzles-v1", JSON.stringify({ "classic:3:1": true, "classic:3:2": true })],
    ["squaroku-colorblind", "1"],
    ["squaroku-hide-rotation-tip", "1"],
  ]);
  const before = [...store];
  const previewStore = new Map([["unrelated", "keep"], ["squaroku-first-run-preview-v1", "old preview"]]);
  const preview = startGame("?first-run=1#99", store, { firstVisit: true, previewStore });
  assert.equal(preview.location.href, "https://example.test/?first-run=preview&difficulty=easy#1");
  assert.equal(preview.document.querySelector("#overlay").classList.contains("show"), false);
  assert.equal(preview.document.querySelector("#helpIconBtn").classList.contains("attention"), true);
  assert.equal(preview.document.querySelector("#puzzleStatus").hidden, true);
  assert.equal(preview.document.querySelector("#cbBtn").attributes["aria-pressed"], "false");
  const events = [];
  preview.window.gtag = (...args) => events.push(args);
  solveGame(preview);
  assert.deepEqual(events, []);
  await preview.click("#sharePuzzleBtn");
  assert.equal(preview.getShared(), "Squaroku #1 · Easy\nhttps://example.test/?difficulty=easy#1");
  preview.runTimeout(900);
  await preview.click("#shareBtn");
  assert.match(preview.getShared(), /https:\/\/example\.test\/\?difficulty=easy#1$/);
  assert.deepEqual([...store], before);

  const next = startGame("?first-run=preview#2", store, { firstVisit: true, previewStore });
  assert.equal(next.document.querySelector("#puzzleNumber").textContent, "Puzzle #2");
  assert.equal(next.document.querySelector("#helpIconBtn").classList.contains("attention"), false);
  next.click("#statsBtn");
  assert.match(next.document.querySelector("#modal").innerHTML, /<b>1<\/b><span>Played/);
  const restarted = startGame("?first-run=1", store, { firstVisit: true, previewStore });
  assert.equal(restarted.document.querySelector("#puzzleNumber").textContent, "Puzzle #1");
  assert.equal(restarted.document.querySelector("#puzzleStatus").hidden, true);
  assert.equal(restarted.document.querySelector("#helpIconBtn").classList.contains("attention"), true);
  restarted.click("#statsBtn");
  assert.match(restarted.document.querySelector("#modal").innerHTML, /<b>0<\/b><span>Played/);
  assert.equal(previewStore.get("unrelated"), "keep");
  assert.deepEqual([...store], before);
});

test("first-run preview reports unavailable session storage without changing saved progress", () => {
  const store = new Map([["squaroku-completed-puzzles-v1", '{"classic:3:1":true}']]);
  const previewStore = new Map();
  previewStore.delete = () => { throw new Error("Storage unavailable"); };
  const preview = startGame("?first-run=1", store, { previewStore });
  assert.match(preview.document.body.textContent, /could not access browser storage/);
  assert.equal(store.get("squaroku-completed-puzzles-v1"), '{"classic:3:1":true}');
});

test("analytics records attempts, solves and the first second distinct puzzle", () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  const events = [];
  const startTracked = (number) => {
    const session = startGame(`#${number}`, store);
    session.window.gtag = (...args) => events.push(JSON.parse(JSON.stringify(args)));
    return session;
  };
  const first = startTracked(7);
  assert.deepEqual(events, []);
  first.click("#hintBtn");
  first.click("#hintBtn");
  solveGame(first);
  assert.deepEqual(events, [
    ["event", "puzzle_started", { difficulty: "easy" }],
    ["event", "puzzle_completed", { added_dots: 2, difficulty: "easy", show_me_hints: 0 }],
  ]);
  const replay = startTracked(7);
  solveGame(replay);
  assert.deepEqual(events.slice(2), [
    ["event", "puzzle_started", { difficulty: "easy" }],
    ["event", "puzzle_completed", { added_dots: 0, difficulty: "easy", show_me_hints: 0 }],
  ]);
  const second = startTracked(2);
  second.tap(second.game.pieces[0]);
  assert.deepEqual(events.slice(4), [
    ["event", "puzzle_started", { difficulty: "easy" }],
    ["event", "second_puzzle_started", {}],
  ]);
  startTracked(3).click("#hintBtn");
  assert.equal(events.filter((event) => event[1] === "second_puzzle_started").length, 1);
});

test("second puzzle analytics uses saved completion history and works without analytics", () => {
  const store = new Map([["squaroku-completed-puzzles-v1", JSON.stringify({ "classic:3:8": true })]]);
  const second = startGame("#3", store);
  const events = [];
  second.window.gtag = (...args) => events.push(args[1]);
  second.click("#hintBtn");
  assert.deepEqual(events, ["puzzle_started", "second_puzzle_started"]);
  const next = startGame("#4", store);
  next.click("#hintBtn");
  assert.equal(next.game.state, "running");
});

test("solved puzzle history resumes at an unsolved puzzle and supports replay and browsing", () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  const first = startGame("?v=3&p=1", store);
  assert.equal(first.document.querySelector("#puzzleNumber").textContent, "Puzzle #1");
  assert.equal(first.document.querySelector("#puzzleStatus").hidden, true);
  assert.equal(first.document.querySelector("#prevPuzzleBtn").disabled, true);
  solveGame(first);
  assert.equal(first.document.querySelector("#puzzleStatus").hidden, false);
  assert.deepEqual(JSON.parse(store.get("squaroku-completed-puzzles-v1")), { "classic:3:easy:1": true });

  const home = startGame("", store);
  assert.equal(home.location.href, "https://example.test/?difficulty=easy#2");
  assert.equal(home.document.querySelector("#puzzleStatus").hidden, true);
  home.click("#prevPuzzleBtn");
  assert.equal(String(home.location.href), "https://example.test/?difficulty=easy#1");
  const replay = startGame("?v=3&p=1", store);
  assert.equal(replay.document.querySelector("#puzzleStatus").hidden, false);
  assert.equal(replay.game.state, "ready");
  replay.click("#nextPuzzleBtn");
  assert.equal(String(replay.location.href), "https://example.test/?difficulty=easy#2");

  solveGame(startGame("?v=3&p=2", store));
  const unfinished = startGame("?v=3&p=3", store);
  unfinished.move(unfinished.game.pieces[0], 0, 0);
  unfinished.advanceTime(600000);
  assert.equal(unfinished.game.state, "running");
  assert.equal(unfinished.document.querySelector("#puzzleStatus").hidden, true);
  assert.equal(startGame("", store).location.href, "https://example.test/?difficulty=easy#3");
  assert.equal(startGame("?mode=blocked", store).location.href, "https://example.test/?difficulty=easy#3");
});

test("browsing confirms before abandoning an active puzzle", () => {
  const session = startGame("?v=3&p=2");
  session.move(session.game.pieces[0], 0, 0);
  session.window.confirm = () => false;
  session.click("#prevPuzzleBtn");
  assert.equal(session.location.href, "https://example.test/?difficulty=easy#2");
  session.window.confirm = () => true;
  session.click("#prevPuzzleBtn");
  assert.equal(String(session.location.href), "https://example.test/?difficulty=easy#1");
});

test("solves in another open tab are retained and shared links use the puzzle fragment", async () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  const first = startGame("?v=3&p=1", store);
  const second = startGame("?v=3&p=2", store);
  solveGame(first);
  solveGame(second);
  const progress = JSON.parse(store.get("squaroku-completed-puzzles-v1"));
  assert.ok(progress["classic:3:easy:1"]);
  assert.ok(progress["classic:3:easy:2"]);
  second.runTimeout(900);
  await second.click("#shareBtn");
  assert.match(second.getShared(), /https:\/\/example\.test\/\?difficulty=easy#2/);
});

test("completion changes in another tab update the badge without interrupting play", () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  const active = startGame("#1", store);
  const other = startGame("#1", store);
  active.click("#hintBtn");
  solveGame(other);
  active.window.dispatch("storage", { key: "squaroku-completed-puzzles-v1", storageArea: active.localStorage });
  assert.equal(active.document.querySelector("#puzzleStatus").hidden, false);
  assert.equal(active.document.querySelector(".puzzle-label").title, "Puzzle #1 · Completed");
  assert.equal(active.game.state, "running");
  assert.equal(active.document.querySelector("#dotCount").textContent, "1");
  store.delete("squaroku-completed-puzzles-v1");
  active.window.dispatch("storage", { key: null, storageArea: active.localStorage });
  assert.equal(active.document.querySelector("#puzzleStatus").hidden, true);
  assert.equal(active.game.state, "running");
});

test("open statistics and result screens update when another tab records an attempt", () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  const stats = startGame("#1", store);
  stats.click("#statsBtn");
  const result = startGame("#2", store);
  solveGame(result);
  result.runTimeout(900);
  solveGame(startGame("#3", store));
  for (const session of [stats, result]) {
    session.window.dispatch("storage", { key: "squaroku-attempts-v1", storageArea: session.localStorage });
    const updated = session.document.querySelector("#statisticsContent").innerHTML;
    assert.match(updated, /<b>2<\/b><span>Played/);
    assert.match(updated, /14 total dots, Easy: 2 solves/);
  }
  assert.match(result.document.querySelector("#statisticsContent").innerHTML, /You used/);
  assert.equal(typeof result.document.querySelector("#againBtn").onclick, "function");
  stats.click("#okBtn");
  stats.document.querySelector("#statisticsContent").innerHTML = "closed";
  stats.window.dispatch("storage", { key: "squaroku-attempts-v1", storageArea: stats.localStorage });
  assert.equal(stats.document.querySelector("#statisticsContent").innerHTML, "closed");
});

test("legacy fingerprints migrate to identifiers and only matching numbers are marked completed", () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  store.set("squaroku-completed-puzzles-v1", JSON.stringify({
    "classic:3:99": "same old fingerprint",
    "blocked:1:2": "another old fingerprint",
    "classic:3:3": true,
  }));
  const first = startGame("?v=3&p=1", store);
  assert.deepEqual(JSON.parse(store.get("squaroku-completed-puzzles-v1")), {
    "classic:3:99": true,
    "blocked:1:2": true,
    "classic:3:3": true,
  });
  first.click("#newGameBtn");
  assert.equal(String(first.location.href), "https://example.test/?difficulty=easy#2");
  const home = startGame("", store);
  assert.equal(home.location.href, "https://example.test/?difficulty=easy#1");
  solveGame(home);
  assert.equal(startGame("", store).location.href, "https://example.test/?difficulty=easy#2");
  assert.equal(startGame("?v=3&p=2", store).document.querySelector("#puzzleStatus").hidden, true);
  assert.equal(startGame("?v=3&p=99", store).document.querySelector("#puzzleStatus").hidden, false);
  assert.equal(startGame("?mode=blocked&p=2", store).document.querySelector("#puzzleStatus").hidden, true);
  const second = startGame("?v=3&p=2", store);
  second.click("#newGameBtn");
  assert.equal(String(second.location.href), "https://example.test/?difficulty=easy#3");
});

test("failed migration keeps old history and reports the storage error", () => {
  const key = "squaroku-completed-puzzles-v1";
  const original = JSON.stringify({ "classic:3:1": "old fingerprint" });
  const store = new Map([[key, original]]);
  store.set = (name, value) => {
    if (name === key) throw new Error("Storage unavailable");
    return Map.prototype.set.call(store, name, value);
  };
  const session = startGame("", store);
  assert.equal(session.location.href, "https://example.test/?difficulty=easy#1");
  assert.equal(store.get(key), original);
  assert.match(session.document.querySelector("#toast").textContent, /could not be updated/);
});

test("invalid saved puzzle history is reported and not overwritten", () => {
  const store = new Map([
    ["squaroku-hide-rotation-tip", "1"],
    ["squaroku-completed-puzzles-v1", "{invalid"],
  ]);
  const session = startGame("?v=3&p=1", store);
  solveGame(session);
  assert.equal(store.get("squaroku-completed-puzzles-v1"), "{invalid");
  assert.match(session.document.querySelector("#toast").textContent, /could not be saved/);
});

test("clues show a cross for wrong pieces and restore their marker when uncovered", () => {
  for (const search of ["?p=1", "?mode=blocked&p=1"]) {
    const { game, click } = startGame(search);
    const clue = game.CLUES[0];
    const setOwner = (owner) => {
      game.occ[clue.r][clue.c] = owner;
      game.refresh();
    };
    setOwner((clue.k + 1) % game.pieces.length);
    assert.equal(clue.el.textContent, "✕");
    assert.equal(clue.el.classList.contains("bad"), true);
    assert.equal(clue.el.classList.contains("ok"), false);
    click("#cbBtn");
    assert.equal(clue.el.textContent, "✕");
    setOwner(-1);
    assert.equal(clue.el.classList.contains("bad"), false);
    assert.notEqual(clue.el.textContent, "✕");
    click("#cbBtn");
    assert.equal(clue.el.textContent, "");
    setOwner(clue.k);
    assert.equal(clue.el.textContent, "");
    assert.equal(clue.el.classList.contains("ok"), true);
    assert.equal(clue.el.classList.contains("bad"), false);
    click("#cbBtn");
    assert.equal(clue.el.textContent, "");
  }
});

test("correct clues use the piece colour and a contrasting outline in both palettes", () => {
  const { game, window, click } = startGame("#1");
  const clue = game.CLUES[0];
  for (const palette of [window.SQUAROKU_PUZZLE.palettes.normal, window.SQUAROKU_PUZZLE.palettes.colorblind]) {
    for (let i = 0; i < palette.length; i++) {
      clue.k = i;
      game.occ[clue.r][clue.c] = i;
      game.refresh();
      assert.equal(clue.el.classList.contains("ok"), true);
      assert.equal(clue.el.textContent, "");
      assert.equal(clue.el.style.background, palette[i].bg);
      const channels = palette[i].bg.slice(1).match(/../g).map((hex) => {
        const c = parseInt(hex, 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
      const outline = clue.el.style["--clue-outline"];
      assert.ok(outline === "#000" || outline === "#fff");
      const contrast = outline === "#000" ? (luminance + 0.05) / 0.05 : 1.05 / (luminance + 0.05);
      assert.ok(contrast >= 4.5, `${palette[i].bg} against ${outline}: ${contrast}`);
    }
    click("#cbBtn");
  }
});

test("rotation reminder pauses the game after five different pieces", () => {
  for (const search of ["?p=1", "?mode=blocked&p=1"]) {
    const { game, document, click, move, advanceTime } = startGame(search);
    const overlay = document.querySelector("#overlay");
    for (let i = 0; i < 4; i++) move(game.pieces[i], 0, 0);
    move(game.pieces[0], 0, 0);
    assert.equal(overlay.classList.contains("show"), false);
    advanceTime(60000);
    move(game.pieces[4], 0, 0);
    assert.equal(overlay.classList.contains("show"), true);
    assert.match(document.querySelector("#modal").innerHTML, /Rotate pieces/);
    assert.equal(document.querySelector("#app").inert, true);
    const clueCount = game.CLUES.length;
    click("#hintBtn");
    move(game.pieces[5], 0, 0);
    assert.equal(game.CLUES.length, clueCount);
    assert.equal(game.pieces[5].pos, null);
    advanceTime(240000);
    assert.equal(game.state, "running");
    click("#rotationTipOk");
    assert.equal(document.querySelector("#app").inert, false);
    assert.equal(overlay.classList.contains("show"), false);
    advanceTime(1600);
    move(game.pieces[5], 0, 0);
    assert.equal(overlay.classList.contains("show"), false);
  }
});

test("dismissing the reminder via its backdrop resumes play", () => {
  const { game, document, move, advanceTime } = startGame("?p=1");
  for (let i = 0; i < 5; i++) move(game.pieces[i], 0, 0);
  const overlay = document.querySelector("#overlay");
  advanceTime(240000);
  overlay.dispatch("click", { target: overlay });
  assert.equal(overlay.classList.contains("show"), false);
  assert.equal(document.querySelector("#app").inert, false);
  advanceTime(180000);
  assert.equal(game.state, "running");
  assert.equal(document.querySelector("#dotCount").textContent, "Add dot");
});

test("rotating before five pieces prevents the reminder appearing", () => {
  const { game, document, tap, move, runTimeout } = startGame("?p=1");
  tap(game.pieces[0]);
  runTimeout(280);
  for (let i = 1; i < 6; i++) move(game.pieces[i], 0, 0);
  assert.equal(document.querySelector("#overlay").classList.contains("show"), false);
});

test("don't show again persists across games and modes", () => {
  const store = new Map();
  const first = startGame("?p=1", store);
  for (let i = 0; i < 5; i++) first.move(first.game.pieces[i], 0, 0);
  first.click("#rotationTipNever");
  assert.equal(store.get("squaroku-hide-rotation-tip"), "1");
  const next = startGame("?mode=blocked&p=2", store);
  for (let i = 0; i < 6; i++) next.move(next.game.pieces[i], 0, 0);
  assert.equal(next.document.querySelector("#overlay").classList.contains("show"), false);
});

test("a fifth tap rotates instead of interrupting the gesture with a reminder", () => {
  const { game, document, move, tap, runTimeout } = startGame("?p=1");
  for (let i = 0; i < 4; i++) move(game.pieces[i], 0, 0);
  tap(game.pieces[4]);
  assert.equal(document.querySelector("#overlay").classList.contains("show"), false);
  runTimeout(280);
  assert.equal(document.querySelector("#overlay").classList.contains("show"), false);
});

test("matching clue circle does not imply the piece is in its final position", () => {
  for (const search of ["?p=1", "?mode=blocked&p=1"]) {
    const { game, move } = startGame(search);
    let placement;
    for (const clue of game.CLUES) {
      const piece = game.pieces[clue.k];
      for (const [dr, dc] of piece.cells) {
        const row = clue.r - dr, col = clue.c - dc;
        const cells = piece.cells.map(([r, c]) => [row + r, col + c]);
        if (cells.every(([r, c]) => r >= 0 && r < 6 && c >= 0 && c < 6 && game.occ[r][c] === -1)
            && cells.some(([r, c]) => game.ANSWER.owner[r * 6 + c] !== clue.k)) {
          placement = { clue, piece, row, col };
          break;
        }
      }
      if (placement) break;
    }
    assert.ok(placement);
    move(placement.piece, placement.row, placement.col);
    assert.equal(placement.clue.el.textContent, "");
    assert.equal(placement.clue.el.classList.contains("ok"), true);
    assert.equal(game.state, "running");
  }
});



test("a finished board offers a new game or a replay", () => {
  const session = startGame("?p=2");
  const { game, click, document, runTimeout, location, move } = session;
  solveGame(session);
  assert.equal(document.querySelector("#finishedNewGameBtn").hidden, false);
  assert.equal(document.querySelector("#tools").hidden, true);
  runTimeout(900);
  click("#viewBoardBtn");
  assert.equal(document.querySelector("#overlay").classList.contains("show"), false);
  click("#finishedNewGameBtn");
  assert.equal(String(location.href), "https://example.test/?difficulty=easy#3");
  click("#againBtn");
  assert.equal(game.state, "ready");
  assert.equal(document.querySelector("#finishedNewGameBtn").hidden, true);
  assert.equal(document.querySelector("#tools").hidden, false);
  assert.equal(document.querySelector("#dotCount").textContent, "Add dot");
  assert.equal(document.querySelector("#hintBtn").classList.contains("has-count"), false);
  assert.equal(document.querySelector("#hintBtn").attributes["aria-label"], "Add a clue dot; 0 added dots");
  for (const i of [0, 2, 3, 4]) move(game.pieces[i], 0, 0);
  assert.equal(document.querySelector("#overlay").classList.contains("show"), false);
  move(game.pieces[5], 0, 0);
  assert.equal(document.querySelector("#overlay").classList.contains("show"), true);
});
test("games open ready without a splash and instructions remain in the menu", () => {
  for (const search of ["?p=1", "?mode=blocked&p=1"]) {
    const { game, document, click, move } = startGame(search);
    assert.equal(game.state, "ready");
    assert.equal(document.querySelector("#overlay").classList.contains("show"), false);
    click("#newGameBtn");
    assert.equal(game.state, "ready");
    click("#helpBtn");
    assert.match(document.querySelector("#modal").innerHTML, /How to play/);
    click("#okBtn");
    move(game.pieces[1], 0, 0);
    assert.equal(game.state, "running");
  }
});

test("the ? button opens a six-step picture guide before and during play", () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  const session = startGame("#1", store);
  const { game, document, click, move, press } = session;
  const events = [];
  session.window.gtag = (_type, name, parameters) => { if (name.startsWith("guide_")) events.push([name, { ...parameters }]); };
  const overlay = document.querySelector("#overlay");
  const activeSteps = () => [0, 1, 2, 3, 4, 5].filter((k) => document.querySelector(`#guideSlide${k}`).classList.contains("active"));
  assert.equal(document.querySelector("#helpIconBtn").classList.contains("attention"), true);
  click("#helpIconBtn");
  assert.equal(overlay.classList.contains("show"), true);
  assert.equal(overlay.classList.contains("guide-screen"), true);
  assert.equal(document.querySelector("#app").inert, true);
  const html = document.querySelector("#modal").innerHTML;
  assert.equal(html.match(/class="guide-slide"/g).length, 6);
  for (const title of ["Drag pieces onto the board", "Fill the whole board", "Match the dots", "Tap to turn",
    "Right dot, wrong place?", "Stuck? Tap Add dot"]) assert.ok(html.includes(`<h3>${title}</h3>`), title);
  assert.equal(document.querySelector("#helpIconBtn").classList.contains("attention"), false);
  assert.equal(store.get("squaroku-guide-seen-v1"), "1");
  assert.deepEqual(activeSteps(), [0]);
  assert.equal(document.querySelector("#guideBack").disabled, true);
  assert.equal(document.querySelector("#guideDot0").attributes["aria-current"], "step");
  click("#guideNext");
  assert.deepEqual(activeSteps(), [1]);
  assert.equal(document.querySelector("#guideBack").disabled, false);
  assert.equal(document.querySelector("#guideSlide0").attributes["aria-hidden"], "true");
  assert.equal(document.querySelector("#guideDot0").attributes["aria-current"], undefined);
  click("#guideBack");
  assert.deepEqual(activeSteps(), [0]);
  press("ArrowRight");
  press("ArrowRight");
  assert.deepEqual(activeSteps(), [2]);
  press("ArrowLeft");
  assert.deepEqual(activeSteps(), [1]);
  click("#guideDot5");
  assert.deepEqual(activeSteps(), [5]);
  assert.equal(document.querySelector("#guideNext").textContent, "LET'S PLAY");
  click("#guideDot4");
  click("#guideDot5");
  click("#guideNext");
  assert.equal(overlay.classList.contains("show"), false);
  assert.equal(overlay.classList.contains("guide-screen"), false);
  assert.equal(document.querySelector("#app").inert, false);
  assert.deepEqual(events, [["guide_opened", { difficulty: "easy" }], ["guide_finished", { difficulty: "easy" }]]);

  move(game.pieces[1], 0, 0);
  assert.equal(game.state, "running");
  click("#helpIconBtn");
  assert.deepEqual(activeSteps(), [0]);
  assert.equal(document.querySelector("#guideNext").textContent, "NEXT");
  press("Escape");
  assert.equal(overlay.classList.contains("show"), false);
  click("#helpIconBtn");
  click("#guideClose");
  assert.equal(overlay.classList.contains("show"), false);
  assert.equal(game.state, "running");
  assert.deepEqual(events.map(([name]) => name), ["guide_opened", "guide_finished", "guide_opened", "guide_opened"]);
  click("#helpBtn");
  assert.match(document.querySelector("#modal").innerHTML, /<h2 id="helpTitle">How to play<\/h2>/);
  assert.equal(overlay.classList.contains("guide-screen"), false);
  click("#okBtn");
});

test("the picture guide shows Show me in Beginner and the ? is highlighted only for new players", () => {
  const beginner = startGame("?difficulty=beginner#1");
  beginner.click("#helpIconBtn");
  const html = beginner.document.querySelector("#modal").innerHTML;
  assert.ok(html.includes("<h3>Stuck? Tap Show me</h3>"));
  assert.doesNotMatch(html, /Add dot/);
  const attention = (entries) => startGame("#1", new Map(entries), { firstVisit: true })
    .document.querySelector("#helpIconBtn").classList.contains("attention");
  assert.equal(attention([]), true);
  assert.equal(attention([["squaroku-guide-seen-v1", "1"]]), false);
  assert.equal(attention([["squaroku-completed-puzzles-v1", JSON.stringify({ "classic:3:easy:2": true })]]), false);
  const session = startGame("#1", new Map([["squaroku-hide-rotation-tip", "1"]]));
  assert.equal(session.document.querySelector("#helpIconBtn").classList.contains("attention"), true);
  solveGame(session);
  assert.equal(session.document.querySelector("#helpIconBtn").classList.contains("attention"), false);
});

test("Beginner and Easy label the ? How to play until it is first tapped in a browser session", () => {
  const labelled = (session) => session.document.querySelector("#helpIconBtn").classList.contains("labelled");
  const store = new Map();
  const browserSession = new Map(); // backs sessionStorage
  const open = (search, sessionStore = browserSession) => startGame(search, store, { previewStore: sessionStore });
  const easy = open("?difficulty=easy#1");
  assert.equal(labelled(easy), true);
  assert.equal(easy.document.querySelector("header").classList.contains("help-labelled"), true);
  assert.equal(labelled(open("?difficulty=beginner#1")), true);
  assert.equal(labelled(open("?difficulty=medium#1")), false);
  assert.equal(labelled(open("?difficulty=hard#1")), false);
  assert.equal(labelled(open("?difficulty=expert#1")), false);

  easy.click("#helpIconBtn");
  assert.equal(easy.document.querySelector("#overlay").classList.contains("guide-screen"), true);
  assert.equal(labelled(easy), false);
  assert.equal(easy.document.querySelector("header").classList.contains("help-labelled"), false);
  easy.click("#guideClose");
  assert.equal(labelled(easy), false);
  assert.equal(labelled(open("?difficulty=easy#2")), false);
  assert.equal(labelled(open("?difficulty=beginner#2")), false);
  assert.equal(labelled(open("?difficulty=easy#2", new Map())), true);

  const previewSession = new Map();
  const preview = startGame("?first-run=1", store, { firstVisit: true, previewStore: previewSession });
  assert.equal(labelled(preview), true);
  preview.click("#helpIconBtn");
  preview.click("#guideClose");
  assert.equal(labelled(open("?first-run=preview#2", previewSession)), false);
  assert.equal(labelled(open("?first-run=1", previewSession)), true);
  assert.equal(previewSession.has("squaroku-help-label-used"), false);
});

// Finds a piece with two spots where it covers one of its own dots without matching the answer.
function misplacedSpots(game) {
  const n = Math.sqrt(game.ANSWER.owner.length);
  for (const piece of game.pieces) {
    const target = new Set(game.TARGET[piece.i].map(([r, c]) => r * n + c));
    const spots = [];
    for (const clue of game.CLUES.filter((cl) => cl.k === piece.i)) {
      for (const [dr, dc] of piece.cells) {
        const row = clue.r - dr, col = clue.c - dc;
        const cells = piece.cells.map(([r, c]) => [row + r, col + c]);
        if (cells.some(([r, c]) => r < 0 || c < 0 || r >= n || c >= n)) continue;
        if (cells.every(([r, c]) => target.has(r * n + c))) continue;
        if (!spots.some(([r, c]) => r === row && c === col)) spots.push([row, col]);
      }
    }
    if (spots.length >= 2) return { piece, spots };
  }
  throw new Error("no misplaced spots found");
}

// Moving a piece onto the spot it already occupies is a tap, so alternate between two spots.
function shuffleBetween(session, piece, spots) {
  let at = spots.findIndex(([r, c]) => piece.pos?.r === r && piece.pos?.c === c);
  return () => {
    at = (at + 1) % spots.length;
    const [row, col] = spots[at];
    session.move(piece, row, col);
    assert.equal(piece.pos?.r, row);
    assert.equal(piece.pos?.c, col);
  };
}

test("a stuck new player is told once that a piece on its dot can still be in the wrong place", () => {
  const tip = /cover its dot and still be in the wrong place/;
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  const session = startGame("#1", store);
  const toastText = () => session.document.querySelector("#toast").textContent || "";
  const { piece, spots } = misplacedSpots(session.game);
  const shuffle = shuffleBetween(session, piece, spots.slice(0, 2));
  for (let i = 0; i < 4 && !tip.test(toastText()); i++) shuffle();
  assert.match(toastText(), tip);
  session.document.querySelector("#toast").textContent = "";
  for (let i = 0; i < 8; i++) shuffle();
  assert.doesNotMatch(toastText(), tip);
  assert.match(toastText(), /Stuck\? Use Add dot/);

  const experienced = startGame("#1", new Map([
    ["squaroku-hide-rotation-tip", "1"],
    ["squaroku-completed-puzzles-v1", JSON.stringify(Object.fromEntries([2, 3, 4, 5, 6].map((n) => [`classic:3:easy:${n}`, true])))],
  ]));
  const wrong = misplacedSpots(experienced.game);
  const shuffleExperienced = shuffleBetween(experienced, wrong.piece, wrong.spots.slice(0, 2));
  for (let i = 0; i < 5; i++) shuffleExperienced();
  assert.doesNotMatch(experienced.document.querySelector("#toast").textContent || "", tip);

  const correct = startGame("#1", store);
  const owned = correct.game.pieces.find((p) => correct.game.CLUES.some((cl) => cl.k === p.i));
  const cells = correct.game.TARGET[owned.i];
  const row = Math.min(...cells.map(([r]) => r));
  const col = Math.min(...cells.map(([, c]) => c));
  owned.cells = cells.map(([r, c]) => [r - row, c - col]);
  correct.move(owned, row, col);
  for (let i = 0; i < 4; i++) {
    correct.move(owned, 20, 0); // dropped below the board, back to the tray
    assert.equal(owned.pos, null);
    correct.move(owned, row, col);
    assert.equal(owned.pos?.r, row);
  }
  assert.doesNotMatch(correct.document.querySelector("#toast").textContent || "", tip);
});

test("only newly added dots shimmer briefly", () => {
  const { game, click, runTimeout } = startGame("?v=3&p=1");
  assert.ok(game.CLUES.every((cl) => !cl.el.classList.contains("shimmer")));
  const initial = game.CLUES.length;
  click("#hintBtn");
  assert.equal(game.CLUES.length, initial + 1);
  const added = game.CLUES[initial];
  assert.equal(added.el.classList.contains("shimmer"), true);
  assert.ok(game.CLUES.slice(0, initial).every((cl) => !cl.el.classList.contains("shimmer")));
  runTimeout(500);
  assert.equal(added.el.classList.contains("shimmer"), false);
});



test("added dots move the level, and Start over clears the board and dots and unlocks the chosen level in the same attempt", async () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  const session = startGame("?difficulty=expert#6", store);
  const { game, document, click } = session;
  const events = [];
  session.window.gtag = (...args) => events.push(args[1]);
  const startOverBtn = document.querySelector("#startOverBtn");
  const selector = document.querySelector("#difficultySelect");
  const level = () => [document.querySelector("#difficultyLabel").textContent, selector.value, selector.disabled];
  const toastText = () => document.querySelector("#toast").textContent;
  assert.equal(game.CLUES.length, 6);
  assert.equal(startOverBtn.disabled, true);
  click("#hintBtn");
  assert.equal(game.CLUES.length, 7);
  assert.equal(toastText(), "Extra dot added · now Hard");
  assert.deepEqual(level(), ["Hard", "hard", true]);
  assert.equal(startOverBtn.disabled, false);
  const piece = game.pieces[0];
  const cells = game.TARGET[0];
  const row = Math.min(...cells.map(([r]) => r));
  const col = Math.min(...cells.map(([, c]) => c));
  piece.cells = cells.map(([r, c]) => [r - row, c - col]);
  session.move(piece, row, col);
  assert.ok(piece.pos);
  click("#startOverBtn");
  assert.equal(game.state, "ready");
  assert.ok(game.pieces.every((p) => !p.pos));
  assert.ok(game.occ.flat().every((v) => v < 0));
  assert.equal(game.CLUES.length, 6);
  assert.equal(document.querySelector("#dotCount").textContent, "Add dot");
  assert.deepEqual(level(), ["Expert", "expert", false]);
  assert.equal(startOverBtn.disabled, true);

  click("#hintBtn");
  assert.equal(toastText(), "Extra dot added · now Hard");
  solveGame(session);
  assert.deepEqual(events, ["puzzle_started", "puzzle_completed"]);
  const attempts = JSON.parse(store.get("squaroku-attempts-v1"));
  assert.deepEqual(attempts.map(({ dots, startDots }) => [dots, startDots]), [[1, 6]]);
  assert.deepEqual(level(), ["Hard", "hard", true]);
  session.runTimeout(900);
  assert.match(document.querySelector("#modal").innerHTML,
    /<p><span class="level-name band-expert">Expert<\/span> → <span class="level-name band-hard">Hard<\/span><\/p>/);
  assert.match(document.querySelector("#modal").innerHTML, /aria-label="7 total dots, Hard: 1 solve"/);
  await click("#shareBtn");
  assert.match(session.getShared(), /^Squaroku #6 · Expert → Hard ✅ 1 added dot\n/);
  click("#difficultyWrap");
  assert.equal(toastText(), "Start a new game to change the level");
  click("#againBtn");
  assert.deepEqual(level(), ["Expert", "expert", false]);

  const easy = startGame("?difficulty=easy#6", store);
  for (let i = 0; i < 4; i++) easy.click("#hintBtn");
  assert.equal(easy.game.CLUES.length, 18);
  assert.equal(easy.document.querySelector("#toast").textContent, "Extra dot added · now Beginner");
  assert.equal(easy.document.querySelector("#difficultyLabel").textContent, "Beginner");
});

test("How to play never opens by itself, keeps the full rules in the menu, and colour-blind mode stays available", () => {
  const opensItself = (n) => {
    const s = new Map([["squaroku-completed-puzzles-v1", JSON.stringify(Object.fromEntries(Array.from({ length: n }, (_, i) => [`classic:3:easy:${i + 2}`, true])))]]);
    return startGame("", s, { firstVisit: true }).document.querySelector("#overlay").classList.contains("show");
  };
  assert.deepEqual([0, 4, 5, 10, 20].map(opensItself), [false, false, false, false, false]);
  const store = new Map();
  const first = startGame("", store, { firstVisit: true });
  first.click("#helpBtn");
  const help = first.document.querySelector("#modal").innerHTML;
  assert.match(help, /9 pieces/);
  assert.match(help, /exactly one correct answer/);
  assert.match(help, /Easier levels have more starting dots/);
  assert.match(help, /Tap <b>\?<\/b> at the top for a picture guide/);
  assert.match(help, /cover its dot and still be in the wrong place/);
  assert.match(help, /<b>Start over<\/b> clears the board and added dots, and lets you change the difficulty/);
  assert.match(help, /rotate/);
  assert.match(help, /add a clue dot/);
  assert.match(help, /example-board/);
  first.click("#okBtn");
  assert.equal(first.document.querySelector("#overlay").classList.contains("show"), false);
  first.click("#cbBtn");
  assert.equal(first.document.querySelector("#cbBtn").attributes["aria-pressed"], "true");
  assert.equal(store.get("squaroku-colorblind"), "1");
});

test("fragment links reproduce a puzzle and old links lose version and mode parameters", () => {
  const old = startGame("?v=2&mode=blocked&p=10");
  const linked = startGame("#10");
  assert.equal(old.location.href, "https://example.test/?difficulty=easy#10");
  assert.equal(linked.location.href, old.location.href);
  assert.equal(JSON.stringify(linked.game.ANSWER), JSON.stringify(old.game.ANSWER));
  assert.equal(JSON.stringify(linked.game.pieces.map((p) => p.def)), JSON.stringify(old.game.pieces.map((p) => p.def)));
  linked.click("#nextPuzzleBtn");
  assert.equal(linked.location.href, "https://example.test/?difficulty=easy#11");
  const invalid = startGame("#9999999999999999999999");
  assert.match(invalid.document.body.textContent, /invalid/);
});

test("the puzzle can be shared from the menu before it is solved", async () => {
  const session = startGame("?v=3&p=10");
  session.click("#menuBtn");
  await session.click("#sharePuzzleBtn");
  assert.equal(session.getShared(), "Squaroku #10 · Easy\nhttps://example.test/?difficulty=easy#10");
  assert.equal(session.game.state, "ready");
});

test("dot results count every replay while retaining the best result and share a fragment link", async () => {
  const key = "squaroku-dot-results-v1";
  const store = new Map([
    ["squaroku-hide-rotation-tip", "1"],
    ["squaroku-completed-puzzles-v1", JSON.stringify({ "classic:3:9": true })],
  ]);
  const first = startGame("#1", store);
  assert.equal(first.document.querySelector("#dotCount").textContent, "Add dot");
  assert.equal(first.document.querySelector("#hintBtn").classList.contains("has-count"), false);
  first.click("#hintBtn");
  assert.equal(first.document.querySelector("#dotCount").textContent, "1");
  assert.equal(first.document.querySelector("#hintBtn").classList.contains("has-count"), true);
  assert.equal(first.document.querySelector("#dotAnnouncement").textContent, "1 added dot");
  assert.equal(first.document.querySelector("#hintBtn").attributes["aria-label"], "Add a clue dot; 1 added dot");
  first.click("#hintBtn");
  assert.equal(first.document.querySelector("#dotCount").textContent, "2");
  assert.equal(first.document.querySelector("#dotAnnouncement").textContent, "2 added dots");
  solveGame(first);
  first.runTimeout(900);
  assert.match(first.document.querySelector("#modal").innerHTML, /You used <strong class="result-dot-count">2<\/strong> added dots/);
  assert.match(first.document.querySelector("#modal").innerHTML, /distribution-row current"[^>]*16 total dots, Easy: 1 solve"/);
  assert.doesNotMatch(first.document.querySelector("#modal").innerHTML, /Each finished attempt|Fewer dots is better|Squaroku #1 solved/);
  await first.click("#shareBtn");
  assert.match(first.getShared(), /Squaroku #1 · Easy ✅ 2 added dots\nSharp Thinker!\nhttps:\/\/example\.test\/\?difficulty=easy#1/);

  const replay = startGame("#1", store);
  replay.click("#hintBtn");
  solveGame(replay);
  assert.equal(JSON.parse(store.get(key))["classic:3:easy:1"], 1);
  const worse = startGame("#1", store);
  worse.click("#hintBtn"); worse.click("#hintBtn");
  solveGame(worse);
  assert.equal(JSON.parse(store.get(key))["classic:3:easy:1"], 1);
  const second = startGame("#2", store);
  solveGame(second);
  second.runTimeout(900);
  const html = second.document.querySelector("#modal").innerHTML;
  assert.match(html, /14 total dots, Easy: 1 solve"/);
  assert.match(html, /15 total dots, Easy: 1 solve"/);
  assert.match(html, /16 total dots, Easy: 2 solves"/);
  assert.match(html, /<b>4<\/b><span>Played/);
  assert.match(html, /<b>1<\/b><span>Max streak/);
  assert.match(html, /style="width:50%"/);
  assert.match(html, /style="width:100%"/);
  second.runTimeout(900);
  assert.equal(JSON.parse(store.get("squaroku-attempts-v1")).length, 4);
});

test("result titles have individual levels through four dots and grouped levels after that", () => {
  for (const [dots, title] of [
    [0, "Dotless Expert"], [1, "Puzzle Pro"], [2, "Sharp Thinker"], [3, "Clever Solver"],
    [4, "Nicely Done"], [5, "Looking Good"], [6, "Looking Good"], [7, "Keep It Rolling"],
    [9, "Keep It Rolling"], [10, "Way to Go"], [12, "Way to Go"], [13, "Good Job"],
  ]) {
    const session = startGame("?difficulty=expert#7", new Map([["squaroku-hide-rotation-tip", "1"]]));
    for (let i = 0; i < dots; i++) session.click("#hintBtn");
    solveGame(session);
    session.runTimeout(900);
    assert.match(session.document.querySelector("#modal").innerHTML, new RegExp(`<h2>${title}!</h2>`));
    assert.equal(session.document.querySelector("#overlay").classList.contains("results-screen"), true);
    assert.equal(session.document.querySelector("#app").inert, true);
    session.click("#viewBoardBtn");
    assert.equal(session.document.querySelector("#overlay").classList.contains("results-screen"), false);
    assert.equal(session.document.querySelector("#app").inert, false);
  }
});

test("abandoned attempts affect win rate but not daily streak", () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  solveGame(startGame("#1", store));
  solveGame(startGame("#2", store));
  const abandoned = startGame("#3", store);
  abandoned.click("#hintBtn");
  abandoned.click("#startOverBtn");
  const next = startGame("#4", store);
  solveGame(next);
  next.runTimeout(900);
  const html = next.document.querySelector("#modal").innerHTML;
  assert.match(html, /<b>4<\/b><span>Played/);
  assert.match(html, /<b>75%<\/b><span>Win %/);
  assert.match(html, /<b>1<\/b><span>Daily streak/);
  assert.match(html, /<b>1<\/b><span>Max streak/);
  assert.match(html, /14 total dots, Easy: 3 solves/);
});

test("daily streak counts local solve days, expires after a missed day, and keeps its maximum", () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  const clock = { now: new Date(2026, 11, 30, 12).getTime() };
  const setDay = (day) => { clock.now = new Date(2026, 11, day, 12).getTime(); };
  const session = (number) => startGame(`#${number}`, store, { clock });
  const stats = () => {
    const current = session(20);
    current.click("#statsBtn");
    return current.document.querySelector("#modal").innerHTML;
  };
  solveGame(session(1));
  solveGame(session(2));
  assert.match(stats(), /<b>1<\/b><span>Daily streak/);
  setDay(31);
  assert.match(stats(), /<b>1<\/b><span>Daily streak/);
  solveGame(session(3));
  setDay(32);
  solveGame(session(4));
  assert.match(stats(), /<b>3<\/b><span>Daily streak/);
  assert.match(stats(), /<b>3<\/b><span>Max streak/);
  setDay(34);
  assert.match(stats(), /<b>0<\/b><span>Daily streak/);
  solveGame(session(5));
  assert.match(stats(), /<b>1<\/b><span>Daily streak/);
  assert.match(stats(), /<b>3<\/b><span>Max streak/);
});

test("a solve counts on its completion day and undated legacy attempts do not create streaks", () => {
  const store = new Map([
    ["squaroku-hide-rotation-tip", "1"],
    ["squaroku-attempts-v1", JSON.stringify([
      { id: "old", puzzle: "classic:3:8", dots: 0 },
    ])],
  ]);
  const clock = { now: new Date(2026, 2, 7, 23, 50).getTime() };
  const active = startGame("#1", store, { clock });
  active.click("#hintBtn");
  clock.now = new Date(2026, 2, 8, 0, 10).getTime();
  solveGame(active);
  active.runTimeout(900);
  assert.match(active.document.querySelector("#modal").innerHTML, /<b>1<\/b><span>Daily streak/);
  clock.now = new Date(2026, 2, 10, 0, 10).getTime();
  const later = startGame("#2", store, { clock });
  later.click("#statsBtn");
  assert.match(later.document.querySelector("#modal").innerHTML, /<b>0<\/b><span>Daily streak/);
  assert.match(later.document.querySelector("#modal").innerHTML, /<b>1<\/b><span>Max streak/);
});

test("older best results import once without inventing streak history", () => {
  const store = new Map([["squaroku-dot-results-v1", JSON.stringify({ "classic:3:1": 2, "classic:3:2": 1 })]]);
  const first = startGame("#1", store);
  first.click("#statsBtn");
  let html = first.document.querySelector("#modal").innerHTML;
  assert.match(html, /<b>2<\/b><span>Played/);
  assert.match(html, /<b>0<\/b><span>Max streak/);
  first.click("#okBtn");
  first.click("#hintBtn");
  solveGame(first);
  const second = startGame("#2", store);
  second.click("#statsBtn");
  html = second.document.querySelector("#modal").innerHTML;
  assert.doesNotMatch(html, /Before difficulty levels/);
  assert.match(html, /<b>3<\/b><span>Played/);
  assert.match(html, /6 total dots, Expert: 1 solve"/);
  assert.match(html, /7 total dots, Hard: 1 solve"/);
  assert.match(html, /15 total dots, Easy: 1 solve"/);
  assert.match(html, /<b>1<\/b><span>Max streak/);
});

test("statistics chart every level's solves by total dots in bands coloured by level, without zero counts", () => {
  const store = new Map([
    ["squaroku-hide-rotation-tip", "1"],
    ["squaroku-attempts-v1", JSON.stringify([
      { id: "before-levels", puzzle: "classic:3:4", dots: 2 },
      { id: "medium", puzzle: "classic:3:medium:3", dots: 3 },
      { id: "hard", puzzle: "classic:3:hard:2", dots: 1 },
      { id: "beginner", puzzle: "classic:3:beginner:1", dots: 0, showMeHints: 1 },
      { id: "unfinished", puzzle: "classic:3:easy:5", dots: null },
    ])],
  ]);
  const expert = startGame("?difficulty=expert#6", store);
  assert.equal(expert.game.CLUES.length, 6);
  solveGame(expert);
  expert.runTimeout(900);
  assert.equal(JSON.parse(store.get("squaroku-attempts-v1")).at(-1).startDots, 6);
  let html = expert.document.querySelector("#modal").innerHTML;
  assert.match(html, /<b>6<\/b><span>Played/);
  assert.match(html, /<b>83%<\/b><span>Win %/);
  assert.match(html, /distribution-row current"[^>]*aria-label="6 total dots, Expert: 2 solves"/);

  const easy = startGame("?difficulty=easy#1", store);
  easy.click("#statsBtn");
  html = easy.document.querySelector("#modal").innerHTML;
  assert.match(html, /<b>6<\/b><span>Played/);
  assert.doesNotMatch(html, /distribution-row current/);
  const bands = html.split('class="dot-band band-').slice(1).map((band) => ({
    level: band.slice(0, band.indexOf('"')),
    name: band.match(/class="band-name" aria-hidden="true">(\w+)</)[1],
    rows: [...band.matchAll(/class="dot-axis">(\d+)</g)].map((match) => Number(match[1])),
  }));
  assert.deepEqual(bands, [
    { level: "expert", name: "Expert", rows: [5, 6] },
    { level: "hard", name: "Hard", rows: [7, 8, 9] },
    { level: "medium", name: "Medium", rows: [10, 11, 12, 13] },
    { level: "easy", name: "Easy", rows: [14, 15, 16, 17] },
    { level: "beginner", name: "Beginner", rows: [18] },
  ]);
  assert.match(html, /aria-label="7 total dots, Hard: 1 solve"/);
  assert.match(html, /aria-label="10 total dots, Medium: 1 solve"/);
  assert.match(html, /aria-label="18 total dots, Beginner: 1 solve"/);
  assert.match(html, /aria-label="5 total dots, Expert: 0 solves">\s*<span class="dot-axis">5<\/span>\s*<div class="bar-track"><\/div>/);
  assert.doesNotMatch(html, /<span>0<\/span>/);
});

test("invalid attempt history is reported and never overwritten", () => {
  const key = "squaroku-attempts-v1";
  const store = new Map([[key, "{invalid"]]);
  const session = startGame("#1", store);
  session.click("#hintBtn");
  session.click("#statsBtn");
  assert.match(session.document.querySelector("#modal").innerHTML, /Statistics are unavailable/);
  assert.match(session.document.querySelector("#toast").textContent, /Attempt history could not be loaded/);
  assert.equal(store.get(key), "{invalid");
});

test("statistics start at zero and storage write failures are reported", () => {
  const key = "squaroku-attempts-v1";
  const store = new Map();
  const session = startGame("#1", store);
  session.click("#statsBtn");
  assert.match(session.document.querySelector("#modal").innerHTML, /<b>0<\/b><span>Played/);
  assert.match(session.document.querySelector("#modal").innerHTML, /<b>0%<\/b><span>Win %/);
  session.click("#okBtn");
  store.set = (name, value) => {
    if (name === key) throw new Error("Storage unavailable");
    return Map.prototype.set.call(store, name, value);
  };
  session.move(session.game.pieces[0], 0, 0);
  assert.match(session.document.querySelector("#toast").textContent, /Attempt history could not be saved/);
  assert.equal(store.has(key), false);
});

test("extra dots are capped at 18 including original clues", () => {
  const session = startGame("#1");
  const initial = session.game.CLUES.length;
  for (let i = initial; i < 18; i++) session.click("#hintBtn");
  assert.equal(session.game.CLUES.length, 18);
  assert.equal(session.document.querySelector("#dotCount").textContent, String(18 - initial));
  assert.equal(session.document.querySelector("#hintBtn").disabled, true);
  assert.match(session.document.querySelector("#hintBtn").attributes["aria-label"], /^Maximum dots reached; /);
  assert.match(session.document.querySelector("#dotAnnouncement").textContent, /maximum dots reached$/);
  session.click("#hintBtn");
  assert.equal(session.game.CLUES.length, 18);
});

test("stuck reminder appears after repeated non-progress moves only before adding a dot", () => {
  const store = new Map([["squaroku-hide-rotation-tip", "1"]]);
  const stuck = startGame("#1", store);
  for (let i = 0; i < 8; i++) stuck.move(stuck.game.pieces[0], 0, i % 2);
  assert.match(stuck.document.querySelector("#toast").textContent, /Stuck\? Use Add dot to reveal a clue/);
  const helped = startGame("#2", store);
  helped.click("#hintBtn");
  for (let i = 0; i < 8; i++) helped.move(helped.game.pieces[0], 0, i % 2);
  assert.doesNotMatch(helped.document.querySelector("#toast").textContent, /Stuck/);
});
