/* "Sunucuda" saklanan profiller: kitaplar ve kalınan sayfa kendi sunucunuzla eşitlenir.
   Cihazdaki kopya hep durur; sunucu kapalıyken kitaplık olduğu gibi çalışır.
   Bir kitap iki yerde değiştiyse en son değişen geçerlidir. */
"use strict";

const Cloud = (() => {
  const BIG = 900000;
  const path = (profile, rest = "") => `/api/profil/${profile.id}${rest}`;

  async function call(url, options) {
    return Server.request(url, options);
  }
  const post = (url, body, timeout) => call(url, { method: "POST", body, timeout });
  const json = async (url) => (await call(url)).json();
  const onServer = (profile) => profile?.place === "server";

  const list = () => json("/api/profiller");
  const stamp = (book) => book.updatedAt || book.addedAt || 0;
  const open = (profile) => Profiles.current === profile;
  const booksOf = async (profile) =>
    open(profile) ? [...Library.all()] : (await DB.getAllBooks()).filter((b) => b.profile === profile.id);

  /** Sunucudaki profilleri cihazdaki listeye işler; değişiklik olduysa true döner. */
  async function discover(profiles) {
    if (!Server.address()) return false;
    const remote = await list();
    let changed = false;
    for (const r of remote) {
      const mine = profiles.find((p) => p.id === r.id);
      if (mine && (!onServer(mine) || r.updatedAt <= mine.updatedAt)) continue;
      const profile = Object.assign(mine || { removed: [] }, r, { place: "server", synced: true });
      if (!mine) profiles.push(profile);
      await DB.putProfile(profile);
      changed = true;
    }
    for (const p of profiles) {
      if (!onServer(p) || !p.synced || remote.some((r) => r.id === p.id)) continue;
      // başka bir cihazdan sunucudan kaldırılmış: buradaki kitaplar kalır
      Object.assign(p, { place: "device", synced: false, removed: [] });
      await DB.putProfile(p);
      changed = true;
    }
    return changed;
  }

  // --- gönderme ve alma ---
  async function push(profile, book, remote) {
    const url = path(profile, `/kitap/${book.id}`);
    let pdf = remote?.pdf;
    // ortak kütüphanedeki kitabın dosyası orada durur, profile yeniden gönderilmez
    if (!pdf && !book.library) {
      const file = (await DB.getFile(book.id))?.pdf;
      if (!file) return;
      await post(`${url}/pdf`, file, BIG);
      pdf = file.size;
    }
    const cover = book.coverBlob?.size || 0;
    if (cover && remote?.cover !== cover) await post(`${url}/kapak`, book.coverBlob, 60000);
    const { coverBlob, profile: _, audio, share, pos, ...meta } = book;
    // hangi bölümlerin indirildiği cihaza özeldir
    if (audio) meta.audio = { ...audio, pages: undefined, mapped: undefined, chapters: audio.chapters.map(({ saved, ...c }) => c) };
    await post(url, JSON.stringify({ ...meta, updatedAt: stamp(book), pdf, cover }));
  }

  async function pull(profile, remote, book) {
    const { pdf, cover, audio, ...meta } = remote;
    if (!book) {
      const other = await DB.getBook(remote.id);
      if (other && other.profile !== profile.id) return console.warn("Kitap başka profilde var, alınmadı:", remote.title);
    }
    let coverBlob = null;
    if (cover) {
      coverBlob = book?.coverBlob?.size === cover
        ? book.coverBlob
        : new Blob([await (await call(path(profile, `/kitap/${remote.id}/kapak`), { timeout: 60000 })).blob()], { type: "image/jpeg" });
    }
    const same = book?.audio && book.audio.job === audio?.job;
    if (book?.audio && !same) {
      Listen.stopFor(book);
      await DB.deleteAudio(book.id);
    }
    const saved = same ? book.audio.chapters.map((c) => c.saved) : [];
    const target = book || { profile: profile.id };
    // kalınan yer ayrı eşitlenir (progress.js); kitabın bilgisi onu geri almasın
    const at = same ? book.audio.at : audio?.at || null;
    if (book) for (const field of ["currentPage", "lastReadAt"]) delete meta[field];
    Object.assign(target, meta, { coverBlob });
    if (audio) target.audio = { ...audio, at, ...(same && { pages: book.audio.pages, mapped: book.audio.mapped }), chapters: audio.chapters.map((c, i) => ({ ...c, saved: Boolean(saved[i]) })) };
    else delete target.audio;
    await DB.putBook(target);
    if (!book && open(profile)) {
      Library.all().push(target);
      Progress.apply(target);
    }
  }

  const note = (profile, text) => {
    if (!open(profile)) return;
    $("cloud-note").hidden = !text;
    $("cloud-note").textContent = text;
  };

  async function run(profile) {
    const all = await list();
    const there = all.find((r) => r.id === profile.id);
    if (!there && profile.synced) {
      if (await discover(Profiles.all())) Profiles.refresh();
      return;
    }
    if (!there || profile.updatedAt > there.updatedAt) {
      const { id, name, avatar, photo, lock, list: shelf, createdAt, updatedAt } = profile;
      await post(path(profile), JSON.stringify({ id, name, avatar, photo, lock, list: shelf, createdAt, updatedAt }));
    }
    if (!profile.synced) {
      profile.synced = true;
      await DB.putProfile(profile);
    }
    const removed = [...(profile.removed || [])];
    for (const r of removed) await post(path(profile, `/kitap/${r.id}/sil`), JSON.stringify({ updatedAt: r.at }));
    if (removed.length) {
      profile.removed = profile.removed.filter((r) => !removed.includes(r));
      await DB.putProfile(profile);
    }

    const remote = new Map((await json(path(profile))).map((b) => [b.id, b]));
    const local = await booksOf(profile);
    const send = [];
    let changed = false;
    // okurken sayfa altından kaymasın: gelen değişiklikler kitap kapanınca işlenir
    const reading = document.documentElement.classList.contains("reading");
    for (const book of local) {
      const r = remote.get(book.id);
      if (!r || stamp(book) > r.updatedAt) send.push([book, r?.deleted ? null : r]);
      else if (reading || r.updatedAt === stamp(book)) continue;
      else if (r.deleted) {
        Library.forget(book);
        await DB.deleteBook(book.id);
        changed = true;
      } else {
        await pull(profile, r, book);
        changed = true;
      }
    }
    if (!reading) {
      for (const r of remote.values()) {
        if (r.deleted || local.some((b) => b.id === r.id)) continue;
        // bu sırada cihazdan silindiyse geri getirme
        if (profile.removed?.some((x) => x.id === r.id)) continue;
        await pull(profile, r);
        changed = true;
      }
    }
    if (changed && open(profile)) Library.render();

    const uploads = send.filter(([, r]) => !r).length;
    let done = 0;
    try {
      for (const [book, r] of send) {
        if (!r) note(profile, `Sunucuya kaydediliyor, ${++done}/${uploads}`);
        try {
          await push(profile, book, r);
        } catch (err) {
          // sunucunun kabul etmediği kitap diğerlerini bekletmesin
          if (!["http-413", "http-507"].includes(err.message)) throw err;
          console.warn("Sunucuya sığmadı:", book.title);
        }
      }
    } finally {
      note(profile, "");
    }
  }

  // --- sıra: aynı anda tek eşitleme ---
  let chain = Promise.resolve();
  let timer = null;

  function sync(profile = Profiles.current) {
    if (!onServer(profile)) return Promise.resolve(false);
    const job = chain.then(() => onServer(profile) && run(profile)).then(() => true);
    chain = job.catch((err) => console.warn("Sunucuyla eşitlenemedi:", err));
    return job;
  }
  const quietly = (profile) => sync(profile).catch(() => {});

  /** Değişikliği birazdan gönderir; arka arkaya değişiklikler tek seferde gider. */
  function queue() {
    if (!onServer(Profiles.current) || timer) return;
    timer = setTimeout(() => { timer = null; quietly(); }, 6000);
  }
  document.addEventListener("visibilitychange", () => {
    clearTimeout(timer);
    timer = null;
    quietly();
  });

  /** Kitabın PDF'i; bu cihazda yoksa sunucudan alınıp saklanır. */
  async function getFile(book) {
    const file = await DB.getFile(book.id);
    const profile = Profiles.all().find((p) => p.id === book.profile);
    if (file?.pdf || !(book.library || onServer(profile))) return file;
    let pdf;
    try {
      if (!book.library) throw new Error("http-404");
      pdf = await Shelf.file(book.library);
    } catch (err) {
      if (err.message !== "http-404" || !onServer(profile)) throw err;
      const blob = await (await call(path(profile, `/kitap/${book.id}/pdf`), { timeout: BIG })).blob();
      pdf = new Blob([blob], { type: "application/pdf" });
    }
    // bu arada silinen kitabın dosyası geride kalmasın
    if (await DB.getBook(book.id)) {
      await DB.putFile(book.id, pdf);
      Library.arrived(book);
    }
    return { pdf };
  }

  /** Sunucudan ayrılır: eksik PDF'ler önce cihaza iner, sonra sunucudaki kopya silinir. */
  async function detach(profile) {
    await sync(profile);
    for (const book of await booksOf(profile)) if (!book.library) await getFile(book);
    await erase(profile);
    Object.assign(profile, { place: "device", synced: false, removed: [] });
    await DB.putProfile(profile);
  }

  async function erase(profile) {
    try {
      await post(path(profile, "/sil"));
    } catch (err) {
      if (err.message !== "http-404") throw err;
    }
  }

  return { list, discover, sync, quietly, queue, getFile, detach, erase, onServer };
})();
