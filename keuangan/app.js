import {endpoint} from './config.js';
import {groupRows} from './stats.js?v=periods1';
import {importFile, hasDevice, archiveSession, forgetSession, openArchive, readArchive} from './archive.js';
const online = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(endpoint);
const el = id => document.getElementById(id);
const sessionKey = 'keuangan.session.v1';
const rupiah = n => 'Rp' + n.toLocaleString('id-ID');
const day = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Makassar'});
const stamp = new Intl.DateTimeFormat('id-ID',{timeZone:'Asia/Makassar',dateStyle:'medium',timeStyle:'short'});
let session = sessionStorage.getItem(sessionKey);
let records = [];
let revision = 0;
const status = message => { el('status').textContent = message; };
function show(inside) {
  el('gate').hidden = inside;
  el('dashboard').hidden = !inside;
  el('logout').hidden = !inside;
}
function clearRows() {
  records = [];
  el('groups').replaceChildren();
  el('rows').replaceChildren();
  el('count').textContent = '';
  el('total').textContent = el('income').textContent = '—';
  el('bucket').replaceChildren();
}
function lock() {
  revision++;
  session = null;
  forgetSession();
  sessionStorage.removeItem(sessionKey);
  clearRows();
  show(false);
}
async function request(data) {
  const res = await fetch(endpoint,{method:'POST',body:JSON.stringify(data),credentials:'omit',cache:'no-store'});
  if (!res.ok) throw Error('Tidak dapat menghubungi layanan Gmail.');
  const result = await res.json();
  if (result.expired && data.session === session) { lock(); throw Error('Sesi berakhir. Silakan masuk kembali.'); }
  if (result.error) throw Error(result.error);
  return result;
}
let preferredPeriod = '';
function render() {
  const filter = el('filter').value;
  const rows = records.filter(r => {
    if (filter === 'in') return r.direction === 'in';
    if (filter === 'out') return r.direction !== 'in';
    if (filter === 'pulsa') return r.kind === 'Pulsa';
    if (filter === 'all') return true;
    if (filter === 'transfer') return r.kind === 'Transfer' && r.direction !== 'in';
    if (filter.startsWith('over')) return r.kind === 'QRIS' && r.amount > Number(filter.slice(4));
    return r.kind === 'QRIS' && (filter === 'qris' || r.amount < Number(filter));
  });
  const groups = groupRows(rows,el('unit').value);
  const bucket = el('bucket');
  bucket.replaceChildren(...groups.map(g => new Option(g.label, String(g.key))));
  const chosen = groups.find(g => String(g.key) === preferredPeriod) || groups[0];
  if (chosen) bucket.value = String(chosen.key);
  bucket.disabled = !chosen;
  const max = Math.max(1,...groups.map(group => group.total));
  el('groups').replaceChildren(...groups.map(group => {
    const item = document.createElement('li');
    const period = document.createElement('div');
    period.textContent = group.label;
    const count = document.createElement('small');
    count.textContent = group.count + ' transaksi';
    const bar = document.createElement('progress');
    bar.max = max;
    bar.value = group.total;
    bar.setAttribute('aria-hidden','true');
    period.append(count,bar);
    const amount = document.createElement('b');
    amount.className = 'amounts';
    const incoming = document.createElement('small');
    incoming.className = 'incoming';
    incoming.textContent = '+' + rupiah(group.income);
    amount.append('−' + rupiah(group.total), incoming);
    item.append(period,amount);
    return item;
  }));
  el('total').textContent = rupiah(chosen?.total || 0);
  el('income').textContent = rupiah(chosen?.income || 0);
  el('count').textContent = chosen ? chosen.label + ' · ' + chosen.count + ' transaksi' : '0 transaksi';
  el('rows').replaceChildren(...(chosen?.rows || []).map(row => {
    const item = document.createElement('li');
    const description = document.createElement('div');
    description.textContent = row.name;
    const when = document.createElement('small');
    when.textContent = stamp.format(row.time)+' WITA · '+row.kind;
    const value = document.createElement('b');
    const incoming = row.direction === 'in';
    value.classList.toggle('incoming', incoming);
    value.textContent = (incoming ? '+' : '−') + rupiah(Math.abs(row.amount));
    description.append(when); item.append(description,value);
    return item;
  }));
}
async function sync() {
  const current = ++revision;
  const start = el('start').value, end = el('end').value;
  clearRows();
  el('filter').disabled = true;
  status('Membaca struk BRImo…');
  try {
    if (!start || !end || start > end) throw Error('Periksa urutan tanggal.');
    if (!online) {
      if (!archiveSession()) {lock(); throw Error('Sesi berakhir. Silakan masuk kembali.');}
      const archive = await readArchive();
      if (current !== revision) return;
      records = archive.rows.filter(row => {const date = day.format(row.time); return date >= start && date <= end;}).sort((a,b) => b.time-a.time);
      render();
      status('Arsip 1 November–4 Desember 2026. Sinkronisasi Gmail langsung menunggu aktivasi.');
      return;
    }
    const found = new Map();
    let page = '', skipped = 0;
    do {
      const result = await request({action:'list',session,start,end,page});
      if (current !== revision) return;
      for (const row of result.rows) found.set(row.id,row);
      if (result.syncing) status('Memperbarui database transaksi…');
      skipped += result.skipped;
      page = result.next;
    } while (page);
    records = [...found.values()].sort((a,b) => b.time-a.time);
    render();
    status('Diperbarui '+stamp.format(new Date())+' WITA.'+(skipped?' '+skipped+' email BRI di luar format yang dikenali.':''));
  } catch (e) {
    if (current === revision || !session) status(e.message);
  } finally {
    if (current === revision) el('filter').disabled = false;
  }
}
el('login').onsubmit = async event => {
  event.preventDefault();
  el('enter').disabled = true;
  status('Memeriksa login…');
  try {
    if (!online) {
      await openArchive(el('username').value,el('password').value);
      show(true);
      await sync();
      return;
    }
    const result = await request({action:'login',username:el('username').value,password:el('password').value});
    if (!result.session) throw Error('Login gagal.');
    session = result.session;
    sessionStorage.setItem(sessionKey,session);
    show(true);
    await sync();
  } catch (e) { status(e.message); }
  finally { el('password').value = ''; el('enter').disabled = false; }
};
el('logout').onclick = async () => {
  const old = session;
  lock();
  status('Kamu sudah keluar dari perangkat ini.');
  if (!online) return;
  try { await request({action:'logout',session:old}); } catch { status('Sesi lokal ditutup. Sesi server akan kedaluwarsa otomatis.'); }
};
el('period').onsubmit = e => { e.preventDefault(); sync(); };
el('filter').onchange = render;
el('unit').onchange = () => { preferredPeriod = ''; render(); };
el('bucket').onchange = () => { preferredPeriod = el('bucket').value; render(); };
el('end').value = day.format(new Date());
el('start').value = el('end').value <= '2026-12-31' || !online ? '2026-11-01' : el('end').value.slice(0,8)+'01';
if (!online) el('end').value = '2026-12-04';
el('uploadRow').hidden = online || hasDevice();
el('archiveFile').onchange = async event => {
  try {
    await importFile(event.target.files[0]);
    location.reload();
  } catch { status('Arsip tidak dapat dibaca. Pilih file JSON dari percakapan.'); }
};
if (online || hasDevice()) {
  el('enter').disabled = false;
  status('');
  if (online ? session : archiveSession()) { show(true); sync(); }
} else {
  lock();
  el('username').disabled = el('password').disabled = true;
  status('Impor arsip pribadi sekali di perangkat ini, lalu masuk.');
}

const sectionLinks = [...document.querySelectorAll('.section-dock a')];
function highlightSection() {
  if (!sectionLinks.length || el('dashboard').hidden) return;
  let active = sectionLinks[0];
  for (const link of sectionLinks) {
    if (document.querySelector(link.hash).getBoundingClientRect().top <= window.innerHeight * .3) active = link;
  }
  for (const link of sectionLinks) {
    if (link === active) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('scroll', highlightSection, {passive:true});
window.addEventListener('resize', highlightSection);
highlightSection();
