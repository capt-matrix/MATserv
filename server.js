// Lightweight Node.js backend (no frameworks)
// Read-only: list, stream, zip selections.
// Serves static frontend from project root. Content root default is icons/.

const http = require('http');
const url = require('url');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const archiver = require('archiver');
let sharp = null; // lazy optional dependency for thumbnails
const os = require('os');

const PORT = process.env.PORT || 5180;
const ROOT = process.cwd();

// Hidden detection helpers: names beginning with '.' or '$'
function isHiddenName(name){
  if (!name) return false;
  return name[0] === '.' || name[0] === '$';
}
function isHiddenPath(rel){
  const parts = String(rel || '').split('/').filter(Boolean);
  return parts.some(isHiddenName);
}
function resolveContentDir(){
  // Priority: ENV (ROOT, CONTENT_DIR, CONTENT_ROOT) > CLI --root/-r > default ROOT/DIR
  let dir = process.env.ROOT || process.env.CONTENT_DIR || process.env.CONTENT_ROOT;
  if (!dir){
    const arg = process.argv.find(a => a.startsWith('--root=')) || null;
    if (arg) dir = arg.split('=')[1];
  }
  if (!dir){
    const i = process.argv.findIndex(a => a === '--root' || a === '-r');
    if (i >= 0 && process.argv[i+1]) dir = process.argv[i+1];
  }
  return path.resolve(dir || path.join(ROOT, 'icons'));
}
const CONTENT_DIR = resolveContentDir();
const THUMBS_DIR = path.join(CONTENT_DIR, '.thumbnails');

async function ensureDir(p){
  await fsp.mkdir(p, { recursive: true }).catch(()=>{});
}

function safeResolve(rel) {
  const abs = path.resolve(CONTENT_DIR, '.' + rel);
  if (!abs.startsWith(CONTENT_DIR)) throw Object.assign(new Error('Path escapes content root'), { status: 400 });
  return abs;
}

function parseSort(sort) {
  const [field, dir] = String(sort || 'date-desc').split('-');
  const mult = dir === 'asc' ? 1 : -1;
  const cmp = (a, b) => {
    if (field === 'name') return a.name.localeCompare(b.name) * mult;
    if (field === 'type') return String(a.ext||'').localeCompare(String(b.ext||'')) * mult;
    if (field === 'size') return ((a.size||0) - (b.size||0)) * mult;
    if (field === 'date') return ((a.mtimeMs||0) - (b.mtimeMs||0)) * mult;
    return 0;
  };
  return cmp;
}

const mimeMap = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf'
};

function guessMime(p){ return mimeMap[path.extname(p).toLowerCase()] || 'application/octet-stream'; }

function isImageExt(ext){
  const e = (ext||'').toLowerCase();
  return ['.png','.jpg','.jpeg','.webp','.gif','.bmp','.svg','.avif','.heic'].includes(e);
}

function thumbTargetPathFor(rel){
  // Mirror the directory structure under hidden .thumbnails and force .jpg extension
  const relNoLead = String(rel).replace(/^\/+/, '');
  const base = relNoLead.replace(/\.[^.]+$/, '');
  const thumbRel = base + '.jpg';
  return path.join(THUMBS_DIR, thumbRel);
}

async function generateThumb(absSrc, absDst){
  if (!sharp){
    try { sharp = require('sharp'); }
    catch { throw Object.assign(new Error('Thumbnailer unavailable'), { status: 501 }); }
  }
  await ensureDir(path.dirname(absDst));
  // Resize to fit within 320x320, JPEG quality 75
  await sharp(absSrc).rotate().resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 75 }).toFile(absDst);
}

async function getPathSize(abs){
  // Returns size in bytes for files or directories (recursive)
  const st = await fsp.stat(abs);
  if (st.isFile()) return st.size;
  if (!st.isDirectory()) return 0;
  const names = await fsp.readdir(abs);
  let total = 0;
  for (const name of names){
    const child = path.join(abs, name);
    try {
      const cst = await fsp.stat(child);
      if (cst.isFile()) total += cst.size;
      else if (cst.isDirectory()) total += await getPathSize(child);
    } catch {}
  }
  return total;
}

