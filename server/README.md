# ♔ Kinged — Checkers Online

A full-stack Checkers web app with authentication, matchmaking, bot AI, and real-time multiplayer.

---

## 📁 Project Structure

```
checkers-app/
├── client/
│   ├── index.html     ← All screens (auth, dashboard, game)
│   ├── style.css      ← Dark industrial theme
│   └── script.js      ← Game engine, auth, bot AI, socket client
│
└── server/
    ├── server.js      ← Express + Socket.io backend
    ├── package.json   ← Dependencies list
    └── .env.example   ← Environment variables template
```

---

## 🚀 How to Run (Step by Step)

### Prerequisites
- **Node.js** v16+ → https://nodejs.org/
- A terminal (PowerShell, Terminal, or VS Code terminal)

---

### Step 1 — Open the project in VS Code

```
File → Open Folder → select the "checkers-app" folder
```

---

### Step 2 — Install server dependencies

In VS Code, open the terminal (Ctrl+` or View → Terminal) and run:

```bash
cd server
npm install
```

This downloads Express, Socket.io, bcryptjs, etc. into `server/node_modules/`.

---

### Step 3 — (Optional) Configure environment variables

```bash
# Still inside /server
cp .env.example .env
```

Open `.env` and set:
- `PORT=3000` (or any port you like)
- `MONGO_URI=` (leave blank for in-memory DB, or paste your MongoDB Atlas URL)

---

### Step 4 — Start the server

```bash
# Inside /server
node server.js

# Or, for auto-restart on file changes (development):
npx nodemon server.js
```

You should see:
```
📝 Using in-memory database (no MONGO_URI set)
🚀 Kinged server running at http://localhost:3000
```

---

### Step 5 — Open the game

Open your browser and go to:

```
http://localhost:3000
```

The server automatically serves the `client/` folder as a website.

---

## 🎮 Game Modes

| Mode | Description |
|------|-------------|
| **Local** | 2 players, same device (no login needed) |
| **vs Bot** | Play against AI — Easy / Medium / Hard |
| **Online** | Real-time match vs another player (requires login + server) |

---

## 🔐 Authentication

- Sign up with username + email + password
- Passwords are hashed with **bcryptjs** (never stored in plain text)
- **Without MongoDB**: Accounts persist in server memory (lost on restart)
- **With MongoDB**: Full persistence across restarts

---

## 🗄️ Setting Up MongoDB (for persistent data)

### Free Option — MongoDB Atlas

1. Go to https://www.mongodb.com/atlas and create a free account
2. Create a free "M0" cluster
3. Click "Connect" → "Connect your application"
4. Copy the connection string (looks like `mongodb+srv://...`)
5. Paste it into `server/.env`:

```
MONGO_URI=mongodb+srv://youruser:yourpassword@cluster0.abc.mongodb.net/kinged
```

6. Restart the server — you'll see `✅ MongoDB connected`

---

## 🤖 Bot AI Details

| Level | Strategy |
|-------|----------|
| Easy  | Picks a random valid move |
| Medium| Prefers captures; otherwise random |
| Hard  | Minimax with alpha-beta pruning (depth 7) |

---

## 🔧 Common Issues

**"Cannot connect to server"**
→ Make sure `node server.js` is running in the `/server` folder.

**"Port 3000 already in use"**
→ Change `PORT=3001` in `.env` and refresh the page at `http://localhost:3001`.

**Online play not working**
→ Both players must be on the same local network (or you need to deploy the server publicly).

**Nodemon not found**
→ Run `npm install -g nodemon` or use `npx nodemon server.js`.

---

## 🌐 Deploying Online (Optional)

To let players on the internet connect:

1. Deploy server to **Railway**, **Render**, or **Fly.io** (all free tiers available)
2. Update `SERVER_URL` in `client/script.js` from `http://localhost:3000` to your deployed URL
3. Set `MONGO_URI` in the deployment environment variables

---

## 🛠️ Customisation Tips

| What to change | Where |
|---|---|
| Color scheme | CSS variables at top of `style.css` |
| Board colours | `--sq-light` / `--sq-dark` in `style.css` |
| Bot difficulty depth | `minimax(board, 7, ...)` in `script.js` — change `7` |
| Starting rating | `rating: 800` in `server.js` createUser |
| Rating change per win | `ratingDelta` values in `endGame()` in `script.js` |
