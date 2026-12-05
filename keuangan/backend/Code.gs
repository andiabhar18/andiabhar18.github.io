function doPost(event) {
  function json(value) {
    return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
  }
  try {
    if (!event.postData || event.postData.length > 4096) return json({error:'Permintaan tidak valid.'});
    const body = JSON.parse(event.postData.contents);
    if (body.action === 'login') return json(login(body));
    const cache = CacheService.getScriptCache();
    const role = /^[a-f0-9]{64}$/.test(body.session || '') && cache.get('session.' + body.session);
    if (!role) return json({expired:true});
    if (body.action === 'logout') {
      cache.remove('session.' + body.session);
      return json({ok:true});
    }
    if (body.action === 'manual.save' || body.action === 'manual.delete') {
      const owner = editorOwner(role);
      if (!owner) return json({error:'Akun ini hanya dapat melihat transaksi.'});
      return json(saveManual(body, owner));
    }
    if (body.action !== 'list') return json({error:'Permintaan tidak valid.'});
    return json(Object.assign(transactions(body, editorOwner(role)), {canEdit:!!editorOwner(role)}));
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
    const editorName = props.getProperty('EDITOR_USER');
    const editorPassword = props.getProperty('EDITOR_PASSWORD');
    const editor = !!editorName && !!editorPassword && body.username === editorName && body.password === editorPassword;
    if (!editor && (body.username !== username || body.password !== password)) {
      attempts.count++;
      props.setProperty('LOGIN_WINDOW', JSON.stringify(attempts));
      return {error:'Nama pengguna atau sandi salah.'};
    }
    props.deleteProperty('LOGIN_WINDOW');
    const session = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g,'');
    CacheService.getScriptCache().put('session.' + session, editor ? 'editor:' + editorName : 'viewer', 21600);
    return {session,canEdit:editor};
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
  const incoming = /^(?:(?:Notifikasi )?(?:Transfer Masuk|Dana Masuk|Penerimaan Dana|Dana Diterima)(?: Berhasil)?)$/i.test(subject)
    && /(?:dana (?:telah |berhasil )?diterima|transfer masuk|rekening (?:anda )?(?:telah )?dikreditkan)/i.test(text)
    && !/gagal|dibatalkan|menunggu konfirmasi/i.test(text);
  if (!incoming && !qris && !pulsa && !/^Pemindahan Dana (?:Sesama Rekening BRI|Bank Lain Dalam Negeri)$/i.test(subject)) return null;
  if (!incoming && (!/Sumber Dana/i.test(text) || !/QRIS (?:Bayar|Tampil)|Transaksi Berhasil/i.test(text))) return null;
  const ref = incoming ? text.match(/(?:Nomor Referensi|No\.? Referensi)\s*:?\s*(\d+)\b/i) : text.match(/Nomor Referensi\s+([\d ]+?)(?=\s+(?:Sumber Dana|Tanggal))/i);
  const amount = incoming ? text.match(/(?:Nominal (?:Transfer|Transaksi)|Jumlah (?:Dana|Transfer)|Total (?:Dana Diterima|Transfer))\s*:?\s*Rp\s*([\d.]+)/i) : qris ? text.match(/Total Transaksi\s+(?:Rp\s*)?([\d.]+)/i) : text.match(/\bTotal\s+Rp\s*([\d.]+)/i);
  const payee = incoming ? text.match(/Nama Pengirim\s*:?\s*(.+?)\s+(?:Bank|Rekening|Nomor|Tanggal|Nominal|Jumlah|Total|Berita)/i) : qris ? text.match(/Nama Merchant\s+(.+?)\s+Lokasi Merchant/i) : pulsa ? text.match(/Provider\s+(.+?)\s+Jenis Produk/i) : text.match(/Nama Tujuan\s+(.+?)\s+(?:Alias Penerima|Catatan)/i);
  const date = text.match(/Tanggal(?: Transaksi)?\s+(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\s*(?:,|&#124;|\|)?\s*(\d\d:\d\d:\d\d)\s+WIB/i);
  if (!ref || !amount || (!incoming && !payee) || !date) return null;
  const months = ['jan','feb','mar','apr','mei','jun','jul','agu','sep','okt','nov','des'];
  const aliases = {may:'mei',aug:'agu',oct:'okt',dec:'des'};
  const prefix = date[2].slice(0,3).toLowerCase();
  const month = months.indexOf(aliases[prefix] || prefix) + 1;
  const time = Date.parse(date[3] + '-' + String(month).padStart(2,'0') + '-' + date[1].padStart(2,'0') + 'T' + date[4] + '+07:00');
  const value = Number(amount[1].replace(/\./g,''));
  if (!Number.isFinite(time) || !Number.isSafeInteger(value) || value <= 0) return null;
  return {id:ref[1].trim().replace(/\s/g,''),time,kind:qris?'QRIS':pulsa?'Pulsa':'Transfer',direction:incoming?'in':'out',name:payee ? payee[1] : 'Transfer masuk',amount:value};
}


function editorOwner(role) {
  if (role === 'editor') return 'abhar321'; // Sessions issued by version 4.
  return typeof role === 'string' && role.startsWith('editor:') ? role.slice(7) : '';
}

function transactions(body, owner) {
  const day = 86400000;
  const start = Date.parse(body.start + 'T00:00:00+08:00');
  const end = Date.parse(body.end + 'T00:00:00+08:00') + day;
  if (!Number.isFinite(start + end) || end <= start || end - start > 366 * day)
    return {error:'Pilih rentang 1 sampai 366 hari.'};

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return {error:'Sinkronisasi lain sedang berjalan. Silakan Refresh kembali.'};
  try {
    const props = PropertiesService.getScriptProperties();
    let id = props.getProperty('LEDGER_ID');
    if (!id) {
      const file = Sheets.Spreadsheets.create({
        properties:{title:'Keuangan BRImo – database pribadi',timeZone:'Asia/Makassar'},
        sheets:[{properties:{title:'Transaksi'}}]
      });
      id = file.spreadsheetId;
      props.setProperty('LEDGER_ID', id);
    }
    const range = 'Transaksi!A:I';
    const values = Sheets.Spreadsheets.Values;
    const saved = values.get(id, range, {valueRenderOption:'UNFORMATTED_VALUE'}).values || [];
    if (!saved.length) values.update({values:[['Pesan','Diterima','Referensi','Waktu','Jenis','Arah','Nama','Rupiah','Pemilik']]}, id, 'Transaksi!A1:I1', {valueInputOption:'RAW'});
    const entries = saved.slice(1);
    const seen = new Set(entries.map(row => row[0]));
    const state = JSON.parse(props.getProperty('LEDGER_SYNC') || '{}');
    const now = Math.ceil(Date.now()/1000);
    const from = Math.min(Math.floor(start/1000)-86400, now-86400);
    if (!state.job) {
      const older = state.low != null && from < state.low;
      state.job = {
        from:older || !state.high ? from : state.high-86400,
        to:older ? state.low+1 : now+1,
        older:older, token:''
      };
    }
    const job = state.job;
    const opts = {q:'from:bankbri@bri.co.id after:'+(job.from-1)+' before:'+job.to, maxResults:50};
    if (job.token) opts.pageToken = job.token;
    let page;
    try { page = Gmail.Users.Messages.list('me', opts); }
    catch (err) {
      if (!job.token || !/page.?token|invalid argument/i.test(String(err))) throw err;
      job.token = '';
      props.setProperty('LEDGER_SYNC', JSON.stringify(state));
      return {rows:[],skipped:0,next:'sync',syncing:true};
    }
    const fresh = [];
    for (const hit of page.messages || []) {
      if (seen.has(hit.id)) continue;
      const msg = Gmail.Users.Messages.get('me', hit.id, {format:'full'});
      const header = key => (msg.payload.headers.find(h => h.name.toLowerCase() === key) || {}).value || '';
      if (!/^(?:[^<>]*<)?bankbri@bri\.co\.id>?$/i.test(header('from').trim())) continue;
      const row = parseReceipt(plainText(msg.payload), header('subject'));
      fresh.push(row ? [hit.id,+msg.internalDate,row.id,row.time,row.kind,row.direction,row.name,row.amount] : [hit.id,+msg.internalDate]);
    }
    if (fresh.length) values.append({values:fresh}, id, range, {valueInputOption:'RAW',insertDataOption:'INSERT_ROWS'});
    job.token = page.nextPageToken || '';
    const older = job.older;
    if (!job.token) {
      state.low = Math.min(state.low == null ? job.from : state.low, job.from);
      if (!older) state.high = job.to;
      delete state.job;
    }
    props.setProperty('LEDGER_SYNC', JSON.stringify(state));
    if (state.job || older || from < state.low) return {rows:[],skipped:0,next:'sync',syncing:true};
    const unique = new Map();
    let skipped = 0;
    for (const entry of entries.concat(fresh)) {
      const [,received,ref,time,kind,direction,name,amount] = entry;
      if (kind === 'Dihapus') continue;
      if (!ref) { if (received >= start && received < end) skipped++; continue; }
      if (time >= start && time < end) unique.set(String(ref),{id:String(ref),time,kind,direction,name,amount,editable:kind === 'Manual' && owner === (entry[8] || 'abhar321'),version:kind === 'Manual' ? received : undefined});
    }
    return {rows:[...unique.values()],skipped,next:''};
  } finally {
    lock.releaseLock();
  }
}

function saveManual(body, owner) {
  const ref = body.id;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const time = Date.parse(body.when + ':00+08:00');
  if (!/^manual:[a-f0-9-]{36}$/.test(ref) || !Number.isSafeInteger(body.version) || body.version < 0) return {error:'Referensi atau versi tidak valid.'};
  const deleting = body.action === 'manual.delete';
  if (!deleting && (!['in','out'].includes(body.direction) || !name || name.length > 120 ||
      !Number.isSafeInteger(body.amount) || body.amount <= 0 ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(body.when) || !Number.isFinite(time) ||
      new Date(time+28800000).toISOString().slice(0,16) !== body.when)) return {error:'Periksa tanggal, keterangan, dan nominal.'};
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return {error:'Database sedang digunakan. Coba simpan kembali.'};
  try {
    const id = PropertiesService.getScriptProperties().getProperty('LEDGER_ID');
    if (!id) return {error:'Jalankan Refresh untuk menyiapkan database.'};
    const api = Sheets.Spreadsheets.Values;
    const all = api.get(id,'Transaksi!A:I',{valueRenderOption:'UNFORMATTED_VALUE'}).values || [];
    const index = all.findIndex(row => row[2] === ref);
    const old = all[index];
    if (old && (old[8] || 'abhar321') !== owner) return {error:'Catatan ini milik akun lain.'};
    if (old && old[4] === 'Dihapus') return deleting ? {ok:true} : {error:'Catatan sudah dihapus.'};
    if (deleting && !old) return {error:'Catatan tidak ditemukan.'};
    if (old && (old[0] !== ref || old[4] !== 'Manual')) return {error:'Hanya catatan manual yang dapat diedit.'};
    if (!deleting && old && old[3] === time && old[5] === body.direction && old[6] === name && old[7] === body.amount) return {ok:true};
    if ((old ? old[1] : 0) !== body.version) return {error:'Catatan telah berubah. Refresh lalu buka kembali catatan.'};
    const version = Math.max(Date.now(), body.version+1);
    const row = deleting ? [ref,version,ref,'','Dihapus','','','',owner] : [ref,version,ref,time,'Manual',body.direction,name,body.amount,owner];
    const data = {values:[row]};
    const opts = {valueInputOption:'RAW'};
    if (old) api.update(data,id,'Transaksi!A'+(index+1)+':I'+(index+1),opts);
    else api.append(data,id,'Transaksi!A:I',opts);
    return {ok:true};
  } finally { lock.releaseLock(); }
}
