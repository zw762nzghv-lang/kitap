/* IndexedDB katmanı — kitap metadata'sı ile PDF blob'ları ayrı store'larda tutulur,
   böylece ana sayfa açılırken PDF'ler belleğe yüklenmez. */
"use strict";

const DB_NAME = "kutuphane";
const DB_VERSION = 3;
const STORE_BOOKS = "books"; // {id, title, author, coverBlob, currentPage, totalPages, addedAt, lastReadAt, updatedAt?, profile, kind?, library?: ortak kütüphanedeki kimliği, share?: gönderilmeyi bekliyor, audio?}
const STORE_FILES = "files"; // {id, pdf: Blob}
const STORE_AUDIO = "audio"; // {id: "kitap/bölüm", book, audio: Blob}
const STORE_PROFILES = "profiles"; // {id, name, avatar, photo, lock, place: "device"|"server", createdAt, updatedAt, synced, removed, list?}

let _dbPromise = null;

function openDB() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        db.createObjectStore(STORE_BOOKS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_AUDIO)) {
        db.createObjectStore(STORE_AUDIO, { keyPath: "id" }).createIndex("book", "book");
      }
      if (!db.objectStoreNames.contains(STORE_PROFILES)) {
        db.createObjectStore(STORE_PROFILES, { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      // yeni sürüm başka sekmede açılırsa yükseltmeyi engelleme
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  return _dbPromise;
}

function _tx(storeNames, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        const result = fn(tx);
        tx.oncomplete = () => resolve(result.__value !== undefined ? result.__value : undefined);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
      })
  );
}

function _reqValue(request, holder) {
  request.onsuccess = () => {
    holder.__value = request.result;
  };
  return holder;
}

function _dropAudio(tx, bookId) {
  const store = tx.objectStore(STORE_AUDIO);
  store.index("book").getAllKeys(bookId).onsuccess = (e) => e.target.result.forEach((k) => store.delete(k));
}

const DB = {
  /** Tüm kitap metadata'sını döndürür (PDF blob'ları hariç). */
  getAllBooks() {
    return _tx(STORE_BOOKS, "readonly", (tx) =>
      _reqValue(tx.objectStore(STORE_BOOKS).getAll(), {})
    );
  },

  getBook(id) {
    return _tx(STORE_BOOKS, "readonly", (tx) =>
      _reqValue(tx.objectStore(STORE_BOOKS).get(id), {})
    );
  },

  putBook(book) {
    return _tx(STORE_BOOKS, "readwrite", (tx) => {
      tx.objectStore(STORE_BOOKS).put(book);
      return {};
    });
  },

  getFile(id) {
    return _tx(STORE_FILES, "readonly", (tx) =>
      _reqValue(tx.objectStore(STORE_FILES).get(id), {})
    );
  },

  putFile(id, pdfBlob) {
    return _tx(STORE_FILES, "readwrite", (tx) => {
      tx.objectStore(STORE_FILES).put({ id, pdf: pdfBlob });
      return {};
    });
  },

  /** PDF'i bu cihazda olan kitapların kimlikleri. */
  fileIds() {
    return _tx(STORE_FILES, "readonly", (tx) =>
      _reqValue(tx.objectStore(STORE_FILES).getAllKeys(), {})
    );
  },

  /** Kitabın bilgisini bırakır, indirilen PDF ve sesini siler. */
  deleteFiles(id) {
    return _tx([STORE_FILES, STORE_AUDIO], "readwrite", (tx) => {
      tx.objectStore(STORE_FILES).delete(id);
      _dropAudio(tx, id);
      return {};
    });
  },

  /** Kitap + PDF'ini tek transaction'da kaydeder. */
  putBookWithFile(book, pdfBlob) {
    return _tx([STORE_BOOKS, STORE_FILES], "readwrite", (tx) => {
      tx.objectStore(STORE_BOOKS).put(book);
      tx.objectStore(STORE_FILES).put({ id: book.id, pdf: pdfBlob });
      return {};
    });
  },

  deleteBook(id) {
    return _tx([STORE_BOOKS, STORE_FILES, STORE_AUDIO], "readwrite", (tx) => {
      tx.objectStore(STORE_BOOKS).delete(id);
      tx.objectStore(STORE_FILES).delete(id);
      _dropAudio(tx, id);
      return {};
    });
  },

  getAudio(id) {
    return _tx(STORE_AUDIO, "readonly", (tx) =>
      _reqValue(tx.objectStore(STORE_AUDIO).get(id), {})
    );
  },

  putAudio(id, book, audio) {
    return _tx(STORE_AUDIO, "readwrite", (tx) => {
      tx.objectStore(STORE_AUDIO).put({ id, book, audio });
      return {};
    });
  },

  /** Kitabın cihaza indirilen bütün bölümlerini siler. */
  deleteAudio(bookId) {
    return _tx(STORE_AUDIO, "readwrite", (tx) => {
      _dropAudio(tx, bookId);
      return {};
    });
  },

  getProfiles() {
    return _tx(STORE_PROFILES, "readonly", (tx) =>
      _reqValue(tx.objectStore(STORE_PROFILES).getAll(), {})
    );
  },

  putProfile(profile) {
    return _tx(STORE_PROFILES, "readwrite", (tx) => {
      tx.objectStore(STORE_PROFILES).put(profile);
      return {};
    });
  },

  /** Sahibi olmayan kitapları verilen profile bağlar. */
  adoptBooks(profileId) {
    return _tx(STORE_BOOKS, "readwrite", (tx) => {
      const store = tx.objectStore(STORE_BOOKS);
      store.getAll().onsuccess = (e) => {
        for (const book of e.target.result) if (!book.profile) store.put({ ...book, profile: profileId });
      };
      return {};
    });
  },

  /** Profili ve bütün kitaplarını tek transaction'da siler. */
  deleteProfile(id) {
    return _tx([STORE_PROFILES, STORE_BOOKS, STORE_FILES, STORE_AUDIO], "readwrite", (tx) => {
      tx.objectStore(STORE_PROFILES).delete(id);
      const books = tx.objectStore(STORE_BOOKS);
      books.getAll().onsuccess = (e) => {
        for (const book of e.target.result) {
          if (book.profile !== id) continue;
          books.delete(book.id);
          tx.objectStore(STORE_FILES).delete(book.id);
          _dropAudio(tx, book.id);
        }
      };
      return {};
    });
  },

  /** Kalıcı depolama izni ister; tarayıcının veriyi otomatik silmesini engeller. */
  async requestPersist() {
    if (!navigator.storage || !navigator.storage.persist) return false;
    try {
      const already = await navigator.storage.persisted();
      if (already) return true;
      return await navigator.storage.persist();
    } catch (err) {
      console.warn("storage.persist başarısız:", err);
      return false;
    }
  },
};
