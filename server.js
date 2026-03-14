const { WebSocketServer } = require('ws');
const http = require('http');
const fs = require('fs');
const path = require('path');

// ═══════════════════════════════════════
//  CONFIG
// ═══════════════════════════════════════
const PORT = process.env.PORT || 3000;
const WORLD = 4000;
const FOOD_COUNT = 600;
const VIRUS_COUNT = 18;
const BOT_COUNT = 15;
const TICK_RATE = 30; // ms per tick (~33fps server)
const SESSION_DURATION = 30 * 60 * 1000;
const BOT_NAMES = ['Aziz','Bora','Ceren','Defne','Efe','Fatma','Gökhan','Hande',
  'İrem','Jale','Kerem','Lale','Mert','Nisan','Okan','Pelin','Ramazan','Selin','Tarık','Ufuk'];

// ═══════════════════════════════════════
//  UTILS
// ═══════════════════════════════════════
function rnd(a, b) { return a + Math.random() * (b - a); }
function dist(a, b) { const dx = a.x - b.x, dy = a.y - b.y; return Math.sqrt(dx*dx + dy*dy); }
function massToR(m) { return Math.sqrt(m) * 4.5; }
function rColor() {
  const hues = [0,25,45,80,150,180,200,260,300,330];
  return `hsl(${hues[Math.floor(Math.random()*hues.length)]},70%,55%)`;
}
let _id = 1;
function uid() { return _id++; }

// ═══════════════════════════════════════
//  GAME STATE
// ═══════════════════════════════════════
let food = [], viruses = [], ejectedMass = [];
let players = new Map(); // socketId -> player
let bots = [];
let sessionStart = Date.now();
let frame = 0;

// ═══════════════════════════════════════
//  CELL / PLAYER FACTORY
// ═══════════════════════════════════════
function createCell(x, y, mass, color, name) {
  return { x, y, mass, color, name, vx: 0, vy: 0, mergeTimer: 0, id: uid() };
}

function createPlayer(id, name) {
  const color = `hsl(${Math.floor(Math.random()*360)},70%,60%)`;
  const x = rnd(200, WORLD-200), y = rnd(200, WORLD-200);
  return {
    id, name, color, alive: true,
    cells: [createCell(x, y, 10, color, name)],
    input: { tx: x, ty: y, moving: false },
    kills: 0, maxMass: 10,
    respawnPos: null
  };
}

function createBot(name) {
  const color = rColor();
  const x = rnd(100, WORLD-100), y = rnd(100, WORLD-100);
  return {
    id: 'bot_' + uid(), name, color,
    cells: [createCell(x, y, 10, color, name)],
    targetX: rnd(0, WORLD), targetY: rnd(0, WORLD),
    thinkTimer: 0, alive: true,
    aggression: Math.random(),
    isBot: true
  };
}

// ═══════════════════════════════════════
//  WORLD INIT
// ═══════════════════════════════════════
function spawnFood(count) {
  for (let i = 0; i < count; i++) {
    food.push({
      id: uid(),
      x: rnd(20, WORLD-20), y: rnd(20, WORLD-20),
      r: 6 + Math.random() * 5,
      color: `hsl(${Math.floor(Math.random()*360)},80%,60%)`
    });
  }
}

function spawnVirus() {
  return { id: uid(), x: rnd(100,WORLD-100), y: rnd(100,WORLD-100), r: 40, rotation: Math.random()*Math.PI*2 };
}

function initWorld() {
  food = []; viruses = []; ejectedMass = []; bots = [];
  spawnFood(FOOD_COUNT);
  for (let i = 0; i < VIRUS_COUNT; i++) viruses.push(spawnVirus());
  bots = BOT_NAMES.slice(0, BOT_COUNT).map(n => createBot(n));
  sessionStart = Date.now();
  frame = 0;
  console.log('World initialized');
}