async function listDir(rel, { page=0, pageSize=200, sort='date-desc' }={}){
  if (rel && rel !== '/' && isHiddenPath(rel)) {
    throw Object.assign(new Error('Not found'), { status: 404 });
  }
  const abs = safeResolve(rel);
  const stats = await fsp.stat(abs).catch(()=>null);
  if (!stats) throw Object.assign(new Error('Not found'), { status: 404 });
  if (!stats.isDirectory()) throw Object.assign(new Error('Not a directory'), { status: 400 });

  const names = (await fsp.readdir(abs)).filter(name => !isHiddenName(name));
  const items = await Promise.all(names.map(async (name) => {
    const p = path.join(abs, name);
    const s = await fsp.stat(p).catch(()=>null);
    if (!s) return null;
    const ext = s.isDirectory() ? '' : (path.extname(name).slice(1).toLowerCase());
    return {
      name,
      path: path.join(rel==='/'?'':rel, name).replaceAll('\\','/'),
      type: s.isDirectory() ? 'dir' : 'file',
      size: s.isDirectory() ? undefined : s.size,
      mtimeMs: s.mtimeMs,
      ext,
      mime: s.isDirectory() ? undefined : guessMime(name),
    };
  })).then(arr => arr.filter(Boolean));

  items.sort((a,b)=>{
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1; // folders first
    return parseSort(sort)(a,b);
  });

  const start = page * pageSize;
  const paged = items.slice(start, start + pageSize);
  const hasMore = start + pageSize < items.length;
  const outPath = rel.startsWith('/') ? rel : `/${rel}`;
  return { path: outPath, parent: path.posix.dirname(outPath) || '/', items: paged, hasMore };
}

async function searchDir(rel, term){
  // Non-recursive search within rel directory
  if (rel && rel !== '/' && isHiddenPath(rel)) return [];
  const abs = safeResolve(rel);
  const stats = await fsp.stat(abs).catch(()=>null);
  if (!stats || !stats.isDirectory()) return [];
  const names = (await fsp.readdir(abs)).filter(name => !isHiddenName(name));
  const lc = term.toLowerCase();
  const hits = [];
  for (const name of names){
    if (!name.toLowerCase().includes(lc)) continue;
    if (isHiddenName(name)) continue;
    const p = path.join(abs, name);
    const s = await fsp.stat(p).catch(()=>null);
    if (!s) continue;
    const ext = s.isDirectory() ? '' : (path.extname(name).slice(1).toLowerCase());
    hits.push({
      name,
      path: path.join(rel==='/'?'':rel, name).replaceAll('\\','/'),
      type: s.isDirectory() ? 'dir' : 'file',
      size: s.isDirectory() ? undefined : s.size,
      mtimeMs: s.mtimeMs,
      ext,
      mime: s.isDirectory() ? undefined : guessMime(name),
    });
  }
  return hits;
}

async function searchRecursive(rel, term){
  if (rel && rel !== '/' && isHiddenPath(rel)) return [];
  const abs = safeResolve(rel);
  const stats = await fsp.stat(abs).catch(()=>null);
  if (!stats || !stats.isDirectory()) return [];
  const lc = term.toLowerCase();
  const out = [];
  async function walk(dirRel){
    const dirAbs = safeResolve(dirRel);
    const entries = await fsp.readdir(dirAbs).catch(()=>[]);
    for (const name of entries){
      if (isHiddenName(name)) continue;
      const pAbs = path.join(dirAbs, name);
      const st = await fsp.stat(pAbs).catch(()=>null);
      if (!st) continue;
      const relPath = path.join(dirRel==='/'?'':dirRel, name).replaceAll('\\','/');
      if (name.toLowerCase().includes(lc)){
        const ext = st.isDirectory()? '' : path.extname(name).slice(1).toLowerCase();
        out.push({ name, path: relPath, type: st.isDirectory()? 'dir':'file', size: st.isDirectory()? undefined: st.size, mtimeMs: st.mtimeMs, ext, mime: st.isDirectory()? undefined: guessMime(name) });
      }
      if (st.isDirectory()) await walk(relPath.startsWith('/') ? relPath : '/' + relPath);
    }
  }
  await walk(rel);
  return out;
}

