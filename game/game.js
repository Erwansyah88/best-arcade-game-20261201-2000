/* Lumen Harvest — an original arcade catch-and-dodge game.
 *
 * You are Lumo, a little lantern keeper in a night orchard.
 * Glowing lumen orbs drift down from the trees: catch them.
 * Dark thorn shards fall too: dodge them, or spend a pulse to
 * shatter them. Chains of catches raise your combo multiplier,
 * and every 20 catches the orchard grows wilder (next wave).
 *
 * Controls: mouse move or Arrow keys / A D to slide, Space or
 * click to pulse, P to pause, M to mute, R to restart, Enter to
 * start. Everything here is drawn and sounded in code — no
 * external files, no network, no libraries.
 *
 * Demo states for screenshots (same live render loop, fixed
 * seed so the picture is reproducible):
 *   ?demo=play  — mid-game, wave 3, orbs in the air
 *   ?demo=over  — game-over screen with a final score
 *   (no parameter — the normal title screen)
 */

'use strict';

var canvas = document.getElementById('game');
var ctx = canvas.getContext('2d');

var W = 960;
var H = 600;
var GROUND_Y = 548;
var PLAYER_Y = 512;

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function clamp(value, low, high) {
  if (value < low) return low;
  if (value > high) return high;
  return value;
}

function randRange(low, high) {
  return low + Math.random() * (high - low);
}

/* Deterministic PRNG (mulberry32) used only for demo states, so a
   screenshot taken twice shows the same scene. */