// ═══════════════════════════════════════
//  PHYSICS
// ═══════════════════════════════════════
function moveCell(cell, tx, ty, speedMult = 1) {
  if (speedMult === 0) {
    cell.vx *= 0.75; cell.vy *= 0.75;
    cell.x = Math.max(massToR(cell.mass), Math.min(WORLD-massToR(cell.mass), cell.x+cell.vx));
    cell.y = Math.max(massToR(cell.mass), Math.min(WORLD-massToR(cell.mass), cell.y+cell.vy));
    return;
  }
  const dx = tx - cell.x, dy = ty - cell.y;
  const d = Math.sqrt(dx*dx + dy*dy);
  if (d < 1) return;
  const r = massToR(cell.mass);
  const spd = (2.2 / Math.sqrt(r) * speedMult) * Math.min(d/r, 1);
  cell.vx += (dx/d) * spd;
  cell.vy += (dy/d) * spd;
  cell.vx *= 0.88; cell.vy *= 0.88;
  cell.x = Math.max(r, Math.min(WORLD-r, cell.x+cell.vx));
  cell.y = Math.max(r, Math.min(WORLD-r, cell.y+cell.vy));
}

function splitCell(cells, idx, tx, ty) {
  const c = cells[idx];
  if (c.mass < 20 || cells.length >= 16) return;
  const newMass = c.mass / 2;
  c.mass = newMass;
  const dx = tx-c.x, dy = ty-c.y;
  const d = Math.sqrt(dx*dx+dy*dy) || 1;
  const nc = createCell(c.x, c.y, newMass, c.color, c.name);
  nc.vx = (dx/d)*12; nc.vy = (dy/d)*12;
  nc.mergeTimer = 80; c.mergeTimer = 80;
  cells.push(nc);
}

function dashCells(cells, tx, ty) {
  cells.forEach(c => {
    const dx = tx-c.x, dy = ty-c.y;
    const d = Math.sqrt(dx*dx+dy*dy) || 1;
    c.vx = (dx/d)*28; c.vy = (dy/d)*28;
  });
}

function ejectMassFrom(cell, tx, ty) {
  if (cell.mass < 20) return null;
  cell.mass -= 8;
  const dx = tx-cell.x, dy = ty-cell.y;
  const d = Math.sqrt(dx*dx+dy*dy) || 1;
  return {
    id: uid(),
    x: cell.x+(dx/d)*massToR(cell.mass),
    y: cell.y+(dy/d)*massToR(cell.mass),
    vx: (dx/d)*8, vy: (dy/d)*8,
    mass: 8, r: 12, color: cell.color, life: 60
  };
}

function mergeCells(cells) {
  for (let i = cells.length-1; i >= 0; i--) {
    if (cells[i].mergeTimer > 0) { cells[i].mergeTimer--; continue; }
    for (let j = i-1; j >= 0; j--) {
      if (cells[j].mergeTimer > 0) continue;
      if (dist(cells[i], cells[j]) < massToR(cells[i].mass)*0.5) {
        cells[j].mass += cells[i].mass;
        cells.splice(i, 1);
        break;
      }
    }
  }
}

function eatFood(cells) {
  const eaten = [];
  for (let i = food.length-1; i >= 0; i--) {
    const f = food[i];
    for (const c of cells) {
      if (dist(c, f) < massToR(c.mass) - f.r*0.5) {
        c.mass += f.r * 0.08;
        eaten.push(f.id);
        food.splice(i, 1);
        break;
      }
    }
  }
  return eaten;
}

function eatEjected(cells) {
  for (let i = ejectedMass.length-1; i >= 0; i--) {
    const e = ejectedMass[i];
    for (const c of cells) {
      if (dist(c, e) < massToR(c.mass) - e.r*0.5) {
        c.mass += e.mass;
        ejectedMass.splice(i, 1);
        break;
      }
    }
  }
}

function checkVirus(cells) {
  const removedViruses = [];
  for (let vi = viruses.length-1; vi >= 0; vi--) {
    const v = viruses[vi];
    for (let i = cells.length-1; i >= 0; i--) {
      const c = cells[i];
      const r = massToR(c.mass);
      if (r > v.r && dist(c, v) < r) {
        c.mass += v.r * 0.8;
        const pieces = Math.min(Math.floor(c.mass/20), 16-cells.length, 8);
        if (pieces >= 1) {
          const massPerPiece = c.mass / (pieces+1);
          c.mass = massPerPiece; c.mergeTimer = 120;
          for (let p = 0; p < pieces; p++) {
            const angle = (p/pieces)*Math.PI*2 + Math.random()*0.3;
            const nc = createCell(c.x, c.y, massPerPiece, c.color, c.name);
            nc.vx = Math.cos(angle)*10; nc.vy = Math.sin(angle)*10;
            nc.mergeTimer = 120;
            cells.push(nc);
          }
        }
        removedViruses.push(v.id);
        viruses.splice(vi, 1);
        break;
      }
    }
  }
  return removedViruses;
}

