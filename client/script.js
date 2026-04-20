/* ================================================================
   script.js — Kinged Checkers
   ─────────────────────────────────────────────────────────────
   Sections:
     1. CONFIG & CONSTANTS
     2. STATE
     3. AUDIO ENGINE
     4. UTILITY HELPERS
     5. AUTH & API LAYER
     6. SCREEN NAVIGATION
     7. DASHBOARD
     8. GAME ENGINE (Board, Rules, Move Calc)
     9. BOT AI (Easy / Medium / Hard Minimax)
    10. ONLINE MULTIPLAYER (Socket.io)
    11. RENDER ENGINE
    12. INPUT HANDLERS
    13. GAME CONTROLS (restart, game over)
    14. BOOT
================================================================ */

'use strict';

/* ═══════════════════════════════════════════════════════════════
   1. CONFIG & CONSTANTS
═══════════════════════════════════════════════════════════════ */

// Change this to your backend URL when deploying
const SERVER_URL = 'http://localhost:3000';

const COL_LABELS = ['a','b','c','d','e','f','g','h'];

/* ═══════════════════════════════════════════════════════════════
   2. STATE — single source of truth
═══════════════════════════════════════════════════════════════ */

const App = {
  // Current logged-in user (null = guest)
  user: null,

  // Current game mode: 'local' | 'bot' | 'online'
  gameMode: null,

  // Bot difficulty: 'easy' | 'medium' | 'hard'
  botLevel: null,

  // Socket.io connection
  socket: null,

  // Online game room ID
  roomId: null,

  // Which color this client plays in online mode
  myColor: null,

  // The game state object
  game: null,
};

/* ═══════════════════════════════════════════════════════════════
   3. AUDIO ENGINE (Web Audio API — no files needed)
═══════════════════════════════════════════════════════════════ */

let _audioCtx = null;

function getAudio() {
  if (!_audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) _audioCtx = new AC();
  }
  return _audioCtx;
}

/**
 * Play a synthesised sound effect.
 * @param {'move'|'capture'|'king'|'win'|'click'} type
 */
function playSound(type) {
  try {
    const ctx = getAudio();
    if (!ctx) return;
    const now = ctx.currentTime;

    const beep = (freq, dur, wave = 'sine', vol = 0.15, startDelay = 0) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.type = wave;
      o.frequency.value = freq;
      g.gain.setValueAtTime(0, now + startDelay);
      g.gain.linearRampToValueAtTime(vol, now + startDelay + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, now + startDelay + dur);
      o.start(now + startDelay);
      o.stop(now + startDelay + dur + 0.01);
    };

    switch (type) {
      case 'click':   beep(600, 0.06, 'sine', 0.08); break;
      case 'move':    beep(440, 0.08, 'sine', 0.14); beep(540, 0.06, 'sine', 0.10, 0.05); break;
      case 'capture': beep(280, 0.18, 'sawtooth', 0.18); break;
      case 'king':
        [523, 659, 784, 1047].forEach((f, i) => beep(f, 0.12, 'triangle', 0.18, i * 0.09));
        break;
      case 'win':
        [523, 659, 784, 659, 784, 1047].forEach((f, i) => beep(f, 0.16, 'sine', 0.2, i * 0.1));
        break;
    }
  } catch(_) {}
}

/* ═══════════════════════════════════════════════════════════════
   4. UTILITY HELPERS
═══════════════════════════════════════════════════════════════ */

/** Show/hide a DOM element */
function show(el) { if (el) el.classList.remove('hidden'); }
function hide(el) { if (el) el.classList.add('hidden'); }

/** Get element by id */
const $  = id => document.getElementById(id);
const $$ = sel => document.querySelectorAll(sel);

/** Convert row/col to chess-like notation */
function toNotation(row, col) { return `${COL_LABELS[col]}${8 - row}`; }

/** Generate unique ID */
function uid() { return Math.random().toString(36).slice(2, 9); }

/** Display a toast notification */
function toast(msg, type = 'info', duration = 3500) {
  const container = $('toastContainer');
  const t = document.createElement('div');
  t.className = `toast toast-${type}`;
  t.textContent = msg;
  container.appendChild(t);
  setTimeout(() => {
    t.style.animation = 'toast-out 0.3s ease forwards';
    setTimeout(() => t.remove(), 300);
  }, duration);
}

/** Deep-clone a 2D board array */
function cloneBoard(board) {
  return board.map(row => row.map(cell => cell ? { ...cell } : null));
}

