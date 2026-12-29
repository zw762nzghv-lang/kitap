/* Profil kilidi: dört haneli PIN ekranı. PIN'in kendisi değil, yalnızca özeti saklanır. */
"use strict";

const Pin = (() => {
  const LENGTH = 4;
  const page = $("pin");
  let digits = "";
  let accept = null; // tamamlanan PIN'i alır: true → bitti, metin → uyarı gösterilip baştan
  let finish = null;
  let checking = false;

  async function hash(profile, pin) {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${profile.id}:${pin}`));
    return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  function paint() {
    [...$("pin-dots").children].forEach((dot, i) => dot.classList.toggle("on", i < digits.length));
    $("pin-dots").setAttribute("aria-label", `${digits.length} / ${LENGTH} hane girildi`);
    $("pin-delete").style.visibility = digits ? "" : "hidden";
  }

  async function press(digit) {
    if (checking || digits.length >= LENGTH) return;
    digits += digit;
    paint();
    if (digits.length < LENGTH) return;
    checking = true;
    const [result] = await Promise.all([accept(digits), new Promise((r) => setTimeout(r, 180))]);
    checking = false;
    if (result === true) return done(digits);
    digits = "";
    paint();
    if (typeof result === "string") {
      $("pin-text").textContent = result;
      $("pin-dots").classList.remove("shake");
      void $("pin-dots").offsetWidth; // titreme baştan oynasın
      $("pin-dots").classList.add("shake");
      navigator.vibrate?.(120);
    }
  }

  function erase() {
    if (checking) return;
    digits = digits.slice(0, -1);
    paint();
  }

  function done(value) {
    finish?.(value);
    finish = null;
  }

  function prepare({ title, text, profile, check }) {
    digits = "";
    accept = check;
    $("pin-title").textContent = title;
    $("pin-text").textContent = text;
    $("pin-face").replaceChildren(Avatars.node(profile));
    $("pin-dots").classList.remove("shake");
    paint();
  }
  const answer = () => new Promise((resolve) => { finish = resolve; });
  const close = () => page.open && page.close();

  /** Kilitli profilin PIN'ini sorar. Pencereyi çağıran kapatır, böylece geçiş tek parça olur. */
  function unlock(profile, show) {
    prepare({
      title: profile.name, text: "Profil PIN'inizi girin", profile,
      check: async (pin) => (await hash(profile, pin)) === profile.lock || "PIN yanlış, yeniden deneyin",
    });
    show(() => page.showModal());
    return answer();
  }

  /** Yeni PIN'i iki kez sorar; vazgeçilirse null döner. */
  async function create(profile) {
    let first = "";
    prepare({
      title: "Profil Kilidi", text: "Dört haneli bir PIN belirleyin", profile,
      check: async (pin) => {
        if (!first) {
          first = pin;
          $("pin-text").textContent = "PIN'i bir kez daha girin";
          return false;
        }
        if (pin === first) return true;
        first = "";
        return "PIN'ler aynı değil, baştan belirleyin";
      },
    });
    page.showModal();
    const pin = await answer();
    close();
    return pin && hash(profile, pin);
  }

  $("pin-dots").append(...Array.from({ length: LENGTH }, () => el("i")));
  for (const digit of "1234567890") {
    const key = el("button", { type: "button", textContent: digit });
    key.addEventListener("click", () => press(digit));
    if (digit === "0") key.classList.add("zero");
    $("pin-keys").insertBefore(key, $("pin-delete"));
  }
  $("pin-delete").addEventListener("click", erase);
  $("pin-cancel").addEventListener("click", () => done(null));
  page.addEventListener("cancel", (e) => {
    e.preventDefault();
    done(null);
  });
  page.addEventListener("keydown", (e) => {
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === "Backspace") erase();
  });

  return { unlock, create, close };
})();
