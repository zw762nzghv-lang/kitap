/* Hazır ses dosyaları: kitaba ses yükleme, bölümleri adlandırma, sıralama, silme. */
"use strict";

const Voice = (() => {
  const dialog = $("voice");
  let entry = null;  // sesi düzenlenen kitap
  let rows = [];     // { file, title, seconds }
  let working = "";  // yükleme sırasında görünen yazı

  const natural = new Intl.Collator("tr", { numeric: true });
  const byName = (files) => [...files].sort((a, b) => natural.compare(a.name, b.name));
  function titleOf(name, index) {
    const title = name.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/_+/g, " ").replace(/\s+/g, " ").trim();
    return !title || /^\d+$/.test(title) ? `Bölüm ${title ? Number(title) : index}` : title;
  }

  function secondsOf(file) {
    return new Promise((resolve) => {
      const audio = new Audio();
      const url = URL.createObjectURL(file);
      const done = (value) => {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
        resolve(Number.isFinite(value) ? Math.round(value) : 0);
      };
      const timer = setTimeout(() => done(0), 8000);
      audio.preload = "metadata";
      audio.onloadedmetadata = () => done(audio.duration);
      audio.onerror = () => done(0);
      audio.src = url;
    });
  }

  /** Dosyaları kitabın sesine ekler; note(yazı) ilerlemeyi bildirir. Eklenen sayıyı döndürür. */
  async function add(book, files, note) {
    const list = byName(files);
    const big = list.find((f) => f.size > Server.limit("audio"));
    if (big) throw Object.assign(new Error("too-big"), { text: `“${big.name}” çok büyük. ${Server.limitText("audio")}` });
    const had = book.ses && book.ses.durum !== "hata" ? book.ses : null;
    const job = had ? had.id : (await (await Server.post(`/api/kutuphane/${book.id}/ses`)).json()).id;
    let done = 0;
    try {
      for (const file of list) {
        const seconds = await secondsOf(file);
        const say = (percent) => note(`${done + 1}/${list.length} yükleniyor, %${percent}. Bitene kadar uygulamayı kapatmayın.`);
        say(0);
        await Server.upload(`/api/ses/${job}/bolum`, file, {
          extra: { "X-Ad": encodeURIComponent(titleOf(file.name, (had?.bolumler.length || 0) + done + 1)), "X-Sn": String(seconds) },
          progress: say,
        });
        done++;
      }
    } finally {
      // hiçbir dosya yüklenemediyse boş ses kalmasın
      if (!had && !done) await Server.post(`/api/ses/${job}/sil`).catch(() => {});
      await Shelf.refresh();
      await Listen.sync().catch(() => {});
      Library.render();
    }
    return done;
  }

  function pick(then) {
    const input = $("pick-audio");
    input.onchange = () => {
      const files = [...input.files];
      input.value = "";
      if (files.length) then(files);
    };
    input.click();
  }

  // --- pencere ---
  const fresh = () => Shelf.entries.find((e) => e.id === entry?.id);

  function open(book) {
    entry = book;
    working = "";
    read();
    render();
    dialog.showModal();
  }
  function read() {
    rows = (entry.ses?.bolumler || []).map((c, i) => ({ file: c.dosya ?? i + 1, title: c.ad || `Bölüm ${i + 1}`, seconds: c.sn }));
  }

  function render() {
    const converting = ["sirada", "cevriliyor", "durdu"].includes(entry.ses?.durum);
    $("voice-save").disabled = Boolean(working) || converting || !rows.length;
    $("voice-cancel").disabled = Boolean(working);
    const move = (from, to) => {
      rows.splice(to, 0, ...rows.splice(from, 1));
      render();
      $("voice-body").querySelectorAll(".voice-row")[to]?.querySelector(from > to ? ".up" : ".down")?.focus();
    };
    const button = (name, label, className, disabled, action) => {
      const b = el("button", { type: "button", className: `round ${className}`, title: label, disabled }, icon(name));
      b.setAttribute("aria-label", label);
      b.addEventListener("click", action);
      return b;
    };
    const list = rows.map((r, i) => {
      const field = el("input", { type: "text", value: r.title, maxLength: 150, disabled: Boolean(working) });
      field.setAttribute("aria-label", `${i + 1}. bölümün adı`);
      field.addEventListener("input", () => { r.title = field.value; });
      return el("li", { className: "voice-row" }, field,
        button("up", "Yukarı taşı", "up", !i || Boolean(working), () => move(i, i - 1)),
        button("below", "Aşağı taşı", "down", i === rows.length - 1 || Boolean(working), () => move(i, i + 1)),
        button("trash", "Bölümü çıkar", "", Boolean(working), () => {
          rows.splice(i, 1);
          render();
        }));
    });
    const more = el("button", { type: "button", className: "pill wide", disabled: Boolean(working), textContent: rows.length ? "Ses Dosyası Ekle" : "Ses Dosyası Seç" });
    more.addEventListener("click", () => pick(send));
    $("voice-body").replaceChildren(
      el("p", { className: "listen-book", textContent: entry.title }),
      el("p", { className: `listen-note${working ? "" : " quiet"}`, textContent: working || (converting
        ? "Ses henüz tamamlanmadı, bitince düzenlenebilir."
        : `MP3, M4A ya da WAV. Birden çok dosya seçebilirsiniz, her dosya bir bölüm olur. Dosya başına ${Server.limit("audio") / 1048576} MB.`) }),
      ...(converting ? [] : [el("ol", { className: "voice-list" }, ...list), more]));
  }

  async function order() {
    await Server.post(`/api/ses/${entry.ses.id}/duzen`, { bolumler: rows.map((r) => ({ dosya: r.file, ad: r.title })) });
  }

  async function send(files) {
    try {
      const say = (text) => { working = text; render(); };
      say("Hazırlanıyor…");
      // yazılmış adlar ve yeni sıra, liste yenilenince kaybolmasın
      if (rows.length) await order();
      const count = await add(fresh() || entry, files, say);
      UI.toast(`${count} ses dosyası eklendi.`);
    } catch (err) {
      console.warn("Ses yüklenemedi:", err);
      UI.toast(Server.reason(err, "Ses yüklenemedi, bağlantıyı kontrol edin."));
    } finally {
      working = "";
      entry = fresh() || entry;
      read();
      if (dialog.open) render();
    }
  }

  $("voice-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!rows.length) return;
    working = "Kaydediliyor…";
    render();
    try {
      await order();
      await Shelf.refresh();
      await Listen.sync().catch(() => {});
      Library.render();
      dialog.close();
      UI.toast("Bölümler kaydedildi.");
    } catch (err) {
      UI.toast(Server.reason(err));
      working = "";
      render();
    }
  });
  $("voice-cancel").addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (e) => working && e.preventDefault());

  return { open, working: () => Boolean(working) };
})();
