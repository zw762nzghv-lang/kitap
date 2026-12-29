/* Sesli kitap — PDF'i kullanıcının kendi seslendirme sunucusuna gönderir, bölümleri
   çalar ve çevrimdışı dinlemek için cihaza indirir. Sunucu adresi yalnızca bu cihazda
   (localStorage) durur; sunucuya ulaşılamazsa kitaplığın geri kalanı etkilenmez.

   book.audio = { job, state, percent, left, error, total,
                  chapters: [{ title, seconds, size, saved }], at: { chapter, time } } */
"use strict";

const Listen = (() => {
  const ADDRESS_KEY = "seslendirme-adresi";
  const sheet = $("listen");
  const audio = $("audio");
  const bar = $("player");
  const address = () => localStorage.getItem(ADDRESS_KEY) || "";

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
    if (uploads.has(book.id)) return `Gönderiliyor, %${uploads.get(book.id)}`;
    if (book.audio?.state === "queued") return "Seslendirme sırada";
    if (book.audio?.state === "running") return `Seslendiriliyor, %${book.audio.percent}`;
    return "";
  }

  // --- sunucu ---
  async function request(path, options = {}) {
    const res = await fetch(address() + path, {
      ...options,
      headers: options.method === "POST" ? { "X-Seslendirme": "1" } : undefined,
      signal: AbortSignal.timeout(options.timeout || 12000),
    });
    if (!res.ok) throw new Error(`http-${res.status}`);
    return res;
  }

  const STATES = { sirada: "queued", cevriliyor: "running", bitti: "done", hata: "failed" };

  async function persist(book) {
    // bu arada silinen kitap geri yazılmasın
    if (Library.has(book)) await DB.putBook(book);
  }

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
        a.gone = false;
        a.state = STATES[job.durum] || "failed";
        a.percent = job.toplam ? Math.floor((job.yapilan / job.toplam) * 100) : 0;
        a.left = job.kalan_sn ?? null;
        a.error = job.hata || "";
        a.total = job.bolum_sayisi || 0;
        a.chapters = job.bolumler.map((c, i) => ({
          title: c.ad || `Bölüm ${i + 1}`, seconds: c.sn, size: c.bayt, saved: a.chapters[i]?.saved || false,
        }));
      }
      if (JSON.stringify(book.audio) !== before) await persist(book);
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
    const file = (await DB.getFile(book.id))?.pdf;
    if (!file) return UI.toast("Kitabın dosyası bulunamadı.");
    uploads.set(book.id, 0);
    refresh();
    try {
      const { id } = await new Promise((resolve, reject) => {
        const x = new XMLHttpRequest();
        x.open("POST", `${address()}/api/yukle`);
        x.setRequestHeader("X-Seslendirme", "1");
        x.setRequestHeader("X-Ad", encodeURIComponent(book.title));
        x.setRequestHeader("X-Hiz", speed);
        x.setRequestHeader("Content-Type", "application/pdf");
        x.upload.onprogress = (e) => {
          const percent = Math.floor((e.loaded / e.total) * 100);
          if (percent === uploads.get(book.id)) return;
          uploads.set(book.id, percent);
          refresh();
        };
        x.onload = () => {
          let body = {};
          try { body = JSON.parse(x.responseText); } catch { /* boş yanıt */ }
          if (x.status === 200) resolve(body);
          else reject(Object.assign(new Error("rejected"), { text: body.hata }));
        };
        x.onerror = () => reject(new Error("network"));
        x.send(file);
      });
      book.audio = { job: id, state: "queued", percent: 0, chapters: [], at: null };
      await persist(book);
    } catch (err) {
      console.error("Seslendirmeye gönderilemedi:", err);
      UI.toast(err.text || "Sunucuya ulaşılamadı. Tailscale açık mı?");
    } finally {
      uploads.delete(book.id);
      refresh();
      poll();
    }
  }

  // --- cihaza indirme ---
  const key = (book, index) => `${book.id}/${index + 1}`;
  const source = (book, index) => `${address()}/mp3/${book.audio.job}/${index + 1}`;

  async function download(book, index) {
    const id = key(book, index);
    if (downloads.has(id) || book.audio.chapters[index].saved) return true;
    downloads.add(id);
    refresh();
    try {
      const res = await request(`/mp3/${book.audio.job}/${index + 1}`, { timeout: 600000 });
      const blob = await res.blob();
      if (!Library.has(book) || !book.audio) return false;
      await DB.putAudio(id, book.id, new Blob([blob], { type: "audio/mpeg" }));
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
    const ok = await UI.confirm({
      title: "Ses silinsin mi?",
      text: `“${book.title}” kitabının sesi bu cihazdan ve sunucudan silinecek. Kitabın kendisi kalır.`,
      ok: "Sil",
      danger: true,
    });
    if (!ok || !book.audio) return;
    if (!book.audio.gone) {
      try {
        await request(`/api/sil/${book.audio.job}`, { method: "POST" });
      } catch (err) {
        if (err.message !== "http-404") return UI.toast("Sunucuya ulaşılamadı, ses silinmedi.");
      }
    }
    if (playing?.book === book) stop();
    delete book.audio;
    await DB.deleteAudio(book.id);
    await persist(book);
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
    audio.src = url || source(book, index);
    if (time > 1) audio.addEventListener("loadedmetadata", () => { audio.currentTime = time; }, { once: true });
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

  /** Kaldığı yerden sürdürür ya da baştan başlar. */
  function resume(book) {
    const at = book.audio.at;
    return play(book, Math.min(at?.chapter || 0, book.audio.chapters.length - 1), at?.time || 0);
  }

  const isPlaying = (book, index) => playing?.book === book && playing.index === index;

  function toggle(book, index) {
    if (isPlaying(book, index)) return audio.paused ? audio.play() : audio.pause();
    const at = book.audio.at;
    play(book, index, at?.chapter === index ? at.time : 0);
  }

  function stop() {
    savePosition();
    request_++;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    if (playing?.url) URL.revokeObjectURL(playing.url);
    playing = null;
    bar.hidden = true;
    document.documentElement.classList.remove("listening");
    if (shown) renderSheet();
  }

  let savedAt = 0;
  function savePosition(time = audio.currentTime) {
    if (!playing?.book.audio || !audio.duration) return;
    savedAt = performance.now();
    playing.book.audio.at = { chapter: playing.index, time };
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
    else savePosition(0);
  });
  addEventListener("pagehide", () => savePosition());

  $("player-toggle").addEventListener("click", () => (audio.paused ? audio.play() : audio.pause()));
  $("player-back").addEventListener("click", () => skip(-15));
  $("player-forward").addEventListener("click", () => skip(15));
  $("player-close").addEventListener("click", stop);
  $("player-open").addEventListener("click", () => playing && open(playing.book));
  $("player-seek").addEventListener("input", (e) => {
    audio.currentTime = Number(e.target.value);
    tick();
  });

  // --- pencere ---
  function open(book) {
    if (!address() && !ready(book)) return askAddress(() => open(book));
    shown = book;
    renderSheet();
    if (!sheet.open) sheet.showModal();
    poll();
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
    const parts = [el("p", { className: "listen-book", textContent: book.title })];
    const note = (text, className = "") => el("p", { className: `listen-note ${className}`, textContent: text });
    const meter = (percent) => {
      const fill = el("i");
      fill.style.width = `${percent}%`;
      return el("div", { className: "meter" }, fill);
    };

    if (uploads.has(book.id)) {
      parts.push(meter(uploads.get(book.id)), note(`Sunucuya gönderiliyor, %${uploads.get(book.id)}. Bitene kadar uygulamayı kapatmayın.`));
    } else if (!a || a.state === "failed") {
      if (a) parts.push(note(a.error || "Seslendirme tamamlanamadı.", "error"));
      parts.push(
        note("Kitap sunucunuzda sese çevrilir. Uzun kitaplar birkaç saat sürebilir, beklerken uygulamayı kapatabilirsiniz."),
        speedPicker(), pill("Seslendir", "primary wide", () => send(book)));
    } else {
      if (a.state === "queued") parts.push(note("Sırada bekliyor."));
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
        const count = a.state === "running" && a.total ? ` ${a.chapters.length}/${a.total}` : "";
        parts.push(el("h3", { textContent: `Bölümler${count}` }),
          el("ol", { className: "chapters" }, ...a.chapters.map((c, i) => chapterRow(book, c, i))));
      }
      if (a.state === "done" || a.chapters.length) parts.push(pill("Sesi Sil", "danger wide", () => removeAudio(book)));
    }
    if (unreachable && a) parts.splice(1, 0, note("Sunucuya ulaşılamıyor. İndirilen bölümleri dinleyebilirsiniz.", "error"));

    const body = $("listen-body");
    const focused = body.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const top = body.scrollTop;
    body.replaceChildren(...parts);
    body.scrollTop = top;
    if (focused) body.querySelector(`[data-key="${focused}"]`)?.focus({ preventScroll: true });
  }

  // --- sunucu adresi ---
  const server = $("server");
  let afterAddress = null;

  function askAddress(next) {
    afterAddress = next || null;
    $("server-field").value = address();
    $("server-error").textContent = "";
    server.showModal();
  }
  $("server-cancel").addEventListener("click", () => server.close());
  $("server-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fail = (text) => { $("server-error").textContent = text; };
    let value = $("server-field").value.trim();
    if (!value) {
      localStorage.removeItem(ADDRESS_KEY);
      return server.close();
    }
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    let url;
    try { url = new URL(value); } catch { return fail("Bu adres geçerli değil."); }
    if (location.protocol === "https:" && url.protocol !== "https:") {
      return fail("Adres https:// ile başlamalı.");
    }
    $("server-save").disabled = true;
    fail("Bağlanılıyor…");
    try {
      const res = await fetch(`${url.origin}/api/isler`, { signal: AbortSignal.timeout(12000) });
      if (!res.ok || !Array.isArray(await res.json())) throw new Error("unexpected");
      localStorage.setItem(ADDRESS_KEY, url.origin);
      server.close();
      UI.toast("Sunucuya bağlandı.");
      afterAddress?.();
      poll();
    } catch (err) {
      console.warn("Sunucu denemesi başarısız:", err);
      fail("Bağlanılamadı. Tailscale açık mı, adres doğru mu bakın.");
    } finally {
      $("server-save").disabled = false;
    }
  });

  paintState();
  return { open, status, ready, resume, askAddress, poll, stopFor: (book) => playing?.book === book && stop() };
})();