function mulberry32(seed) {
  var a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickDemo() {
  var match = /[?&]demo=(play|over|title)/.exec(window.location.search || '');
  return match ? match[1] : null;
}

/* ------------------------------------------------------------------ */
/* Sound: tiny WebAudio synth, generated in code, no audio files.     */
/* ------------------------------------------------------------------ */

var audio = {
  ctx: null,
  muted: false,
  ensure: function () {
    if (!this.ctx) {
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      } catch (e) {
        this.ctx = null;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  },
  tone: function (freq, dur, type, vol, when) {
    if (!this.ctx || this.muted) return;
    var t0 = this.ctx.currentTime + (when || 0);
    var osc = this.ctx.createOscillator();
    var gain = this.ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol || 0.12, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  },
  catch: function (combo) {
    var base = 520 + Math.min(combo, 8) * 45;
    this.tone(base, 0.14, 'sine', 0.14);
    this.tone(base * 1.5, 0.18, 'sine', 0.09, 0.05);
  },
  blossom: function () {
    this.tone(660, 0.12, 'triangle', 0.14);
    this.tone(880, 0.12, 'triangle', 0.12, 0.07);
    this.tone(1320, 0.2, 'sine', 0.1, 0.14);
  },
  hurt: function () {
    this.tone(160, 0.25, 'sawtooth', 0.14);
    this.tone(90, 0.3, 'square', 0.1, 0.05);
  },
  power: function () {
    this.tone(523, 0.1, 'triangle', 0.13);
    this.tone(659, 0.1, 'triangle', 0.13, 0.08);
    this.tone(784, 0.16, 'triangle', 0.13, 0.16);
  },
  pulse: function () {
    this.tone(300, 0.2, 'sine', 0.12);
    this.tone(180, 0.25, 'sine', 0.1, 0.04);
  },
  wave: function () {
    this.tone(392, 0.12, 'triangle', 0.12);
    this.tone(587, 0.2, 'triangle', 0.12, 0.1);
  },
  over: function () {
    this.tone(392, 0.25, 'triangle', 0.13);
    this.tone(330, 0.25, 'triangle', 0.13, 0.22);
    this.tone(262, 0.5, 'triangle', 0.13, 0.44);
  }
};

/* ------------------------------------------------------------------ */
/* Game state                                                          */
/* ------------------------------------------------------------------ */

var state = 'title'; // title | playing | paused | over
var score = 0;
var best = 0;
var lives = 3;
var wave = 1;
var catches = 0;
var streak = 0;
var combo = 1;
var doubleUntil = 0; // timestamp (ms) while 2x points last
var shield = false;
var pulseCharges = 3;
var pulseRegen = 0; // seconds accumulated toward next charge
var shake = 0; // screen-shake magnitude, decays
var elapsed = 0; // seconds of active play
var waveBanner = 0; // seconds left to show the wave banner
var timeMs = 0;

var player = {
  x: W / 2,
  targetX: W / 2,
  speed: 560,
  radius: 34,
  tilt: 0
};

var keys = {};
var mouseX = null;

var entities = []; // falling orbs, thorns, power-ups
var particles = []; // sparks, petals, shards
var floaters = []; // floating "+10" texts
var stars = []; // background starfield
var fireflies = []; // ambient drifting lights

var spawnTimer = 0;
var demoMode = pickDemo();

function resetGame() {
  score = 0;
  lives = 3;
  wave = 1;
  catches = 0;
  streak = 0;
  combo = 1;
  doubleUntil = 0;
  shield = false;
  pulseCharges = 3;
  pulseRegen = 0;
  shake = 0;
  elapsed = 0;
  waveBanner = 0;
  entities = [];
  particles = [];
  floaters = [];
  player.x = W / 2;
  player.targetX = W / 2;
  player.tilt = 0;
  spawnTimer = 0.4;
}

function comboMultiplier() {
  return 1 + Math.min(Math.floor(streak / 4), 4);
}

function fallSpeed() {
  return 130 + wave * 26;
}

function spawnInterval() {
  return Math.max(0.34, 0.95 - wave * 0.07);
}

/* ------------------------------------------------------------------ */
/* Spawning                                                            */
/* ------------------------------------------------------------------ */

function spawnEntity(rng) {
  var roll = (rng || Math.random)();
  var x = 40 + (rng || Math.random)() * (W - 80);
  var speed = fallSpeed() * (0.85 + (rng || Math.random)() * 0.4);
  var kind;
  if (roll < 0.58) {
    kind = 'lumen';
  } else if (roll < 0.68) {
    kind = 'blossom';
  } else if (roll < 0.88) {
    kind = 'thorn';
  } else if (roll < 0.93) {
    kind = 'star';
  } else if (roll < 0.97) {
    kind = 'shield';
  } else {
    kind = 'heart';
  }
  var base = {
    kind: kind,
    x: x,
    y: -30,
    // Thorns drift down a touch slower than the good orbs, so a
    // dodge always feels possible; blossoms flutter down faster.
    vy: speed * (kind === 'thorn' ? 0.88 : kind === 'blossom' ? 1.12 : 1),
    sway: (rng || Math.random)() * Math.PI * 2,
    swaySpeed: 0.8 + (rng || Math.random)() * 1.2,
    rot: 0,
    rotSpeed: (rng || Math.random)() * 2 - 1
  };
  if (kind === 'lumen') {
    base.r = 15;
  } else if (kind === 'blossom') {
    base.r = 13;
  } else if (kind === 'thorn') {
    base.r = 17;
  } else {
    base.r = 16;
  }
  entities.push(base);
}

/* ------------------------------------------------------------------ */
/* Particles, floaters, shake                                         */
/* ------------------------------------------------------------------ */

function burst(x, y, color, count, speed) {
  for (var i = 0; i < count; i++) {
    var angle = Math.random() * Math.PI * 2;
    var v = speed * (0.4 + Math.random() * 0.8);
    particles.push({
      x: x,
      y: y,
      vx: Math.cos(angle) * v,
      vy: Math.sin(angle) * v - 40,
      life: 0.5 + Math.random() * 0.45,
      age: 0,
      size: 2 + Math.random() * 3.5,
      color: color
    });
  }
}

function addFloater(x, y, text, color) {
  floaters.push({ x: x, y: y, text: text, color: color, age: 0, life: 1.0 });
}

function addShake(amount) {
  shake = Math.min(14, shake + amount);
}

/* ------------------------------------------------------------------ */
/* Scoring and hits                                                    */
/* ------------------------------------------------------------------ */

function catchEntity(e) {
  var points = 0;
  var label = '';
  var color = '#ffd34d';
  if (e.kind === 'lumen') {
    streak += 1;
    combo = comboMultiplier();
    points = 10 * combo;
    if (timeMs < doubleUntil) points *= 2;
    label = '+' + points;
    audio.catch(combo);
    burst(e.x, e.y, '#ffd34d', 14, 180);
    burst(e.x, e.y, '#fff3c4', 6, 120);
  } else if (e.kind === 'blossom') {
    streak += 1;
    combo = comboMultiplier();
    points = 25 * combo;
    if (timeMs < doubleUntil) points *= 2;
    label = '+' + points;
    color = '#ff8fb3';
    audio.blossom();
    burst(e.x, e.y, '#ff8fb3', 18, 200);
    burst(e.x, e.y, '#ffc2d6', 8, 130);
  } else if (e.kind === 'star') {
    doubleUntil = timeMs + 10000;
    label = 'DOUBLE x2!';
    color = '#8fd8ff';
    audio.power();
    burst(e.x, e.y, '#8fd8ff', 20, 220);
  } else if (e.kind === 'shield') {
    shield = true;
    label = 'SHIELD!';
    color = '#9df2c0';
    audio.power();
    burst(e.x, e.y, '#9df2c0', 16, 200);
  } else if (e.kind === 'heart') {
    lives = Math.min(5, lives + 1);
    label = '+1 LIFE';
    color = '#ff6b81';
    audio.power();
    burst(e.x, e.y, '#ff6b81', 16, 200);
  }
  if (points > 0) {
    score += points;
    catches += 1;
    var newWave = 1 + Math.floor(catches / 20);
    if (newWave > wave) {
      wave = newWave;
      waveBanner = 2.2;
      audio.wave();
      addFloater(W / 2, 200, 'WAVE ' + wave, '#ffd34d');
    }
  }
  addFloater(e.x, e.y - 18, label, color);
}

function hitThorn(e) {
  if (shield) {
    shield = false;
    addFloater(player.x, PLAYER_Y - 60, 'SHIELD SAVED YOU', '#9df2c0');
    burst(e.x, e.y, '#9df2c0', 18, 220);
    audio.pulse();
    return;
  }
  lives -= 1;
  streak = 0;
  combo = 1;
  addShake(10);
  audio.hurt();
  burst(e.x, e.y, '#7a5cff', 20, 240);
  burst(player.x, PLAYER_Y, '#ff6b81', 10, 160);
  if (lives <= 0) {
    gameOver();
  }
}

function missGoodOrb() {
  streak = 0;
  combo = 1;
}

function gameOver() {
  state = 'over';
  if (score > best) best = score;
  audio.over();
  burst(player.x, PLAYER_Y, '#ffd34d', 30, 260);
  addShake(8);
}

function firePulse() {
  if (state !== 'playing') return;
  if (pulseCharges <= 0) return;
  pulseCharges -= 1;
  audio.pulse();
  addShake(4);
  var cleared = 0;
  for (var i = entities.length - 1; i >= 0; i--) {
    var e = entities[i];
    if (e.kind !== 'thorn') continue;
    var dx = e.x - player.x;
    var dy = e.y - PLAYER_Y;
    if (dx * dx + dy * dy < 150 * 150) {
      burst(e.x, e.y, '#b7a6ff', 12, 200);
      entities.splice(i, 1);
      cleared += 1;
    }
  }
  if (cleared > 0) {
    var bonus = cleared * 5;
    score += bonus;
    addFloater(player.x, PLAYER_Y - 70, '+' + bonus + ' PULSE', '#b7a6ff');
  }
  // Expanding ring visual.
  particles.push({
    x: player.x, y: PLAYER_Y, vx: 0, vy: 0,
    life: 0.45, age: 0, size: 0, color: 'ring'
  });
}

/* ------------------------------------------------------------------ */
/* Update                                                              */
/* ------------------------------------------------------------------ */

function update(dt) {
  timeMs += dt * 1000;
  if (shake > 0) shake = Math.max(0, shake - dt * 26);
  if (waveBanner > 0) waveBanner -= dt;

  // Ambient fireflies drift regardless of state.
  for (var f = 0; f < fireflies.length; f++) {
    var fly = fireflies[f];
    fly.x += fly.vx * dt;
    fly.y += fly.vy * dt;
    fly.phase += dt * 2;
    if (fly.x < -10) fly.x = W + 10;
    if (fly.x > W + 10) fly.x = -10;
    if (fly.y < 40) fly.y = GROUND_Y - 20;
    if (fly.y > GROUND_Y) fly.y = 60;
  }

  // Particles and floaters always animate.
  for (var p = particles.length - 1; p >= 0; p--) {
    var pt = particles[p];
    pt.age += dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vy += 160 * dt;
    if (pt.age >= pt.life) particles.splice(p, 1);
  }
  for (var fl = floaters.length - 1; fl >= 0; fl--) {
    floaters[fl].age += dt;
    floaters[fl].y -= 42 * dt;
    if (floaters[fl].age >= floaters[fl].life) floaters.splice(fl, 1);
  }

  if (state !== 'playing') return;

  elapsed += dt;

  // Pulse charge regenerates slowly.
  if (pulseCharges < 3) {
    pulseRegen += dt;
    if (pulseRegen >= 12) {
      pulseRegen = 0;
      pulseCharges += 1;
    }
  }

  // Player movement: keyboard has priority, mouse sets a target.
  var move = 0;
  if (keys['arrowleft'] || keys['a']) move -= 1;
  if (keys['arrowright'] || keys['d']) move += 1;
  if (move !== 0) {
    player.x += move * player.speed * dt;
    player.targetX = player.x;
    player.tilt = move * 0.22;
  } else if (mouseX !== null) {
    player.targetX = mouseX;
    var dx = player.targetX - player.x;
    player.x += dx * Math.min(1, dt * 14);
    player.tilt = clamp(dx * 0.002, -0.25, 0.25);
  } else {
    player.tilt *= 0.85;
  }
  player.x = clamp(player.x, 44, W - 44);

  // Spawn falling things.
  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnEntity();
    spawnTimer = spawnInterval() * (0.75 + Math.random() * 0.5);
  }

  // Move entities, check catches and misses.
  for (var i = entities.length - 1; i >= 0; i--) {
    var e = entities[i];
    e.y += e.vy * dt;
    e.sway += e.swaySpeed * dt;
    e.x += Math.sin(e.sway) * 22 * dt;
    e.rot += e.rotSpeed * dt;
    var caught =
      Math.abs(e.x - player.x) < player.radius + e.r - 6 &&
      Math.abs(e.y - PLAYER_Y) < 34;
    if (caught) {
      if (e.kind === 'thorn') {
        hitThorn(e);
      } else {
        catchEntity(e);
      }
      entities.splice(i, 1);
      continue;
    }
    if (e.y > H + 30) {
      if (e.kind === 'lumen' || e.kind === 'blossom') missGoodOrb();
      entities.splice(i, 1);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

function startGame() {
  audio.ensure();
  resetGame();
  state = 'playing';
}

function togglePause() {
  if (state === 'playing') {
    state = 'paused';
  } else if (state === 'paused') {
    state = 'playing';
  }
}

document.addEventListener('keydown', function (ev) {
  var key = (ev.key || '').toLowerCase();
  keys[key] = true;
  if (key === ' ' || key === 'arrowup' || key === 'arrowdown') {
    ev.preventDefault();
  }
  audio.ensure();
  if (key === 'enter') {
    if (state === 'title' || state === 'over') startGame();
  } else if (key === ' ') {
    if (state === 'title' || state === 'over') {
      startGame();
    } else {
      firePulse();
    }
  } else if (key === 'p') {
    togglePause();
  } else if (key === 'm') {
    audio.muted = !audio.muted;
  } else if (key === 'r') {
    if (state === 'over' || state === 'paused') startGame();
  }
});

document.addEventListener('keyup', function (ev) {
  keys[(ev.key || '').toLowerCase()] = false;
});

function canvasX(clientX) {
  var rect = canvas.getBoundingClientRect();
  return ((clientX - rect.left) / rect.width) * W;
}

canvas.addEventListener('mousemove', function (ev) {
  mouseX = canvasX(ev.clientX);
  audio.ensure();
});

canvas.addEventListener('mousedown', function (ev) {
  mouseX = canvasX(ev.clientX);
  audio.ensure();
  if (state === 'title' || state === 'over') {
    startGame();
  } else {
    firePulse();
  }
});

canvas.addEventListener('touchstart', function (ev) {
  if (ev.touches.length > 0) {
    mouseX = canvasX(ev.touches[0].clientX);
  }
  audio.ensure();
  if (state === 'title' || state === 'over') {
    startGame();
  } else {
    firePulse();
  }
  ev.preventDefault();
}, { passive: false });

canvas.addEventListener('touchmove', function (ev) {
  if (ev.touches.length > 0) {
    mouseX = canvasX(ev.touches[0].clientX);
  }
  ev.preventDefault();
}, { passive: false });

/* ------------------------------------------------------------------ */
/* Demo states (deterministic scenes for screenshots)                  */
/* ------------------------------------------------------------------ */

function setupDemo() {
  if (!demoMode) return;
  var rng = mulberry32(20261202);
  if (demoMode === 'play') {
    resetGame();
    state = 'playing';
    score = 1250;
    catches = 42;
    wave = 3;
    streak = 7;
    combo = 2;
    lives = 3;
    doubleUntil = timeMs + 6000;
    pulseCharges = 2;
    player.x = 470;
    player.targetX = 470;
    // A lively mid-game sky: orbs, blossoms, a thorn, a power-up.
    var kinds = ['lumen', 'lumen', 'blossom', 'lumen', 'thorn', 'lumen',
      'star', 'blossom', 'thorn', 'lumen', 'lumen', 'blossom'];
    for (var i = 0; i < kinds.length; i++) {
      var e = {
        kind: kinds[i],
        x: 70 + rng() * (W - 140),
        y: 60 + rng() * 380,
        vy: fallSpeed(),
        sway: rng() * Math.PI * 2,
        swaySpeed: 1,
        rot: rng(),
        rotSpeed: 0.5,
        r: kinds[i] === 'thorn' ? 17 : 15
      };
      entities.push(e);
    }
    burst(300, 300, '#ffd34d', 12, 150);
    burst(640, 220, '#ff8fb3', 10, 150);
    addFloater(300, 280, '+20', '#ffd34d');
    addFloater(640, 200, '+50', '#ff8fb3');
  } else if (demoMode === 'over') {
    resetGame();
    state = 'over';
    score = 2840;
    best = 2840;
    catches = 61;
    wave = 4;
    lives = 0;
    burst(player.x, PLAYER_Y, '#ffd34d', 24, 220);
  }
  // Title demo is just the plain title screen.
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function drawBackground() {
  // Night sky gradient.
  var sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#0b1026');
  sky.addColorStop(0.55, '#1b1440');
  sky.addColorStop(0.85, '#3d2b63');
  sky.addColorStop(1, '#241a45');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // Moon with a soft halo.
  var halo = ctx.createRadialGradient(830, 86, 8, 830, 86, 90);
  halo.addColorStop(0, 'rgba(255, 244, 200, 0.5)');
  halo.addColorStop(1, 'rgba(255, 244, 200, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(730, -14, 200, 200);
  ctx.fillStyle = '#ffedb0';
  ctx.beginPath();
  ctx.arc(830, 86, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f2d98c';
  ctx.beginPath();
  ctx.arc(818, 76, 7, 0, Math.PI * 2);
  ctx.arc(842, 96, 5, 0, Math.PI * 2);
  ctx.arc(830, 70, 4, 0, Math.PI * 2);
  ctx.fill();

  // Twinkling stars.
  for (var s = 0; s < stars.length; s++) {
    var st = stars[s];
    var tw = 0.45 + 0.55 * Math.abs(Math.sin(timeMs / 900 + st.phase));
    ctx.globalAlpha = tw * st.a;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(st.x, st.y, st.size, st.size);
  }
  ctx.globalAlpha = 1;

  // Distant tree line.
  ctx.fillStyle = '#171233';
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y - 40);
  for (var x = 0; x <= W; x += 60) {
    ctx.lineTo(x + 30, GROUND_Y - 78 - ((x * 37) % 40));
    ctx.lineTo(x + 60, GROUND_Y - 40);
  }
  ctx.lineTo(W, GROUND_Y);
  ctx.lineTo(0, GROUND_Y);
  ctx.closePath();
  ctx.fill();

  // Rolling hills.
  ctx.fillStyle = '#1e3d2b';
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y - 6);
  ctx.quadraticCurveTo(240, GROUND_Y - 52, 480, GROUND_Y - 10);
  ctx.quadraticCurveTo(720, GROUND_Y - 46, W, GROUND_Y - 8);
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();

  // Ground.
  var ground = ctx.createLinearGradient(0, GROUND_Y, 0, H);
  ground.addColorStop(0, '#2c5a38');
  ground.addColorStop(1, '#17301f');
  ctx.fillStyle = ground;
  ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
  ctx.fillStyle = 'rgba(255, 211, 77, 0.12)';
  ctx.fillRect(0, GROUND_Y, W, 3);

  // Fireflies drifting above the grass.
  for (var f = 0; f < fireflies.length; f++) {
    var fly = fireflies[f];
    var glow = 0.35 + 0.65 * Math.abs(Math.sin(fly.phase));
    ctx.globalAlpha = glow;
    ctx.fillStyle = '#ffe98a';
    ctx.beginPath();
    ctx.arc(fly.x, fly.y, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawOrb(e) {
  var glow = ctx.createRadialGradient(e.x, e.y, 2, e.x, e.y, e.r + 14);
  glow.addColorStop(0, 'rgba(255, 211, 77, 0.85)');
  glow.addColorStop(1, 'rgba(255, 211, 77, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(e.x, e.y, e.r + 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffd34d';
  ctx.beginPath();
  ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath();
  ctx.arc(e.x - 4, e.y - 5, e.r * 0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 243, 196, 0.7)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(e.x, e.y, e.r + 5, e.sway, e.sway + 1.2);
  ctx.stroke();
}

function drawBlossom(e) {
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(e.rot);
  ctx.fillStyle = '#ff8fb3';
  for (var i = 0; i < 5; i++) {
    ctx.rotate((Math.PI * 2) / 5);
    ctx.beginPath();
    ctx.ellipse(0, -9, 6, 10, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#ffd34d';
  ctx.beginPath();
  ctx.arc(0, 0, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawThorn(e) {
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(e.rot);
  var glow = ctx.createRadialGradient(0, 0, 2, 0, 0, e.r + 12);
  glow.addColorStop(0, 'rgba(122, 92, 255, 0.55)');
  glow.addColorStop(1, 'rgba(122, 92, 255, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, e.r + 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#241a45';
  ctx.strokeStyle = '#7a5cff';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0, -e.r - 6);
  ctx.lineTo(e.r * 0.8, 0);
  ctx.lineTo(0, e.r + 6);
  ctx.lineTo(-e.r * 0.8, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#c9b8ff';
  ctx.beginPath();
  ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPowerUp(e) {
  ctx.save();
  ctx.translate(e.x, e.y);
  if (e.kind === 'star') {
    ctx.rotate(e.rot);
    ctx.fillStyle = '#8fd8ff';
    ctx.strokeStyle = '#e8f7ff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var r = i % 2 === 0 ? 18 : 8;
      var a = (i * Math.PI) / 5 - Math.PI / 2;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (e.kind === 'shield') {
    ctx.fillStyle = '#9df2c0';
    ctx.strokeStyle = '#eafff2';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -16);
    ctx.lineTo(14, -10);
    ctx.lineTo(14, 2);
    ctx.quadraticCurveTo(14, 14, 0, 18);
    ctx.quadraticCurveTo(-14, 14, -14, 2);
    ctx.lineTo(-14, -10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (e.kind === 'heart') {
    ctx.fillStyle = '#ff6b81';
    ctx.beginPath();
    ctx.moveTo(0, 14);
    ctx.bezierCurveTo(-18, 0, -14, -14, -6, -14);
    ctx.bezierCurveTo(-2, -14, 0, -10, 0, -8);
    ctx.bezierCurveTo(0, -10, 2, -14, 6, -14);
    ctx.bezierCurveTo(14, -14, 18, 0, 0, 14);
    ctx.fill();
  }
  ctx.restore();
}

function drawEntity(e) {
  if (e.kind === 'lumen') drawOrb(e);
  else if (e.kind === 'blossom') drawBlossom(e);
  else if (e.kind === 'thorn') drawThorn(e);
  else drawPowerUp(e);
}

function drawPlayer() {
  ctx.save();
  ctx.translate(player.x, PLAYER_Y);
  ctx.rotate(player.tilt);

  // Warm glow under the lantern.
  var glow = ctx.createRadialGradient(0, 0, 6, 0, 0, 78);
  glow.addColorStop(0, 'rgba(255, 211, 77, 0.5)');
  glow.addColorStop(1, 'rgba(255, 211, 77, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, 78, 0, Math.PI * 2);
  ctx.fill();

  // Basket.
  ctx.fillStyle = '#8a5a2b';
  ctx.beginPath();
  ctx.moveTo(-30, -6);
  ctx.lineTo(30, -6);
  ctx.lineTo(24, 16);
  ctx.lineTo(-24, 16);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#5d3a17';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-20, -6);
  ctx.lineTo(-17, 16);
  ctx.moveTo(0, -6);
  ctx.lineTo(0, 16);
  ctx.moveTo(20, -6);
  ctx.lineTo(17, 16);
  ctx.stroke();

  // Lantern glass.
  ctx.fillStyle = '#ffd34d';
  ctx.beginPath();
  ctx.arc(0, -22, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath();
  ctx.arc(0, -22, 10, 0, Math.PI * 2);
  ctx.fill();

  // Lantern cap and handle.
  ctx.fillStyle = '#3d2b63';
  ctx.fillRect(-12, -42, 24, 7);
  ctx.strokeStyle = '#3d2b63';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, -42, 9, Math.PI, 0);
  ctx.stroke();

  // Little keeper peeking out: two eyes above the basket rim.
  ctx.fillStyle = '#241a45';
  ctx.beginPath();
  ctx.arc(-9, -8, 3, 0, Math.PI * 2);
  ctx.arc(9, -8, 3, 0, Math.PI * 2);
  ctx.fill();

  // Shield ring when protected.
  if (shield) {
    ctx.strokeStyle = 'rgba(157, 242, 192, 0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, -10, 46, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawParticles() {
  for (var i = 0; i < particles.length; i++) {
    var p = particles[i];
    var left = 1 - p.age / p.life;
    if (p.color === 'ring') {
      ctx.strokeStyle = 'rgba(183, 166, 255, ' + left.toFixed(2) + ')';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 30 + (1 - left) * 130, 0, Math.PI * 2);
      ctx.stroke();
      continue;
    }
    ctx.globalAlpha = Math.max(0, left);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * left + 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawFloaters() {
  ctx.textAlign = 'center';
  for (var i = 0; i < floaters.length; i++) {
    var f = floaters[i];
    var left = 1 - f.age / f.life;
    ctx.globalAlpha = Math.max(0, left);
    ctx.font = 'bold 20px "Trebuchet MS", sans-serif';
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
}

function drawHeart(x, y, filled) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(0.9, 0.9);
  ctx.fillStyle = filled ? '#ff6b81' : 'rgba(255, 107, 129, 0.25)';
  ctx.beginPath();
  ctx.moveTo(0, 9);
  ctx.bezierCurveTo(-12, 0, -9, -9, -4, -9);
  ctx.bezierCurveTo(-1, -9, 0, -6, 0, -5);
  ctx.bezierCurveTo(0, -6, 1, -9, 4, -9);
  ctx.bezierCurveTo(9, -9, 12, 0, 0, 9);
  ctx.fill();
  ctx.restore();
}

function drawHud() {
  // Top bar backing.
  ctx.fillStyle = 'rgba(11, 16, 38, 0.55)';
  ctx.fillRect(0, 0, W, 58);

  // Lives (top-left) as hearts.
  ctx.textAlign = 'left';
  ctx.font = 'bold 13px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#b9a8d8';
  ctx.fillText('LIVES', 18, 22);
  for (var i = 0; i < 5; i++) {
    drawHeart(30 + i * 26, 40, i < lives);
  }

  // Score (top-center), big and bright.
  ctx.textAlign = 'center';
  ctx.font = 'bold 13px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#b9a8d8';
  ctx.fillText('SCORE', W / 2, 20);
  ctx.font = 'bold 34px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#ffd34d';
  ctx.fillText(String(score), W / 2, 50);

  // Combo badge under the score.
  if (combo > 1) {
    ctx.font = 'bold 15px "Trebuchet MS", sans-serif';
    ctx.fillStyle = timeMs < doubleUntil ? '#8fd8ff' : '#ff8fb3';
    var label = 'COMBO x' + combo;
    if (timeMs < doubleUntil) label += '  ·  2x POINTS!';
    ctx.fillText(label, W / 2, 76);
  }

  // Wave (top-right).
  ctx.textAlign = 'right';
  ctx.font = 'bold 13px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#b9a8d8';
  ctx.fillText('WAVE', W - 18, 22);
  ctx.font = 'bold 30px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#f4ead5';
  ctx.fillText(String(wave), W - 18, 50);

  // Pulse charges (bottom-left).
  ctx.textAlign = 'left';
  ctx.font = 'bold 13px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#b9a8d8';
  ctx.fillText('PULSE', 18, H - 38);
  for (var c = 0; c < 3; c++) {
    ctx.fillStyle = c < pulseCharges ? '#b7a6ff' : 'rgba(183, 166, 255, 0.22)';
    ctx.beginPath();
    ctx.arc(30 + c * 26, H - 18, 8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#b9a8d8';
  ctx.font = '13px "Trebuchet MS", sans-serif';
  ctx.fillText('SPACE / CLICK', 96, H - 14);

  // Credits line (bottom-right).
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(185, 168, 216, 0.8)';
  ctx.fillText('LUMEN HARVEST · 1 CREDIT = 3 LIVES', W - 18, H - 14);

  // Wave banner.
  if (waveBanner > 0) {
    ctx.globalAlpha = Math.min(1, waveBanner);
    ctx.textAlign = 'center';
    ctx.font = 'bold 44px "Trebuchet MS", sans-serif';
    ctx.fillStyle = '#ffd34d';
    ctx.fillText('WAVE ' + wave, W / 2, 220);
    ctx.font = 'bold 17px "Trebuchet MS", sans-serif';
    ctx.fillStyle = '#f4ead5';
    ctx.fillText('the orchard grows wilder…', W / 2, 250);
    ctx.globalAlpha = 1;
  }
}

function drawTitle() {
  ctx.fillStyle = 'rgba(11, 16, 38, 0.45)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd34d';
  ctx.font = 'bold 64px "Trebuchet MS", sans-serif';
  ctx.fillText('LUMEN HARVEST', W / 2, 180);
  ctx.fillStyle = '#f4ead5';
  ctx.font = '22px "Trebuchet MS", sans-serif';
  ctx.fillText('Catch the glowing lumen. Dodge the thorns.', W / 2, 222);
  ctx.fillStyle = '#b9a8d8';
  ctx.font = '17px "Trebuchet MS", sans-serif';
  ctx.fillText('Mouse or ← → / A D to slide  ·  Space or click to pulse', W / 2, 268);
  ctx.fillText('Golden orbs +10 · Blossoms +25 · Chains raise your combo', W / 2, 296);
  ctx.fillText('Stars double points · Shields block a thorn · Hearts add a life', W / 2, 324);
  ctx.fillStyle = '#ffd34d';
  ctx.font = 'bold 24px "Trebuchet MS", sans-serif';
  var blink = 0.6 + 0.4 * Math.sin(timeMs / 280);
  ctx.globalAlpha = blink;
  ctx.fillText('PRESS ENTER OR CLICK TO PLAY', W / 2, 392);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#b9a8d8';
  ctx.font = '15px "Trebuchet MS", sans-serif';
  ctx.fillText('3 lives per credit · every 20 catches the next wave begins', W / 2, 432);
  if (best > 0) {
    ctx.fillStyle = '#ffd34d';
    ctx.font = 'bold 17px "Trebuchet MS", sans-serif';
    ctx.fillText('BEST  ' + best, W / 2, 466);
  }
}

function drawPaused() {
  ctx.fillStyle = 'rgba(11, 16, 38, 0.6)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f4ead5';
  ctx.font = 'bold 48px "Trebuchet MS", sans-serif';
  ctx.fillText('PAUSED', W / 2, 280);
  ctx.font = '19px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#b9a8d8';
  ctx.fillText('Press P to keep playing', W / 2, 322);
}

function drawGameOver() {
  ctx.fillStyle = 'rgba(11, 16, 38, 0.62)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ff8fb3';
  ctx.font = 'bold 58px "Trebuchet MS", sans-serif';
  ctx.fillText('GAME OVER', W / 2, 190);
  ctx.fillStyle = '#b9a8d8';
  ctx.font = 'bold 15px "Trebuchet MS", sans-serif';
  ctx.fillText('FINAL SCORE', W / 2, 240);
  ctx.fillStyle = '#ffd34d';
  ctx.font = 'bold 72px "Trebuchet MS", sans-serif';
  ctx.fillText(String(score), W / 2, 316);
  ctx.fillStyle = '#f4ead5';
  ctx.font = '20px "Trebuchet MS", sans-serif';
  ctx.fillText('Waves cleared: ' + (wave - 1) + '   ·   Lumen caught: ' + catches, W / 2, 360);
  if (score >= best && score > 0) {
    ctx.fillStyle = '#ffd34d';
    ctx.font = 'bold 20px "Trebuchet MS", sans-serif';
    ctx.fillText('★ NEW BEST! ★', W / 2, 396);
  } else {
    ctx.fillStyle = '#b9a8d8';
    ctx.font = '18px "Trebuchet MS", sans-serif';
    ctx.fillText('Best: ' + best, W / 2, 396);
  }
  ctx.fillStyle = '#ffd34d';
  ctx.font = 'bold 22px "Trebuchet MS", sans-serif';
  var blink = 0.6 + 0.4 * Math.sin(timeMs / 280);
  ctx.globalAlpha = blink;
  ctx.fillText('PRESS R OR ENTER TO PLAY AGAIN', W / 2, 452);
  ctx.globalAlpha = 1;
}

function render() {
  ctx.save();
  if (shake > 0.5) {
    ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  }
  drawBackground();
  for (var i = 0; i < entities.length; i++) drawEntity(entities[i]);
  if (state !== 'title') drawPlayer();
  drawParticles();
  drawFloaters();
  if (state !== 'title') drawHud();
  if (state === 'title') drawTitle();
  if (state === 'paused') drawPaused();
  if (state === 'over') drawGameOver();
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Boot and main loop                                                  */
/* ------------------------------------------------------------------ */

function initScenery() {
  var rng = Math.random;
  stars = [];
  for (var i = 0; i < 110; i++) {
    stars.push({
      x: rng() * W,
      y: rng() * 380,
      size: rng() < 0.85 ? 2 : 3,
      a: 0.4 + rng() * 0.6,
      phase: rng() * Math.PI * 2
    });
  }
  fireflies = [];
  for (var j = 0; j < 22; j++) {
    fireflies.push({
      x: rng() * W,
      y: 380 + rng() * 150,
      vx: (rng() - 0.5) * 18,
      vy: (rng() - 0.5) * 12,
      phase: rng() * Math.PI * 2
    });
  }
}

var lastT = 0;
function loop(t) {
  var dt = Math.min(0.05, (t - lastT) / 1000 || 0.016);
  lastT = t;
  update(dt);
  render();
  window.requestAnimationFrame(loop);
}

initScenery();
setupDemo();
window.requestAnimationFrame(loop);
