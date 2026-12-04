const deviceKey = 'keuangan.privateArchive.v1';
const tabKey = 'keuangan.archive.session.v1';
const bytes = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
export const hasDevice = () => !!localStorage.getItem(deviceKey);
export async function importFile(file) {
  if (!file || file.size > 5000000) throw Error('Pilih file arsip keuangan yang valid.');
  const data = JSON.parse(await file.text());
  if (bytes(data.salt).length !== 16 || bytes(data.iv).length !== 12 || bytes(data.data).length < 17) throw Error('File arsip tidak valid.');
  localStorage.setItem(deviceKey,JSON.stringify(data));
  forgetSession();
}
export function forgetSession() { sessionStorage.removeItem(tabKey); }
export function archiveSession() {
  const session = JSON.parse(sessionStorage.getItem(tabKey) || 'null');
  if (session && session.until > Date.now()) return session.key;
  forgetSession();
  return null;
}
async function latest() {
  return JSON.parse(localStorage.getItem(deviceKey));
}
async function decrypt(archive,keyBytes) {
  const key = await crypto.subtle.importKey('raw',keyBytes,'AES-GCM',false,['decrypt']);
  const clear = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(archive.iv)},key,bytes(archive.data));
  return JSON.parse(new TextDecoder().decode(clear));
}
export async function openArchive(username,password) {
  const archive = await latest();
  const phrase = JSON.stringify(['',username,password]);
  const material = await crypto.subtle.importKey('raw',new TextEncoder().encode(phrase),'PBKDF2',false,['deriveBits']);
  const key = new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt:bytes(archive.salt)},material,256));
  try { await decrypt(archive,key); } catch { throw Error('Nama pengguna, kata sandi, atau tautan perangkat salah.'); }
  sessionStorage.setItem(tabKey,JSON.stringify({key:btoa(String.fromCharCode(...key)),until:Date.now()+21600000}));
}
export async function readArchive() {
  const key = archiveSession();
  if (!key) throw Error('Sesi berakhir. Silakan masuk kembali.');
  return decrypt(await latest(),bytes(key));
}
