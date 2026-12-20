'use strict';

const FEED_BASE = 'https://perpusxu.blogspot.com/feeds/posts/default';
const BLOG_URL = 'https://perpusxu.blogspot.com/';
const NON_GENRE = new Set(['Seri','Chapter','Novel','Komik','Populer','Ongoing','Tamat','Hiatus','Update']);
const $ = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const normUrl = u => { try { const x=new URL(u); x.hash=''; x.search=''; return x.href.replace(/\/$/,''); } catch { return String(u||'').split(/[?#]/)[0].replace(/\/$/,''); } };
const enc = u => encodeURIComponent(u);
const dec = u => decodeURIComponent(u || '');
const fmtDate = iso => { try { return new Intl.DateTimeFormat('id-ID',{day:'numeric',month:'short',year:'numeric'}).format(new Date(iso)); } catch { return ''; } };
const chapterNum = item => {
  const n = Number(item?.meta?.chapter);
  if (Number.isFinite(n) && n > 0) return n;
  const m = String(item?.title || '').match(/chapter\s*(\d+)/i);
  return m ? Number(m[1]) : 0;
};

const store = {
  get(key, fallback) { try { const v=localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { toast('Penyimpanan perangkat penuh. Hapus sebagian chapter offline.'); return false; } }
};
const KEYS = {
  settings:'perpusxu-pwa-settings-v1', bookmarks:'perpusxu-pwa-bookmarks-v1',
  history:'perpusxu-pwa-history-v1', downloads:'perpusxu-pwa-downloads-v1',
  genreView:'perpusxu-pwa-genre-view-v1'
};
let settings = Object.assign({theme:'sepia',accent:'teal',font:19}, store.get(KEYS.settings, {}));
let bookmarks = store.get(KEYS.bookmarks, []);
let history = store.get(KEYS.history, []);
let downloads = store.get(KEYS.downloads, {});
let genreViewPref = store.get(KEYS.genreView, 'auto');
let deferredInstall = null;
let data = {all:[],series:[],chapters:[],genres:[],byUrl:new Map(),loaded:false,error:null};
let currentReader = null;
let scrollHandler = null;

function applySettings() {
  document.documentElement.dataset.theme = settings.theme;
  document.documentElement.dataset.accent = settings.accent;
  document.documentElement.style.setProperty('--reader-size', settings.font + 'px');
  const colors = {teal:'#0f766e',blue:'#2563eb',purple:'#7c3aed',orange:'#ea580c',pink:'#db2777'};
  $('meta[name="theme-color"]').setAttribute('content', colors[settings.accent] || colors.teal);
  store.set(KEYS.settings, settings);
}
function toast(message) {
  const el = $('#toast'); el.textContent = message; el.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.hidden = true, 2800);
}
function jsonp(url) {
  return new Promise((resolve, reject) => {
    const cb = '__perpusxu_cb_' + Date.now() + '_' + Math.random().toString(36).slice(2);
    const script = document.createElement('script');
    const timer = setTimeout(() => cleanup(new Error('Feed Blogger terlalu lama merespons.')), 20000);
    function cleanup(err, value) {
      clearTimeout(timer); delete window[cb]; script.remove();
      err ? reject(err) : resolve(value);
    }
    window[cb] = value => cleanup(null, value);
    script.onerror = () => cleanup(new Error('Tidak dapat menghubungi feed Blogger.'));
    script.src = url + (url.includes('?') ? '&' : '?') + 'alt=json-in-script&callback=' + encodeURIComponent(cb);
    document.head.appendChild(script);
  });
}
function parseMeta(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  const el = doc.querySelector('.series-meta');
  const meta = {};
  if (el) for (const a of el.attributes) if (a.name.startsWith('data-')) meta[a.name.slice(5)] = a.value;
  const img = doc.querySelector('img');
  const chapterLinks = $$('.chapter-list a, ol a', doc)
    .map(a => ({href:a.getAttribute('href') || '', text:a.textContent.trim()}))
    .filter(x => /^https?:/i.test(x.href) && /chapter/i.test(x.text + ' ' + x.href));
  const text = doc.body.textContent.replace(/\s+/g,' ').trim();
  return {meta, firstImage:img?.getAttribute('src') || '', chapterLinks, text};
}
function normalizeEntry(entry) {
  const labels = (entry.category || []).map(c => c.term).filter(Boolean);
  const link = (entry.link || []).find(l => l.rel === 'alternate')?.href || '';
  const content = entry.content?.$t || entry.summary?.$t || '';
  const parsed = parseMeta(content);
  let cover = parsed.firstImage || entry.media$thumbnail?.url || '';
  cover = cover.replace(/\/s72-c\//,'/s600/').replace(/=s72-c$/,'=s600');
  const type = parsed.meta.type || (labels.includes('Komik') ? 'Komik' : 'Novel');
  const genres = labels.filter(x => !NON_GENRE.has(x));
  return {
    id:entry.id?.$t || link, title:entry.title?.$t || 'Tanpa judul', url:link, key:normUrl(link),
    labels, genres, type, content, meta:parsed.meta, chapterLinks:parsed.chapterLinks,
    cover, synopsis:parsed.meta.synopsis || parsed.text.slice(0,220),
    author:parsed.meta.author || entry.author?.[0]?.name?.$t || 'Penulis belum diisi',
    status:parsed.meta.status || labels.find(x => ['Ongoing','Tamat','Hiatus'].includes(x)) || '',
    latest:parsed.meta.latest || '', published:entry.published?.$t || '', updated:entry.updated?.$t || '',
    isSeries:labels.includes('Seri') || parsed.meta.kind === 'series',
    isChapter:labels.includes('Chapter') || parsed.meta.kind === 'chapter'
  };
}
async function loadData() {
  const all = []; let start = 1; let total = Infinity;
  while (all.length < total && start < 10000) {
    const page = await jsonp(`${FEED_BASE}?max-results=150&start-index=${start}`);
    const feed = page.feed || {};
    total = Number(feed.openSearch$totalResults?.$t || 0);
    const entries = feed.entry || [];
    if (!entries.length) break;
    all.push(...entries.map(normalizeEntry));
    start += entries.length;
    if (entries.length < 150) break;
  }
  const series = all.filter(x => x.isSeries).sort((a,b) => a.title.localeCompare(b.title,'id'));
  const chapters = all.filter(x => x.isChapter);
  const genreMap = new Map();
  for (const s of series) for (const g of s.genres) genreMap.set(g, (genreMap.get(g)||0)+1);
  data = {all,series,chapters,genres:[...genreMap].map(([name,count])=>({name,count})),byUrl:new Map(all.map(x=>[x.key,x])),loaded:true,error:null};
}
function chaptersForSeries(series) {
  const found = [];
  for (const link of series.chapterLinks) {
    const item = data.byUrl.get(normUrl(link.href));
    if (item && !found.includes(item)) found.push(item);
  }
  if (!found.length) {
    found.push(...data.chapters.filter(c => (c.meta.series || '').toLowerCase() === series.title.toLowerCase()));
  }
  return found.sort((a,b) => chapterNum(a)-chapterNum(b) || a.title.localeCompare(b.title,'id'));
}
function seriesForChapter(chapter) {
  return data.series.find(s => s.title.toLowerCase() === String(chapter.meta.series || '').toLowerCase()) ||
    data.series.find(s => chaptersForSeries(s).some(c => c.key === chapter.key)) || null;
}
function isBookmarked(url) { return bookmarks.includes(normUrl(url)); }
function toggleBookmark(url) {
  const key = normUrl(url);
  bookmarks = bookmarks.includes(key) ? bookmarks.filter(x=>x!==key) : [key,...bookmarks];
  store.set(KEYS.bookmarks, bookmarks);
  toast(bookmarks.includes(key) ? 'Disimpan ke Bookmark.' : 'Dihapus dari Bookmark.');
  render();
}
function coverHtml(item) {
  return item.cover
    ? `<img src="${esc(item.cover)}" alt="Sampul ${esc(item.title)}" loading="lazy" referrerpolicy="no-referrer">`
    : `<div class="cover-fallback">${esc(item.title)}</div>`;
}
function seriesCard(s) {
  return `<article class="card">
    <a class="cover" href="#/seri/${enc(s.url)}">${coverHtml(s)}<span class="badge">${esc(s.type)}</span></a>
    <div class="card-body">
      <div class="meta">${esc(s.genres.join(' · ') || 'Umum')} ${s.status ? '· '+esc(s.status) : ''}</div>
      <h3><a href="#/seri/${enc(s.url)}">${esc(s.title)}</a></h3>
      <div class="meta">${esc(s.author)}${s.latest ? ' · '+esc(s.latest) : ''}</div>
      <p class="synopsis">${esc(s.synopsis)}</p>
      <div class="card-actions">
        <a class="small-btn" href="#/seri/${enc(s.url)}">Lihat seri</a>
        <button class="small-btn ${isBookmarked(s.url)?'active':''}" data-bookmark="${esc(s.url)}" type="button">${isBookmarked(s.url)?'Tersimpan':'Bookmark'}</button>
      </div>
    </div></article>`;
}
function chapterRow(c, subtitle='') {
  const downloaded = Boolean(downloads[c.key]);
  return `<a class="chapter-row" href="#/baca/${enc(c.url)}">
    <span class="num">${chapterNum(c) || '•'}</span>
    <div><strong>${esc(c.title)}</strong><small>${esc(subtitle || c.meta.series || c.genres.join(' · '))}${downloaded?' · Offline':''}</small></div>
    <span aria-hidden="true">›</span></a>`;
}
function setActiveNav(name) {
  $$('.bottom-nav a').forEach(a => a.classList.toggle('active', a.dataset.nav === name));
}
function bindCards(root=document) {
  $$('[data-bookmark]', root).forEach(btn => btn.onclick = () => toggleBookmark(btn.dataset.bookmark));
}
function emptyState(title, text, action='') {
  return `<div class="empty"><h2>${esc(title)}</h2><p>${esc(text)}</p>${action}</div>`;
}

function homeView() {
  setActiveNav('home');
  const popular = data.series.filter(s=>s.labels.includes('Populer'));
  const shownPopular = (popular.length ? popular : data.series).slice(0,10);
  const latest = [...data.chapters].sort((a,b)=>new Date(b.updated||b.published)-new Date(a.updated||a.published)).slice(0,8);
  const last = history[0];
  $('#main').innerHTML = `
    ${data.error ? `<div class="notice"><strong>Mode offline.</strong> Katalog live tidak dapat dimuat (${esc(data.error)}). Chapter yang sudah diunduh tetap dapat dibaca dari Buku Saya.</div>` : ''}
    <section class="hero">
      <div class="eyebrow">Aplikasi baca perpusxu</div>
      <h1>Temukan seri berikutnya, lanjutkan chapter terakhir.</h1>
      <p>Katalog novel dan komik langsung dari Blogger, dengan bookmark, riwayat, pengaturan baca, dan chapter offline.</p>
      <div class="stats" aria-label="Statistik katalog">
        <div class="stat"><strong>${data.series.length}</strong><span>Seri</span></div>
        <div class="stat"><strong>${data.chapters.length}</strong><span>Chapter</span></div>
        <div class="stat"><strong>${data.genres.length}</strong><span>Genre aktif</span></div>
      </div>
      <div class="hero-actions">
        <button class="btn ghost-light" id="installHero" type="button">⇩ Instal Aplikasi</button>
        <a class="btn ghost-light" href="#/genre">Jelajahi Genre</a>
      </div>
    </section>
    ${last ? `<section class="section"><div class="section-head"><div><h2>Lanjutkan Membaca</h2><p>${esc(last.seriesTitle || '')} · progres ${Math.round(last.progress||0)}%</p></div></div>
      <a class="chapter-row" href="#/baca/${enc(last.url)}"><span class="num">${last.chapter || '•'}</span><div><strong>${esc(last.title)}</strong><small>Terakhir dibaca ${fmtDate(last.readAt)}</small></div><span>›</span></a></section>` : ''}
    <section class="section">
      <div class="section-head"><div><h2>Populer</h2><p>Seri pilihan dari katalog perpusxu.</p></div><a class="text-link" href="#/katalog/Semua">Semua seri</a></div>
      <div class="tabs" role="group" aria-label="Filter katalog">
        ${['Semua','Novel','Komik'].map((x,i)=>`<button type="button" data-home-filter="${x}" aria-pressed="${i===0}">${x}</button>`).join('')}
      </div>
      <div class="grid" id="homeGrid" style="margin-top:14px">${shownPopular.map(seriesCard).join('')}</div>
    </section>
    <section class="section">
      <div class="section-head"><div><h2>Update Chapter</h2><p>Chapter yang paling baru diperbarui.</p></div></div>
      ${latest.map(c=>chapterRow(c)).join('') || emptyState('Belum ada chapter','Chapter akan muncul setelah katalog termuat.')}
    </section>`;
  bindCards(); $('#installHero').onclick = installApp;
  $$('[data-home-filter]').forEach(btn => btn.onclick = () => {
    $$('[data-home-filter]').forEach(x=>x.setAttribute('aria-pressed', String(x===btn)));
    const type = btn.dataset.homeFilter;
    const list = data.series.filter(s=>type==='Semua'||s.type===type).slice(0,10);
    $('#homeGrid').innerHTML = list.map(seriesCard).join('') || emptyState('Tidak ada seri','Belum ada seri pada filter ini.');
    bindCards($('#homeGrid'));
  });
}
function catalogView(filter='Semua') {
  setActiveNav(filter==='Genre'?'genre':'home');
  const isGenre = data.genres.some(g=>g.name===filter);
  let list = data.series.filter(s => filter==='Semua' || s.type===filter || s.genres.includes(filter));
  $('#main').innerHTML = `
    <div class="eyebrow">Katalog</div><h1 class="page-title">${esc(isGenre ? 'Genre '+filter : filter==='Semua'?'Semua Seri':'Daftar '+filter)}</h1>
    <p class="meta">${list.length} seri ditemukan.</p>
    <div class="toolbar"><div class="search-box"><input id="catalogSearch" type="search" placeholder="Saring judul atau penulis…" aria-label="Saring katalog"><button type="button" id="catalogClear">Hapus</button></div>
    <div class="toolbar-row"><div class="segmented" role="group" aria-label="Urutan">
      <button type="button" data-sort="populer" aria-pressed="true">Populer</button><button type="button" data-sort="az" aria-pressed="false">A–Z</button>
    </div><span class="meta" id="catalogCount"></span></div></div>
    <div class="grid" id="catalogGrid"></div>`;
  let sort='populer';
  const draw=()=>{
    const q=$('#catalogSearch').value.trim().toLowerCase();
    let shown=list.filter(s=>!q || (s.title+' '+s.author+' '+s.genres.join(' ')).toLowerCase().includes(q));
    shown.sort((a,b)=>sort==='az' ? a.title.localeCompare(b.title,'id') :
      Number(b.labels.includes('Populer'))-Number(a.labels.includes('Populer')) || a.title.localeCompare(b.title,'id'));
    $('#catalogCount').textContent=`Menampilkan ${shown.length} dari ${list.length} seri`;
    $('#catalogGrid').innerHTML=shown.map(seriesCard).join('') || emptyState('Tidak ditemukan','Coba kata pencarian lain.');
    bindCards($('#catalogGrid'));
  };
  $('#catalogSearch').oninput=draw;
  $('#catalogClear').onclick=()=>{$('#catalogSearch').value='';draw();};
  $$('[data-sort]').forEach(btn=>btn.onclick=()=>{sort=btn.dataset.sort;$$('[data-sort]').forEach(x=>x.setAttribute('aria-pressed',String(x===btn)));draw();});
  draw();
}
function genreView() {
  setActiveNav('genre');
  let view = genreViewPref === 'auto' ? (data.genres.length > 12 ? 'grid' : 'kolom') : genreView;
  let sort = 'populer';
  $('#main').innerHTML = `
    <div class="eyebrow">Jelajahi</div><h1 class="page-title">Genre</h1>
    <p class="meta">${data.genres.length} genre aktif dari ${data.series.length} seri.</p>
    <div class="toolbar">
      <div class="search-box"><input id="genreSearch" type="search" placeholder="Cari genre…" aria-label="Cari genre"><button type="button" id="genreClear">Hapus</button></div>
      <div class="toolbar-row">
        <div class="segmented" role="group" aria-label="Tampilan genre">
          <button type="button" data-genre-view="grid" aria-pressed="${view==='grid'}">▦ Grid</button>
          <button type="button" data-genre-view="kolom" aria-pressed="${view==='kolom'}">☰ Kolom</button>
        </div>
        <div class="segmented" role="group" aria-label="Urutan genre">
          <button type="button" data-genre-sort="populer" aria-pressed="true">Populer</button>
          <button type="button" data-genre-sort="az" aria-pressed="false">A–Z</button>
        </div>
      </div><span class="meta" id="genreCount" aria-live="polite"></span>
    </div><div id="genreResults"></div>`;
  const draw=()=>{
    const q=$('#genreSearch').value.trim().toLowerCase();
    let list=data.genres.filter(g=>g.name.toLowerCase().includes(q));
    list.sort((a,b)=>sort==='az'?a.name.localeCompare(b.name,'id'):b.count-a.count||a.name.localeCompare(b.name,'id'));
    $('#genreCount').textContent=`Menampilkan ${list.length} dari ${data.genres.length} genre`;
    $('#genreResults').innerHTML = !list.length ? emptyState('Genre tidak ditemukan','Hapus pencarian untuk melihat semua genre.', '<button class="btn primary" id="genreEmptyClear" type="button">Hapus pencarian</button>') :
      view==='grid'
        ? `<div class="genre-grid">${list.map(g=>`<a class="genre-card" href="#/katalog/${enc(g.name)}"><strong>${esc(g.name)}</strong><span>${g.count} seri</span></a>`).join('')}</div>`
        : `<div class="genre-list">${list.map(g=>`<a class="genre-row" href="#/katalog/${enc(g.name)}"><strong>${esc(g.name)}</strong><span>${g.count} seri ›</span></a>`).join('')}</div>`;
    const clear=$('#genreEmptyClear'); if(clear) clear.onclick=()=>{$('#genreSearch').value='';draw();};
  };
  $('#genreSearch').oninput=draw;
  $('#genreClear').onclick=()=>{$('#genreSearch').value='';draw();};
  $$('[data-genre-view]').forEach(btn=>btn.onclick=()=>{view=btn.dataset.genreView;genreViewPref=view;store.set(KEYS.genreView,view);$$('[data-genre-view]').forEach(x=>x.setAttribute('aria-pressed',String(x===btn)));draw();});
  $$('[data-genre-sort]').forEach(btn=>btn.onclick=()=>{sort=btn.dataset.genreSort;$$('[data-genre-sort]').forEach(x=>x.setAttribute('aria-pressed',String(x===btn)));draw();});
  draw();
}
function searchView(query='') {
  setActiveNav('home');
  const q=query.trim().toLowerCase();
  const series=data.series.filter(s=>!q||(s.title+' '+s.author+' '+s.genres.join(' ')+' '+s.synopsis).toLowerCase().includes(q));
  const chapters=data.chapters.filter(c=>!q||(c.title+' '+(c.meta.series||'')+' '+c.genres.join(' ')).toLowerCase().includes(q)).slice(0,30);
  $('#main').innerHTML=`<div class="eyebrow">Pencarian</div><h1 class="page-title">Hasil untuk “${esc(query)}”</h1>
    <p class="meta">${series.length} seri dan ${chapters.length} chapter ditemukan.</p>
    <section class="section"><div class="section-head"><h2>Seri</h2></div><div class="grid">${series.map(seriesCard).join('')||emptyState('Seri tidak ditemukan','Coba judul, penulis, atau genre lain.')}</div></section>
    <section class="section"><div class="section-head"><h2>Chapter</h2></div>${chapters.map(c=>chapterRow(c)).join('')||emptyState('Chapter tidak ditemukan','Coba kata pencarian lain.')}</section>`;
  bindCards();
}
function detailView(url) {
  setActiveNav('home');
  const s=data.byUrl.get(normUrl(url));
  if(!s){$('#main').innerHTML=emptyState('Seri tidak ditemukan','Katalog mungkin belum termuat atau tautan sudah berubah.','<a class="btn primary" href="#/">Kembali ke Beranda</a>');return;}
  const chapters=chaptersForSeries(s);
  $('#main').innerHTML=`<article class="detail">
    <div class="detail-cover">${coverHtml(s)}</div>
    <div class="detail-copy">
      <div class="eyebrow">${esc(s.type)} · ${esc(s.genres.join(' · ')||'Umum')}</div>
      <h1>${esc(s.title)}</h1>
      <div class="meta">oleh ${esc(s.author)}${s.status?' · '+esc(s.status):''} · ${chapters.length} chapter</div>
      <div class="chips">${s.labels.map(x=>`<span class="chip">${esc(x)}</span>`).join('')}</div>
      <p>${esc(s.synopsis)}</p>
      <div class="detail-actions">
        ${chapters[0]?`<a class="btn primary" href="#/baca/${enc(chapters[0].url)}">Mulai Baca</a>`:''}
        ${chapters.length?`<a class="btn" href="#/baca/${enc(chapters[chapters.length-1].url)}">Chapter Terbaru</a>`:''}
        <button class="btn ${isBookmarked(s.url)?'primary':''}" data-bookmark="${esc(s.url)}" type="button">${isBookmarked(s.url)?'Tersimpan':'Bookmark'}</button>
        <a class="btn" href="${esc(s.url)}" target="_blank" rel="noopener">Buka di Blogger</a>
      </div>
      <section class="section"><div class="section-head"><div><h2>Daftar Chapter</h2><p>${chapters.length} chapter tersedia.</p></div></div>
      ${chapters.map(c=>chapterRow(c, downloads[c.key]?'Tersimpan offline':'Ketuk untuk membaca')).join('')||emptyState('Belum ada chapter','Daftar chapter belum tersedia.')}</section>
    </div></article>`;
  bindCards();
}

function sanitizeHtml(html) {
  const doc=new DOMParser().parseFromString(html||'','text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,form,input,button,textarea,select,link,meta,.series-meta,.chapter-nav,.chapter-list').forEach(el=>el.remove());
  const allowed=new Set(['P','BR','H2','H3','H4','STRONG','B','EM','I','U','BLOCKQUOTE','UL','OL','LI','IMG','A','FIGURE','FIGCAPTION','HR','DIV','SPAN']);
  [...doc.body.querySelectorAll('*')].reverse().forEach(el=>{
    if(!allowed.has(el.tagName)){el.replaceWith(...el.childNodes);return;}
    [...el.attributes].forEach(attr=>{
      const keep=(el.tagName==='IMG'&&['src','alt','title'].includes(attr.name))||(el.tagName==='A'&&['href','title'].includes(attr.name));
      if(!keep) el.removeAttribute(attr.name);
    });
    if(el.tagName==='A'){
      const href=el.getAttribute('href')||'';
      if(!/^https?:/i.test(href)) el.removeAttribute('href');
      else {el.setAttribute('target','_blank');el.setAttribute('rel','noopener noreferrer');}
    }
    if(el.tagName==='IMG'){el.setAttribute('loading','lazy');el.setAttribute('referrerpolicy','no-referrer');}
  });
  const firstImg=doc.body.querySelector('img');
  if(firstImg && firstImg.parentElement===doc.body && !firstImg.previousElementSibling) firstImg.remove();
  return doc.body.innerHTML;
}
function recordHistory(chapter, progress=0) {
  const series=seriesForChapter(chapter);
  const old=history.find(x=>x.key===chapter.key);
  const item={key:chapter.key,url:chapter.url,title:chapter.title,seriesTitle:series?.title||chapter.meta.series||'',chapter:chapterNum(chapter),cover:series?.cover||chapter.cover,progress:Math.max(progress,old?.progress||0),readAt:new Date().toISOString()};
  history=[item,...history.filter(x=>x.key!==chapter.key)].slice(0,100);
  store.set(KEYS.history,history);
}
function downloadChapter(chapter) {
  if(downloads[chapter.key]){delete downloads[chapter.key];store.set(KEYS.downloads,downloads);toast('Unduhan offline dihapus.');render();return;}
  const series=seriesForChapter(chapter);
  downloads[chapter.key]={key:chapter.key,url:chapter.url,title:chapter.title,seriesTitle:series?.title||chapter.meta.series||'',chapter:chapterNum(chapter),cover:series?.cover||chapter.cover,html:sanitizeHtml(chapter.content),savedAt:new Date().toISOString()};
  if(store.set(KEYS.downloads,downloads)) toast('Chapter disimpan untuk dibaca offline.');
  render();
}
function readerView(url) {
  setActiveNav('home');
  const key=normUrl(url);
  let chapter=data.byUrl.get(key);
  const offline=downloads[key];
  if(!chapter && offline){
    chapter={key,url:offline.url,title:offline.title,cover:offline.cover,meta:{series:offline.seriesTitle,chapter:offline.chapter},genres:[],content:offline.html,offlineOnly:true};
  }
  if(!chapter){$('#main').innerHTML=emptyState('Chapter tidak ditemukan','Chapter belum termuat dan belum diunduh untuk offline.','<a class="btn primary" href="#/buku-saya">Buka Buku Saya</a>');return;}
  currentReader=chapter;
  const series=seriesForChapter(chapter);
  const chapters=series?chaptersForSeries(series):[];
  const idx=chapters.findIndex(c=>c.key===chapter.key);
  const prev=idx>0?chapters[idx-1]:null;
  const next=idx>=0&&idx<chapters.length-1?chapters[idx+1]:null;
  const html=offline&&chapter.offlineOnly?offline.html:sanitizeHtml(chapter.content);
  $('#main').innerHTML=`<article class="reader">
    <header class="reader-head">
      <div class="eyebrow">${esc(series?.title||chapter.meta.series||'perpusxu')}${offline?' · Offline':''}</div>
      <h1>${esc(chapter.title)}</h1>
      <div class="meta">${esc(chapter.author||series?.author||'')} ${chapter.published?'· '+fmtDate(chapter.published):''}</div>
      <div class="detail-actions" style="justify-content:center">
        <button class="btn ${offline?'primary':''}" id="downloadBtn" type="button">${offline?'✓ Tersimpan Offline':'⇩ Unduh Offline'}</button>
        ${series?`<a class="btn" href="#/seri/${enc(series.url)}">Halaman Seri</a>`:''}
      </div>
    </header>
    <div class="reader-content" id="readerContent">${html}</div>
    <nav class="reader-tools" aria-label="Navigasi chapter">
      ${prev?`<a href="#/baca/${enc(prev.url)}">‹<br>Sebelumnya</a>`:'<span class="disabled">‹<br>Sebelumnya</span>'}
      <button id="chapterListBtn" type="button">☰<br>Daftar Chapter</button>
      <button id="readerSettingsBtn" type="button">⚙<br>Pengaturan</button>
      ${next?`<a href="#/baca/${enc(next.url)}">›<br>Berikutnya</a>`:'<span class="disabled">›<br>Berikutnya</span>'}
    </nav></article>`;
  recordHistory(chapter,0);
  $('#downloadBtn').onclick=()=>downloadChapter(chapter);
  $('#readerSettingsBtn').onclick=openSettings;
  $('#chapterListBtn').onclick=()=>openChapterSheet(series,chapters,chapter);
  window.scrollTo({top:0});
  if(scrollHandler) removeEventListener('scroll',scrollHandler);
  let ticking=false;
  scrollHandler=()=>{
    if(ticking)return;ticking=true;
    requestAnimationFrame(()=>{
      const max=document.documentElement.scrollHeight-innerHeight;
      const pct=max>0?Math.min(100,Math.max(0,scrollY/max*100)):100;
      $('#progressBar span').style.width=pct+'%';
      if(Math.round(pct)%10===0) recordHistory(chapter,pct);
      ticking=false;
    });
  };
  addEventListener('scroll',scrollHandler,{passive:true});scrollHandler();
}
function bookmarkView() {
  setActiveNav('bookmark');
  const list=data.series.filter(s=>isBookmarked(s.url));
  $('#main').innerHTML=`<div class="eyebrow">Tersimpan</div><h1 class="page-title">Bookmark</h1><p class="meta">${list.length} seri disimpan di perangkat ini.</p>
    <section class="section"><div class="grid">${list.map(seriesCard).join('')||emptyState('Belum ada bookmark','Ketuk Bookmark pada seri yang ingin disimpan.','<a class="btn primary" href="#/">Lihat Katalog</a>')}</div></section>`;
  bindCards();
}
function libraryView() {
  setActiveNav('library');
  const saved=Object.values(downloads).sort((a,b)=>new Date(b.savedAt)-new Date(a.savedAt));
  const finished=history.filter(x=>(x.progress||0)>=90).length;
  $('#main').innerHTML=`<div class="eyebrow">Perangkat ini</div><h1 class="page-title">Buku Saya</h1>
    <p class="meta">Bookmark, riwayat, dan unduhan tersimpan lokal tanpa login.</p>
    <div class="library-stats">
      <div class="stat"><strong>${bookmarks.length}</strong><span>Bookmark</span></div>
      <div class="stat"><strong>${history.length}</strong><span>Chapter dibaca</span></div>
      <div class="stat"><strong>${saved.length}</strong><span>Offline</span></div>
    </div>
    ${history[0]?`<section class="section"><div class="section-head"><h2>Lanjutkan Membaca</h2></div><a class="chapter-row" href="#/baca/${enc(history[0].url)}"><span class="num">${history[0].chapter||'•'}</span><div><strong>${esc(history[0].title)}</strong><small>${esc(history[0].seriesTitle)} · ${Math.round(history[0].progress||0)}%</small></div><span>›</span></a></section>`:''}
    <section class="section"><div class="section-head"><div><h2>Riwayat Membaca</h2><p>${finished} chapter selesai.</p></div>${history.length?'<button class="small-btn" id="clearHistory" type="button">Hapus riwayat</button>':''}</div>
      ${history.map(h=>`<a class="chapter-row" href="#/baca/${enc(h.url)}"><span class="num">${h.chapter||'•'}</span><div><strong>${esc(h.title)}</strong><small>${esc(h.seriesTitle)} · ${Math.round(h.progress||0)}% · ${fmtDate(h.readAt)}</small></div><span>›</span></a>`).join('')||emptyState('Belum ada riwayat','Chapter yang dibaca akan muncul di sini.')}</section>
    <section class="section"><div class="section-head"><div><h2>Chapter Offline</h2><p>Dapat dibaca tanpa koneksi setelah aplikasi pernah dibuka.</p></div></div>
      ${saved.map(d=>`<a class="chapter-row" href="#/baca/${enc(d.url)}"><span class="num">${d.chapter||'•'}</span><div><strong>${esc(d.title)}</strong><small>${esc(d.seriesTitle)} · disimpan ${fmtDate(d.savedAt)}</small></div><span>›</span></a>`).join('')||emptyState('Belum ada unduhan','Buka chapter lalu ketuk Unduh Offline.')}</section>
    <section class="section"><div class="section-head"><div><h2>Cadangan Data</h2><p>Ekspor atau impor bookmark, riwayat, unduhan, dan pengaturan.</p></div></div>
      <div class="detail-actions"><button class="btn primary" id="exportBtn" type="button">Unduh Cadangan JSON</button><button class="btn" id="importBtn" type="button">Impor Cadangan</button><button class="btn" id="installLibrary" type="button">Instal Aplikasi</button></div></section>`;
  $('#exportBtn').onclick=exportBackup;
  $('#importBtn').onclick=()=>$('#importFile').click();
  $('#installLibrary').onclick=installApp;
  const clear=$('#clearHistory'); if(clear) clear.onclick=()=>{if(confirm('Hapus semua riwayat membaca?')){history=[];store.set(KEYS.history,history);render();}};
}
function openSheet(title, html) {
  $('#sheetTitle').textContent=title;$('#sheetBody').innerHTML=html;
  $('#sheetBackdrop').hidden=false;$('#sheet').hidden=false;$('#sheetClose').focus();
}
function closeSheet(){$('#sheetBackdrop').hidden=true;$('#sheet').hidden=true;}
function openChapterSheet(series,chapters,current) {
  openSheet('Daftar Chapter', `<p class="meta">${esc(series?.title||'')} · ${chapters.length} chapter</p>`+
    (chapters.map(c=>`<a class="chapter-row" href="#/baca/${enc(c.url)}" ${c.key===current.key?'aria-current="page" style="border-color:var(--accent)"':''}><span class="num">${chapterNum(c)||'•'}</span><div><strong>${esc(c.title)}</strong><small>${c.key===current.key?'Sedang dibaca':downloads[c.key]?'Offline':'Ketuk untuk membaca'}</small></div><span>›</span></a>`).join('')||emptyState('Belum ada chapter','Daftar chapter belum tersedia.')));
  $$('#sheetBody a').forEach(a=>a.onclick=closeSheet);
}
function openSettings() {
  const themes=[['light','Terang'],['sepia','Sepia'],['dark','Gelap']];
  const accents=[['teal','#0f766e','Teal'],['blue','#2563eb','Biru'],['purple','#7c3aed','Ungu'],['orange','#ea580c','Oranye'],['pink','#db2777','Pink']];
  openSheet('Pengaturan',`
    <div class="setting-group"><h3>Tema</h3><div class="option-row">${themes.map(([v,l])=>`<button class="option" type="button" data-theme-choice="${v}" aria-pressed="${settings.theme===v}">${l}</button>`).join('')}</div></div>
    <div class="setting-group"><h3>Warna Aksen</h3><div class="option-row">${accents.map(([v,c,l])=>`<button class="swatch" type="button" data-accent-choice="${v}" aria-label="${l}" aria-pressed="${settings.accent===v}" style="background:${c}"></button>`).join('')}</div></div>
    <div class="setting-group"><h3>Ukuran Teks Reader</h3><div class="option-row">${[17,19,21,23].map(n=>`<button class="option" type="button" data-font-choice="${n}" aria-pressed="${settings.font===n}">${n===17?'Kecil':n===19?'Standar':n===21?'Besar':'Sangat Besar'}</button>`).join('')}</div></div>
    <div class="setting-group"><h3>Aplikasi</h3><p class="meta">Instal agar perpusxu muncul sebagai ikon dan terbuka seperti aplikasi.</p><button class="btn primary" id="installSettings" type="button">⇩ Instal Aplikasi</button></div>
    <div class="setting-group"><h3>Sumber Konten</h3><p class="meta">Katalog dibaca dari feed publik perpusxu di Blogger. Bookmark dan riwayat tidak dikirim ke server.</p><a class="btn" href="${BLOG_URL}" target="_blank" rel="noopener">Buka Web perpusxu</a></div>`);
  $$('[data-theme-choice]').forEach(b=>b.onclick=()=>{settings.theme=b.dataset.themeChoice;applySettings();openSettings();});
  $$('[data-accent-choice]').forEach(b=>b.onclick=()=>{settings.accent=b.dataset.accentChoice;applySettings();openSettings();});
  $$('[data-font-choice]').forEach(b=>b.onclick=()=>{settings.font=Number(b.dataset.fontChoice);applySettings();openSettings();});
  $('#installSettings').onclick=installApp;
}
async function installApp() {
  if(deferredInstall){
    deferredInstall.prompt();
    const choice=await deferredInstall.userChoice;
    deferredInstall=null;
    toast(choice.outcome==='accepted'?'Aplikasi sedang dipasang.':'Instalasi dibatalkan.');
    return;
  }
  const ios=/iphone|ipad|ipod/i.test(navigator.userAgent);
  openSheet('Instal Aplikasi', ios
    ? `<p>Di iPhone/iPad, buka aplikasi ini di Safari, ketuk tombol <strong>Bagikan</strong>, lalu pilih <strong>Tambahkan ke Layar Utama</strong>.</p><p class="meta">Instalasi hanya bekerja setelah PWA diterbitkan melalui HTTPS.</p>`
    : `<p>Di Android/Chrome, buka menu <strong>⋮</strong>, lalu pilih <strong>Instal aplikasi</strong> atau <strong>Tambahkan ke layar utama</strong>.</p><p class="meta">Tombol instal otomatis hanya muncul setelah PWA diterbitkan melalui HTTPS dan memenuhi syarat browser.</p>`);
}
function exportBackup() {
  const payload={app:'perpusxu-pwa',version:1,exportedAt:new Date().toISOString(),settings,bookmarks,history,downloads,genreView:genreViewPref};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='cadangan-perpusxu.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);toast('Cadangan JSON dibuat.');
}
async function importBackup(file) {
  try{
    if(file.size>5*1024*1024) throw new Error('File cadangan terlalu besar.');
    const payload=JSON.parse(await file.text());
    if(payload.app!=='perpusxu-pwa') throw new Error('File bukan cadangan perpusxu.');
    settings=Object.assign(settings,payload.settings||{});
    bookmarks=Array.isArray(payload.bookmarks)?payload.bookmarks:bookmarks;
    history=Array.isArray(payload.history)?payload.history:history;
    downloads=payload.downloads&&typeof payload.downloads==='object'?payload.downloads:downloads;
    genreViewPref=payload.genreView||genreViewPref;
    applySettings();store.set(KEYS.bookmarks,bookmarks);store.set(KEYS.history,history);store.set(KEYS.downloads,downloads);store.set(KEYS.genreView,genreViewPref);
    toast('Cadangan berhasil diimpor.');render();
  }catch(err){toast(err.message||'Cadangan tidak dapat diimpor.');}
}
function render() {
  closeSheet();
  if(scrollHandler){removeEventListener('scroll',scrollHandler);scrollHandler=null;}
  $('#progressBar span').style.width='0';
  const hash=location.hash||'#/';
  const [path,queryString]=hash.slice(2).split('?');
  const parts=path.split('/').filter(Boolean);
  if(!parts.length) return homeView();
  if(parts[0]==='genre') return genreView();
  if(parts[0]==='bookmark') return bookmarkView();
  if(parts[0]==='buku-saya') return libraryView();
  if(parts[0]==='katalog') return catalogView(dec(parts[1]||'Semua'));
  if(parts[0]==='seri') return detailView(dec(parts.slice(1).join('/')));
  if(parts[0]==='baca') return readerView(dec(parts.slice(1).join('/')));
  if(parts[0]==='cari') return searchView(new URLSearchParams(queryString||'').get('q')||'');
  return homeView();
}
async function init() {
  applySettings();
  $('#settingsTop').onclick=openSettings;
  $('#installTop').onclick=installApp;
  $('#sheetClose').onclick=closeSheet;
  $('#sheetBackdrop').onclick=closeSheet;
  addEventListener('keydown',e=>{if(e.key==='Escape')closeSheet();});
  $('#topSearch').onsubmit=e=>{e.preventDefault();location.hash='#/cari?q='+enc($('#topSearchInput').value.trim());};
  $('#importFile').onchange=e=>{if(e.target.files[0])importBackup(e.target.files[0]);e.target.value='';};
  addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;});
  addEventListener('appinstalled',()=>toast('Aplikasi perpusxu berhasil dipasang.'));
  addEventListener('hashchange',render);
  if('serviceWorker' in navigator && location.protocol!=='file:'){
    navigator.serviceWorker.register('sw.js').catch(()=>{});
  }
  try{await loadData();}
  catch(err){data.error=err.message;data.loaded=true;}
  render();
}
init();
