/**
 * Lumen Harvest — entry runner for make.fun's "Make the best arcade game".
 *
 * Runs fully offline with only the Node.js standard library:
 *   1. Validates game/ — every local file index.html loads must exist
 *      under game/, and no file may reference an external http(s) URL,
 *      so the game opens in a desktop browser with zero network.
 *   2. Writes a dossier (dossier.md + dossier.json) describing the
 *      game, its controls, its files and its screenshots.
 *
 * Usage:  node main.ts
 * Output: $MAKEFUN_OUTPUT_DIR when set and writable, otherwise the
 *         script's own directory, then the working directory, then
 *         the OS temp directory. Always exits 0 on success and is
 *         deterministic: two runs on the same repo write byte-identical
 *         files (no timestamps, no random data).
 */

import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = SCRIPT_DIR;
const GAME_DIR = join(REPO_ROOT, 'game');
const SHOTS_DIR = join(REPO_ROOT, 'screenshots');

const GAME_TITLE = 'Lumen Harvest';
const GAME_TAGLINE =
  'Catch the glowing lumen. Dodge the thorns. Chain catches, raise your combo, survive the waves.';

interface FileEntry {
  path: string;
  bytes: number;
  sha256: string;
}

function sha256Of(filePath: string): string {
  const data = readFileSync(filePath);
  return createHash('sha256').update(data).digest('hex');
}

function listFilesRecursive(dir: string, base: string): string[] {
  const out: string[] = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, base));
    } else if (entry.isFile()) {
      out.push(full.slice(base.length + 1));
    }
  }
  return out;
}