/* ═══════════════════════════════════════════════════════════════
   5. AUTH & API LAYER
   ───────────────────────────────────────────────────────────────
   All API calls go through fetch(). The server returns JSON.
   If the server is unreachable, we fall back to a mock in-memory store
   so the game still runs locally without a backend.
═══════════════════════════════════════════════════════════════ */

// Simple in-memory mock DB (used when server is offline)
const MockDB = {
  users: JSON.parse(localStorage.getItem('kgMockUsers') || '[]'),
  save() { localStorage.setItem('kgMockUsers', JSON.stringify(this.users)); },
  find(identifier) {
    return this.users.find(u =>
      u.username.toLowerCase() === identifier.toLowerCase() ||
      u.email.toLowerCase() === identifier.toLowerCase()
    );
  }
};

/**
 * Generic API call with auto-fallback to mock.
 */
async function apiCall(endpoint, body) {
  try {
    const res = await fetch(`${SERVER_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: 'Server error' }));
      throw new Error(err.message || 'Server error');
    }
    return await res.json();
  } catch (e) {
    if (e.name === 'AbortError' || e.message.includes('fetch') || e.message.includes('Failed')) {
      // Server unreachable — use mock
      return mockApiCall(endpoint, body);
    }
    throw e;
  }
}

/** Mock API handler */
function mockApiCall(endpoint, body) {
  if (endpoint === '/auth/signup') {
    if (MockDB.find(body.username) || MockDB.find(body.email)) {
      throw new Error('Username or email already taken');
    }
    const user = { id: uid(), username: body.username, email: body.email,
                   password: body.password, rating: 800, wins: 0, losses: 0, draws: 0 };
    MockDB.users.push(user);
    MockDB.save();
    return { user: sanitizeUser(user) };
  }

  if (endpoint === '/auth/login') {
    const found = MockDB.find(body.identifier);
    if (!found || found.password !== body.password) throw new Error('Invalid credentials');
    return { user: sanitizeUser(found) };
  }

  if (endpoint === '/user/stats-update') {
    const user = MockDB.users.find(u => u.id === body.userId);
    if (user) {
      user.rating  = body.newRating;
      user.wins    += body.won    ? 1 : 0;
      user.losses  += body.lost   ? 1 : 0;
      user.draws   += body.drawn  ? 1 : 0;
      MockDB.save();
    }
    return { ok: true };
  }

  return { ok: true };
}

function sanitizeUser(u) {
  const { password, ...safe } = u;
  return safe;
}

/* ═══════════════════════════════════════════════════════════════
   6. SCREEN NAVIGATION
═══════════════════════════════════════════════════════════════ */

function showScreen(id) {
  $$('.screen').forEach(s => s.classList.remove('active'));
  const el = $(id);
  if (el) el.classList.add('active');
}

/* ═══════════════════════════════════════════════════════════════
   7. DASHBOARD
═══════════════════════════════════════════════════════════════ */

function loadDashboard() {
  showScreen('screen-dashboard');
  const u = App.user;

  if (u) {
    $('navUsername').textContent = u.username;
    $('navRating').textContent   = `${u.rating} Rating`;
    $('navAvatar').textContent   = u.username[0].toUpperCase();
    $('dashGreeting').textContent = `Welcome back, ${u.username}!`;

    // Stats strip
    $('statRating').textContent  = u.rating  ?? 800;
    $('statWins').textContent    = u.wins    ?? 0;
    $('statLosses').textContent  = u.losses  ?? 0;
    $('statDraws').textContent   = u.draws   ?? 0;
  } else {
    $('navUsername').textContent = 'Guest';
    $('navRating').textContent   = 'Guest Mode';
    $('navAvatar').textContent   = '?';
    $('dashGreeting').textContent = 'Welcome, Guest!';
    hide($('statsStrip'));
  }
}

/* ═══════════════════════════════════════════════════════════════
   8. GAME ENGINE
═══════════════════════════════════════════════════════════════ */

/**
 * Creates a fresh game state object.
 * @returns {Object} gameState
 */
function createGameState() {
  return {
    board:          buildInitialBoard(),
    currentPlayer:  'red',     // 'red' | 'black'
    selected:       null,      // { row, col }
    validMoves:     [],
    mustJumpFrom:   null,      // { row, col } — multi-jump continuation
    lastMove:       null,      // { from, to }
    moveLog:        [],        // array of notation strings
    redCaptured:    0,         // pieces red has captured
    blackCaptured:  0,
    gameOver:       false,
    winner:         null,      // 'red' | 'black' | 'draw'
  };
}

/**
 * Build the standard starting board.
 * board[row][col] = null | { color: 'red'|'black', king: bool }
 */
function buildInitialBoard() {
  const b = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if ((r + c) % 2 === 1) {
        if (r < 3) b[r][c] = { color: 'black', king: false };
        else if (r > 4) b[r][c] = { color: 'red', king: false };
      }
    }
  }
  return b;
}

/* ──── MOVE CALCULATION ──── */

/** Forward row direction: red moves up (row--), black moves down (row++) */
function fwd(color) { return color === 'red' ? -1 : 1; }

/** All diagonal directions for a piece */
function dirs(piece) {
  return piece.king
    ? [[-1,-1],[-1,1],[1,-1],[1,1]]
    : [[fwd(piece.color), -1], [fwd(piece.color), 1]];
}

/** Get all capture moves for a piece at (row, col) */
function getCaptures(board, row, col) {
  const piece = board[row][col];
  if (!piece) return [];
  const moves = [];
  for (const [dr, dc] of dirs(piece)) {
    const mr = row + dr, mc = col + dc;
    const tr = row + dr*2, tc = col + dc*2;
    if (tr < 0 || tr > 7 || tc < 0 || tc > 7) continue;
    const mid = board[mr][mc];
    if (mid && mid.color !== piece.color && !board[tr][tc]) {
      moves.push({ fromRow: row, fromCol: col, toRow: tr, toCol: tc, capRow: mr, capCol: mc });
    }
  }
  return moves;
}

/** Get all simple moves (no capture) for a piece */
function getSimple(board, row, col) {
  const piece = board[row][col];
  if (!piece) return [];
  const moves = [];
  for (const [dr, dc] of dirs(piece)) {
    const tr = row + dr, tc = col + dc;
    if (tr < 0 || tr > 7 || tc < 0 || tc > 7) continue;
    if (!board[tr][tc]) moves.push({ fromRow: row, fromCol: col, toRow: tr, toCol: tc });
  }
  return moves;
}

/** Does any piece of `color` have a capture available? */
function hasAnyCapture(board, color) {
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 8; c++)
      if (board[r][c]?.color === color && getCaptures(board, r, c).length > 0)
        return true;
  return false;
}

/**
 * Get valid moves for a specific piece, respecting mandatory capture.
 * @param {boolean} forceCapture - true during multi-jump chain
 */
function getMovesForPiece(board, row, col, currentPlayer, forceCapture = false) {
  const piece = board[row][col];
  if (!piece || piece.color !== currentPlayer) return [];
  const caps = getCaptures(board, row, col);
  if (forceCapture) return caps;
  if (hasAnyCapture(board, currentPlayer)) return caps;
  return caps.length > 0 ? caps : getSimple(board, row, col);
}

/** Get ALL valid moves for the current player (used by bot) */
function getAllMoves(board, color) {
  const allMoves = [];
  const mustCap = hasAnyCapture(board, color);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (board[r][c]?.color !== color) continue;
      const moves = mustCap ? getCaptures(board, r, c) : getSimple(board, r, c);
      allMoves.push(...moves);
    }
  }
  if (!mustCap && allMoves.length === 0) {
    // No simple moves either — return captures (which are also empty = game over)
    return allMoves;
  }
  return allMoves;
}

/**
 * Apply a move, return { newBoard, becameKing }.
 * Does NOT mutate the original board.
 */
function applyMove(board, move) {
  const nb = cloneBoard(board);
  const piece = { ...nb[move.fromRow][move.fromCol] };
  nb[move.fromRow][move.fromCol] = null;
  if (move.capRow !== undefined) nb[move.capRow][move.capCol] = null;

  let becameKing = false;
  if (!piece.king) {
    if ((piece.color === 'red' && move.toRow === 0) ||
        (piece.color === 'black' && move.toRow === 7)) {
      piece.king = true;
      becameKing = true;
    }
  }
  nb[move.toRow][move.toCol] = piece;
  return { newBoard: nb, becameKing };
}

/** Check win condition. Returns { gameOver, winner } */
function checkWin(board, nextPlayer) {
  let rc = 0, bc = 0, rm = 0, bm = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      if (p.color === 'red') { rc++; rm += getCaptures(board,r,c).length + getSimple(board,r,c).length; }
      else { bc++; bm += getCaptures(board,r,c).length + getSimple(board,r,c).length; }
    }
  }
  if (rc === 0 || rm === 0) return { gameOver: true, winner: 'black' };
  if (bc === 0 || bm === 0) return { gameOver: true, winner: 'red' };
  return { gameOver: false, winner: null };
}

/* ═══════════════════════════════════════════════════════════════
   9. BOT AI
═══════════════════════════════════════════════════════════════ */

/** Bot makes a move based on difficulty level */
function botMove() {
  const gs = App.game;
  if (!gs || gs.gameOver || gs.currentPlayer !== 'black') return;

  // Small delay so it feels like the bot is "thinking"
  const delay = App.botLevel === 'hard' ? 600 : 300;
  setTimeout(() => {
    const move = chooseBotMove(gs.board, 'black', App.botLevel);
    if (move) {
      executeMove(move, false /* not online */);
    }
  }, delay);
}

function chooseBotMove(board, color, level) {
  const moves = getAllMoves(board, color);
  if (moves.length === 0) return null;

  if (level === 'easy') {
    // Random move
    return moves[Math.floor(Math.random() * moves.length)];
  }

  if (level === 'medium') {
    // Prefer captures, then random
    const caps = moves.filter(m => m.capRow !== undefined);
    const pool = caps.length > 0 ? caps : moves;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  if (level === 'hard') {
    // Minimax with alpha-beta pruning, depth 7
    const result = minimax(board, 7, -Infinity, Infinity, color === 'black');
    return result.move;
  }

  return moves[0];
}

/**
 * Minimax with alpha-beta pruning.
 * Maximizer = 'black' (bot), Minimizer = 'red' (player).
 */
function minimax(board, depth, alpha, beta, isMaximizing) {
  const color = isMaximizing ? 'black' : 'red';
  const { gameOver, winner } = checkWin(board, color);

  if (gameOver) {
    return { score: winner === 'black' ? 10000 : -10000, move: null };
  }

  if (depth === 0) {
    return { score: evaluateBoard(board), move: null };
  }

  const moves = getAllMoves(board, color);
  if (moves.length === 0) {
    return { score: isMaximizing ? -10000 : 10000, move: null };
  }

  let bestScore = isMaximizing ? -Infinity : Infinity;
  let bestMove  = moves[0];

  for (const move of moves) {
    const { newBoard } = applyMove(board, move);
    const { score } = minimax(newBoard, depth - 1, alpha, beta, !isMaximizing);

    if (isMaximizing && score > bestScore) { bestScore = score; bestMove = move; alpha = Math.max(alpha, score); }
    if (!isMaximizing && score < bestScore) { bestScore = score; bestMove = move; beta = Math.min(beta, score); }
    if (beta <= alpha) break; // Alpha-beta pruning
  }

  return { score: bestScore, move: bestMove };
}

/**
 * Board evaluation function for minimax.
 * Positive = good for black (bot), negative = good for red (player).
 */
function evaluateBoard(board) {
  let score = 0;
  // Value tables: center columns are slightly more valuable
  const posBonus = [[0,0,0,0,0,0,0,0],[0,1,0,1,0,1,0,1],[1,0,1,0,1,0,1,0],
                    [0,1,0,1,0,1,0,1],[1,0,1,0,1,0,1,0],[0,1,0,1,0,1,0,1],
                    [1,0,1,0,1,0,1,0],[0,0,0,0,0,0,0,0]];

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      const base  = p.king ? 4 : 2;
      const bonus = posBonus[r][c] * 0.1;
      // Advancement bonus (black wants higher rows, red wants lower rows)
      const advance = p.color === 'black' ? r * 0.05 : (7 - r) * 0.05;
      const val = base + bonus + advance;
      score += p.color === 'black' ? val : -val;
    }
  }
  return score;
}

/* ═══════════════════════════════════════════════════════════════
   10. ONLINE MULTIPLAYER (Socket.io)
═══════════════════════════════════════════════════════════════ */

function connectSocket() {
  if (typeof io === 'undefined') {
    toast('Socket.io not loaded — online play unavailable', 'error');
    return null;
  }
  const socket = io(SERVER_URL);

  socket.on('connect', () => {
    toast('Connected to server', 'success');
  });

  socket.on('disconnect', () => {
    toast('Disconnected from server', 'error');
  });

  // Server found a match
  socket.on('matchFound', ({ roomId, yourColor, opponent }) => {
    App.roomId  = roomId;
    App.myColor = yourColor;
    hide($('modal-matchmaking'));
    startGame('online');
    toast(`Matched vs ${opponent}! You play ${yourColor}.`, 'success');
  });

  // Waiting for second player
  socket.on('waitingForOpponent', () => {
    $('mmSubText').textContent = 'Waiting for an opponent…';
  });

  // Opponent made a move — apply it on our board
  socket.on('opponentMove', ({ move }) => {
    executeMove(move, true /* from server */);
  });

  // Opponent disconnected
  socket.on('opponentLeft', () => {
    toast('Opponent disconnected — you win!', 'info');
    endGame('red'); // award win to local player
  });

  return socket;
}

/** Send a move to the server in online mode */
function emitMove(move) {
  if (App.socket && App.roomId) {
    App.socket.emit('makeMove', { roomId: App.roomId, move });
  }
}

/* ═══════════════════════════════════════════════════════════════
   11. RENDER ENGINE
═══════════════════════════════════════════════════════════════ */

/** Full board re-render */
function render() {
  const gs = App.game;
  if (!gs) return;

  const boardEl = $('board');
  boardEl.innerHTML = '';

  // Build lookup sets for O(1) checks
  const validSet   = new Set(gs.validMoves.map(m => `${m.toRow},${m.toCol}`));
  const capSet     = new Set(gs.validMoves.filter(m => m.capRow !== undefined).map(m => `${m.toRow},${m.toCol}`));
  const selKey     = gs.selected   ? `${gs.selected.row},${gs.selected.col}` : null;
  const lastFrom   = gs.lastMove   ? `${gs.lastMove.from.row},${gs.lastMove.from.col}` : null;
  const lastTo     = gs.lastMove   ? `${gs.lastMove.to.row},${gs.lastMove.to.col}` : null;

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const key  = `${row},${col}`;
      const sq   = document.createElement('div');
      sq.className = `square ${(row + col) % 2 === 0 ? 'light' : 'dark'}`;
      sq.dataset.row = row;
      sq.dataset.col = col;

      if (key === selKey)             sq.classList.add('sq-selected');
      if (key === lastFrom)           sq.classList.add('sq-lastfrom');
      if (key === lastTo)             sq.classList.add('sq-lastto');
      if (capSet.has(key))            sq.classList.add('sq-capture');
      else if (validSet.has(key))     sq.classList.add('sq-move');

      const piece = gs.board[row][col];
      if (piece) {
        const p = document.createElement('div');
        p.className = `piece ${piece.color}`;
        if (piece.king) p.classList.add('king');
        if (key === selKey) p.classList.add('piece-selected');
        sq.appendChild(p);
      }

      sq.addEventListener('click', () => handleSquareClick(row, col));
      boardEl.appendChild(sq);
    }
  }

  renderSidebar();
  renderPlayerBars();
}

function renderSidebar() {
  const gs = App.game;
  if (!gs) return;

  // Turn dot
  const isRed = gs.currentPlayer === 'red';
  const dot = $('tiDot');
  dot.className = `ti-dot ${isRed ? 'red-turn' : 'black-turn'}`;
  $('tiName').textContent = isRed ? getPlayerName('red') : getPlayerName('black');

  // Status
  if (gs.gameOver) {
    const wname = gs.winner === 'red' ? getPlayerName('red') : getPlayerName('black');
    $('statusText').textContent = 'Game over';
    $('winnerText').textContent = `${wname} wins!`;
    show($('winnerBox'));
  } else {
    const mandatory = hasAnyCapture(gs.board, gs.currentPlayer);
    $('statusText').textContent = mandatory ? '⚠ Capture mandatory!' : 'Game in progress';
    hide($('winnerBox'));
  }

  // Move log
  const logEl = $('moveLog');
  if (gs.moveLog.length === 0) {
    logEl.innerHTML = '<p class="no-moves">No moves yet</p>';
  } else {
    logEl.innerHTML = '';
    gs.moveLog.forEach((entry, i) => {
      const d = document.createElement('div');
      d.className = `log-entry ${entry.color === 'red' ? 'log-red' : 'log-black'}`;
      d.textContent = `${i + 1}. ${entry.text}`;
      logEl.appendChild(d);
    });
    logEl.lastElementChild?.scrollIntoView({ behavior: 'smooth' });
  }
}

function renderPlayerBars() {
  const gs = App.game;
  if (!gs) return;

  // Determine which color is "bottom" (current player in local/bot, myColor in online)
  const bottomColor = App.gameMode === 'online' ? App.myColor : 'red';
  const topColor    = bottomColor === 'red' ? 'black' : 'red';

  $('bottomName').textContent = getPlayerName(bottomColor);
  $('topName').textContent    = getPlayerName(topColor);

  // Highlight active player's bar
  const bottomBar = $('playerBarBottom');
  const topBar    = $('playerBarTop');
  bottomBar.classList.toggle('active-player', gs.currentPlayer === bottomColor);
  topBar.classList.toggle('active-player',    gs.currentPlayer === topColor);

  // Captured piece counts (mini dots)
  renderCaptured($('bottomCaptured'), topColor,    gs); // bottom captured top's pieces
  renderCaptured($('topCaptured'),    bottomColor, gs);
}

function renderCaptured(container, capturedColor, gs) {
  container.innerHTML = '';
  const count = capturedColor === 'red' ? gs.blackCaptured : gs.redCaptured;
  for (let i = 0; i < count; i++) {
    const d = document.createElement('div');
    d.style.cssText = `width:10px;height:10px;border-radius:50%;background:${capturedColor === 'red' ? '#cc2222' : '#607080'};opacity:0.8`;
    container.appendChild(d);
  }
}

function getPlayerName(color) {
  if (App.gameMode === 'bot') {
    return color === 'red' ? (App.user?.username || 'You') : `Bot (${App.botLevel})`;
  }
  if (App.gameMode === 'online') {
    return color === App.myColor ? (App.user?.username || 'You') : 'Opponent';
  }
  return color === 'red' ? 'Player 1' : 'Player 2';
}

/* ═══════════════════════════════════════════════════════════════
   12. INPUT HANDLERS
═══════════════════════════════════════════════════════════════ */

/**
 * Called when a board square is clicked.
 * Handles: piece selection, move execution, multi-jump.
 */
function handleSquareClick(row, col) {
  const gs = App.game;
  if (!gs || gs.gameOver) return;

  // In online mode, only allow clicking when it's your turn
  if (App.gameMode === 'online' && gs.currentPlayer !== App.myColor) {
    toast("It's not your turn!", 'error');
    return;
  }

  const piece = gs.board[row][col];
  const targetMove = gs.validMoves.find(m => m.toRow === row && m.toCol === col);

  // Case 1: Click on a valid destination → execute move
  if (targetMove) {
    playSound('click');
    executeMove(targetMove, false);
    return;
  }

  // Case 2: During multi-jump, only the jumping piece can be re-clicked
  if (gs.mustJumpFrom) {
    const mjf = gs.mustJumpFrom;
    if (row === mjf.row && col === mjf.col) selectPiece(row, col);
    return;
  }

  // Case 3: Click on a friendly piece → select it
  if (piece && piece.color === gs.currentPlayer) {
    playSound('click');
    selectPiece(row, col);
    return;
  }

  // Case 4: Deselect
  gs.selected   = null;
  gs.validMoves = [];
  render();
}

function selectPiece(row, col) {
  const gs = App.game;
  const forceCapture = !!gs.mustJumpFrom;
  const moves = getMovesForPiece(gs.board, row, col, gs.currentPlayer, forceCapture);
  gs.selected   = { row, col };
  gs.validMoves = moves;
  render();
}

/* ═══════════════════════════════════════════════════════════════
   12b. EXECUTE MOVE
═══════════════════════════════════════════════════════════════ */

/**
 * Apply a move to the game state and update everything.
 * @param {Object}  move       - move object
 * @param {boolean} fromServer - true when move comes from the online opponent
 */
function executeMove(move, fromServer = false) {
  const gs = App.game;
  const isCapture = move.capRow !== undefined;

  const { newBoard, becameKing } = applyMove(gs.board, move);

  // Update last move highlight
  gs.lastMove = {
    from: { row: move.fromRow, col: move.fromCol },
    to:   { row: move.toRow,   col: move.toCol   },
  };

  // Track captures
  if (isCapture) {
    if (gs.currentPlayer === 'red') gs.redCaptured++;
    else gs.blackCaptured++;
  }

  gs.board = newBoard;

  // Log the move
  const notation = `${toNotation(move.fromRow, move.fromCol)}→${toNotation(move.toRow, move.toCol)}${isCapture ? ' ✕' : ''}${becameKing ? ' ♔' : ''}`;
  gs.moveLog.push({ color: gs.currentPlayer, text: notation });

  // Sound effects
  if (becameKing)       playSound('king');
  else if (isCapture)   playSound('capture');
  else                  playSound('move');

  // Trigger CSS landing animation
  triggerLandAnimation(move.toRow, move.toCol, becameKing);

  // In online mode, broadcast our move to the server
  if (!fromServer && App.gameMode === 'online') {
    emitMove(move);
  }

  /* ── Multi-jump check ──
     After a capture, if the piece can capture again (and didn't just king),
     the same player continues. */
  if (isCapture && !becameKing) {
    const further = getCaptures(newBoard, move.toRow, move.toCol);
    if (further.length > 0) {
      gs.mustJumpFrom = { row: move.toRow, col: move.toCol };
      gs.selected     = { row: move.toRow, col: move.toCol };
      gs.validMoves   = further;
      render();
      return; // Don't switch turns
    }
  }

  // End of turn — clean up
  gs.selected     = null;
  gs.validMoves   = [];
  gs.mustJumpFrom = null;

  // Check for win
  const opponent = gs.currentPlayer === 'red' ? 'black' : 'red';
  const { gameOver, winner } = checkWin(newBoard, opponent);
  if (gameOver) {
    gs.gameOver = true;
    gs.winner   = winner;
    render();
    playSound('win');
    setTimeout(() => endGame(winner), 800);
    return;
  }

  // Switch turns
  gs.currentPlayer = opponent;
  render();

  // If bot mode and it's now the bot's turn
  if (App.gameMode === 'bot' && gs.currentPlayer === 'black') {
    botMove();
  }
}

function triggerLandAnimation(row, col, kinged) {
  requestAnimationFrame(() => {
    const sq = $('board').querySelector(`[data-row="${row}"][data-col="${col}"]`);
    if (!sq) return;
    const p = sq.querySelector('.piece');
    if (!p) return;
    p.classList.add('landing');
    if (kinged) p.classList.add('kinged');
    p.addEventListener('animationend', () => p.classList.remove('landing', 'kinged'), { once: true });
  });
}

/* ═══════════════════════════════════════════════════════════════
   13. GAME CONTROLS
═══════════════════════════════════════════════════════════════ */

/** Start a game in the given mode */
function startGame(mode) {
  App.gameMode = mode;
  App.game     = createGameState();

  // Set up player bar labels
  const modeLabel = { local: 'Local Game', bot: `vs Bot (${App.botLevel})`, online: 'Online Match' }[mode] || mode;
  $('gameModeLabel').textContent = modeLabel;

  showScreen('screen-game');
  render();
}

/** Called when the game ends (win, loss, draw) */
function endGame(winner) {
  const gs = App.game;
  gs.gameOver = true;
  gs.winner   = winner;

  const overlay   = $('overlay-gameover');
  const goTitle   = $('goTitle');
  const goSubtitle = $('goSubtitle');
  const ratingEl  = $('goRatingChange');

  let titleText = 'Game Over';
  let subText   = '';
  let ratingDelta = 0;

  if (App.gameMode === 'local') {
    subText = winner === 'red' ? 'Player 1 wins!' : 'Player 2 wins!';
    titleText = '🏆 Victory!';
  } else if (App.gameMode === 'bot') {
    if (winner === 'red') {
      titleText = '🏆 You Win!';
      subText   = `You beat the ${App.botLevel} bot!`;
      ratingDelta = App.botLevel === 'easy' ? 10 : App.botLevel === 'medium' ? 20 : 40;
    } else {
      titleText = '💀 Defeated';
      subText   = `The ${App.botLevel} bot won.`;
      ratingDelta = App.botLevel === 'easy' ? -5 : App.botLevel === 'medium' ? -10 : -20;
    }
  } else if (App.gameMode === 'online') {
    if (winner === App.myColor) {
      titleText = '🏆 You Win!'; subText = 'Great game!'; ratingDelta = 25;
    } else {
      titleText = '💀 You Lose'; subText = 'Better luck next time!'; ratingDelta = -20;
    }
  }

  goTitle.textContent    = titleText;
  goSubtitle.textContent = subText;

  // Update rating if user is logged in and not a local game
  if (App.user && App.gameMode !== 'local' && ratingDelta !== 0) {
    const newRating = Math.max(100, (App.user.rating || 800) + ratingDelta);
    ratingEl.textContent = `${ratingDelta > 0 ? '+' : ''}${ratingDelta} Rating → ${newRating}`;
    show(ratingEl);

    // Persist rating update
    const won = (App.gameMode === 'bot' && winner === 'red') || (App.gameMode === 'online' && winner === App.myColor);
    const lost = !won;
    apiCall('/user/stats-update', {
      userId: App.user.id, newRating,
      won, lost, drawn: false,
    }).then(() => {
      App.user.rating = newRating;
      if (won) App.user.wins = (App.user.wins || 0) + 1;
      else     App.user.losses = (App.user.losses || 0) + 1;
    }).catch(() => {});
  } else {
    hide(ratingEl);
  }

  show(overlay);
  render();
}

function restartGame() {
  hide($('overlay-gameover'));
  App.game = createGameState();
  render();
  if (App.gameMode === 'bot' && App.game.currentPlayer === 'black') botMove();
}

/* ═══════════════════════════════════════════════════════════════
   14. EVENT LISTENERS & BOOT
═══════════════════════════════════════════════════════════════ */

/* ─── AUTH SCREEN ─── */

// Tab switching
$$('.auth-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    $$('.auth-tab').forEach(t => t.classList.remove('active'));
    $$('.auth-form').forEach(f => f.classList.remove('active'));
    tab.classList.add('active');
    $(`${tab.dataset.tab}Form`).classList.add('active');
  });
});

// Build the decorative background board
function buildAuthDecoBrd() {
  const deco = $('authBoardDeco');
  if (!deco) return;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = document.createElement('div');
      sq.style.cssText = `background:${(r+c)%2===0 ? 'transparent' : 'rgba(0,212,170,0.6)'}`;
      deco.appendChild(sq);
    }
  }
}

// Login form
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const errEl = $('loginError');
  hide(errEl);
  try {
    const data = await apiCall('/auth/login', {
      identifier: $('loginIdentifier').value.trim(),
      password:   $('loginPassword').value,
    });
    App.user = data.user;
    loadDashboard();
  } catch (err) {
    errEl.textContent = err.message;
    show(errEl);
  }
});

// Signup form
$('signupForm').addEventListener('submit', async e => {
  e.preventDefault();
  const errEl = $('signupError');
  hide(errEl);
  try {
    const data = await apiCall('/auth/signup', {
      username: $('signupUsername').value.trim(),
      email:    $('signupEmail').value.trim(),
      password: $('signupPassword').value,
    });
    App.user = data.user;
    loadDashboard();
  } catch (err) {
    errEl.textContent = err.message;
    show(errEl);
  }
});

// Guest mode
$('guestBtn').addEventListener('click', () => {
  App.user = null;
  loadDashboard();
});

/* ─── DASHBOARD ─── */

$('logoutBtn').addEventListener('click', () => {
  App.user = null;
  showScreen('screen-auth');
  toast('Signed out', 'info');
});

$('playLocalBtn').addEventListener('click', () => {
  App.gameMode = 'local';
  startGame('local');
});

$('playBotBtn').addEventListener('click', () => {
  show($('modal-bot'));
});

$('closeBotModal').addEventListener('click', () => {
  hide($('modal-bot'));
});

$$('.diff-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    App.botLevel = btn.dataset.level;
    hide($('modal-bot'));
    startGame('bot');
  });
});

$('playOnlineBtn').addEventListener('click', () => {
  if (!App.user) {
    toast('Please sign in to play online', 'error');
    return;
  }
  // Connect socket if not already connected
  if (!App.socket) App.socket = connectSocket();
  if (!App.socket) return;

  show($('modal-matchmaking'));
  $('mmSubText').textContent = 'Searching for a match…';
  App.socket.emit('findMatch', { userId: App.user.id, username: App.user.username, rating: App.user.rating });
});

$('cancelMatchBtn').addEventListener('click', () => {
  if (App.socket) App.socket.emit('cancelMatch');
  hide($('modal-matchmaking'));
});

/* ─── GAME SCREEN ─── */

$('backToMenuBtn').addEventListener('click', () => {
  hide($('overlay-gameover'));
  if (App.socket && App.roomId) {
    App.socket.emit('leaveRoom', { roomId: App.roomId });
    App.roomId = null;
  }
  loadDashboard();
});

$('restartBtn').addEventListener('click', restartGame);
$('sideRestartBtn').addEventListener('click', restartGame);

$('rulesToggle').addEventListener('click', () => {
  const box = $('rulesBox');
  if (box.classList.contains('hidden')) {
    show(box);
    $('rulesToggle').textContent = '✕ Close';
  } else {
    hide(box);
    $('rulesToggle').textContent = 'ℹ Rules';
  }
});

/* ─── GAME OVER OVERLAY ─── */

$('goPlayAgain').addEventListener('click', restartGame);
$('goMenu').addEventListener('click', () => {
  hide($('overlay-gameover'));
  loadDashboard();
});

/* ─── BOOT ─── */

buildAuthDecoBrd();
showScreen('screen-auth');
