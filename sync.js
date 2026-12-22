// 구글 로그인과 기기 간 연동. 화면은 app.js가 맡는다.
import {
  initializeApp, getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, onSnapshot, writeBatch,
} from './vendor/firebase.js';

// 웹 앱에 공개되는 값이다. 데이터는 firestore.rules가 보호한다.
const app = initializeApp({
  apiKey: 'AIzaSyBdvtlUJAkpt8-nDoIOReZPP9moHeWrYzE',
  authDomain: 'todo-21eb0.firebaseapp.com',
  projectId: 'todo-21eb0',
  storageBucket: 'todo-21eb0.firebasestorage.app',
  messagingSenderId: '860244198609',
  appId: '1:860244198609:web:25d4e2c5a3b5c2757c71f0',
});
const auth = getAuth(app);
// 인터넷이 없을 때 바꾼 내용도 기기에 남겨 두었다가 연결되면 보낸다.
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

const BATCH_LIMIT = 500;
let stop = () => {};

function connect(user) {
  const items = collection(db, 'users', user.uid, 'items');

  async function write(changed, removed) {
    const jobs = [
      ...changed.map(({ id, title, due, done, created }) => (b) => b.set(doc(items, id), { title, due, done, created })),
      ...removed.map(({ id }) => (b) => b.delete(doc(items, id))),
    ];
    const commits = [];
    for (let i = 0; i < jobs.length; i += BATCH_LIMIT) {
      const batch = writeBatch(db);
      jobs.slice(i, i + BATCH_LIMIT).forEach((job) => job(batch));
      commits.push(batch.commit());
    }
    await Promise.all(commits);
  }

  todoApp.connect(user.email || '내 계정', write);
  stop = onSnapshot(items, { includeMetadataChanges: true },
    (snapshot) => todoApp.receive(snapshot.docs.map((d) => ({ ...d.data(), id: d.id })), !snapshot.metadata.fromCache),
    (error) => { console.error(error); todoApp.fail(); });
}

onAuthStateChanged(auth, (user) => {
  stop();
  stop = () => {};
  if (user) connect(user);
  else todoApp.disconnect();
});

todoApp.signIn = () => signInWithPopup(auth, new GoogleAuthProvider());
todoApp.signOut = () => signOut(auth);