// Returns {eaterId, killedIds[]}
function cellEat(eaterObj, preyObj) {
  const killedCellIds = [];
  const preyCells = preyObj.cells;
  for (let i = preyCells.length-1; i >= 0; i--) {
    const prey = preyCells[i];
    const pr = massToR(prey.mass);
    for (const eater of eaterObj.cells) {
      const er = massToR(eater.mass);
      if (er > pr*1.12 && dist(eater, prey) < er - pr*0.4) {
        eater.mass += prey.mass * 0.8;
        killedCellIds.push(prey.id);
        preyCells.splice(i, 1);
        break;
      }
    }
  }
  return killedCellIds;
}

// ═══════════════════════════════════════
//  BOT AI
// ═══════════════════════════════════════
function updateBot(bot) {
  if (!bot.alive) return;
  bot.thinkTimer--;
  if (bot.thinkTimer > 0) {
    bot.cells.forEach(c => moveCell(c, bot.targetX, bot.targetY));
    return;
  }
  bot.thinkTimer = 20 + Math.floor(Math.random()*20);
  const myMass = bot.cells.reduce((s,c)=>s+c.mass, 0);
  let flee = false;

  // Nearest food
  let bestFood = null, bestDist = 999999;
  for (const f of food) {
    const d = dist(bot.cells[0], f);
    if (d < bestDist) { bestDist = d; bestFood = f; }
  }

  // Check real players
  for (const [, p] of players) {
    if (!p.alive || p.cells.length === 0) continue;
    const pm = p.cells.reduce((s,c)=>s+c.mass, 0);
    const pd = dist(bot.cells[0], p.cells[0]);
    if (pm > myMass*1.2 && pd < 400) {
      bot.targetX = bot.cells[0].x + (bot.cells[0].x - p.cells[0].x)*2;
      bot.targetY = bot.cells[0].y + (bot.cells[0].y - p.cells[0].y)*2;
      flee = true; break;
    } else if (myMass > pm*1.2 && pd < 350 && bot.aggression > 0.3) {
      bot.targetX = p.cells[0].x; bot.targetY = p.cells[0].y;
      flee = true; break;
    }
  }

  if (!flee) {
    for (const other of bots) {
      if (other === bot || !other.alive) continue;
      const om = other.cells.reduce((s,c)=>s+c.mass, 0);
      const od = dist(bot.cells[0], other.cells[0]);
      if (om > myMass*1.2 && od < 350) {
        bot.targetX = bot.cells[0].x + (bot.cells[0].x - other.cells[0].x)*2;
        bot.targetY = bot.cells[0].y + (bot.cells[0].y - other.cells[0].y)*2;
        flee = true; break;
      } else if (myMass > om*1.2 && od < 300 && bot.aggression > 0.5) {
        bot.targetX = other.cells[0].x; bot.targetY = other.cells[0].y;
        flee = true; break;
      }
    }
  }

  if (!flee && bestFood) { bot.targetX = bestFood.x; bot.targetY = bestFood.y; }
  if (!flee && Math.random() < 0.1) { bot.targetX = rnd(50, WORLD-50); bot.targetY = rnd(50, WORLD-50); }
  bot.targetX = Math.max(0, Math.min(WORLD, bot.targetX));
  bot.targetY = Math.max(0, Math.min(WORLD, bot.targetY));
  bot.cells.forEach(c => moveCell(c, bot.targetX, bot.targetY));
  if (myMass > 60 && Math.random() < 0.004) splitCell(bot.cells, 0, bot.targetX, bot.targetY);
}

// ═══════════════════════════════════════
//  BROADCAST HELPER
// ═══════════════════════════════════════
const wss_ref = { wss: null };

function broadcast(msg) {
  if (!wss_ref.wss) return;
  const data = JSON.stringify(msg);
  wss_ref.wss.clients.forEach(ws => {
    if (ws.readyState === 1) ws.send(data);
  });
}

