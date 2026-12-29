/* Profiller: "Kim okuyor?" ekranı, geçişler, "Profili Yönet" ve "Avatar Seçin" sayfaları. */
"use strict";

const Profiles = (() => {
  const SESSION = "kutuphane-profil"; // sayfa yenilenince yeniden sorulmaz, uygulama açılınca sorulur
  const root = document.documentElement;
  const gate = $("gate");
  let profiles = [];
  let current = null;
  let editing = false;
  let entered;
  const ready = new Promise((resolve) => { entered = resolve; });

  // --- geçiş ---
  const calm = matchMedia("(prefers-reduced-motion: reduce)");

  /** from ve to aynı profil resmidir; tarayıcı birinden ötekine süzer.
      kind sayfanın hareketi: "enter", "leave", "push" (sağdan gelir), "pop" (sağa gider). */
  async function morph(kind, from, to, update) {
    if (!document.startViewTransition || calm.matches) return update();
    root.dataset.move = kind;
    if (from) from.style.viewTransitionName = "profile";
    const move = document.startViewTransition(() => {
      if (from) from.style.viewTransitionName = "";
      update();
      const target = from && to?.();
      if (target) target.style.viewTransitionName = "profile";
    });
    move.ready.catch(() => {}); // sayfa arkadayken geçiş atlanır
    await move.finished.catch(() => {});
    const target = to?.();
    if (target) target.style.viewTransitionName = "";
    delete root.dataset.move;
  }

  // --- kapı ---
  const face = (profile) => gate.querySelector(`[data-profile="${CSS.escape(profile.id)}"] .avatar`);
  const mine = () => $("me").firstElementChild;
  const inPin = () => $("pin-face").firstElementChild;

  const tileLabel = (p) => `${p.name}${p.lock ? ", kilitli" : ""}${editing ? ", düzenle" : ""}`;

  function render() {
    profiles.sort((a, b) => a.createdAt - b.createdAt);
    const tiles = profiles.map((p) => {
      const pencil = el("span", { className: "gate-pencil" }, icon("edit"));
      const tile = el("button", { className: "gate-tile" },
        el("span", { className: "gate-face" }, Avatars.node(p), pencil),
        el("span", { className: "gate-name" }, p.lock ? icon("lock") : null, p.name));
      tile.dataset.profile = p.id;
      tile.setAttribute("aria-label", tileLabel(p));
      tile.addEventListener("click", () => (editing ? editFromGate(p) : enter(p, tile.querySelector(".avatar"))));
      return el("li", {}, tile);
    });
    const plus = el("span", { className: "avatar" }, icon("plus"));
    const add = el("button", { className: "gate-tile" },
      el("span", { className: "gate-face" }, plus), el("span", { className: "gate-name", textContent: "Profil Ekle" }));
    add.addEventListener("click", () => edit(null, null));
    tiles.push(el("li", { className: "gate-add" }, add));
    tiles.forEach((li, i) => li.style.setProperty("--i", i + 1));
    $("gate-list").replaceChildren(...tiles);
    $("gate-edit").style.setProperty("--i", tiles.length + 1);
    $("gate-edit").hidden = !profiles.length;
    if (current) $("me").replaceChildren(Avatars.node(current));
  }

  function setEditing(on) {
    editing = on;
    gate.classList.remove("fresh");
    gate.classList.toggle("editing", on);
    $("gate-title").textContent = on ? "Profilleri Düzenle" : "Kim okuyor?";
    $("gate-edit").textContent = on ? "Bitti" : "Profilleri Düzenle";
    for (const tile of gate.querySelectorAll("[data-profile]")) {
      const profile = profiles.find((p) => p.id === tile.dataset.profile);
      if (profile) tile.setAttribute("aria-label", tileLabel(profile)); // az önce silinmiş olabilir
    }
  }
  $("gate-edit").addEventListener("click", () => setEditing(!editing));

  function showGate(on) {
    gate.hidden = !on;
    root.classList.toggle("gated", on);
    $("library").inert = on;
  }

  /** Profil kilitliyse PIN sorar. PIN sayfası açık kalır; sonraki geçiş onu kapatır. */
  async function unlocked(profile, from) {
    if (!profile.lock) return true;
    const pin = await Pin.unlock(profile, (open) => morph("enter", from, inPin, open));
    if (pin) return true;
    morph("leave", inPin(), () => face(profile), Pin.close);
    return false;
  }

  async function keepOnServer(profile) {
    if (!Server.address() || Cloud.onServer(profile)) return;
    profile.place = "server";
    delete profile.synced; // sunucudan kalkmışsa yeniden gönderilir
    await DB.putProfile(profile);
  }

  /** Sunucuya yeni bağlanıldı: açık profil oraya taşınır, oradaki profiller gelir. */
  async function connected() {
    // başka bir sunucu olabilir: hiçbir profil oraya gönderilmiş sayılmaz
    for (const p of profiles.filter((x) => x.synced)) {
      delete p.synced;
      await DB.putProfile(p);
    }
    if (current) {
      await keepOnServer(current);
      return Cloud.quietly(current);
    }
    await lookForOthers();
    if (profiles.length && draft && !draft.profile) {
      draft = null; // açılmakta olan "Profil Oluştur" da vazgeçsin
      if (page.open) page.close();
    }
    render();
  }

  let moving = false;
  async function enter(profile, from, trusted = false) {
    if (moving) return;
    moving = true;
    try {
      if (!trusted && profile.lock) {
        if (!(await unlocked(profile, from))) return;
        from = inPin();
      }
      current = profile;
      await keepOnServer(profile);
      $("search").value = "";
      await Library.open();
      await morph("enter", from, mine, () => {
        $("me").replaceChildren(Avatars.node(profile));
        $("me").setAttribute("aria-label", `${profile.name}, profil değiştir`);
        scrollTo(0, 0);
        Pin.close();
        if (page.open) page.close();
        showGate(false);
      });
      sessionStorage.setItem(SESSION, profile.id);
      gate.classList.remove("fresh");
      entered();
      Listen.poll();
      Cloud.quietly(profile);
    } catch (err) {
      console.error("Profil açılamadı:", err);
      current = null;
      Pin.close();
      UI.toast("Kitaplık açılamadı.");
    } finally {
      moving = false;
    }
  }

  async function leave() {
    if (moving) return;
    if (Listen.uploading()) return UI.toast("Kitap gönderilirken profil değiştirilemez.");
    moving = true;
    const profile = current;
    Listen.leave();
    setEditing(false);
    render();
    await morph("leave", mine(), () => face(profile), () => {
      if (page.open) page.close();
      showGate(true);
      gate.scrollTop = 0;
    });
    current = null;
    sessionStorage.removeItem(SESSION);
    moving = false;
    Cloud.quietly(profile);
    lookForOthers();
  }
  $("me").addEventListener("click", leave);

  /** Sunucuya başka cihazdan eklenen profilleri getirir; ulaşılamazsa sessizce geçer. */
  async function lookForOthers() {
    try {
      if (await Cloud.discover(profiles)) refresh();
    } catch (err) {
      console.warn("Sunucudaki profiller alınamadı:", err);
    }
  }
  function refresh() {
    if (moving) return;
    render();
  }

  // --- Profili Yönet ---
  const page = $("profile-page");
  const nameField = $("profile-name");
  const place = $("profile-place");
  const lock = $("profile-lock");
  let draft = null; // { profile?, id, avatar, photo, lock }
  const big = () => $("profile-face").firstElementChild;
  /** Sayfanın açıldığı ve kapanınca resmin döneceği yer. */
  const home = (profile) => (current ? mine() : profile && face(profile));

  async function editFromGate(profile) {
    if (moving) return;
    if (!(await unlocked(profile, face(profile)))) return;
    edit(profile, profile.lock ? inPin() : face(profile));
  }

  function edit(profile, from) {
    const used = new Set(profiles.map((p) => p.avatar));
    draft = profile
      ? { profile, id: profile.id, avatar: profile.avatar, photo: profile.photo || "", lock: profile.lock || "" }
      : { id: crypto.randomUUID(), avatar: Avatars.names.find((n) => !used.has(n)) || Avatars.names[0], photo: "", lock: "" };
    $("profile-title").textContent = profile ? "Profili Yönet" : "Profil Oluştur";
    $("profile-save").textContent = profile ? "Bitti" : "Profili Oluştur";
    // ilk profil oluşturulmadan kitaplığa girilemez
    $("profile-cancel").style.visibility = profiles.length ? "" : "hidden";
    $("profile-delete").hidden = !profile;
    nameField.value = profile?.name || "";
    // sunucuya bağlıyken her şey orada saklanır, seçim yalnızca bağlı değilken görünür
    place.checked = Cloud.onServer(profile) || Boolean(Server.address());
    $("profile-data").hidden = Boolean(Server.address());
    lock.checked = Boolean(draft.lock);
    busy(false);
    showFace();
    showName();
    showPlace();
    const mineDraft = draft;
    return morph("push", from, big, () => {
      if (draft !== mineDraft) return;
      Pin.close();
      showAvatars(false);
      if (!page.open) page.showModal();
      $("profile-form").scrollTop = 0;
    });
  }

  const showFace = () => $("profile-face").replaceChildren(Avatars.node(draft));
  const showName = () => { $("profile-clear").hidden = !nameField.value; };
  nameField.addEventListener("input", showName);
  $("profile-clear").addEventListener("click", () => {
    nameField.value = "";
    showName();
    nameField.focus();
  });

  const closePage = (to) => morph("pop", big(), to, () => page.close());

  function showPlace(error = "") {
    const on = place.checked;
    $("profile-place-text").textContent = on ? "Sunucuda" : "Bu cihazda";
    $("profile-place-note").textContent = error || (on
      ? "Kitaplar ve kaldığınız sayfa sunucunuzda da saklanır, sunucuya bağlı diğer cihazlarınızda açılır."
      : "Kitaplar ve kaldığınız sayfa yalnızca bu cihazda saklanır.");
    $("profile-place-note").classList.toggle("error", Boolean(error));
  }

  function busy(on) {
    for (const id of ["profile-save", "profile-cancel", "profile-delete", "profile-place", "profile-lock", "avatar-open"]) $(id).disabled = on;
  }

  lock.addEventListener("change", async () => {
    if (!lock.checked) {
      draft.lock = "";
      return;
    }
    draft.lock = (await Pin.create({ ...draft, name: nameField.value })) || "";
    lock.checked = Boolean(draft.lock);
  });

  // --- Avatar Seçin ---
  function showAvatars(on) {
    $("avatar-page").hidden = !on;
    $("profile-form").hidden = on;
  }

  const photoTile = el("button", { type: "button", className: "avatar-photo", title: "Kendi fotoğrafınız" }, el("span", { className: "avatar" }, icon("camera")));
  photoTile.setAttribute("aria-label", "Kendi fotoğrafınızı seçin");
  photoTile.addEventListener("click", () => $("pick-photo").click());

  $("avatar-rows").append(...Avatars.groups.map(([title, names], index) => {
    const heading = el("h3", { textContent: title, id: `avatar-row-${index}` });
    const row = el("div", { className: "avatar-row" }, index ? null : photoTile, ...names.map((name) => {
      const button = el("button", { type: "button", title: Avatars.label(name) }, Avatars.node({ avatar: name }));
      button.dataset.avatar = name;
      button.setAttribute("aria-label", Avatars.label(name));
      button.addEventListener("click", () => choose({ avatar: name, photo: "" }, button.firstElementChild));
      return button;
    }));
    row.setAttribute("role", "group");
    row.setAttribute("aria-labelledby", heading.id);
    return el("section", {}, heading, row);
  }));

  $("avatar-open").addEventListener("click", () => {
    let selected = null;
    for (const b of $("avatar-rows").querySelectorAll("[data-avatar]")) {
      const on = !draft.photo && b.dataset.avatar === draft.avatar;
      b.setAttribute("aria-pressed", on);
      if (on) selected = b;
    }
    morph("push", big(), () => selected?.firstElementChild, () => {
      showAvatars(true);
      $("avatar-page").scrollTop = 0;
      selected?.scrollIntoView({ block: "nearest", inline: "center" });
    });
  });

  function choose(change, from) {
    Object.assign(draft, change);
    return morph("pop", from, big, () => {
      showFace();
      showAvatars(false);
    });
  }
  const backFromAvatars = () => morph("pop", null, null, () => showAvatars(false));
  $("avatar-back").addEventListener("click", backFromAvatars);

  Library.onPick($("pick-photo"), async (file) => {
    try {
      const image = await createImageBitmap(file);
      const side = Math.min(image.width, image.height);
      const canvas = el("canvas", { width: 320, height: 320 });
      canvas.getContext("2d").drawImage(image,
        (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 320, 320);
      image.close();
      choose({ photo: canvas.toDataURL("image/jpeg", 0.86) }, null);
    } catch (err) {
      console.warn("Fotoğraf okunamadı:", err);
      UI.toast("Bu fotoğraf açılamadı.");
    }
  });

  place.addEventListener("change", () => {
    showPlace();
    if (!place.checked || Server.address()) return;
    // sunucu henüz tanıtılmamış: önce adres sorulur, vazgeçilirse anahtar geri döner
    Server.ask();
    $("server").addEventListener("close", () => {
      if (Server.address()) return;
      place.checked = false;
      showPlace();
    }, { once: true });
  });

  const reason = (err) =>
    err.message === "http-404"
      ? "Sunucudaki program eski, önce güncellenmesi gerekiyor."
      : err?.name === "QuotaExceededError"
        ? "Cihazda yeterli alan yok."
        : "Sunucuya ulaşılamadı.";

  async function save() {
    const name = nameField.value.trim();
    if (!name) return nameField.focus();
    const first = !profiles.length;
    const was = draft.profile;
    const wasThere = Cloud.onServer(was);
    const wants = place.checked;
    busy(true);
    try {
      if (wants && !wasThere) await Cloud.list();
      if (!wants && wasThere) {
        $("profile-place-note").textContent = "Kitaplar bu cihaza alınıyor…";
        await Cloud.detach(was);
      }
    } catch (err) {
      console.warn("Saklama yeri değiştirilemedi:", err);
      busy(false);
      return showPlace(reason(err));
    }
    try {
      const profile = was || { id: draft.id, createdAt: Date.now(), removed: [], synced: false };
      const changed = !was || was.name !== name || was.avatar !== draft.avatar || (was.photo || "") !== draft.photo || (was.lock || "") !== draft.lock;
      Object.assign(profile, { name, avatar: draft.avatar, photo: draft.photo, lock: draft.lock, place: wants ? "server" : "device" });
      if (changed) profile.updatedAt = Date.now();
      await DB.putProfile(profile);
      if (!was) profiles.push(profile);
      // profillerden önceki kitaplar ilk profile geçer
      if (first) await DB.adoptBooks(profile.id);
      render();
      if (first) return enter(profile, big(), true);
      closePage(() => home(profile));
      if (!wants) return;
      Cloud.sync(profile).then(() => wasThere || UI.toast("Kitaplar artık sunucuda da saklanıyor."),
        () => wasThere || UI.toast("Kitapların hepsi gönderilemedi, sonra yeniden denenecek."));
    } catch (err) {
      console.error("Profil kaydedilemedi:", err);
      UI.toast("Profil kaydedilemedi.");
    } finally {
      busy(false);
    }
  }
  $("profile-form").addEventListener("submit", (e) => {
    e.preventDefault();
    save();
  });
  const cancel = () => closePage(() => home(draft.profile));
  $("profile-cancel").addEventListener("click", cancel);
  page.addEventListener("cancel", (e) => {
    if (e.target !== page) return;
    e.preventDefault();
    if (!$("avatar-page").hidden) backFromAvatars();
    else if (profiles.length && !$("profile-save").disabled) cancel();
  });

  async function remove() {
    const { profile } = draft;
    const there = Cloud.onServer(profile);
    const count = (await DB.getAllBooks()).filter((b) => b.profile === profile.id).length;
    const ok = await UI.confirm({
      title: "Profil silinsin mi?",
      text: `“${profile.name}” ${count ? `ve içindeki ${count} kitap ` : ""}bu cihazdan${there ? " ve sunucudan" : ""} kalıcı olarak silinecek.`,
      ok: "Sil",
      danger: true,
    });
    if (!ok) return;
    busy(true);
    try {
      if (there) await Cloud.erase(profile);
    } catch (err) {
      busy(false);
      return showPlace(reason(err));
    }
    try {
      if (current === profile) {
        await leave();
        if (current) return;
      }
      profiles = profiles.filter((p) => p !== profile);
      await DB.deleteProfile(profile.id);
      if (!profiles.length) setEditing(false);
      render();
      if (page.open) await closePage(null);
      if (!profiles.length) edit(null, null);
    } catch (err) {
      console.error("Profil silinemedi:", err);
      UI.toast("Profil silinemedi.");
    } finally {
      busy(false);
    }
  }
  $("profile-delete").addEventListener("click", remove);

  // --- başlangıç ---
  async function start() {
    profiles = (await DB.getProfiles()) || [];
    // yarım kalmış bir geçişte sahipsiz kitap kalmasın
    if (profiles.length) await DB.adoptBooks([...profiles].sort((a, b) => a.createdAt - b.createdAt)[0].id);
    const again = profiles.find((p) => p.id === sessionStorage.getItem(SESSION));
    render();
    if (again) {
      await enter(again, null, true);
      $("gate-inner").hidden = false;
      return lookForOthers();
    }
    gate.classList.add("fresh");
    $("gate-inner").hidden = false;
    // başka cihazda oluşturulmuş profiller varsa yeni profil sormadan önce onları göster
    if (!profiles.length) await lookForOthers();
    if (!profiles.length) return edit(null, null);
    lookForOthers();
  }

  return {
    start, ready, refresh, morph, connected,
    edit: () => edit(current, mine()),
    all: () => profiles,
    get current() { return current; },
  };
})();
