/* ================================================================
   server.js — Kinged Checkers Backend
   ─────────────────────────────────────────────────────────────
   Tech: Node.js + Express + Socket.io + MongoDB (optional)
   
   SECTIONS:
     1. IMPORTS & CONFIG
     2. DATABASE (MongoDB or in-memory fallback)
     3. EXPRESS SETUP (CORS, JSON, Static)
     4. AUTH ROUTES (/auth/login, /auth/signup)
     5. USER ROUTES (/user/stats-update)
     6. SOCKET.IO — MATCHMAKING & REALTIME MOVES
     7. SERVER START
================================================================ */

'use strict';

/* ═══════════════════════════════════════════════════════════════
   1. IMPORTS & CONFIG
═══════════════════════════════════════════════════════════════ */

const express    = require('express');
const http       = require('http');
const { Server } = require('socket.io');
const cors       = require('cors');
const bcrypt     = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

// Load .env if present (for MONGO_URI, PORT, etc.)
try { require('dotenv').config(); } catch(_) {}

const PORT      = process.env.PORT      || 3000;
const MONGO_URI = process.env.MONGO_URI || null; // Set this in .env for real MongoDB

/* ═══════════════════════════════════════════════════════════════
   2. DATABASE LAYER
   ─────────────────────────────────────────────────────────────
   If MONGO_URI is set → use MongoDB via mongoose.
   Otherwise → use a simple in-memory store (data resets on restart).
   
   All DB operations are wrapped in a common interface:
     db.findUser(identifier) → user | null
     db.findUserById(id)     → user | null
     db.createUser(data)     → user
     db.updateUser(id, patch)→ user
═══════════════════════════════════════════════════════════════ */

let db;

// ── IN-MEMORY STORE (default, no setup needed) ──
function createMemoryDB() {
  const users = new Map(); // id → user object
  const byIdentifier = new Map(); // lowercase username/email → id

  return {
    async findUser(identifier) {
      const id = byIdentifier.get(identifier.toLowerCase());
      return id ? users.get(id) : null;
    },
    async findUserById(id) {
      return users.get(id) || null;
    },
    async createUser({ username, email, passwordHash }) {
      if (byIdentifier.has(username.toLowerCase()) || byIdentifier.has(email.toLowerCase())) {
        throw new Error('Username or email already taken');
      }
      const user = {
        id: uuidv4(),
        username,
        email: email.toLowerCase(),
        passwordHash,
        rating: 800,
        wins: 0,
        losses: 0,
        draws: 0,
        createdAt: new Date(),
      };
      users.set(user.id, user);
      byIdentifier.set(username.toLowerCase(), user.id);
      byIdentifier.set(email.toLowerCase(), user.id);
      return user;
    },
    async updateUser(id, patch) {
      const user = users.get(id);
      if (!user) throw new Error('User not found');
      Object.assign(user, patch);
      return user;
    },
  };
}

// ── MONGODB STORE (used when MONGO_URI is set) ──
async function createMongoDBStore() {
  const mongoose = require('mongoose');
  await mongoose.connect(MONGO_URI);
  console.log('✅ MongoDB connected');

  // User schema
  const userSchema = new mongoose.Schema({
    id:           { type: String, default: () => uuidv4(), unique: true },
    username:     { type: String, required: true, unique: true },
    email:        { type: String, required: true, unique: true, lowercase: true },
    passwordHash: { type: String, required: true },
    rating:       { type: Number, default: 800 },
    wins:         { type: Number, default: 0 },
    losses:       { type: Number, default: 0 },
    draws:        { type: Number, default: 0 },
    createdAt:    { type: Date, default: Date.now },
  });

  const User = mongoose.model('User', userSchema);

  return {
    async findUser(identifier) {
      const lo = identifier.toLowerCase();
      return User.findOne({ $or: [{ username: new RegExp(`^${lo}$`, 'i') }, { email: lo }] });
    },
    async findUserById(id) {
      return User.findOne({ id });
    },
    async createUser({ username, email, passwordHash }) {
      try {
        const user = await User.create({ username, email, passwordHash });
        return user;
      } catch (err) {
        if (err.code === 11000) throw new Error('Username or email already taken');
        throw err;
      }
    },
    async updateUser(id, patch) {
      return User.findOneAndUpdate({ id }, patch, { new: true });
    },
  };
}