function sendTo(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

// ═══════════════════════════════════════
//  GAME TICK
// ═══════════════════════════════════════
function gameTick() {
  frame++;
  const events = [];

  // Ejected mass physics
  for (let i = ejectedMass.length-1; i >= 0; i--) {
    const e = ejectedMass[i];
    e.x += e.vx; e.y += e.vy;
    e.vx *= 0.9; e.vy *= 0.9;
    e.life--;
    if (e.life <= 0 || e.x < 0 || e.x > WORLD || e.y < 0 || e.y > WORLD) {
      ejectedMass.splice(i, 1);
    }
  }

  // Update players
  for (const [id, p] of players) {
    if (!p.alive) continue;
    p.cells.forEach(c => moveCell(c, p.input.tx, p.input.ty, p.input.moving ? 1 : 0));
    mergeCells(p.cells);
    const ateFood = eatFood(p.cells);
    if (ateFood.length) events.push({ type: 'ateFood', ids: ateFood });
    eatEjected(p.cells);
    const removedViruses = checkVirus(p.cells);
    if (removedViruses.length) events.push({ type: 'virusEaten', ids: removedViruses });

    const totalMass = p.cells.reduce((s,c)=>s+c.mass, 0);
    if (totalMass > p.maxMass) p.maxMass = totalMass;

    // Player eats bots
    for (const bot of bots) {
      if (!bot.alive) continue;
      const killed = cellEat(p, bot);
      if (killed.length) {
        events.push({ type: 'cellsRemoved', ids: killed });
        if (bot.cells.length === 0) {
          bot.alive = false;
          p.kills++;
          events.push({ type: 'kill', killer: p.name, victim: bot.name });
          setTimeout(() => {
            bot.cells = [createCell(rnd(100,WORLD-100), rnd(100,WORLD-100), 10, bot.color, bot.name)];
            bot.alive = true;
          }, 5000 + Math.random()*5000);
        }
      }
    }

    // Player eats player
    for (const [oid, other] of players) {
      if (oid === id || !other.alive) continue;
      const killed = cellEat(p, other);
      if (killed.length) {
        events.push({ type: 'cellsRemoved', ids: killed });
        p.kills++;
        if (other.cells.length === 0) {
          other.alive = false;
          other.respawnPos = { x: other.cells[0]?.x || rnd(100,WORLD-100), y: other.cells[0]?.y || rnd(100,WORLD-100) };
          events.push({ type: 'kill', killer: p.name, victim: other.name });
          // Notify the dead player
          const ws = wss_ref.wss && [...wss_ref.wss.clients].find(c => c.playerId === oid);
          if (ws) sendTo(ws, { type: 'dead', maxMass: Math.floor(other.maxMass), kills: other.kills });
        }
      }
    }
  }

  // Update bots
  for (const bot of bots) {
    if (!bot.alive) continue;
    updateBot(bot);
    mergeCells(bot.cells);
    const ateFood = eatFood(bot.cells);
    if (ateFood.length) events.push({ type: 'ateFood', ids: ateFood });
    eatEjected(bot.cells);
    const removedViruses = checkVirus(bot.cells);
    if (removedViruses.length) events.push({ type: 'virusEaten', ids: removedViruses });

    for (const other of bots) {
      if (other === bot || !other.alive) continue;
      const killed = cellEat(bot, other);
      if (killed.length) {
        events.push({ type: 'cellsRemoved', ids: killed });
        if (other.cells.length === 0) {
          other.alive = false;
          events.push({ type: 'kill', killer: bot.name, victim: other.name });
          setTimeout(() => {
            other.cells = [createCell(rnd(100,WORLD-100), rnd(100,WORLD-100), 10, other.color, other.name)];
            other.alive = true;
          }, 5000 + Math.random()*5000);
        }
      }
    }
  }

  // Respawn food
  if (frame % 3 === 0 && food.length < FOOD_COUNT) {
    const newFood = [];
    for (let i = 0; i < 3; i++) {
      const f = { id: uid(), x: rnd(20,WORLD-20), y: rnd(20,WORLD-20), r: 6+Math.random()*5, color: `hsl(${Math.floor(Math.random()*360)},80%,60%)` };
      food.push(f); newFood.push(f);
    }
    if (newFood.length) events.push({ type: 'newFood', items: newFood });
  }

  // Rotate viruses
  viruses.forEach(v => v.rotation += 0.005);

  // Session reset
  if (Date.now() - sessionStart > SESSION_DURATION) {
    broadcast({ type: 'sessionReset' });
    initWorld();
    // Re-add all connected players
    for (const [id, p] of players) {
      const np = createPlayer(id, p.name);
      np.kills = 0; np.maxMass = 10;
      players.set(id, np);
    }
    return;
  }

  // Build snapshot — only send entities in viewport vicinity (broad phase)
  const snapshot = {
    type: 'tick',
    frame,
    sessionRemaining: SESSION_DURATION - (Date.now() - sessionStart),
    players: [...players.values()].filter(p => p.alive).map(p => ({
      id: p.id, name: p.name, color: p.color, cells: p.cells
    })),
    bots: bots.filter(b => b.alive).map(b => ({
      id: b.id, name: b.name, color: b.color, cells: b.cells
    })),
    food,
    viruses,
    ejectedMass,
    events
  };

  broadcast(snapshot);
}

// ═══════════════════════════════════════
//  HTTP + WS SERVER
// ═══════════════════════════════════════
const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/index.html') {
    const file = path.join(__dirname, 'index.html');
    if (fs.existsSync(file)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(file).pipe(res);
    } else {
      res.writeHead(404); res.end('index.html not found');
    }
  } else {
    res.writeHead(404); res.end();
  }
});

