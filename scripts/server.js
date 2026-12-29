/* Kütüphane sunucusuyla bağlantı. Davet bağlantısı bu cihazı üye yapar; cihazın anahtarı
   yalnızca bu tarayıcıda (localStorage) durur, depoya hiçbir adres ya da kod yazılmaz. */
"use strict";

const Server = (() => {
  const KEY = "kutuphane-sunucu";
  const MB = 1024 * 1024;
  let link = null; // { address, id, key, media, admin }
  try {
    link = JSON.parse(localStorage.getItem(KEY));
  } catch { /* bozuksa yeniden bağlanılır */ }

  const address = () => link?.address || "";
  const admin = () => Boolean(link?.admin);
  const store = () => localStorage.setItem(KEY, JSON.stringify(link));

  function headers(extra) {
    const profile = Profiles.current?.id;
    return { Authorization: `Bearer ${link.key}`, ...(profile && { "X-Profil": profile }), ...extra };
  }

  /** Yanıtı hataya çevirir; sunucunun açıklaması err.text içindedir. */
  function failure(status, body) {
    let text = "";
    try { text = JSON.parse(body).hata || ""; } catch { /* açıklamasız */ }
    if (status === 401) lost();
    return Object.assign(new Error(`http-${status}`), { text });
  }

  async function request(path, { method, body, timeout = 12000 } = {}) {
    if (!link) throw new Error("no-address");
    const res = await fetch(link.address + path, { method, body, headers: headers(), signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw failure(res.status, await res.text().catch(() => ""));
    return res;
  }
  const post = (path, data, timeout) =>
    request(path, { method: "POST", body: data instanceof Blob ? data : JSON.stringify(data ?? {}), timeout });

  /** Sayfa kapanırken gönderilen küçük bilgi; yanıtı beklenmez. */
  function beacon(path, data) {
    if (link) fetch(link.address + path, { method: "POST", body: JSON.stringify(data), headers: headers(), keepalive: true }).catch(() => {});
  }

  /** Büyük dosya gönderir; progress(yüzde) çağrılır. */
  function upload(path, blob, { extra, progress } = {}) {
    return new Promise((resolve, reject) => {
      if (!link) return reject(new Error("no-address"));
      const x = new XMLHttpRequest();
      x.open("POST", link.address + path);
      for (const [name, value] of Object.entries(headers(extra))) x.setRequestHeader(name, value);
      x.setRequestHeader("Content-Type", "application/octet-stream");
      if (progress) x.upload.onprogress = (e) => progress(Math.floor((e.loaded / e.total) * 100));
      x.onload = () => {
        if (x.status !== 200) return reject(failure(x.status, x.responseText));
        try { resolve(JSON.parse(x.responseText)); } catch { reject(new Error("unexpected")); }
      };
      x.onerror = () => reject(new Error("network"));
      x.send(blob);
    });
  }

  /** Resim ve ses etiketleri için adres; yalnızca okumaya yarayan anahtarı taşır. */
  const media = (path) => `${address()}${path}${path.includes("?") ? "&" : "?"}t=${link?.media || ""}`;

  const reason = (err, fallback = "Sunucuya ulaşılamadı.") => err?.text || fallback;
  /** Yöneticinin yükleyebileceği dosya daha büyüktür. */
  const limit = (kind) => (admin() ? { pdf: 300, audio: 500 } : { pdf: 50, audio: 50 })[kind] * MB;
  const limitText = (kind) => `En fazla ${limit(kind) / MB} MB yüklenebilir.`;

  /** Yönetici yetkisi sunucudan sorulur; buradaki bilgi yalnızca düğmeleri gösterir. */
  async function check() {
    if (!link) return;
    try {
      const me = await (await request("/api/ben")).json();
      if (link.admin !== me.yonetici) {
        link.admin = me.yonetici;
        store();
        Library.render();
      }
    } catch { /* bağlantı yok */ }
  }

  function lost() {
    if (!link) return;
    link = null;
    localStorage.removeItem(KEY);
    UI.toast("Sunucu bağlantınız kaldırılmış. Yeni davet bağlantısı isteyin.");
    Shelf.refresh();
  }

  // --- davet ---
  /** Davet bağlantısını okur: …#davet=sunucu/kod */
  function parse(text) {
    const m = /#davet=([a-z0-9.-]+(?::\d+)?)\/([a-z0-9]{10,60})\s*$/i.exec(text.trim());
    if (!m) return null;
    const local = /^localhost(:|$)/.test(m[1]);
    return { address: `${local ? "http" : "https"}://${m[1].toLowerCase()}`, code: m[2] };
  }
  const invite = (code) => `${location.origin}${location.pathname}#davet=${address().replace(/^https?:\/\//, "")}/${code}`;

  const device = () => (/iPhone/.test(navigator.userAgent) ? "iPhone" : /iPad/.test(navigator.userAgent) ? "iPad"
    : /Android/.test(navigator.userAgent) ? "Android" : /Mac/.test(navigator.userAgent) ? "Mac" : "Bilgisayar");

  const dialog = $("server");
  let after = null;
  const fail = (text) => { $("server-error").textContent = text; };

  function ask(next, text = "") {
    after = next || null;
    $("server-field").value = text;
    $("server-help").textContent = link
      ? `Bağlı: ${address().replace(/^https?:\/\//, "")}. Başka bir sunucuya geçmek için yeni davet bağlantısını yapıştırın.`
      : "Size gönderilen davet bağlantısını yapıştırın. Kütüphanedeki kitapları görür, kendi kitaplarınızı yüklersiniz.";
    $("server-leave").hidden = !link;
    fail("");
    dialog.showModal();
  }
  $("server-cancel").addEventListener("click", () => dialog.close());
  $("server-leave").addEventListener("click", async () => {
    const ok = await UI.confirm({
      title: "Bağlantı kesilsin mi?", text: "İndirdiğiniz kitaplar bu cihazda kalır. Yeniden bağlanmak için davet bağlantısı gerekir.", ok: "Kes", danger: true,
    });
    if (!ok) return;
    link = null;
    localStorage.removeItem(KEY);
    dialog.close();
    Shelf.refresh();
  });
  $("server-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const target = parse($("server-field").value);
    if (!target) return fail("Bu bir davet bağlantısı değil. Bağlantının tamamını kopyaladığınıza bakın.");
    $("server-save").disabled = true;
    fail("Bağlanılıyor…");
    try {
      const res = await fetch(`${target.address}/api/katil`, {
        method: "POST", body: JSON.stringify({ davet: target.code, cihaz: device() }), signal: AbortSignal.timeout(15000),
      });
      const body = await res.json();
      if (!res.ok) return fail(body.hata || "Bağlanılamadı.");
      link = { address: target.address, id: body.id, key: body.anahtar, media: body.medya, admin: false };
      store();
      localStorage.removeItem("seslendirme-adresi");
      dialog.close();
      UI.toast("Kütüphaneye bağlandı.");
      await Profiles.connected();
      Shelf.refresh();
      after?.();
    } catch (err) {
      console.warn("Bağlanılamadı:", err);
      fail("Bağlanılamadı. İnternetinizi ve bağlantıyı kontrol edin.");
    } finally {
      $("server-save").disabled = false;
    }
  });

  /** Uygulama davet bağlantısıyla açıldıysa bağlanmayı sorar. */
  function fromLocation() {
    const { hash } = location;
    if (!parse(hash)) return;
    history.replaceState(null, "", location.pathname + location.search);
    ask(null, location.origin + location.pathname + hash);
  }

  addEventListener("hashchange", fromLocation);

  async function login(password) {
    await post("/api/yonetici/giris", { parola: password }, 20000);
    link.admin = true;
    store();
  }
  async function logout() {
    await post("/api/yonetici/cikis");
    link.admin = false;
    store();
  }

  return { address, admin, request, post, beacon, upload, media, reason, limit, limitText, check, ask, invite, fromLocation, login, logout };
})();
