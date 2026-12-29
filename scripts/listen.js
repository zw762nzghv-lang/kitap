/* Sesli kitap: kitabı sunucuda sese çevirtir, bölümleri çalar ve çevrimdışı dinlemek için
   cihaza indirir.

   book.audio = { job, state, percent, left, error, total,
                  chapters: [{ title, seconds, size, file, saved }], at: { chapter, time, read? },
                  pages: { bölümün dosyası: [[sayfa, saniye]] }, mapped: sayfaları bilinen bölüm sayısı } */
"use strict";

const Listen = (() => {
  const sheet = $("listen");
  const audio = $("audio");
  const bar = $("player");

  let shown = null;            // penceresi açık olan kitap
  let playing = null;          // { book, index, url }
  let speed = "normal";
  const uploads = new Map();   // kitap id → yükleme yüzdesi
  const downloads = new Set(); // "kitap/bölüm"

  // --- yazılar ---
  function duration(s) {
    if (s >= 3600) {
      const m = Math.floor((s % 3600) / 60);
      return `${Math.floor(s / 3600)} sa${m ? ` ${m} dk` : ""}`;
    }
    return s >= 60 ? `${Math.round(s / 60)} dk` : `${Math.round(s)} sn`;
  }
  function clock(s) {
    s = Math.max(0, Math.floor(s || 0));
    const pad = (n) => String(n).padStart(2, "0");
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
  }
  const megabytes = (b) => `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0).replace(".", ",")} MB`;

  const busy = (book) => uploads.has(book.id) || ["queued", "running"].includes(book.audio?.state);
  const ready = (book) => Boolean(book.audio?.chapters.length);

  /** Kitap kartında görünen kısa durum. */
  function status(book) {
    if (uploads.has(book.id)) return "Gönderiliyor";
    if (book.audio?.state === "queued") return "Seslendirme sırada";
    if (book.audio?.state === "running") return `Seslendiriliyor, %${book.audio.percent}`;
    return "";
  }

  // --- sunucu ---
  const { address, request } = Server;
  const STATES = { sirada: "queued", cevriliyor: "running", durdu: "paused", bitti: "done", hata: "failed" };

  async function persist(book) {
    // bu arada silinen kitap geri yazılmasın
    if (Library.has(book)) await DB.putBook(book);
  }
  async function keep(book) {
    if (Library.has(book)) await Library.touch(book);
  }

  /** Sunucudaki işten kitabın ses bilgisini üretir; was: cihazdaki eski bilgi. */
  const fromJob = (job, was) => ({
    ...was,
    job: job.id,
    gone: false,
    state: STATES[job.durum] || "failed",
    percent: job.toplam ? Math.floor((job.yapilan / job.toplam) * 100) : 0,
    left: job.kalan_sn ?? null,
    error: job.hata || "",
    total: job.bolum_sayisi || 0,
    chapters: job.bolumler.map((c, i) => {
      const file = c.dosya ?? i + 1; // bölümün sırası değişse de dosyası değişmez
      return {
        title: c.ad || `Bölüm ${i + 1}`, seconds: c.sn, size: c.bayt, file,
        saved: was?.chapters.find((w, n) => (w.file ?? n + 1) === file)?.saved || false,
      };
    }),
  });

  /** Sunucudaki durumu kitaplara işler; değişen varsa kaydeder. */
  async function sync() {
    const jobs = new Map((await (await request("/api/isler")).json()).map((j) => [j.id, j]));
    for (const book of Library.all()) {
      const a = book.audio;
      if (!a) continue;
      const before = JSON.stringify(a);
      const job = jobs.get(a.job);
      if (!job) {
        // sunucudan silinmiş: cihaza inenler dinlenmeye devam eder
        a.gone = true;
        if (a.state !== "done") a.state = "done";
        if (!a.chapters.some((c) => c?.saved)) delete book.audio;
      } else {
        Object.assign(a, fromJob(job, a));
      }
      if (JSON.stringify(book.audio) !== before) await persist(book);
    }
  }

  /** Seste hangi sayfanın nerede okunduğunu öğrenir; çevrimdışıyken de kullanılsın diye kitapta durur. */
  const learning = new Set();
  async function learn(book) {
    const job = Shelf.entries.find((e) => e.id === book.library)?.ses;
    const a = book.audio;
    if (!a || !job?.sayfali || job.id !== a.job || job.sayfali === a.mapped || learning.has(book)) return;
    learning.add(book);
    try {
      const pages = await (await request(`/api/ses/${a.job}/sayfalar`)).json();
      if (book.audio?.job !== job.id) return;
      Object.assign(book.audio, fromJob(job, book.audio), { pages, mapped: job.sayfali });
      Progress.align(book);
      await persist(book);
      refresh();
    } catch (err) {
      console.warn("Sesin sayfaları alınamadı:", err);
    } finally {
      learning.delete(book);
    }
  }

  let timer = null;
  async function poll() {
    clearTimeout(timer);
    if (!address() || document.hidden) return;
    if (!Library.all().some((b) => b.audio && busy(b)) && !shown?.audio) return;
    let wait = 5000;
    try {
      await sync();
      offline(false);
    } catch {
      offline(true);
      wait = 20000;
    }
    refresh();
    clearTimeout(timer);
    if (Library.all().some(busy)) timer = setTimeout(poll, wait);
  }
  document.addEventListener("visibilitychange", poll);

  let unreachable = false;
  const offline = (value) => { unreachable = value; };

  function refresh() {
    Library.render();
    if (shown) renderSheet();
  }

  // --- gönderme ---
  async function send(book) {
    uploads.set(book.id, 0);
    refresh();
    try {
      // sunucu kitabın kendisindeki kopyayı kullanır; kitap henüz orada değilse önce gönderilir
      if (!book.library || book.share) await Library.publish(book);
      if (book.share) throw new Error("not-shared");
      const { id } = await (await Server.post(`/api/kutuphane/${book.library}/seslendir`, { hiz: speed }, 60000)).json();
      book.audio = { job: id, state: "queued", percent: 0, chapters: [], at: null };
      await keep(book);
    } catch (err) {
      console.error("Seslendirmeye gönderilemedi:", err);
      UI.toast(Server.reason(err, "Sunucuya ulaşılamadı."));
    } finally {
      uploads.delete(book.id);
      refresh();
      poll();
      Shelf.refresh();
    }
  }

  // --- cihaza indirme ---
  const fileOf = (book, index) => book.audio.chapters[index].file ?? index + 1;
  const key = (book, index) => `${book.id}/${fileOf(book, index)}`;
  const source = (book, index) => Server.media(`/mp3/${book.audio.job}/${fileOf(book, index)}`);

  async function download(book, index) {
    const id = key(book, index);
    if (downloads.has(id) || book.audio.chapters[index].saved) return true;
    downloads.add(id);
    refresh();
    try {
      const res = await request(`/mp3/${book.audio.job}/${fileOf(book, index)}`, { timeout: 600000 });
      const blob = await res.blob();
      if (!Library.has(book) || !book.audio) return false;
      await DB.putAudio(id, book.id, new Blob([blob], { type: res.headers.get("Content-Type") || "audio/mpeg" }));
      book.audio.chapters[index].saved = true;
      await persist(book);
      return true;
    } catch (err) {
      console.error("Bölüm indirilemedi:", err);
      UI.toast(err?.name === "QuotaExceededError" ? "Cihazda yeterli alan yok." : "Bölüm indirilemedi.");
      return false;
    } finally {
      downloads.delete(id);
      refresh();
    }
  }

  async function downloadAll(book) {
    for (let i = 0; i < (book.audio?.chapters.length || 0); i++) {
      if (!(await download(book, i))) return;
    }
  }

  async function removeAudio(book) {
    const running = busy(book);
    const ok = await UI.confirm({
      title: running ? "Seslendirme durdurulsun mu?" : "Ses silinsin mi?",
      text: running
        ? `“${book.title}” için şimdiye kadar hazırlanan ses de silinecek. Kitabın kendisi kalır.`
        : `“${book.title}” kitabının sesi bu cihazdan ve sunucudan, yani herkesten silinecek. Kitabın kendisi kalır.`,
      ok: running ? "Durdur" : "Sil",
      danger: true,
    });
    if (!ok || !book.audio) return;
    if (!book.audio.gone) {
      try {
        await Server.post(`/api/ses/${book.audio.job}/sil`);
      } catch (err) {
        if (err.message !== "http-404") return UI.toast(Server.reason(err, "Sunucuya ulaşılamadı, ses silinmedi."));
      }
    }
    if (playing?.book === book) stop();
    delete book.audio;
    await DB.deleteAudio(book.id);
    await keep(book);
    await Shelf.refresh();
    refresh();
  }

  // --- oynatıcı ---
  let request_ = 0; // hızlı bölüm değişiminde eski yükleme yenisini ezmesin

  async function play(book, index, time = 0) {
    const turn = ++request_;
    const chapter = book.audio?.chapters[index];
    if (!chapter) return;
    let url = null;
    if (chapter.saved) {
      const blob = (await DB.getAudio(key(book, index)))?.audio;
      if (turn !== request_) return;
      if (blob) url = URL.createObjectURL(blob);
      else chapter.saved = false;
    }
    if (!url && (book.audio.gone || !address())) return UI.toast("Bu bölüm cihazda yok.");
    if (playing?.url) URL.revokeObjectURL(playing.url);
    playing = { book, index, url };
    if (!checking) use(book);
    audio.src = url || source(book, index);
    seeking = time > 1; // istenen dakikaya gidilmeden 0:00 kaydedilmesin
    if (seeking) audio.addEventListener("loadedmetadata", () => { audio.currentTime = time; seeking = false; }, { once: true });
    bar.hidden = false;
    document.documentElement.classList.add("listening");
    $("player-title").textContent = chapter.title;
    mediaSession();
    tick();
    try {
      await audio.play();
    } catch (err) {
      if (err.name !== "AbortError") console.warn("Çalınamadı:", err);
    }
  }

  let seeking = false;
  let checking = null; // sunucudaki yer sorulurken eski dakika üstüne yazılmasın
  const use = (book) => Progress.use("audio", book, () => {
    // başka cihazda ilerlemiş: duruyorsa kapanır, "Devam Et" yeni yerden başlatır
    if (!audio.paused) return false;
    checking = {};
    stop();
    checking = null;
    setTimeout(Progress.push);
    return false;
  });

  /** Kaldığı yerden sürdürür ya da baştan başlar. */
  function resume(book) {
    // telefon sesi ancak dokunuşla hemen başlatır; önce çalar, başka cihazda ilerlendiyse oraya atlar
    const before = JSON.stringify(book.audio.at);
    const mine = (checking = {});
    Progress.use("audio", null);
    Progress.fresh().then(() => {
      if (checking !== mine) return;
      checking = null;
      if (playing?.book !== book) return;
      use(book);
      const now = book.audio?.at;
      if (now && JSON.stringify(now) !== before) play(book, now.chapter, now.time);
    });
    const at = book.audio.at;
    return play(book, Math.min(at?.chapter || 0, book.audio.chapters.length - 1), at?.time || 0);
  }

  const isPlaying = (book, index) => playing?.book === book && playing.index === index;

  function toggle(book, index) {
    checking = null;
    if (isPlaying(book, index)) return audio.paused ? audio.play() : audio.pause();
    const at = book.audio.at;
    play(book, index, at?.chapter === index ? at.time : 0);
  }

  function stop(save = true) {
    if (save) savePosition();
    else seeking = true; // duraklama eski yeri kaydetmesin
    request_++;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    if (playing?.url) URL.revokeObjectURL(playing.url);
    playing = null;
    Progress.use("audio", null);
    Progress.push();
    bar.hidden = true;
    document.documentElement.classList.remove("listening");
    if (shown) renderSheet();
  }

  /** Kitap başka yerden okunuyor: duran ses kapanır, sonra okunan yerden başlar. */
  function release(book) {
    if (playing?.book !== book) return true;
    if (!audio.paused) return false;
    stop(false);
    return true;
  }

  let savedAt = 0;
  function savePosition(time = audio.currentTime) {
    if (checking || seeking || !playing?.book.audio || !audio.duration) return;
    savedAt = performance.now();
    playing.book.audio.at = { chapter: playing.index, time };
    Progress.mark(playing.book, "audio");
    persist(playing.book).catch((err) => console.warn("Konum kaydedilemedi:", err));
  }

  function tick() {
    if (!playing) return;
    const chapter = playing.book.audio?.chapters[playing.index];
    const end = Number.isFinite(audio.duration) ? audio.duration : chapter?.seconds || 0;
    const seek = $("player-seek");
    seek.max = Math.max(1, Math.floor(end));
    seek.value = audio.currentTime;
    seek.style.setProperty("--at", `${end ? (100 * audio.currentTime) / end : 0}%`);
    seek.setAttribute("aria-valuetext", clock(audio.currentTime));
    $("player-time").textContent = `${clock(audio.currentTime)} / ${clock(end)}, ${playing.book.title}`;
    if (!audio.paused && performance.now() - savedAt > 5000) savePosition();
  }

  function paintState() {
    $("player-toggle").replaceChildren(icon(audio.paused ? "play" : "pause"));
    $("player-toggle").setAttribute("aria-label", audio.paused ? "Oynat" : "Duraklat");
    tick();
    if (shown) renderSheet();
  }

  const skip = (s) => {
    audio.currentTime = Math.min(Math.max(0, audio.currentTime + s), audio.duration || 0);
  };

  function mediaSession() {
    if (!("mediaSession" in navigator)) return;
    const { book, index } = playing;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: book.audio.chapters[index].title, artist: book.author || "", album: book.title,
    });
    const actions = {
      play: () => audio.play(), pause: () => audio.pause(),
      seekbackward: () => skip(-15), seekforward: () => skip(15),
      previoustrack: index > 0 ? () => play(book, index - 1) : null,
      nexttrack: index < book.audio.chapters.length - 1 ? () => play(book, index + 1) : null,
    };
    for (const [name, handler] of Object.entries(actions)) {
      try { navigator.mediaSession.setActionHandler(name, handler); } catch { /* desteklenmiyor */ }
    }
  }

  audio.addEventListener("timeupdate", tick);
  audio.addEventListener("loadedmetadata", tick);
  audio.addEventListener("play", paintState);
  audio.addEventListener("pause", () => { savePosition(); paintState(); });
  audio.addEventListener("error", () => {
    if (playing && audio.getAttribute("src")) UI.toast("Ses açılamadı. Sunucuya ulaşılamıyor olabilir.");
  });
  audio.addEventListener("ended", () => {
    if (!playing) return;
    const { book, index } = playing;
    if (index + 1 < (book.audio?.chapters.length || 0)) play(book, index + 1);
    // kitap bitti: sayfası da sonda kalsın
    else savePosition(book.audio?.pages ? Math.max(0, audio.duration - 5) : 0);
  });
  addEventListener("pagehide", () => savePosition());

  $("player-toggle").addEventListener("click", () => (audio.paused ? audio.play() : audio.pause()));
  $("player-back").addEventListener("click", () => skip(-15));
  $("player-forward").addEventListener("click", () => skip(15));
  $("player-close").addEventListener("click", () => stop());
  $("player-open").addEventListener("click", () => playing && open(playing.book));
  $("player-seek").addEventListener("input", (e) => {
    audio.currentTime = Number(e.target.value);
    tick();
  });

  // --- pencere ---
  function open(book) {
    if (!address() && !ready(book)) return Server.ask(() => open(book));
    shown = book;
    renderSheet();
    if (!sheet.open) sheet.showModal();
    poll();
    learn(book);
    Progress.fresh().then(() => shown === book && renderSheet());
  }
  sheet.addEventListener("close", () => { shown = null; });
  $("listen-close").addEventListener("click", () => sheet.close());

  function speedPicker() {
    const group = el("div", { className: "segments two" });
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Okuma hızı");
    for (const [value, label] of [["normal", "Normal"], ["yavas", "Biraz yavaş"]]) {
      const button = el("button", { type: "button", textContent: label });
      button.setAttribute("aria-pressed", value === speed);
      button.addEventListener("click", () => {
        speed = value;
        for (const b of group.children) b.setAttribute("aria-pressed", b === button);
      });
      group.append(button);
    }
    return group;
  }

  function pill(text, className, action) {
    const button = el("button", { type: "button", className: `pill ${className}`, textContent: text });
    button.addEventListener("click", action);
    return button;
  }

  function chapterRow(book, chapter, index) {
    const active = isPlaying(book, index);
    const main = el("button", { type: "button", className: "chapter-play" },
      icon(active && !audio.paused ? "pause" : "play"),
      el("span", {},
        el("b", { textContent: chapter.title }),
        el("small", { textContent: `${duration(chapter.seconds)}, ${megabytes(chapter.size)}` })));
    main.dataset.key = `play-${index}`;
    main.setAttribute("aria-label", `${chapter.title}, ${active && !audio.paused ? "duraklat" : "oynat"}`);
    main.addEventListener("click", () => toggle(book, index));

    let side;
    if (chapter.saved) {
      side = el("span", { className: "round saved", title: "Cihazda" }, icon("check"));
      side.setAttribute("role", "img");
      side.setAttribute("aria-label", "Cihaza indirildi");
    } else {
      const loading = downloads.has(key(book, index));
      side = el("button", { type: "button", className: `round${loading ? " loading" : ""}`, disabled: loading, title: "Cihaza indir" }, icon("down"));
      side.dataset.key = `down-${index}`;
      side.setAttribute("aria-label", `${chapter.title}, ${loading ? "indiriliyor" : "cihaza indir"}`);
      side.addEventListener("click", () => download(book, index));
    }
    return el("li", { className: `chapter${active ? " active" : ""}` }, main, side);
  }

  function renderSheet() {
    const book = shown;
    const a = book.audio;
    const entry = Shelf.state === "online" ? Shelf.entries.find((e) => e.id === book.library) : null;
    // sesi ekleyen kişi ve yönetici değiştirir; sunucudan kalkmış ses yalnızca cihazdan silinir
    const mine = a && (a.gone || (entry?.is === a.job && entry.sesDuzen));
    const parts = [el("p", { className: "listen-book", textContent: book.title })];
    const note = (text, className = "") => el("p", { className: `listen-note ${className}`, textContent: text });
    const meter = (percent) => {
      const fill = el("i");
      fill.style.width = `${percent}%`;
      return el("div", { className: "meter" }, fill);
    };

    if (uploads.has(book.id)) {
      parts.push(note("Sunucuya gönderiliyor. Bitene kadar uygulamayı kapatmayın."));
    } else if (!a || a.state === "failed") {
      if (a) parts.push(note(a.error || "Seslendirme tamamlanamadı.", "error"));
      parts.push(
        note("Kitap sunucunuzda sese çevrilir. Uzun kitaplar birkaç saat sürebilir, beklerken uygulamayı kapatabilirsiniz. Elinizde hazır ses varsa onu da yükleyebilirsiniz."),
        speedPicker(), pill("Seslendir", "primary wide", () => send(book)),
        entry ? pill("Hazır Ses Yükle", "wide", () => { sheet.close(); Voice.open(entry); }) : null);
    } else {
      if (a.state === "queued") parts.push(note("Sırada bekliyor."));
      if (a.state === "paused") parts.push(note("Seslendirme durduruldu. Yönetici sürdürünce kalan bölümler hazırlanır."));
      if (a.state === "running") {
        parts.push(meter(a.percent),
          note(`%${a.percent} tamamlandı${a.left != null ? `, yaklaşık ${duration(a.left)} kaldı` : ""}`));
      }
      if (a.chapters.length) {
        const missing = a.chapters.some((c) => !c.saved);
        const continues = a.at && !(playing?.book === book);
        parts.push(el("div", { className: "listen-actions" },
          continues ? pill("Devam Et", "primary", () => resume(book)) : null,
          missing && !a.gone ? pill("Tümünü İndir", "", () => downloadAll(book)) : null));
        if (continues) {
          const page = Progress.pageOf(book);
          const place = a.pages && Progress.soundOf(book, book.currentPage);
          if (a.pages && !place) parts.push(note(`Okuduğunuz ${book.currentPage}. sayfa henüz seslendirilmedi.${page ? ` Ses ${page}. sayfadan sürer.` : ""}`));
          else if (a.at.read) parts.push(note(`Okuduğunuz ${book.currentPage}. sayfadan başlar.`));
          else if (page) parts.push(note(`Kaldığınız yer ${page}. sayfa.`));
        }
        const count = ["running", "paused"].includes(a.state) && a.total ? ` ${a.chapters.length}/${a.total}` : "";
        parts.push(el("h3", { textContent: `Bölümler${count}` }),
          el("ol", { className: "chapters" }, ...a.chapters.map((c, i) => chapterRow(book, c, i))));
      }
      if (mine && !a.gone && a.state === "done") parts.push(pill("Bölümleri Düzenle", "wide", () => { sheet.close(); Voice.open(entry); }));
      if (mine) parts.push(pill(busy(book) ? "Seslendirmeyi Durdur" : "Sesi Sil", "danger wide", () => removeAudio(book)));
    }
    if (unreachable && a) parts.splice(1, 0, note("Sunucuya ulaşılamıyor. İndirilen bölümleri dinleyebilirsiniz.", "error"));

    const body = $("listen-body");
    const focused = body.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const top = body.scrollTop;
    body.replaceChildren(...parts.filter(Boolean));
    body.scrollTop = top;
    if (focused) body.querySelector(`[data-key="${focused}"]`)?.focus({ preventScroll: true });
  }

  paintState();
  /** Profil değişirken: ses durur. */
  function leave() {
    if (playing) stop();
  }

  return {
    leave, learn, release, fromJob, downloadAll, sync, uploading: () => uploads.size > 0,
    open, status, ready, resume, poll, stopFor: (book) => playing?.book === book && stop(),
  };
})();
