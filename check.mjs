#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const pExecFile = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = here; // repo root

const PORT = parseInt(process.env.PORT || '5180', 10);
const CONTENT_ROOT = process.env.ROOT || process.env.CONTENT_DIR || process.env.CONTENT_ROOT || path.join(projectRoot, 'icons');

const results = [];
const ok = (name, detail = '') => results.push({ name, ok: true, detail });
const fail = (name, detail = '') => results.push({ name, ok: false, detail });

function semverGte(a, b) {
  const pa = a.split('.').map(n => parseInt(n, 10));
  const pb = b.split('.').map(n => parseInt(n, 10));
  for (let i=0;i<3;i++){ if ((pa[i]||0) > (pb[i]||0)) return true; if ((pa[i]||0) < (pb[i]||0)) return false; }
  return true;
}

async function checkNode() {
  const v = process.versions.node;
  if (semverGte(v, '16.0.0')) ok(`Node.js >=16`, v); else fail(`Node.js >=16`, v);
}

async function checkModule(name) {
  try {
    await import(name);
    ok(`npm module: ${name}`, 'found');
  } catch (e) {
    fail(`npm module: ${name}`, e?.message || 'not found');
  }
}

async function checkCLI(cmd) {
  try {
    const { stdout } = await pExecFile(process.platform === 'win32' ? `${cmd}.exe` : cmd, ['--version'], { windowsHide: true });
    ok(`CLI: ${cmd}`, (stdout || '').toString().trim());
  } catch (e) {
    fail(`CLI: ${cmd}`, 'not found on PATH');
  }
}

async function checkDirExists(dir) {
  try {
    const st = await fs.stat(dir);
    if (st.isDirectory()) ok(`Content root exists`, dir); else fail(`Content root exists`, 'not a directory');
  } catch {
    fail(`Content root exists`, 'missing');
  }
}

async function checkThumbsWritable(dir) {
  const thumbs = path.join(dir, '.thumbnails');
  try {
    await fs.mkdir(thumbs, { recursive: true });
    const testFile = path.join(thumbs, `.write_test_${Date.now()}`);
    await fs.writeFile(testFile, 'ok');
    await fs.unlink(testFile).catch(()=>{});
    ok(`.thumbnails writable`, thumbs);
  } catch (e) {
    fail(`.thumbnails writable`, e?.message || 'permission denied');
  }
}

async function checkPortFree(port) {
  // best-effort; if the server is already running, this will show as in-use (not fatal)
  const srv = net.createServer();
  const once = (emitter, evt) => new Promise(res => emitter.once(evt, res));
  const res = await Promise.race([
    new Promise(resolve => srv.listen(port, '127.0.0.1', () => resolve('listening'))),
    once(srv, 'error').then(err => err)
  ]);
  if (res === 'listening') {
    ok(`Port ${port} available`, 'free');
    await new Promise(r => srv.close(r));
  } else {
    fail(`Port ${port} available`, 'in use');
  }
}

function print() {
  const pad = Math.max(...results.map(r => r.name.length)) + 2;
  for (const r of results) {
    const mark = r.ok ? '✔' : '✖';
    const name = (r.name + ':').padEnd(pad, ' ');
    console.log(`${mark} ${name}${r.detail || ''}`);
  }
  const okCount = results.filter(r => r.ok).length;
  const allOk = results.every(r => r.ok);
  console.log(`\nSummary: ${okCount}/${results.length} checks passed`);
  if (!allOk) process.exitCode = 1;
}

(async function main(){
  console.log(`Environment: ${os.platform()} ${os.release()} • Node ${process.versions.node}`);
  await checkNode();
  await checkModule('archiver');
  await checkModule('sharp');
  await checkCLI('loclx');
  await checkDirExists(CONTENT_ROOT);
  await checkThumbsWritable(CONTENT_ROOT);
  await checkPortFree(PORT);
  print();
})();