function sendJson(res, code, obj){
  if (res.writableEnded) return;
  if (!res.headersSent) {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.end(JSON.stringify(obj));
}

function sendText(res, code, text){
  if (res.writableEnded) return;
  if (!res.headersSent) {
    res.statusCode = code;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.end(text);
}

async function handleApi(req, res, u){
  if (u.pathname === '/api/thumb'){
    try {
      let rel = String(u.searchParams.get('path') || '');
      if (!rel) return sendText(res, 400, 'Missing path');
      if (!rel.startsWith('/')) rel = '/' + rel;
      if (isHiddenPath(rel)) return sendText(res, 404, 'Not found');
      const absSrc = safeResolve(rel);
      const st = await fsp.stat(absSrc);
      if (!st.isFile()) return sendText(res, 400, 'Not a file');
      const ext = path.extname(absSrc).toLowerCase();
      if (!isImageExt(ext)) return sendText(res, 415, 'Unsupported');

      const absDst = thumbTargetPathFor(rel);
      const dstSt = await fsp.stat(absDst).catch(()=>null);
      if (!dstSt || dstSt.mtimeMs < st.mtimeMs){
        await generateThumb(absSrc, absDst);
      }
      const thumbSt = await fsp.stat(absDst);
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': thumbSt.size, 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*' });
      fs.createReadStream(absDst).pipe(res);
    } catch (err) {
      sendText(res, err.status || 500, err.message || 'Error');
    }
    return true;
  }
  if (u.pathname === '/api/meta'){
    try {
      const userInfo = (()=>{ try { return os.userInfo(); } catch { return {}; } })();
      const meta = {
        host: os.hostname(),
        user: userInfo.username || process.env.USER || process.env.LOGNAME || '',
  rootName: path.basename(CONTENT_DIR),
  serverName: process.env.SERVER_NAME || ''
      };
      sendJson(res, 200, meta);
    } catch (err) {
      sendText(res, 500, 'Meta error');
    }
    return true;
  }
  if (u.pathname === '/api/list'){
    try {
      let rel = String(u.searchParams.get('path') || '/');
      if (!rel.startsWith('/')) rel = '/' + rel;
      const page = parseInt(u.searchParams.get('page') || '0', 10) || 0;
      const pageSize = Math.min(500, parseInt(u.searchParams.get('pageSize') || '200', 10) || 200);
      const sort = String(u.searchParams.get('sort') || 'date-desc');
      const data = await listDir(rel, { page, pageSize, sort });
      sendJson(res, 200, data);
    } catch (err) {
      sendText(res, err.status || 500, err.message || 'Error');
    }
    return true;
  }
  if (u.pathname === '/api/search'){
    try {
      const term = String(u.searchParams.get('q') || '').trim();
      if (!term) return sendJson(res, 200, { items: [] });
      let rel = String(u.searchParams.get('path') || '/');
      if (!rel.startsWith('/')) rel = '/' + rel;
      const scope = String(u.searchParams.get('scope') || 'here');
      const items = scope === 'root' ? await searchRecursive('/', term) : await searchDir(rel, term);
      sendJson(res, 200, { items });
    } catch (err) {
      sendText(res, err.status || 500, err.message || 'Error');
    }
    return true;
  }
  if (u.pathname === '/api/file'){
    try {
      let rel = String(u.searchParams.get('path') || '');
      if (!rel) return sendText(res, 400, 'Missing path');
      if (!rel.startsWith('/')) rel = '/' + rel;
  if (isHiddenPath(rel)) return sendText(res, 404, 'Not found');
      const abs = safeResolve(rel);
      const st = await fsp.stat(abs);
      if (st.isDirectory()) return sendText(res, 400, 'Path is a directory');
  try { console.log(`download ${rel} (${st.size} bytes) from ${req.socket.remoteAddress || ''}`); } catch {}

      const headers = { 'Content-Type': guessMime(abs), 'Access-Control-Allow-Origin': '*' };
      const range = req.headers.range;
      if (range) {
        const [startStr, endStr] = range.replace(/bytes=/,'').split('-');
        const start = parseInt(startStr,10);
        const end = endStr ? parseInt(endStr,10) : st.size-1;
        if (isNaN(start) || isNaN(end) || start > end){ res.writeHead(416, headers); res.end(); return true; }
        headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
        headers['Accept-Ranges'] = 'bytes';
        headers['Content-Length'] = end - start + 1;
        res.writeHead(206, headers);
        fs.createReadStream(abs, { start, end }).pipe(res);
        return true;
      }

      headers['Content-Length'] = st.size;
      res.writeHead(200, headers);
      fs.createReadStream(abs).pipe(res);
    } catch (err) {
      sendText(res, err.status || 500, err.message || 'Error');
    }
    return true;
  }
  if (u.pathname === '/api/size'){
    try {
      const paths = u.searchParams.getAll('paths').filter(Boolean);
      if (!paths.length) { sendText(res, 400, 'No paths'); return true; }
      const items = [];
      for (let rel of paths){
        if (!rel.startsWith('/')) rel = '/' + rel;
  if (isHiddenPath(rel)) continue;
        const abs = safeResolve(rel);
        const size = await getPathSize(abs);
        items.push({ path: rel, size });
      }
      sendJson(res, 200, { items, total: items.reduce((a,b)=>a + (b.size||0), 0) });
    } catch (err) {
      sendText(res, err.status || 500, err.message || 'Error');
    }
    return true;
  }
  if (u.pathname === '/api/zip'){
    try {
      const paths = u.searchParams.getAll('paths').filter(Boolean).filter(p => {
        if (!p.startsWith('/')) p = '/' + p;
        return !isHiddenPath(p);
      });
      if (!paths.length) { sendText(res, 400, 'No paths'); return true; }
  try { console.log(`zip ${paths.length} item(s) from ${req.socket.remoteAddress || ''}`); } catch {}
      const headers = {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="download.zip"',
        'Access-Control-Allow-Origin': '*'
      };
      res.writeHead(200, headers);
      const archive = archiver('zip', { zlib: { level: 9 } });
      archive.on('error', err => { try { res.writeHead(500); } catch {} res.end(String(err)); });
      archive.pipe(res);
      for (const p of paths){
        let rel = String(p);
        if (!rel.startsWith('/')) rel = '/' + rel;
        const abs = safeResolve(rel);
        const st = await fsp.stat(abs);
        if (st.isDirectory()) archive.directory(abs, path.basename(abs));
        else archive.file(abs, { name: path.basename(abs) });
      }
      archive.finalize();
    } catch (err) {
      sendText(res, err.status || 500, err.message || 'Error');
    }
    return true;
  }
  return false;
}

async function handleStatic(req, res, u){
  let p = decodeURIComponent(u.pathname);
  if (p === '/') p = '/index.html';
  const abs = path.resolve(ROOT, '.' + p);
  if (!abs.startsWith(ROOT)) { sendText(res, 403, 'Forbidden'); return; }
  const st = await fsp.stat(abs).catch(()=>null);
  if (!st || !st.isFile()) { sendText(res, 404, 'Not found'); return; }
  const headers = { 'Content-Type': guessMime(abs), 'Content-Length': st.size, 'Cache-Control': 'no-cache' };
  res.writeHead(200, headers);
  fs.createReadStream(abs).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const u = new url.URL(req.url, `http://${req.headers.host}`);
  try {
    if (await handleApi(req, res, u)) return;
    await handleStatic(req, res, u);
  } catch (err) {
    if (!res.writableEnded) {
      if (!res.headersSent) {
        sendText(res, 500, 'Server error');
      } else {
        try { res.end(); } catch {}
      }
    }
  }
});

server.listen(PORT, () => {
  console.log(`File browser on http://localhost:${PORT}`);
  console.log(`Serving from: ${CONTENT_DIR}`);
});
