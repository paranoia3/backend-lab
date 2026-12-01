/* ================================================================
   Backend Лаборатория — прогресс в облаке (Firebase)
   Подключается из lab.js только на сайте (не с диска и не через serve.py).
   Вход — через Google, прогресс — документ progress/{uid} в Firestore
   с полем data: { "task:py-01:acmp-1": "1", "total:py-01": "17", ... }.
   Правила Firestore пускают человека только к его собственному документу.
   ================================================================ */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, deleteField } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

const Lab = window.Lab;
const KEY = 'bl:';
const synced = k => k.startsWith('task:') || k.startsWith('total:');

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let ref = null;
let pending = {};
let timer = null;

const cloud = {
  user: null,
  ok: true,
  // lab.js зовёт push при каждой отметке; пишем пачкой раз в 400 мс
  push(k, v) {
    if (!ref) return;
    pending[k] = v;
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
  },
};

async function flush() {
  const batch = pending;
  pending = {};
  const data = {};
  for (const [k, v] of Object.entries(batch)) data[k] = v == null ? deleteField() : v;
  try {
    await setDoc(ref, { data }, { merge: true });
    cloud.ok = true;
  } catch (e) {
    // не дошло — вернуть в очередь то, что не успели перезаписать новыми отметками
    for (const [k, v] of Object.entries(batch)) if (!(k in pending)) pending[k] = v;
    cloud.ok = false;
    console.error('Облако:', e);
  }
  Lab.setSyncState(cloud.ok);
}
addEventListener('pagehide', () => { if (Object.keys(pending).length) flush(); });

function localProgress() {
  const o = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.startsWith(KEY) && synced(k.slice(KEY.length))) o[k.slice(KEY.length)] = localStorage.getItem(k);
    }
  } catch (e) { /* хранилище недоступно */ }
  return o;
}

// После входа объединяем браузер и облако: задача, решённая на любом устройстве,
// остаётся решённой. Если из облака пришло новое — перерисовываем страницу один раз.
async function pull() {
  const snap = await getDoc(ref);
  const remote = (snap.exists() && snap.data().data) || {};
  const local = localProgress();
  let changed = false;
  for (const [k, v] of Object.entries(remote)) {
    if (!(k in local)) { localStorage.setItem(KEY + k, v); changed = true; }
  }
  const up = {};
  for (const [k, v] of Object.entries(local)) if (remote[k] !== v) up[k] = v;
  if (Object.keys(up).length) await setDoc(ref, { data: up }, { merge: true });
  if (changed && !sessionStorage.getItem('bl:cloud-reload')) {
    sessionStorage.setItem('bl:cloud-reload', '1');
    location.reload();
  }
}

async function login() {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (e) {
    if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') {
      alert('Не получилось войти через Google: ' + e.code);
    }
  }
}

function render() {
  const slot = document.querySelector('.cloud-slot');
  if (!slot) return;
  slot.replaceChildren(cloud.user
    ? Lab.h('button', { class: 'icon-btn', title: 'Выйти из ' + cloud.user.email, onclick: () => signOut(auth) }, 'Выйти')
    : Lab.h('button', { class: 'icon-btn', onclick: login }, 'Войти через Google'));
}

onAuthStateChanged(auth, async user => {
  cloud.user = user;
  ref = user ? doc(db, 'progress', user.uid) : null;
  if (user) {
    try {
      await pull();
      cloud.ok = true;
    } catch (e) {
      cloud.ok = false;
      console.error('Облако:', e);
    }
  }
  Lab.connectCloud(cloud);
  render();
});
