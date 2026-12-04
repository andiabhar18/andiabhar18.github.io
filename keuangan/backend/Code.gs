function doPost(event) {
  function json(value) {
    return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
  }
  try {
    if (!event.postData || event.postData.length > 4096) return json({error:'Permintaan tidak valid.'});
    const body = JSON.parse(event.postData.contents);
    if (body.action === 'login') return json(login(body));
    const cache = CacheService.getScriptCache();
    if (!/^[a-f0-9]{64}$/.test(body.session || '') || !cache.get('session.' + body.session)) return json({expired:true});
    if (body.action === 'logout') {
      cache.remove('session.' + body.session);
      return json({ok:true});
    }
    if (body.action !== 'list') return json({error:'Permintaan tidak valid.'});
    return json(transactions(body));
  } catch (_) {
    return json({error:'Sinkronisasi gagal. Periksa izin Gmail atau coba lagi nanti.'});
  }
}

function login(body) {
  const props = PropertiesService.getScriptProperties();
  const username = props.getProperty('APP_USER');
  const password = props.getProperty('APP_PASSWORD');
  if (!username || !password) return {error:'Login belum diaktifkan.'};
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return {error:'Coba lagi sebentar.'};
  try {
    const now = Date.now();
    let attempts = JSON.parse(props.getProperty('LOGIN_WINDOW') || '{"end":0,"count":0}');
    if (now >= attempts.end) attempts = {end:now + 600000,count:0};
    if (attempts.count >= 5) return {error:'Terlalu banyak percobaan. Coba lagi dalam 10 menit.'};
    if (body.username !== username || body.password !== password) {
      attempts.count++;
      props.setProperty('LOGIN_WINDOW', JSON.stringify(attempts));
      return {error:'Nama pengguna atau sandi salah.'};
    }
    props.deleteProperty('LOGIN_WINDOW');
    const session = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g,'');
    CacheService.getScriptCache().put('session.' + session, '1', 21600);
    return {session};
  } finally {
    lock.releaseLock();
  }
}

function plainText(part) {
  const children = part.parts || [];
  if (children.length) return children.map(plainText).filter(Boolean).join(' ');
  if (!/^text\/(html|plain)$/.test(part.mimeType) || !part.body || !part.body.data) return '';
  const data = part.body.data;
  const bytes = typeof data === 'string' ? Utilities.base64DecodeWebSafe(data) : data;
  const raw = Utilities.newBlob(bytes).getDataAsString('UTF-8');
  return raw.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]*>/g,' ')
    .replace(/&#44;/g,',').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim();
}

function parseReceipt(text, subject) {
  const qris = /^(?:Pembelian QRIS|Pembayaran QR) Berhasil$/i.test(subject);
  const pulsa = /^Pembelian Pulsa Berhasil$/i.test(subject);
  if (!qris && !pulsa && !/^Pemindahan Dana (?:Sesama Rekening BRI|Bank Lain Dalam Negeri)$/i.test(subject)) return null;
  if (!/Sumber Dana/i.test(text) || !/QRIS (?:Bayar|Tampil)|Transaksi Berhasil/i.test(text)) return null;
  const ref = text.match(/Nomor Referensi\s+([\d ]+?)(?=\s+(?:Sumber Dana|Tanggal))/i);
  const amount = qris ? text.match(/Total Transaksi\s+(?:Rp\s*)?([\d.]+)/i) : text.match(/\bTotal\s+Rp\s*([\d.]+)/i);
  const payee = qris ? text.match(/Nama Merchant\s+(.+?)\s+Lokasi Merchant/i) : pulsa ? text.match(/Provider\s+(.+?)\s+Jenis Produk/i) : text.match(/Nama Tujuan\s+(.+?)\s+(?:Alias Penerima|Catatan)/i);
  const date = text.match(/Tanggal(?: Transaksi)?\s+(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\s*(?:,|&#124;|\|)?\s*(\d\d:\d\d:\d\d)\s+WIB/i);
  if (!ref || !amount || !payee || !date) return null;
  const months = ['jan','feb','mar','apr','mei','jun','jul','agu','sep','okt','nov','des'];
  const aliases = {may:'mei',aug:'agu',oct:'okt',dec:'des'};
  const prefix = date[2].slice(0,3).toLowerCase();
  const month = months.indexOf(aliases[prefix] || prefix) + 1;
  const time = Date.parse(date[3] + '-' + String(month).padStart(2,'0') + '-' + date[1].padStart(2,'0') + 'T' + date[4] + '+07:00');
  const value = Number(amount[1].replace(/\./g,''));
  if (!Number.isFinite(time) || !Number.isSafeInteger(value) || value <= 0) return null;
  return {id:ref[1].trim().replace(/\s/g,''),time,kind:qris?'QRIS':pulsa?'Pulsa':'Transfer',name:payee[1],amount:value};
}

function transactions(body) {
  const start = Date.parse(body.start + 'T00:00:00+08:00');
  const end = Date.parse(body.end + 'T00:00:00+08:00') + 86400000;
  if (!Number.isFinite(start + end) || end <= start || end-start > 93*86400000) return {error:'Pilih rentang 1 sampai 93 hari.'};
  const opts = {q:'from:bankbri@bri.co.id after:' + (start/1000-86400) + ' before:' + (end/1000+86400),maxResults:25};
  if (body.page) opts.pageToken = body.page;
  const page = Gmail.Users.Messages.list('me', opts);
  const rows = [];
  let skipped = 0;
  for (const hit of page.messages || []) {
    const msg = Gmail.Users.Messages.get('me', hit.id, {format:'full'});
    const header = name => (msg.payload.headers.find(h => h.name.toLowerCase() === name) || {}).value || '';
    if (!/^(?:[^<>]*<)?bankbri@bri\.co\.id>?$/i.test(header('from').trim())) continue;
    const row = parseReceipt(plainText(msg.payload), header('subject'));
    if (row && row.time >= start && row.time < end) rows.push(row);
    if (!row && +msg.internalDate >= start && +msg.internalDate < end) skipped++;
  }
  return {rows,skipped,next:page.nextPageToken || ''};
}