const wss = new WebSocketServer({ server });
wss_ref.wss = wss;

wss.on('connection', (ws) => {
  const playerId = 'p_' + uid();
  ws.playerId = playerId;
  console.log(`+ Player connected: ${playerId} (total: ${wss.clients.size})`);

  // Send initial world state
  sendTo(ws, {
    type: 'init',
    playerId,
    world: WORLD,
    food,
    viruses,
    sessionRemaining: SESSION_DURATION - (Date.now() - sessionStart)
  });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'join') {
      const p = createPlayer(playerId, msg.name || 'Oyuncu');
      players.set(playerId, p);
      broadcast({ type: 'playerJoined', id: playerId, name: p.name, color: p.color });
      sendTo(ws, { type: 'joined', player: p });
    }

    if (msg.type === 'input') {
      const p = players.get(playerId);
      if (p && p.alive) {
        p.input.tx = msg.tx;
        p.input.ty = msg.ty;
        p.input.moving = msg.moving;
      }
    }

    if (msg.type === 'split') {
      const p = players.get(playerId);
      if (p && p.alive) {
        [...p.cells].forEach((_, i) => { if (i < p.cells.length) splitCell(p.cells, i, msg.tx, msg.ty); });
      }
    }

    if (msg.type === 'eject') {
      const p = players.get(playerId);
      if (p && p.alive) {
        p.cells.forEach(c => {
          const e = ejectMassFrom(c, msg.tx, msg.ty);
          if (e) ejectedMass.push(e);
        });
      }
    }

    if (msg.type === 'dash') {
      const p = players.get(playerId);
      if (p && p.alive) dashCells(p.cells, msg.tx, msg.ty);
    }

    if (msg.type === 'respawn') {
      const p = players.get(playerId);
      if (p && !p.alive) {
        const pos = msg.keepPos && p.respawnPos ? p.respawnPos : { x: rnd(200,WORLD-200), y: rnd(200,WORLD-200) };
        p.cells = [createCell(pos.x, pos.y, 10, p.color, p.name)];
        p.alive = true; p.kills = 0; p.respawnPos = null;
        sendTo(ws, { type: 'respawned', player: p });
      }
    }
  });

  ws.on('close', () => {
    console.log(`- Player disconnected: ${playerId}`);
    players.delete(playerId);
    broadcast({ type: 'playerLeft', id: playerId });
  });
});

// ═══════════════════════════════════════
//  START
// ═══════════════════════════════════════
initWorld();
setInterval(gameTick, TICK_RATE);
server.listen(PORT, () => console.log(`🧬 Hücre.io server running on port ${PORT}`));
