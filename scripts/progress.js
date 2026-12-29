/* Kalınan yer: okunan sayfa ve dinlenen dakika 10 saniyede bir sunucuya gider, diğer
   cihazlardaki yeni yer gelir. Hangisinin yeni olduğuna sunucu karar verir; cihaz yalnızca
   değişikliğin kaç milisaniye önce olduğunu söyler, saati yanlış cihaz sırayı bozmaz.

   Sayfaları bilinen seste (book.audio.pages) okunan ve dinlenen yer birbirini izler: hangisi
   yeniyse öteki ona göre yerleşir. Böyle bulunan yer sunucuya gitmez, her cihaz kendisi bulur.

   book.pos = { page: { at: sunucudaki zaman, unsent: gönderilmemişse yerel zaman }, audio: {…} } */
"use strict";

const Progress = (() => {
  const EVERY = 10000;
  let latest = {};      // sunucudaki son yerler: kitap → { page: { n, at }, audio: { file, time, at } }
  let owner = null;     // latest hangi profilin
  let running = null;
  let last = 0;
  const using = { page: null, audio: null }; // şu an okunan ve dinlenen kitap: { book, jump }
  let returned = false; // uygulamaya yeni dönüldü: açık kitap da başka cihazdaki yere geçer

  const enabled = () => Boolean(Server.address() && Cloud.onServer(Profiles.current) && navigator.onLine);
  const part = (book, kind) => ((book.pos ||= {})[kind] ||= {});

  /** Kitapta kalınan yer değişti. */
  function mark(book, kind, at = Date.now()) {
    part(book, kind).unsent = at;
    if (kind === "page") delete part(book, "page").heard;
    align(book);
    if (performance.now() - last > EVERY) push();
  }

  const position = {
    page: (book) => ({ n: book.currentPage }),
    audio({ audio }) {
      const chapter = audio?.at && audio.chapters[audio.at.chapter];
      return chapter ? { file: chapter.file ?? audio.at.chapter + 1, time: Math.floor(audio.at.time), job: audio.job } : null;
    },
  };

  // --- sayfa ile ses ---
  const marksOf = (book, i) => book.audio.pages?.[book.audio.chapters[i]?.file ?? i + 1];

  /** Sayfanın seste başladığı yer; henüz seslendirilmediyse null. */
  function soundOf(book, page) {
    let best = null;
    let first = null;
    let end = 0;
    book.audio.chapters.forEach((_, chapter) => {
      for (const [n, time] of marksOf(book, chapter) || []) {
        const place = { page: n, chapter, time };
        first ||= place;
        end = Math.max(end, n);
        if (n <= page && (!best || n > best.page)) best = place;
      }
    });
    if (!first || (page > end && book.audio.state !== "done")) return null;
    return best || first;
  }

  /** Seste kalınan yerin sayfası. */
  function pageOf(book) {
    const at = book.audio?.at;
    const marks = at && marksOf(book, at.chapter);
    return marks?.length ? (marks.findLast(([, time]) => time <= at.time) || marks[0])[0] : null;
  }

  /** En son okundu mu, dinlendi mi? Gönderilmemiş olan sunucudakinden yenidir. */
  function newest(book) {
    const when = (kind) => {
      const p = book.pos?.[kind];
      return p?.unsent ? 1e15 + p.unsent : p?.at || 0;
    };
    const [page, sound] = [when("page"), when("audio")];
    return page === sound ? null : page > sound ? "page" : "audio";
  }

  /** Geride kalan yeri yeniye getirir; değiştiyse true. */
  function align(book) {
    const a = book.audio;
    const kind = a?.pages && newest(book);
    const place = kind && soundOf(book, book.currentPage);
    if (!place) return false; // okuduğu yer seslendirilmemişse dinlemek sayfasını kaybettirmesin
    const heard = pageOf(book);
    if (heard === place.page) return false;
    if (kind === "page") {
      if (!a.at && !place.chapter && !place.time) return false; // daha başında
      if (using.audio?.book === book && !Listen.release(book)) return false;
      a.at = { chapter: place.chapter, time: place.time, read: true };
    } else {
      if (!heard || using.page?.book === book) return false;
      book.currentPage = heard;
      part(book, "page").heard = true;
    }
    return true;
  }

  function collect() {
    const sent = [];
    const body = {};
    for (const book of Library.all()) {
      for (const kind of ["page", "audio"]) {
        const at = book.pos?.[kind]?.unsent;
        const value = at && position[kind](book);
        if (!value) continue;
        (body[book.id] ||= {})[kind] = { ...value, ago: Math.max(0, Date.now() - at) };
        sent.push([book, kind, at]);
      }
      if (sent.length >= 200) break;
    }
    return { sent, body };
  }

  /** Bekleyenleri gönderir, en yeni yerleri alır. Aynı anda tek istek. */
  function push(timeout) {
    if (!enabled()) return Promise.resolve();
    running ||= exchange(timeout).catch((err) => {
      if (err.message !== "http-404") console.warn("Kalınan yer eşitlenemedi:", err);
    }).finally(() => { running = null; });
    return running;
  }

  async function exchange(timeout = 8000) {
    last = performance.now();
    const profile = Profiles.current;
    const { sent, body } = collect();
    const reply = await (await Server.post(`/api/profil/${profile.id}/konum`, body, timeout)).json();
    if (Profiles.current !== profile) return;
    latest = reply;
    owner = profile;
    for (const [book, kind, at] of sent) {
      const p = part(book, kind);
      if (p.unsent === at) delete p.unsent; // gönderilirken ilerlemediyse
    }
    const back = returned;
    returned = false;
    const changed = new Set(sent.map(([book]) => book));
    let moved = false;
    for (const book of Library.all()) {
      if (apply(book, back)) { changed.add(book); moved = true; }
      // bu düzenden önce okunmuş kitapların yeri de gönderilsin
      if (!latest[book.id]?.page && book.lastReadAt && book.currentPage > 1 && !part(book, "page").unsent) part(book, "page").unsent = book.lastReadAt;
      if (!latest[book.id]?.audio && book.audio?.at && !book.audio.at.read && !part(book, "audio").unsent) part(book, "audio").unsent = book.lastReadAt || book.addedAt;
    }
    for (const book of changed) if (Library.has(book)) await DB.putBook(book);
    if (moved && !document.documentElement.classList.contains("reading")) Library.render();
  }

  /** Sunucudaki daha yeni yeri kitaba işler; kullanılan kitabın yeri altından değişmez. */
  function apply(book, back = false) {
    const there = owner === Profiles.current && latest[book.id];
    if (!there) return false;
    let moved = false;
    for (const kind of ["page", "audio"]) {
      const value = there[kind];
      const p = part(book, kind);
      if (!value || p.unsent || value.at === p.at) continue;
      if (using[kind]?.book === book) {
        // buradan gönderilenin yankısıysa yalnızca zamanı işlenir
        const here = position[kind](book);
        if (here && here.n === value.n && here.file === value.file && here.time === value.time) p.at = value.at;
        else if (back && using[kind].jump(value)) p.at = value.at;
        continue;
      }
      if (kind === "page") {
        moved ||= book.currentPage !== value.n;
        book.currentPage = value.n;
        book.lastReadAt = value.at;
      } else {
        if (!book.audio || value.job !== book.audio.job) continue;
        const chapter = book.audio.chapters.findIndex((c, i) => (c.file ?? i + 1) === value.file);
        if (chapter < 0) continue;
        moved = true;
        book.audio.at = { chapter, time: value.time };
      }
      p.at = value.at;
    }
    return align(book) || moved;
  }

  /** Kitap açılmadan önce en yeni yeri sorar; sunucu yavaşsa beklemez. */
  async function fresh() {
    if (!enabled()) return;
    const wait = new Promise((resolve) => setTimeout(resolve, 2500));
    await Promise.race([(async () => { await running; await push(); })(), wait]);
  }

  setInterval(() => !document.hidden && push(), EVERY);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return leave();
    returned = true;
    push();
  });
  addEventListener("online", () => push());
  addEventListener("pagehide", leave);

  /** Uygulama kapanırken son yer yarım kalmasın: istek sayfa kapansa da sürer. */
  function leave() {
    if (!enabled()) return;
    const { body, sent } = collect();
    if (sent.length) Server.beacon(`/api/profil/${Profiles.current.id}/konum`, body);
  }

  return { mark, push, fresh, apply, align, pageOf, soundOf, use: (kind, book, jump) => { using[kind] = book && { book, jump }; } };
})();