/* ═══════════════════════════════════════════════════════════════
   3. EXPRESS + HTTP + SOCKET.IO SETUP
═══════════════════════════════════════════════════════════════ */

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, {
  cors: {
    origin: '*',      // In production, restrict to your frontend domain
    methods: ['GET', 'POST'],
  }
});

// Middleware
app.use(cors());
app.use(express.json());

// Serve the client folder as static files
// So you can visit http://localhost:3000 to see the game
const path = require('path');
app.use(express.static(path.join(__dirname, '..', 'client')));

/* ═══════════════════════════════════════════════════════════════
   4. AUTH ROUTES
═══════════════════════════════════════════════════════════════ */

/**
 * Helper: strip passwordHash before sending user to client
 */
function safeUser(user) {
  if (!user) return null;
  const { passwordHash, _id, __v, ...safe } = (user.toObject ? user.toObject() : user);
  return safe;
}

/**
 * POST /auth/signup
 * Body: { username, email, password }
 */
app.post('/auth/signup', async (req, res) => {
  try {
    const { username, email, password } = req.body;

    // Validate inputs
    if (!username || username.trim().length < 2) {
      return res.status(400).json({ message: 'Username must be at least 2 characters' });
    }
    if (!email || !email.includes('@')) {
      return res.status(400).json({ message: 'Invalid email address' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 10);

    // Create user
    const user = await db.createUser({
      username: username.trim(),
      email: email.trim().toLowerCase(),
      passwordHash,
    });

    res.json({ user: safeUser(user) });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

/**
 * POST /auth/login
 * Body: { identifier (username or email), password }
 */
app.post('/auth/login', async (req, res) => {
  try {
    const { identifier, password } = req.body;
    if (!identifier || !password) {
      return res.status(400).json({ message: 'Identifier and password required' });
    }

    const user = await db.findUser(identifier.trim());
    if (!user) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    res.json({ user: safeUser(user) });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

/* ═══════════════════════════════════════════════════════════════
   5. USER ROUTES
═══════════════════════════════════════════════════════════════ */

/**
 * POST /user/stats-update
 * Body: { userId, newRating, won, lost, drawn }
 */
app.post('/user/stats-update', async (req, res) => {
  try {
    const { userId, newRating, won, lost, drawn } = req.body;
    const user = await db.findUserById(userId);
    if (!user) return res.status(404).json({ message: 'User not found' });

    const patch = {
      rating:  newRating,
      wins:    (user.wins   || 0) + (won   ? 1 : 0),
      losses:  (user.losses || 0) + (lost  ? 1 : 0),
      draws:   (user.draws  || 0) + (drawn ? 1 : 0),
    };

    await db.updateUser(userId, patch);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

/* ═══════════════════════════════════════════════════════════════
   6. SOCKET.IO — MATCHMAKING & REAL-TIME MOVES
   ─────────────────────────────────────────────────────────────
   
   Matchmaking flow:
   1. Player emits 'findMatch' with their info.
   2. If the queue is empty, add them to the queue.
   3. If someone is already waiting, pair them:
      - Create a room (random ID).
      - Randomly assign colors.
      - Emit 'matchFound' to both players.
   4. Players exchange moves by emitting 'makeMove'.
   5. Server relays the move to the opponent via 'opponentMove'.
═══════════════════════════════════════════════════════════════ */

// Players waiting for a match: { socketId, userId, username, rating }
const waitingQueue = [];

// Active rooms: roomId → { players: [socketId, socketId], colors: { socketId: 'red'|'black' } }
const activeRooms = new Map();

io.on('connection', (socket) => {
  console.log(`🔌 Socket connected: ${socket.id}`);

  /* ── Find a match ── */
  socket.on('findMatch', ({ userId, username, rating }) => {
    console.log(`🔍 ${username} looking for a match (rating: ${rating})`);

    // Remove any stale entry for this socket
    removeFromQueue(socket.id);

    if (waitingQueue.length === 0) {
      // No one waiting — add to queue
      waitingQueue.push({ socketId: socket.id, userId, username, rating });
      socket.emit('waitingForOpponent');
      console.log(`⏳ ${username} added to queue`);
    } else {
      // Found an opponent — pair up
      const opponent = waitingQueue.shift();
      const roomId   = uuidv4().slice(0, 8);

      // Randomly assign colors
      const [colorA, colorB] = Math.random() < 0.5 ? ['red', 'black'] : ['black', 'red'];

      // Store room
      activeRooms.set(roomId, {
        players: [socket.id, opponent.socketId],
        colors:  {
          [socket.id]:          colorA,
          [opponent.socketId]:  colorB,
        },
      });

      // Join both sockets to the room
      socket.join(roomId);
      io.sockets.sockets.get(opponent.socketId)?.join(roomId);

      // Notify both players
      socket.emit('matchFound', {
        roomId,
        yourColor: colorA,
        opponent:  opponent.username,
      });

      io.to(opponent.socketId).emit('matchFound', {
        roomId,
        yourColor: colorB,
        opponent:  username,
      });

      console.log(`✅ Match: ${username} (${colorA}) vs ${opponent.username} (${colorB}) — room ${roomId}`);
    }
  });

  /* ── Cancel matchmaking ── */
  socket.on('cancelMatch', () => {
    removeFromQueue(socket.id);
    console.log(`❌ ${socket.id} cancelled matchmaking`);
  });

  /* ── Make a move ── */
  socket.on('makeMove', ({ roomId, move }) => {
    const room = activeRooms.get(roomId);
    if (!room) return;

    // Find the opponent's socket ID
    const opponentId = room.players.find(id => id !== socket.id);
    if (opponentId) {
      io.to(opponentId).emit('opponentMove', { move });
    }
  });

  /* ── Leave room ── */
  socket.on('leaveRoom', ({ roomId }) => {
    socket.leave(roomId);
    const room = activeRooms.get(roomId);
    if (room) {
      const opponentId = room.players.find(id => id !== socket.id);
      if (opponentId) {
        io.to(opponentId).emit('opponentLeft');
      }
      activeRooms.delete(roomId);
    }
  });

  /* ── Disconnect ── */
  socket.on('disconnect', () => {
    console.log(`🔌 Socket disconnected: ${socket.id}`);
    removeFromQueue(socket.id);

    // Notify opponent if in a room
    for (const [roomId, room] of activeRooms) {
      if (room.players.includes(socket.id)) {
        const opponentId = room.players.find(id => id !== socket.id);
        if (opponentId) io.to(opponentId).emit('opponentLeft');
        activeRooms.delete(roomId);
        break;
      }
    }
  });
});

/** Remove a socket from the waiting queue */
function removeFromQueue(socketId) {
  const idx = waitingQueue.findIndex(p => p.socketId === socketId);
  if (idx !== -1) waitingQueue.splice(idx, 1);
}

/* ═══════════════════════════════════════════════════════════════
   7. SERVER START
═══════════════════════════════════════════════════════════════ */

async function startServer() {
  // Try to connect to MongoDB; fall back to in-memory DB
  if (MONGO_URI) {
    try {
      db = await createMongoDBStore();
    } catch (err) {
      console.warn('⚠️  MongoDB connection failed, using in-memory DB:', err.message);
      db = createMemoryDB();
    }
  } else {
    db = createMemoryDB();
    console.log('📝 Using in-memory database (no MONGO_URI set)');
    console.log('   → User data will be lost when the server restarts.');
    console.log('   → Set MONGO_URI in .env for persistent storage.\n');
  }

  server.listen(PORT, () => {
    console.log(`\n🚀 Kinged server running at http://localhost:${PORT}`);
    console.log(`   Open that URL in your browser to play!\n`);
  });
}

startServer();
