// File Browser Frontend (vanilla JS)
// Contract with backend:
// GET /api/list?path=relative/to/DIR&page=0&pageSize=200&sort=name-asc
//   -> { path, parent, items:[{ name, path, type: 'file'|'dir', size, mtimeMs, ext, mime }], hasMore }
// GET /api/file?path=... -> streams file
// GET /api/zip?paths=a&paths=b -> zip download

const state = {
  cwd: '/',
  items: [],
  page: 0,
  pageSize: 200,
  hasMore: false,
  sort: 'date-desc',
  filter: '',
  view: 'grid',
  selection: new Map(),
  focusIndex: 0,
  groupByKind: false,
  loading: false,
  rootName: '',
};

const ui = {
  breadcrumbs: document.getElementById('breadcrumbs'),
  pathInput: document.getElementById('pathInput'),
  searchInput: document.getElementById('searchInput'),
  searchScope: document.getElementById('searchScope'),
  actionsBar: document.querySelector('.topbar .actions'),
  sortField: document.getElementById('sortField'),
  sortDir: document.getElementById('sortDir'),
  grid: document.getElementById('grid'),
  scrollSentinel: document.getElementById('scrollSentinel'),
  infoPanel: document.getElementById('infoPanel'),
  infoContent: document.getElementById('infoContent'),
  closeInfoBtn: document.getElementById('closeInfoBtn'),
  overlay: document.getElementById('overlay'),
  overlayClose: document.getElementById('overlayClose'),
  overlayDownload: document.getElementById('overlayDownload'),
  previewContainer: document.getElementById('previewContainer'),
  selectionSidebar: document.getElementById('selectionSidebar'),
  toggleSidebar: document.getElementById('toggleSidebar'),
  selectionList: document.getElementById('selectionList'),
  selectionCount: document.getElementById('selectionCount'),
  downloadSelectedBtn: document.getElementById('downloadSelectedBtn'),
  helpBtn: document.getElementById('helpBtn'),
  helpOverlay: document.getElementById('helpOverlay'),
  helpClose: document.getElementById('helpClose'),
  aboutBtn: document.getElementById('aboutBtn'),
  aboutOverlay: document.getElementById('aboutOverlay'),
  aboutClose: document.getElementById('aboutClose'),
};

// Dynamic title: '<host user> serving'
(function setDynamicTitle(){
  // Set immediate fallback using hostname (works on localhost)
  const fallback = (location.hostname || 'localhost') + ' serving';
  document.title = fallback;
  // Try to refine with OS username via backend; ignore errors
  (async () => {
    try {
      const res = await fetch('/api/meta', { cache: 'no-store' });
      if (!res.ok) return;
      const meta = await res.json();
  const name = (meta.serverName && String(meta.serverName).trim()) || (meta.user && String(meta.user).trim()) || (meta.host && String(meta.host).trim());
  if (name) document.title = `${name} serving`;
      state.rootName = String(meta.rootName || '');
    } catch {}
  })();
})();

function truncateRootLabel(s){
  if (!s) return '/';
  if (s.length <= 20) return s;
  const head = s.slice(0, 8);
  const tail = s.slice(-6);
  return `${head} .... ${tail}`;
}

function join(a, b) {
  if (!a || a === '/') return `/${b || ''}`.replace(/\/+$/,'/');
  return `${a.replace(/\/+$/,'')}/${(b||'').replace(/^\/+/, '')}`;
}
function dirname(p){ if (p === '/' || !p) return '/'; return p.replace(/\/+$/,'').replace(/\/(?:[^/]+)$/,'') || '/'; }
function extname(n){ const m = /\.([^.]+)$/.exec(n); return m? m[1].toLowerCase() : ''; }
function kindFromExt(ext){
  if (['png','jpg','jpeg','gif','webp','bmp','svg','avif','heic'].includes(ext)) return 'image';
  if (['mp4','webm','mov','mkv','avi'].includes(ext)) return 'video';
  if (['mp3','wav','ogg','m4a','flac','aac'].includes(ext)) return 'audio';
  if (['pdf'].includes(ext)) return 'pdf';
  if (['zip','rar','7z','tar','gz'].includes(ext)) return 'archive';
  if (['txt','md','json','csv','yml','yaml','xml','log'].includes(ext)) return 'doc';
  return 'other';
}
function iconCandidates(base){
  // Prefer standardized names; include fallbacks for legacy icon filenames
  const aliasMap = {
    folder: ['foler'],
    document: ['doc', 'docx'],
    spreadsheet: ['xls'],
    presentation: ['slides', 'ppt', 'pptx'],
    archive: ['arch'],
    script: ['executable', 'shell'],
    cad: ['obj'],
    package: ['attachable'],
    image: ['Image'],
    audio: ['audio_dev']
  };
  const bases = [base, ...(aliasMap[base] || [])];
  const out = [];
  for (const b of bases) out.push(`/icons/${b}.png`);
  out.push('/icons/file.png');
  return out;
}
function applyIconWithFallback(imgEl, base){
  const candidates = iconCandidates(base);
  let i = 0;
  const tryNext = () => {
    if (i >= candidates.length) return;
    imgEl.src = candidates[i++];
  };
  imgEl.onerror = tryNext;
  tryNext();
}

