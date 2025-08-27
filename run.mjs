#!/usr/bin/env node
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = __dirname;
const PORT = parseInt(process.env.PORT || '5180', 10);

// Simple ANSI color helpers
const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  green: '\x1b[32m', yellow: '\x1b[33m', blue: '\x1b[34m', magenta: '\x1b[35m', cyan: '\x1b[36m', red: '\x1b[31m'
};
const tag = (t, color=C.cyan) => `${color}[${t}]::${C.reset}`;
function say(msg){ console.log(`${tag('Runner', C.green)} ${msg}`); }

function ask(query, { silent = false, defaultValue = '' } = {}){
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (silent) {
      const onData = (char) => {
        char = char + '';
        switch (char) {
          case '\u0004': // Ctrl-D
          case '\u0003': // Ctrl-C
            process.exit();
        }
        process.stdout.clearLine(0); process.stdout.cursorTo(0); process.stdout.write(query + '*'.repeat(rl.line.length));
      };
      process.stdin.on('data', onData);
      rl.question(query, (answer) => {
        process.stdin.off('data', onData);
        rl.close();
        resolve(answer);
      });
    } else {
      rl.question(query, (answer)=>{ rl.close(); resolve(answer || defaultValue); });
    }
  });
}

function normalizeInputPath(p){
  if (!p) return p;
  let s = String(p).trim();
  // strip one layer of surrounding quotes
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))){
    s = s.slice(1, -1).trim();
  }
  // expand ~ to home directory
  if (s.startsWith('~')){
    const home = os.homedir?.() || process.env.HOME || '';
    if (home) s = path.join(home, s.slice(1));
  }
  return s;
}

async function ensurePortFree(port){
  // try to bind quickly via a child node process
  const test = spawn(process.execPath, ['-e', `require('net').createServer().listen(${port}, '127.0.0.1', ()=>process.exit(0)).on('error', ()=>process.exit(1))`], { stdio: 'ignore' });
  const code = await new Promise(res => test.on('exit', res));
  if (code !== 0) throw new Error(`Port ${port} is in use.`);
}

function which(cmd){
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE').split(';') : [''];
  const paths = (process.env.PATH || '').split(path.delimiter);
  for (const p of paths){
    for (const e of exts){
      const full = path.join(p, cmd + e);
      try { if (fs.accessSync(full, fs.constants.X_OK), fs.statSync(full).isFile()) return full; } catch {}
    }
  }
  return null;
}

let CURRENT_CONTENT_ROOT = '';