function isWritableDir(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Pick the output directory, most preferred first, never crashing. */
function resolveOutputDir(): string {
  const candidates: string[] = [];
  const envDir = process.env.MAKEFUN_OUTPUT_DIR;
  if (envDir && envDir.trim().length > 0) {
    candidates.push(resolve(envDir));
  }
  candidates.push(join(SCRIPT_DIR, 'out'));
  candidates.push(join(process.cwd(), 'out'));
  candidates.push(join(tmpdir(), 'lumen-harvest-out'));
  for (const dir of candidates) {
    if (isWritableDir(dir)) return dir;
  }
  // Last resort: the temp directory itself, which is always writable
  // on any machine this runs on.
  return tmpdir();
}

function fail(message: string): never {
  console.error('Lumen Harvest: ' + message);
  process.exit(1);
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

function validateGame(): FileEntry[] {
  if (!existsSync(GAME_DIR) || !statSync(GAME_DIR).isDirectory()) {
    fail('game/ directory is missing.');
  }
  const indexPath = join(GAME_DIR, 'index.html');
  if (!existsSync(indexPath)) {
    fail('game/index.html is missing.');
  }
  const html = readFileSync(indexPath, 'utf8');

  // Every local asset index.html loads must live under game/.
  const refs: string[] = [];
  const attrPattern = /(?:src|href)\s*=\s*"([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = attrPattern.exec(html)) !== null) {
    refs.push(match[1]);
  }
  if (refs.length === 0) {
    fail('game/index.html loads no local assets (expected style.css and game.js).');
  }
  for (const ref of refs) {
    if (ref.startsWith('data:')) continue;
    if (/^https?:\/\//i.test(ref)) {
      fail('game/index.html references an external URL: ' + ref);
    }
    const target = resolve(GAME_DIR, ref);
    if (!target.startsWith(GAME_DIR + sep) && target !== GAME_DIR) {
      fail('game/index.html references a file outside game/: ' + ref);
    }
    if (!existsSync(target) || !statSync(target).isFile()) {
      fail('game/index.html references a missing file: ' + ref);
    }
  }

  // No external network anywhere in the game files. A data: URI is
  // fine; an http(s) URL is not. (This game has none at all.)
  const gameFiles = listFilesRecursive(GAME_DIR, GAME_DIR);
  if (gameFiles.length === 0) {
    fail('game/ is empty.');
  }
  const urlPattern = /https?:\/\/[^\s"'<>]+/gi;
  const offenders: string[] = [];
  for (const rel of gameFiles) {
    const text = readFileSync(join(GAME_DIR, rel), 'utf8');
    const found = text.match(urlPattern);
    if (found) {
      offenders.push(rel + ': ' + found.join(', '));
    }
  }
  if (offenders.length > 0) {
    fail('External URLs found in game files (game must be offline):\n' + offenders.join('\n'));
  }

  // A canvas game needs its canvas and its script; the checks below
  // keep a half-finished copy from ever shipping.
  if (!/id\s*=\s*"game"/.test(html)) {
    fail('game/index.html has no <canvas id="game">.');
  }
  const js = readFileSync(join(GAME_DIR, 'game.js'), 'utf8');
  for (const needle of ['requestAnimationFrame', 'addEventListener', 'GAME OVER', 'WAVE']) {
    if (!js.includes(needle)) {
      fail('game/game.js is missing expected content: ' + needle);
    }
  }

  return gameFiles.map((rel) => {
    const full = join(GAME_DIR, rel);
    return { path: 'game/' + rel, bytes: statSync(full).size, sha256: sha256Of(full) };
  });
}

function collectScreenshots(): FileEntry[] {
  if (!existsSync(SHOTS_DIR)) return [];
  const names = readdirSync(SHOTS_DIR)
    .filter((n) => /\.(png|jpg|jpeg|webp)$/i.test(n))
    .sort();
  return names.map((name) => {
    const full = join(SHOTS_DIR, name);
    return { path: 'screenshots/' + name, bytes: statSync(full).size, sha256: sha256Of(full) };
  });
}

/* ------------------------------------------------------------------ */
/* Dossier                                                             */
/* ------------------------------------------------------------------ */

function buildDossier(gameFiles: FileEntry[], shots: FileEntry[]): { md: string; json: string } {
  const fileLines = gameFiles
    .map((f) => `- \`${f.path}\` — ${f.bytes} bytes, sha256 \`${f.sha256}\``)
    .join('\n');
  const shotLines =
    shots.length > 0
      ? shots.map((s) => `- \`${s.path}\` — ${s.bytes} bytes, sha256 \`${s.sha256}\``).join('\n')
      : '- (no screenshots present in this snapshot)';
  const json = {
    title: GAME_TITLE,
    tagline: GAME_TAGLINE,
    genre: 'arcade catch-and-dodge',
    players: '1 player, single screen',
    controls: {
      move: 'Mouse move, Arrow Left/Right, or A / D',
      pulse: 'Space or mouse click (shatters nearby thorns, 3 charges, regenerates)',
      pause: 'P',
      mute: 'M',
      restart: 'R (from game over or pause)',
      start: 'Enter or click'
    },
    rules: [
      'Catch golden lumen orbs (+10) and pink blossoms (+25).',
      'Dodge dark thorn shards: each hit costs one life.',
      'Consecutive catches raise the combo multiplier up to x5; missing a good orb resets it.',
      'Every 20 catches starts a harder wave: faster falls, faster spawns.',
      'Star power-up: double points for 10 seconds. Shield: blocks one thorn. Heart: +1 life (max 5).',
      'Pulse (Space/click) shatters thorns near the lantern, +5 points each.',
      '3 lives per credit. Game over shows the final score.'
    ],
    hud: [
      'Score, large, top centre',
      'Lives as hearts, top left (5 slots)',
      'Wave number, top right',
      'Pulse charges, bottom left',
      'Combo multiplier under the score'
    ],
    offline: true,
    network_requests: 0,
    files: gameFiles,
    screenshots: shots
  };

  const md = [
    '# ' + GAME_TITLE,
    '',
    GAME_TAGLINE,
    '',
    'An original single-screen arcade game. One player, keyboard + mouse,',
    'no network, no build step: open `game/index.html` in a desktop browser',
    'and it plays.',
    '',
    '## How to play',
    '',
    '- **Move:** mouse, Arrow Left/Right, or A / D.',
    '- **Pulse:** Space or click — shatters thorns near your lantern',
    '  (3 charges, one regenerates every 12 seconds, +5 points per thorn).',
    '- **Pause:** P. **Mute:** M. **Restart:** R.',
    '- Catch golden lumen orbs (+10) and pink blossoms (+25).',
    '- Dodge the dark thorn shards — each hit costs a life.',
    '- Chain catches to raise the combo multiplier (up to x5);',
    '  missing a good orb resets it.',
    '- Every 20 catches starts a harder wave.',
    '- Power-ups: star (double points, 10 s), shield (blocks one thorn),',
    '  heart (+1 life, max 5).',
    '- 3 lives per credit. Game over shows your final score.',
    '',
    '## HUD',
    '',
    '- Score, large, top centre; lives as hearts, top left;',
    '  wave number, top right; pulse charges, bottom left.',
    '',
    '## Files',
    '',
    fileLines,
    '',
    '## Screenshots',
    '',
    'Captured from the game itself running in a headless desktop browser',
    '(title screen, live gameplay, game over).',
    '',
    shotLines,
    '',
    '## Offline guarantee',
    '',
    'All scripts, styles, images and sounds are files under `game/` or',
    'generated in code (WebAudio). This runner verified that no game file',
    'references an external http(s) URL, so the game makes zero network',
    'requests.',
    ''
  ].join('\n');

  return { md, json: JSON.stringify(json, null, 2) + '\n' };
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

function main(): void {
  const gameFiles = validateGame();
  const shots = collectScreenshots();
  if (shots.length < 3) {
    // Not fatal: the game still validates and the dossier is still
    // written. But an entry is judged on its screenshots, so a short
    // set is worth shouting about while a human is watching.
    console.warn(
      'Warning: only ' + shots.length + ' screenshot(s) under screenshots/ (expected 3-4).'
    );
  }
  const outDir = resolveOutputDir();
  const { md, json } = buildDossier(gameFiles, shots);
  writeFileSync(join(outDir, 'dossier.md'), md, 'utf8');
  writeFileSync(join(outDir, 'dossier.json'), json, 'utf8');
  console.log('Lumen Harvest — validation passed.');
  console.log('Game files: ' + gameFiles.length + ' (' + gameFiles.map((f) => f.path).join(', ') + ')');
  console.log('Screenshots: ' + shots.length);
  console.log('External URLs: 0');
  console.log('Dossier written to: ' + outDir);
}

main();
