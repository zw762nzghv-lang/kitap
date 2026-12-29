/* Ortak kütüphane: sunucudaki, bağlanan herkesin gördüğü kitaplar.
   Son alınan liste cihazda durur, uygulama beklemeden açılır; sunucuya ulaşılamazsa
   state "offline" olur ve kitaplık indirilenlere geçer. */
"use strict";

const Shelf = (() => {
  const CACHE = "kutuphane-liste";
  const BIG = 900000;
  const path = (id, rest = "") => `/api/kutuphane/${id}${rest}`;

  let entries = [];
  let state = "none"; // "none": adres yok | "loading" | "online" | "offline"
  let last = 0;

  try {
    entries = JSON.parse(localStorage.getItem(CACHE)) || [];
  } catch { /* bozuk liste: sunucudan yeniden gelir */ }

  let running = null;
  /** Listeyi sunucudan alır; aynı anda tek istek. */
  function refresh() {
    running ||= fetchList().finally(() => { running = null; });
    return running;
  }

  async function fetchList() {
    if (!Server.address()) {
      entries = [];
      localStorage.removeItem(CACHE);
      return set("none");
    }
    if (!navigator.onLine) return set("offline");
    if (state !== "online") set("loading");
    try {
      entries = await (await Server.request("/api/kutuphane", { timeout: 9000 })).json();
      last = Date.now();
      try { localStorage.setItem(CACHE, JSON.stringify(entries)); } catch { /* yer yoksa önbelleksiz */ }
      set("online");
      flush();
      Server.check();
    } catch (err) {
      console.warn("Kütüphane alınamadı:", err);
      set(Server.address() ? "offline" : "none"); // cihaz çıkarıldıysa bağlantı kalmamıştır
    }
  }

  function set(next) {
    state = next;
    Library.shelfChanged();
    Admin.changed();
  }

  addEventListener("online", refresh);
  addEventListener("offline", () => Server.address() && set("offline"));
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - last > 20000) refresh();
  });
  // ses hazırlanırken yüzdeler ilerlesin; bağlantı yokken de arada bir denensin
  setInterval(() => {
    if (document.hidden || !Profiles.current) return;
    const converting = entries.some((e) => ["sirada", "cevriliyor"].includes(e.ses?.durum));
    if (state === "offline" || (state === "online" && converting)) refresh();
  }, 30000);

  const coverUrl = (entry) => Server.media(`${path(entry.id, "/kapak")}?v=${entry.kapak}`);
  async function cover(entry) {
    const res = await Server.request(`${path(entry.id, "/kapak")}?v=${entry.kapak}`, { timeout: 60000 });
    return new Blob([await res.blob()], { type: "image/jpeg" });
  }
  async function file(id) {
    const res = await Server.request(path(id, "/pdf"), { timeout: BIG });
    return new Blob([await res.blob()], { type: "application/pdf" });
  }

  const describe = (book) => ({
    title: book.title, author: book.author, kind: book.kind || "", totalPages: book.totalPages, addedAt: book.addedAt,
  });
  const write = (id, data) => Server.post(path(id), { ...data, updatedAt: Date.now() });

  /** Kitabı dosyası ve kapağıyla sunucuya koyar. */
  async function put(id, { file: pdf, cover: image, progress, ...data }) {
    await Server.upload(path(id, "/pdf"), pdf, { progress });
    if (image) await Server.upload(path(id, "/kapak"), image);
    await write(id, data);
  }

  // --- cihazdan kütüphaneye gönderme: yarım kalırsa sonraki bağlantıda sürer ---
  let sending = null;
  function flush() {
    sending ||= sendAll().finally(() => { sending = null; });
    return sending;
  }

  async function sendAll() {
    for (;;) {
      const book = Library.all().find((b) => b.share);
      if (!book || !Server.address()) return;
      const note = $("cloud-note");
      note.hidden = false;
      note.textContent = `“${book.title}” kütüphaneye ekleniyor…`;
      try {
        const pdf = (await DB.getFile(book.id))?.pdf;
        if (!pdf) throw new Error("missing-pdf");
        await put(book.library, { ...describe(book), file: pdf, cover: book.coverBlob,
          progress: (p) => { note.textContent = `“${book.title}” kütüphaneye ekleniyor, %${p}`; } });
        delete book.share;
        if (Library.has(book)) await Library.touch(book);
        UI.toast("Kütüphaneye eklendi.");
        setTimeout(refresh);
      } catch (err) {
        console.warn("Kütüphaneye eklenemedi:", err);
        // bağlantı koptuysa sonra yeniden denenir; sunucu kabul etmediyse kitap bu cihazda kalır
        if (!["http-400", "http-403", "http-413", "http-507", "missing-pdf"].includes(err.message)) return;
        delete book.share;
        delete book.library;
        if (Library.has(book)) await Library.touch(book);
        UI.toast(`${Server.reason(err, "Kitap gönderilemedi.")} Kitap yalnızca bu cihazda.`);
      } finally {
        note.hidden = true;
      }
    }
  }

  async function update(entry, changes, newCover) {
    if (newCover) await Server.upload(path(entry.id, "/kapak"), newCover);
    await write(entry.id, changes);
    await refresh();
  }

  async function remove(entry) {
    await Server.post(path(entry.id, "/sil"));
    entries = entries.filter((e) => e.id !== entry.id);
    refresh();
  }

  return {
    refresh, flush, coverUrl, cover, file, update, remove, put,
    get entries() { return entries; },
    get state() { return state; },
  };
})();