async function main(){
  const defaultRoot = path.join(ROOT_DIR, 'icons');
  const inputRoot = await ask('Enter server root directory: ');
  const normalized = normalizeInputPath(inputRoot);
  const CONTENT_ROOT = normalized && normalized.trim().length ? normalized.trim() : defaultRoot;
  CURRENT_CONTENT_ROOT = CONTENT_ROOT;
  const exists = await fsPromises.stat(CONTENT_ROOT).then(s=>s.isDirectory()).catch(()=>false);
  if (!exists) { console.error(`[Runner]:: Directory not found: ${CONTENT_ROOT}`); process.exit(1); }

  const customName = await ask('Enter custom servername (leave blank for default): ');

  let AUTH_FLAGS = [];
  const pw = await ask('Enter password (press enter for public): ', { silent: true });
  if (pw && pw.trim().length){
    const user = await ask('Enter username : ');
    AUTH_FLAGS = ['--basic-auth', `${(user||'admin')}:${pw}`];
    // Note: username shown later in summary
  }

  try { await ensurePortFree(PORT); }
  catch (e){ console.error(`[Runner]:: ${e.message}`); process.exit(1); }

  console.log('');
  say(`Starting server on port: ${PORT} ..`);
  const server = spawn(process.execPath, ['server.js', '--root', CONTENT_ROOT], {
    cwd: ROOT_DIR,
    env: { ...process.env, PORT: String(PORT), SERVER_NAME: customName || '' },
    stdio: ['ignore','pipe','pipe']
  });
  const me = os.userInfo?.().username || process.env.USER || process.env.USERNAME || 'user';
  say(`Serving ${C.bold}${path.resolve(CONTENT_ROOT)}${C.reset} from ${C.bold}${me}${C.reset} ...`);

  const loclxPath = which('loclx') || which('loclx.exe');
  if (!loclxPath) { console.error('[Runner]:: loclx not found on PATH. Install LocalXpose CLI.'); server.kill(); process.exit(1); }

  say('Starting tunnel ...');
  const tunnel = spawn(loclxPath, ['tunnel', 'http', '--to', `:${PORT}`, ...AUTH_FLAGS], { stdio: ['ignore','pipe','pipe'] });

  let publicHost = '';
  const hostRegex = /([A-Za-z0-9.-]+\.loclx\.io)/;
  const onData = (buf) => {
    const s = buf.toString();
    const m = s.match(hostRegex);
    if (m && !publicHost) {
      publicHost = m[1];
      const url = `https://${publicHost}/`;
      // clipboard
      const copyCandidates = [
        { cmd: 'pbcopy', args: [], input: url },
        { cmd: 'xclip', args: ['-selection','clipboard'], input: url },
        { cmd: 'xsel', args: ['--clipboard','--input'], input: url },
        { cmd: 'wl-copy', args: [], input: url },
        { cmd: 'clip', args: [], input: url },
      ];
      let copied = false;
      for (const c of copyCandidates){
        if (which(c.cmd)){
          const cp = spawn(c.cmd, c.args, { stdio: ['pipe','ignore','ignore'] });
          cp.stdin.write(c.input); cp.stdin.end();
          copied = true; break;
        }
      }
  // Open in browser without shell:true (avoid DEP0190)
      if (process.platform === 'win32') {
        const ps = which('powershell') || which('pwsh') || 'powershell';
        spawn(ps, ['-NoProfile','-Command','Start-Process', url], { stdio: 'ignore' });
      } else if (process.platform === 'darwin') {
        spawn('open', [url], { stdio: 'ignore' });
      } else {
        const xdg = which('xdg-open');
        if (xdg) spawn(xdg, [url], { stdio: 'ignore' });
      }
  say(`Link generated ${C.bold}${url}${C.reset}`);
      const isPublic = AUTH_FLAGS.length === 0;
      const summaryUser = isPublic ? 'public' : (AUTH_FLAGS[1]?.split(':')[0] || 'admin');
      const summaryPass = isPublic ? 'public' : (AUTH_FLAGS[1]?.split(':')[1] || '***');
  say(`Authorization ${C.bold}${summaryUser}${C.reset} | ${C.bold}${summaryPass}${C.reset} -- ${isPublic ? C.green+'public'+C.reset : C.red+'private'+C.reset} link`);
  say(`${C.yellow}Press >> Ctrl + C << to quit${C.reset}`);
  console.log(`\n${C.dim}##################################################${C.reset}\n`);
  console.log(`${tag('Serv', C.blue)} listening on port ${PORT}`);
    }
  };
  tunnel.stdout.on('data', onData);
  tunnel.stderr.on('data', onData);

  // Prefix server logs
  let lastServLine = '';
  const prefixLines = (buf) => {
    const text = buf.toString();
    for (const line of text.split(/\r?\n/)){
  if (!line.trim().length) continue;
  // Filter duplicate initial lines; rephrase with our format if needed
  if (/File browser on http:\/\/localhost:/.test(line)) continue;
  if (/Serving from: /.test(line)) continue;
      if (line === lastServLine) continue;
      lastServLine = line;
      console.log(`${tag('Serv', C.blue)} ${line}`);
    }
  };
  server.stdout.on('data', prefixLines);
  server.stderr.on('data', prefixLines);

  const shutdown = () => {
    say('Stopping...');
    if (tunnel && !tunnel.killed) tunnel.kill();
    if (server && !server.killed) server.kill();
    try {
      if (CURRENT_CONTENT_ROOT) {
        const thumbs = path.join(CURRENT_CONTENT_ROOT, '.thumbnails');
        fs.rmSync(thumbs, { recursive: true, force: true });
      }
    } catch {}
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  server.on('exit', (code)=>{
    console.error(`[Runner]:: Server exited with code ${code}`);
    if (tunnel && !tunnel.killed) tunnel.kill();
    process.exit(code || 1);
  });
}

main().catch(err => { console.error('[Runner]:: Error:', err?.stack || err?.message || err); process.exit(1); });