function iconFor(item){
  // Returns standardized icon base names; renderer will resolve to PNG
  if (item.type === 'dir') return 'folder';
  const ext = String(item.ext || '').toLowerCase();
  const inSet = (set) => set.has(ext);

  const audioSet = new Set(['mp3','m4a','flac','wav','aac','ogg','opus','alac','wma']);
  const archiveSet = new Set(['zip','rar','7z','tar','gz','bz2','xz','lz']);
  const packageSet = new Set(['iso','pkg']);
  const installerSet = new Set(['exe','dmg','app']);
  const configSet = new Set(['ini','cfg','log','env','yaml','yml','toml','lock','properties']);
  const spreadsheetSet = new Set(['xls','xlsx','csv','ods','tsv']);
  const documentSet = new Set(['txt','rtf','md','doc','docx','pdf']);
  const presentationSet = new Set(['ppt','pptx','key','odp']);
  const scriptSet = new Set(['bat','sh','ps1','zsh','fish','cmd']);
  const cadSet = new Set(['dwg','dxf','sldprt','sldasm','step','stp','iges','igs','stl','3mf','obj']);
  const codeSet = new Set([
    'c','h','cpp','hpp','cc','cxx','m','mm','cs','java','kt','kts','groovy','go','rs','py','rb','php','scala','swift','lua','pl','pm','t','tsx','ts','jsx','js','vue','svelte','astro','css','scss','less','sass','styl','html','htm','xml','xhtml','xsl','xslt','yaml','yml','toml','lock'
  ]);

  if (inSet(audioSet)) return 'audio';
  if (inSet(packageSet)) return 'package';
  if (inSet(archiveSet)) return 'archive';
  if (inSet(installerSet)) return 'installer';
  if (inSet(configSet)) return 'config';
  if (inSet(spreadsheetSet)) return 'spreadsheet';
  if (inSet(documentSet)) return 'document';
  if (inSet(presentationSet)) return 'presentation';
  if (inSet(scriptSet)) return 'script';
  if (inSet(cadSet)) return 'cad';
  if (inSet(codeSet)) return 'code';
  const k = kindFromExt(ext);
  if (k === 'image') return 'image';
  if (k === 'video') return 'video';
  if (k === 'archive') return 'archive';
  if (k === 'pdf' || k === 'doc') return 'document';
  return 'file';
}
function mimePreviewable(mime, ext){
  const e = (ext||'').toLowerCase();
  if (mime?.startsWith('image/') || ['svg'].includes(e)) return 'image';
  if (mime?.startsWith('video/')) return 'video';
  if (mime?.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf' || e === 'pdf') return 'pdf';
  return null;
}

async function list(path, {append=false}={}){
  if (state.loading) return;
  state.loading = true;
  try {
    const url = new URL('/api/list', location.origin);
    url.searchParams.set('path', path);
    url.searchParams.set('page', String(state.page));
    url.searchParams.set('pageSize', String(state.pageSize));
    url.searchParams.set('sort', state.sort);
    url.searchParams.set('ts', String(Date.now()));
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();
    state.cwd = data.path;
    state.hasMore = data.hasMore;
    const filtered = (data.items||[]).filter(it => it.name.toLowerCase().includes(state.filter));
    state.items = append ? state.items.concat(filtered) : filtered;
    render();
  } catch (err) {
    console.error('List error:', err);
    ui.grid.innerHTML = '';
    const msg = document.createElement('div');
    msg.className = 'muted';
    msg.textContent = `Error loading folder: ${err?.message || 'Unknown error'}`;
    ui.grid.append(msg);
  } finally {
    state.loading = false;
  }
}

function render(){
  // breadcrumbs
  const parts = state.cwd.replace(/^\/+/, '').split('/').filter(Boolean);
  ui.breadcrumbs.innerHTML = '';
  const rootCrumb = document.createElement('a');
  const rootLabel = truncateRootLabel(state.rootName);
  rootCrumb.href = '#'; rootCrumb.textContent = rootLabel;
  if (state.rootName && rootLabel !== state.rootName) rootCrumb.title = state.rootName;
  rootCrumb.onclick = (e)=>{ e.preventDefault(); openPath('/'); };
  ui.breadcrumbs.append(rootCrumb);
  let running = '/';
  for (let i=0; i<parts.length; i++){
    const p = parts[i];
    const sep = document.createTextNode(' / ');
    ui.breadcrumbs.append(sep);
    running = join(running, p);
    const pathForCrumb = running; // capture per-iteration value
    const a = document.createElement('a');
    a.href='#'; a.textContent = `"${p}"`;
    a.className = 'seg';
  a.onclick = (e)=>{ e.preventDefault(); openPath(pathForCrumb); ui.grid.focus(); };
    ui.breadcrumbs.append(a);
  }
  ui.pathInput.value = state.cwd;

  // items
  ui.grid.classList.toggle('list', state.view === 'list');
  ui.grid.innerHTML = '';
  const frag = document.createDocumentFragment();

  // grouping
  let index = 0;
  for (const item of state.items){
    const card = renderCard(item, index);
    frag.append(card);
    index++;
  }

  if (frag.childNodes.length === 0){
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = 'Empty folder';
    ui.grid.append(empty);
  } else {
    ui.grid.append(frag);
  }
  updateFocus();
  syncSelectionSidebar();
}

function groupItems(items){
  const buckets = { Folders: [], Images: [], Videos: [], Audio: [], Docs: [], Archives: [], Other: [] };
  for (const it of items){
    if (it.type === 'dir') buckets.Folders.push(it);
    else {
      const k = kindFromExt(it.ext);
      if (k==='image') buckets.Images.push(it);
      else if (k==='video') buckets.Videos.push(it);
      else if (k==='audio') buckets.Audio.push(it);
      else if (k==='pdf' || k==='doc') buckets.Docs.push(it);
      else if (k==='archive') buckets.Archives.push(it);
      else buckets.Other.push(it);
    }
  }
  return Object.fromEntries(Object.entries(buckets).filter(([,v])=>v.length));
}

function renderCard(item, index){
  const card = document.createElement('article');
  card.className = 'card';
  card.tabIndex = -1;
  card.dataset.index = String(index);
  card.dataset.path = item.path;
  card.dataset.type = item.type;

  const thumb = document.createElement('div');
  thumb.className = 'thumb';
  // Click only sets focus; opening happens via Enter key
  thumb.addEventListener('click', (e)=>{ e.stopPropagation(); state.focusIndex = index; updateFocus(); ui.grid.focus(); });
  // Selection overlay
  const sel = document.createElement('div'); sel.className = 'select-overlay'; thumb.append(sel);
  if (item.type === 'dir'){
    const icon = document.createElement('img'); icon.className = 'icon'; icon.alt = 'folder';
    applyIconWithFallback(icon, iconFor(item));
    thumb.append(icon);
  }
  else if (mimePreviewable(item.mime, item.ext) === 'image'){
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.src = `/api/thumb?path=${encodeURIComponent(item.path)}`;
    img.alt = item.name;
    thumb.append(img);
  } else {
    const icon = document.createElement('img'); icon.className = 'icon'; icon.alt = item.ext || 'file';
    applyIconWithFallback(icon, iconFor(item));
    thumb.append(icon);
  }

  const label = document.createElement('div');
  label.className = 'thumb-label';
  const sub = document.createElement('div'); sub.className = 'sub'; sub.textContent = typeAbbr(item);
  const title = document.createElement('div'); title.className = 'title'; title.textContent = displayName(item);
  label.append(sub, title);
    thumb.append(label);
    card.append(thumb);

  // Click selects/focuses only (no navigation). Use Enter to open.
  // Double-click opens (same as Enter).
  card.addEventListener('click', () => { state.focusIndex = index; updateFocus(); ui.grid.focus(); });
  card.addEventListener('dblclick', () => {
    state.focusIndex = index; updateFocus(); ui.grid.focus();
  const isDir = card.dataset.type === 'dir';
    if (isDir) {
      // Block opening if this folder is selected
      if (!state.selection.has(card.dataset.path)) openPath(card.dataset.path);
    }
  else { openItem(item); }
  });
  // Mobile long-press and touch interactions removed; desktop-only behavior

  return card;
}

function displayName(item){
  const maxTotal = 16;
  const original = item.name;
  if (original.length <= maxTotal) return original;
  // Preserve original extension casing (last dot segment)
  let extStr = '';
  if (item.type === 'file'){
    const lastDot = original.lastIndexOf('.');
    if (lastDot > 0) extStr = original.slice(lastDot); // includes dot
  }
  const base = extStr ? original.slice(0, -extStr.length) : original;
  const tail = base.slice(-Math.min(2, base.length)); // last 2 of base (or fewer if base < 2)
  const reserved = 3 /*...*/ + tail.length + extStr.length;
  const prefixLen = Math.max(0, maxTotal - reserved);
  const prefix = base.slice(0, prefixLen);
  return `${prefix}...${tail}${extStr}`;
}

function typeLabel(item){
  if (item.type === 'dir') return 'Folder';
  const base = iconFor(item);
  const map = {
    image: 'Image', video: 'Video', audio: 'Audio', archive: 'Archive', package: 'Package', installer: 'Installer',
    code: 'Code', config: 'Config', spreadsheet: 'Spreadsheet', document: 'Document', presentation: 'Presentation',
    script: 'Shell Script', cad: 'CAD', file: 'File', folder: 'Folder'
  };
  return map[base] || 'File';
}

function typeAbbr(item){
  if (item.type === 'dir') return 'DIR';
  const base = iconFor(item);
  const map = {
    image: 'IMG', video: 'VID', audio: 'AUD', archive: 'ARCH', package: 'PKG', installer: 'INST',
    code: 'CODE', config: 'CONF', spreadsheet: 'XLS', document: 'DOC', presentation: 'PPT',
    script: 'SH', cad: 'CAD', file: 'FILE'
  };
  const abbr = map[base] || base.toUpperCase();
  return abbr.length > 4 ? abbr.slice(0,4) : abbr;
}

function updateFocus(){
  const cards = ui.grid.querySelectorAll('.card');
  cards.forEach(c => c.classList.remove('focused'));
  if (cards.length === 0) return;
  state.focusIndex = Math.max(0, Math.min(state.focusIndex, cards.length-1));
  const focused = cards[state.focusIndex];
  focused.classList.add('focused');
  focused.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function openItem(item){
  if (item.type === 'dir') openPath(item.path);
  else previewItem(item);
}

async function openPath(path){
  state.page = 0;
  state.focusIndex = 0;
  ui.grid.innerHTML = '';
  const loading = document.createElement('div'); loading.className='muted'; loading.textContent = 'Loading…'; ui.grid.append(loading);
  await list(path, {append:false});
}

function formatSize(bytes){
  if (bytes == null) return '';
  const units = ['B','KB','MB','GB','TB'];
  let i = 0; let n = bytes;
  while (n >= 1024 && i < units.length-1){ n /= 1024; i++; }
  return `${n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2)} ${units[i]}`;
}

function showInfo(item){
  ui.infoPanel.classList.remove('hidden');
  document.documentElement.classList.add('info-visible');
  ui.infoContent.innerHTML = '';
  // Build rows with live-updating size for folders
  const rows = [
    ['Name', item.name],
    ['Type', typeLabel(item)],
    ['Size', item.type==='file' ? formatSize(item.size) : 'Calculating…'],
    ['Modified', new Date(item.mtimeMs).toLocaleString()],
    ['Path', item.path],
  ];
  let sizeValueEl = null;
  for (const [k, v] of rows){
    const row = document.createElement('div'); row.className = 'row';
    const a = document.createElement('div'); a.textContent = k; a.className = 'muted';
    const b = document.createElement('div'); b.textContent = v;
    if (k === 'Size') sizeValueEl = b;
    row.append(a,b); ui.infoContent.append(row);
  }
  if (item.type === 'dir' && sizeValueEl){
    // Query server for recursive folder size and update the UI when ready
    (async () => {
      try {
        const url = new URL('/api/size', location.origin);
        url.searchParams.append('paths', item.path);
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        const entry = (data.items||[]).find(it => it.path === item.path) || data.items?.[0];
        const size = entry?.size ?? 0;
        sizeValueEl.textContent = formatSize(size);
      } catch {
        sizeValueEl.textContent = '-';
      }
    })();
  }
}

function hideInfo(){ ui.infoPanel.classList.add('hidden'); document.documentElement.classList.remove('info-visible'); }

function previewItem(item){
  ui.overlay.classList.remove('hidden');
  ui.previewContainer.innerHTML = '';
  const type = mimePreviewable(item.mime, item.ext);
  if (type === 'image'){
    const img = document.createElement('img');
    img.src = `/api/file?path=${encodeURIComponent(item.path)}`;
    ui.previewContainer.append(img);
  } else if (type === 'video'){
    const v = document.createElement('video'); v.controls = true; v.src = `/api/file?path=${encodeURIComponent(item.path)}`; v.style.maxHeight = '70vh';
    ui.previewContainer.append(v);
  } else if (type === 'audio'){
    const a = document.createElement('audio'); a.controls = true; a.src = `/api/file?path=${encodeURIComponent(item.path)}`;
    ui.previewContainer.append(a);
  } else if (type === 'pdf'){
    const iframe = document.createElement('iframe');
    iframe.src = `/api/file?path=${encodeURIComponent(item.path)}`;
    iframe.style.width = '100%'; iframe.style.height = '70vh';
    ui.previewContainer.append(iframe);
  } else {
    const p = document.createElement('div');
    p.textContent = 'No preview available';
    ui.previewContainer.append(p);
  }
  ui.overlayDownload.onclick = () => downloadSingle(item.path);
}

function hideOverlay(){ ui.overlay.classList.add('hidden'); ui.previewContainer.innerHTML = ''; }

function setThemeFromPref(){ /* dark-only; no-op */ }

function removeFromSelection(path){ state.selection.delete(path); syncSelectionSidebar(); }
// Selection helpers to avoid redundant selections (folder + its descendants)
function isAncestorPath(ancestor, p){
  if (!ancestor || ancestor === '/') return false;
  if (p === ancestor) return true;
  return p.startsWith(ancestor.endsWith('/') ? ancestor : ancestor + '/');
}
function normalizeSelectionMap(selMap){
  const entries = Array.from(selMap.entries());
  // sort by path length asc to keep ancestors first
  entries.sort((a,b)=>a[0].length - b[0].length);
  const kept = [];
  const out = new Map();
  for (const [p, it] of entries){
    if (!kept.some(k => isAncestorPath(k, p))){
      kept.push(p);
      out.set(p, it);
    }
  }
  return out;
}

function addToSelection(item){
  // If an ancestor folder is already selected, ignore adding the descendant
  for (const p of state.selection.keys()){
    if (isAncestorPath(p, item.path)) { syncSelectionSidebar(); return; }
  }
  state.selection.set(item.path, item);
  // Remove any selected descendants of this newly-selected folder
  if (item.type === 'dir'){
    for (const p of Array.from(state.selection.keys())){
      if (p !== item.path && isAncestorPath(item.path, p)) state.selection.delete(p);
    }
  }
  state.selection = normalizeSelectionMap(state.selection);
  syncSelectionSidebar();
}
function clearAllSelection(){ state.selection.clear(); syncSelectionSidebar(); }
function deselectCurrentFolder(){
  const inFolder = new Set(state.items.map(it => it.path));
  for (const p of Array.from(state.selection.keys())){
    if (inFolder.has(p)) state.selection.delete(p);
  }
  syncSelectionSidebar();
}
function selectAllInCurrentFolder(){
  for (const it of state.items){ state.selection.set(it.path, it); }
  state.selection = normalizeSelectionMap(state.selection);
  syncSelectionSidebar();
}

async function syncSelectionSidebar(){
  state.selection = normalizeSelectionMap(state.selection);
  const entries = Array.from(state.selection.values());
  ui.selectionList.innerHTML = '';
  for (const it of entries){
    const li = document.createElement('li');
    const span = document.createElement('span'); span.textContent = it.name;
    const btn = document.createElement('button'); btn.className='remove'; btn.textContent='✕';
    btn.onclick = () => removeFromSelection(it.path);
    li.append(span, btn); ui.selectionList.append(li);
  }
  let totalBytes = entries.reduce((sum, it) => sum + (it.type==='file' ? (it.size||0) : 0), 0);
  const folders = entries.filter(it => it.type === 'dir').map(it => it.path);
  if (folders.length){
    try {
      const url = new URL('/api/size', location.origin);
      for (const p of folders) url.searchParams.append('paths', p);
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok){
        const data = await res.json();
        totalBytes += Number(data.total||0);
      }
    } catch {}
  }
  const countTxt = `${entries.length} item${entries.length!==1?'s':''}`;
  ui.selectionCount.textContent = `${countTxt} • ${formatSize(totalBytes)}`;

  // reflect selection on cards
  const cards = ui.grid.querySelectorAll('.card');
  cards.forEach(c => c.classList.toggle('selected', state.selection.has(c.dataset.path)));
}

function toggleSidebar(){
  const hidden = ui.selectionSidebar.classList.toggle('hidden');
  document.documentElement.classList.toggle('sidebar-hidden', hidden);
}

function downloadSingle(path){
  const a = document.createElement('a');
  a.href = `/api/file?path=${encodeURIComponent(path)}`;
  a.download = '';
  a.click();
}

function downloadZip(paths){
  const url = new URL('/api/zip', location.origin);
  for (const p of paths) url.searchParams.append('paths', p);
  const a = document.createElement('a'); a.href = url.toString(); a.download = 'download.zip'; a.click();
}

// Keyboard navigation and shortcuts
window.addEventListener('keydown', (e) => {
  const cards = ui.grid.querySelectorAll('.card');
  const focused = cards[state.focusIndex];
  const item = focused ? state.items[Number(focused.dataset.index)] : null;

  // Global
  if (e.key === '?' || (e.shiftKey && e.key === '/')){ e.preventDefault(); ui.helpOverlay.classList.remove('hidden'); return; }
  if (e.key === 'Escape'){
    if (ui.searchInput === document.activeElement){
      e.preventDefault();
      ui.searchInput.value='';
      state.filter='';
      list(state.cwd);
      return;
    }
    hideOverlay();
    ui.helpOverlay.classList.add('hidden');
    return;
  }

  // Focus search (Cmd/Ctrl+K)
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k'){
    e.preventDefault(); ui.searchInput.focus(); ui.searchInput.select(); return;
  }

  if (['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)) return;

  // Selection combos (use e.code so Alt/Option doesn't change the key value on macOS)
  if (e.shiftKey && e.altKey && e.code === 'KeyD'){
    e.preventDefault();
    clearAllSelection();
    return;
  }
  if (e.shiftKey && e.code === 'KeyD'){
    e.preventDefault();
    deselectCurrentFolder();
    return;
  }
  // Shift+A to select all in current folder
  if (e.shiftKey && e.code === 'KeyA'){
    e.preventDefault();
    selectAllInCurrentFolder();
    return;
  }

  if (e.key === 'ArrowRight'){ e.preventDefault(); state.focusIndex = Math.min(state.focusIndex+1, cards.length-1); updateFocus(); }
  else if (e.key === 'ArrowLeft'){ e.preventDefault(); state.focusIndex = Math.max(state.focusIndex-1, 0); updateFocus(); }
  else if (e.key === 'ArrowDown'){ e.preventDefault(); state.focusIndex = Math.min(state.focusIndex+4, cards.length-1); updateFocus(); }
  else if (e.key === 'ArrowUp'){ e.preventDefault(); state.focusIndex = Math.max(state.focusIndex-4, 0); updateFocus(); }
  else if (e.key === 'Enter'){
    e.preventDefault();
    if (focused && focused.dataset.type === 'dir') {
      // Block opening if selected
      if (!state.selection.has(focused.dataset.path)) openPath(focused.dataset.path);
      return;
    }
    if (item) openItem(item);
  }
  else if (e.key === 'Backspace'){ e.preventDefault(); openPath(dirname(state.cwd)); }
  else if (e.key === ' '){ e.preventDefault(); if (item && item.type==='file') previewItem(item); }
  else if (e.key.toLowerCase() === 'i'){ e.preventDefault(); if (ui.infoPanel.classList.contains('hidden') && item) showInfo(item); else hideInfo(); }
  else if (e.key.toLowerCase() === 's'){ e.preventDefault(); if (item) addToSelection(item); }
  else if (e.key.toLowerCase() === 'd'){ e.preventDefault(); if (item) removeFromSelection(item.path); }
  else if (e.key.toLowerCase() === 'h'){ e.preventDefault(); toggleSidebar(); }
});

ui.pathInput.addEventListener('keydown', (e)=>{
  if (e.key === 'Enter'){ openPath(ui.pathInput.value || '/'); ui.grid.focus(); }
  if (e.key === 'Escape'){ e.preventDefault(); ui.grid.focus(); }
});
async function runSearch(q){
  const query = (q ?? ui.searchInput.value).trim();
  state.filter = query.toLowerCase();
  // Toggle scope visibility in UI
  if (ui.actionsBar){
    ui.actionsBar.classList.toggle('has-query', !!query);
  }
  if (!query){ list(state.cwd); return; }
  const scope = ui.searchScope?.value || 'here';
  try {
    const url = new URL('/api/search', location.origin);
    url.searchParams.set('q', query);
    url.searchParams.set('path', state.cwd);
    url.searchParams.set('scope', scope);
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();
    state.items = (data.items||[]);
    state.hasMore = false;
    state.page = 0;
    render();
  } catch (e) {
    console.error('Search error', e);
  }
}
ui.searchInput.addEventListener('input', ()=>{ runSearch(); });
ui.searchInput.addEventListener('keydown', (e)=>{
  if (e.key === 'Enter') { e.preventDefault(); runSearch(); ui.grid.focus(); }
  if (e.key === 'Escape'){ e.preventDefault(); ui.searchInput.value=''; state.filter=''; list(state.cwd); ui.grid.focus(); }
});
ui.searchScope?.addEventListener('change', ()=>{
  if (ui.searchInput.value.trim()) ui.searchInput.dispatchEvent(new Event('input'));
  ui.grid.focus();
});
function updateSortFromControls(){
  const field = ui.sortField?.value || 'date';
  const dir = ui.sortDir?.value || 'desc';
  state.sort = `${field}-${dir}`;
}
ui.sortField?.addEventListener('change', ()=>{ updateSortFromControls(); state.page = 0; list(state.cwd); ui.grid.focus(); });
ui.sortDir?.addEventListener('change', ()=>{ updateSortFromControls(); state.page = 0; list(state.cwd); ui.grid.focus(); });
// view/theme controls removed
ui.closeInfoBtn.addEventListener('click', hideInfo);
ui.overlayClose.addEventListener('click', hideOverlay);
ui.toggleSidebar.addEventListener('click', toggleSidebar);
ui.helpBtn.addEventListener('click', ()=> ui.helpOverlay.classList.remove('hidden'));
ui.helpClose.addEventListener('click', ()=> ui.helpOverlay.classList.add('hidden'));
ui.aboutBtn.addEventListener('click', ()=> ui.aboutOverlay.classList.remove('hidden'));
ui.aboutClose.addEventListener('click', ()=> ui.aboutOverlay.classList.add('hidden'));
ui.downloadSelectedBtn.addEventListener('click', ()=>{
  const paths = Array.from(state.selection.keys());
  if (paths.length === 1) downloadSingle(paths[0]);
  else if (paths.length > 1) downloadZip(paths);
});

// Initialize
setThemeFromPref();
openPath('/');
// Start with sidebar hidden -> consistent grid layout
// Sidebar visible by default

// Manual reload preferred for minimal dependencies; no WebSocket client.

// Initialize search scope visibility based on current input content
if (ui.actionsBar){
  ui.actionsBar.classList.toggle('has-query', !!ui.searchInput.value.trim());
}
// Initialize sort controls from state.sort
if (ui.sortField && ui.sortDir){
  const [f, d] = String(state.sort || 'date-desc').split('-');
  ui.sortField.value = f || 'date';
  ui.sortDir.value = d || 'desc';
}

// Auto-hide selection sidebar on small screens
(function initResponsiveSidebar(){
  const mq = window.matchMedia('(max-width: 768px)');
  const apply = () => {
    if (mq.matches){
      ui.selectionSidebar.classList.add('hidden');
      document.documentElement.classList.add('sidebar-hidden');
    }
  };
  mq.addEventListener?.('change', apply);
  apply();
})();

// Infinite scroll: observe sentinel within the scrollable content area
(() => {
  const contentEl = document.querySelector('.content');
  if (!ui.scrollSentinel || !contentEl) return;
  const io = new IntersectionObserver((entries) => {
    if (entries.some(e => e.isIntersecting)){
      if (state.hasMore && !state.loading){
        state.page++;
        list(state.cwd, { append: true });
      }
    }
  }, { root: contentEl, threshold: 0.1 });
  io.observe(ui.scrollSentinel);
})();

// Drag select across the entire page (except interactive controls/overlays)
(() => {
  let start = null;
  let rectEl = null;
  let additive = false;
  let baseSelection = new Set();
  function isInteractive(el){
    const tag = (el?.tagName||'').toUpperCase();
    if (['INPUT','TEXTAREA','SELECT','BUTTON','A','LABEL','OPTION'].includes(tag)) return true;
    if (el?.closest?.('#overlay, #helpOverlay, .sidebar, .info-panel')) return true;
    return false;
  }
  function normalizeRect(a,b){
    const x1 = Math.min(a.x,b.x), y1=Math.min(a.y,b.y), x2=Math.max(a.x,b.x), y2=Math.max(a.y,b.y);
    return { left:x1, top:y1, right:x2, bottom:y2, width:x2-x1, height:y2-y1 };
  }
  function intersects(r1, r2){ return !(r2.left>r1.right || r2.right<r1.left || r2.top>r1.bottom || r2.bottom<r1.top); }

  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (isInteractive(e.target)) return;
  additive = !!e.shiftKey;
  // Snapshot all current selections so we can preserve outside-current-grid ones even without Shift
  baseSelection = new Set(Array.from(state.selection.keys()));
    start = { x: e.clientX, y: e.clientY };
    rectEl = document.createElement('div'); rectEl.className='drag-select';
    rectEl.style.left = `${start.x}px`; rectEl.style.top = `${start.y}px`;
    document.body.append(rectEl);
    document.documentElement.classList.add('dragging');
    e.preventDefault();
  });

  window.addEventListener('mousemove', (e) => {
    if (!start || !rectEl) return;
    const cur = { x: e.clientX, y: e.clientY };
    const r = normalizeRect(start, cur);
    Object.assign(rectEl.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    // Build selection set with cross-folder support
  const cards = ui.grid.querySelectorAll('.card');
    const currentGridPaths = new Set(Array.from(cards, c => c.dataset.path));
    const intersected = new Set();
    cards.forEach(card => {
      const cb = card.getBoundingClientRect();
      if (intersects(r, cb)) intersected.add(card.dataset.path);
    });

    let resultPaths;
    if (additive){
      // Add intersected to existing snapshot
      resultPaths = new Set(baseSelection);
      intersected.forEach(p => resultPaths.add(p));
    } else {
      // Replace only within current grid; keep selections from other folders using the snapshot
      resultPaths = new Set();
      baseSelection.forEach(p => { if (!currentGridPaths.has(p)) resultPaths.add(p); });
      intersected.forEach(p => resultPaths.add(p));
    }

    // Apply to state.selection, preserving existing item objects where possible
    const newSel = new Map();
    resultPaths.forEach(p => {
      if (state.selection.has(p)) newSel.set(p, state.selection.get(p));
      else {
        // Try to source from current grid items
        const card = Array.from(cards).find(c => c.dataset.path === p);
        if (card){
          const idx = Number(card.dataset.index);
          const item = state.items[idx];
          if (item) newSel.set(p, item);
        }
      }
    });
  state.selection = normalizeSelectionMap(newSel);
    syncSelectionSidebar();
  });

  window.addEventListener('mouseup', () => {
    if (rectEl){ rectEl.remove(); rectEl=null; }
    start = null;
    additive = false;
    baseSelection.clear();
  document.documentElement.classList.remove('dragging');
  });
})();

// Ensure clicking the grid surface itself moves focus to the grid for keyboard nav
ui.grid.addEventListener('mousedown', () => { ui.grid.focus(); });
ui.grid.addEventListener('click', () => { ui.grid.focus(); });
