// Moteur d'animation du proto.
// Règle : une animation dit d'où vient un élément, où il va, ou ce qui vient de changer. Sinon, pas d'animation.

const MOTION = { k: 1 }; // 1 = normal, 4 = ralenti, 0 = sans
function setMotion(k) {
  MOTION.k = k;
  document.documentElement.style.setProperty("--k", k);
}
setMotion(matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1);

// Ressort amorti, échantillonné en linear(). z = amortissement (plus bas = plus de rebond).
const spring = (z, w = 13) => {
  const d = w * Math.sqrt(1 - z * z);
  const pts = Array.from({ length: 41 }, (_, i) => {
    const t = i / 40;
    return i === 40 ? 1 : +(1 - Math.exp(-z * w * t) * (Math.cos(d * t) + ((z * w) / d) * Math.sin(d * t))).toFixed(4);
  });
  return `linear(${pts.join(",")})`;
};
const EASE = {
  out: "cubic-bezier(.2,.8,.2,1)",
  in: "cubic-bezier(.4,0,1,1)",
  land: spring(0.78), // se pose
  pop: spring(0.5), // apparaît avec un rebond
};

function anim(el, frames, o = {}) {
  if (!el || !MOTION.k) return { done: Promise.resolve(), cancel() {} };
  const a = el.animate(frames, { duration: 220, easing: EASE.out, fill: "backwards", ...o });
  a.playbackRate = 1 / MOTION.k;
  return { done: a.finished.catch(() => {}), cancel: () => a.cancel() };
}

/* Met à jour le DOM sans recréer ce qui existe : les éléments à data-key gardent leur identité,
   même s'ils changent de section. C'est ce qui permet de les suivre d'un endroit à l'autre. */
function patch(root, html) {
  const next = root.cloneNode(false);
  next.innerHTML = html;
  const old = new Map([...root.querySelectorAll("[data-key]")].map((e) => [e.dataset.key, e]));
  const used = new Set();
  const entered = [];
  const attrs = (a, b) => {
    for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
    for (const { name, value } of b.attributes) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  };
  const children = (a, b) => {
    const pool = [...a.childNodes].filter((n) => !n.dataset?.key);
    const want = [...b.childNodes];
    want.forEach((n, i) => {
      const key = n.dataset?.key;
      let m;
      if (key) {
        m = old.get(key);
        if (m) used.add(key);
      } else {
        const at = pool.findIndex((p) => p.nodeName === n.nodeName);
        if (at >= 0) m = pool.splice(at, 1)[0];
      }
      if (n.nodeType !== 1) {
        if (!m) m = n;
        else if (m.data !== n.data) {
          m.data = n.data;
          const t = a.closest?.("[data-tick]");
          if (t) tick(t);
        }
      } else if (n.nodeName === "svg") {
        if (!m || !m.isEqualNode(n)) {
          m?.remove();
          m = n;
        }
      } else {
        if (m) attrs(m, n);
        else {
          m = n.cloneNode(false);
          if (key) entered.push(m);
        }
        children(m, n);
      }
      if (a.childNodes[i] !== m) a.insertBefore(m, a.childNodes[i] || null);
    });
    while (a.childNodes.length > want.length) a.lastChild.remove();
  };
  children(root, next);
  return { entered, left: [...old].filter(([k]) => !used.has(k)).map(([, el]) => el) };
}

/* patch + FLIP. Mesure avant, met à jour, puis part de l'ancienne position.
   from : position de départ imposée ({clé: rect}) ; hero : clés de ce que l'utilisateur vient de bouger. */
function flip(box, html, o = {}) {
  const keyed = () => [...box.querySelectorAll("[data-key]")];
  const before = new Map(keyed().map((el) => [el.dataset.key, el.getBoundingClientRect()]));
  for (const [k, r] of Object.entries(o.from || {})) before.set(k, r);
  const { entered, left } = patch(box, html);
  keyed().forEach((el) => el._move?.cancel());
  o.settle?.();
  if (!MOTION.k) return;

  const isNew = new Set(entered);
  let heroes = 0;
  for (const el of box.querySelectorAll("[data-flip]")) {
    const b = before.get(el.dataset.key);
    if (!b || isNew.has(el)) continue;
    const r = el.getBoundingClientRect();
    const [dx, dy] = [b.left - r.left, b.top - r.top];
    const hero = o.hero?.includes(el.dataset.key);
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    const go = `translate(${dx}px, ${dy}px)`;
    el._move = hero
      ? anim(
          el,
          [
            { transform: go, zIndex: 5, background: "var(--soft)", boxShadow: "0 4px 12px rgba(0,0,0,.15)" },
            { zIndex: 5, background: "var(--soft)", boxShadow: "0 4px 12px rgba(0,0,0,.12)", offset: 0.6 },
            { transform: "none", zIndex: 5 },
          ],
          { duration: 480, easing: EASE.land, delay: heroes++ * 35 },
        )
      : anim(el, [{ transform: go }, { transform: "none" }], { duration: 360, easing: EASE.land, delay: o.moveDelay || 0 });
  }
  const inside = (el, set) => set.some((x) => x !== el && x.dataset.flip != null && x.contains(el));
  for (const el of entered) if (!inside(el, entered)) o.enter?.(el, before) || enter(el, o.enterDelay);
  for (const el of left.filter((x) => !inside(x, left))) {
    const r = before.get(el.dataset.key);
    if (!r.width || (el.dataset.flip == null && !el.classList.contains("ind"))) continue;
    o.leave?.(el, r) || leave(el, r);
  }
}

// Un élément retiré finit son mouvement dans un calque à part.
function exit(el, r, frames, o = {}) {
  if (!MOTION.k) return;
  Object.assign(el.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", margin: 0, transform: "none" });
  document.querySelector("#fx").append(el);
  return anim(el, frames, { duration: 160, easing: EASE.in, fill: "both", ...o }).done.then(() => el.remove());
}

function enter(el, delay = 0) {
  const c = el.classList;
  if (c.contains("ind")) return pop(el);
  if (c.contains("newsep")) return drawSep(el);
  if (c.contains("msg")) return messageIn(el);
  if (c.contains("side__empty")) {
    anim(el, [{ opacity: 0 }, { opacity: 1 }], { delay: 160 });
    return anim(el.querySelector("svg"), [{ transform: "scale(.3) rotate(-50deg)" }, { transform: "none" }], { duration: 600, easing: EASE.pop, delay: 160 });
  }
  anim(el, [{ opacity: 0, transform: "scale(.97)" }, { opacity: 1, transform: "none" }], { delay });
}
function leave(el, r) {
  if (el.classList.contains("ind")) return exit(el, r, [{ transform: "scale(1)" }, { transform: "scale(0)" }], { duration: 180 });
  if (el.classList.contains("msg")) return;
  exit(el, r, [{ opacity: 1 }, { opacity: 0, transform: "scale(.97)" }], { duration: 120 });
}

/* ---------- Gestes réutilisés ---------- */
// Un non-lu arrive : point ou @ qui « éclot ». Le @ tourne un peu, il doit se voir plus que le point.
const pop = (el) =>
  anim(el, [{ transform: `scale(0) rotate(${el.classList.contains("ind--at") ? -90 : 0}deg)` }, { transform: "none" }], { duration: 560, easing: EASE.pop });

// Un compteur ou un nom change : la nouvelle valeur monte à la place de l'ancienne.
const tick = (el) => anim(el, [{ transform: "translateY(60%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 260 });

// « Non lu » se trace depuis le centre : c'est ici que la lecture reprend.
function drawSep(el) {
  for (const pseudoElement of ["::before", "::after"]) anim(el, [{ transform: "scaleX(0)" }, { transform: "none" }], { duration: 480, delay: 80, pseudoElement });
}

// Mon message part du champ de saisie ; celui d'un autre sort de son avatar.
function messageIn(el) {
  const bubble = el.querySelector(".bubble");
  if (el.classList.contains("msg--me"))
    return anim(el, [{ transform: "translateY(56px)", opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: "none" }], { duration: 420, easing: EASE.land });
  anim(el.querySelector(".ava"), [{ transform: "scale(0)" }, { transform: "none" }], { duration: 420, easing: EASE.pop });
  anim(el.querySelector(".msg__by"), [{ opacity: 0 }, { opacity: 1 }], { delay: 120 });
  bubble.style.transformOrigin = "0 100%";
  anim(bubble, [{ transform: "scale(.4)", opacity: 0 }, { opacity: 1, offset: 0.35 }, { transform: "none" }], { duration: 440, easing: EASE.land, delay: 60 });
  flashMention(el);
}

// On me cite : mon nom s'allume une fois, pour que l'œil tombe dessus.
function flashMention(box) {
  const all = box.querySelectorAll(".msg:not(.msg--me) .mention--me, .mention--me");
  const el = all[all.length - 1];
  if (!el || el.closest(".msg--me")) return;
  const lit = { backgroundColor: "var(--red-soft)", boxShadow: "0 0 0 3px var(--red-soft)" };
  const off = { backgroundColor: "transparent", boxShadow: "0 0 0 3px transparent" };
  anim(el, [off, { ...lit, offset: 0.2 }, { ...lit, offset: 0.6 }, off], { duration: 1500, delay: 260, easing: "ease" });
}

// La cloche sonne quand le suivi s'active, et retombe quand il s'arrête.
const ring = (el, on = true) =>
  anim(
    el,
    (on ? [0, 16, -13, 9, -6, 3, 0] : [-14, 5, 0]).map((d) => ({ transform: `rotate(${d}deg)`, transformOrigin: "50% 10%" })),
    { duration: on ? 700 : 320, easing: "ease-in-out" },
  );

// Transformation qui ramène un élément sur une cible (modale née d'un dépôt, qui repart vers sa section).
function toward(el, target) {
  if (!target) return { transform: "translateY(10px) scale(.97)", opacity: 0 };
  const a = el.getBoundingClientRect();
  const x = target.left + target.width / 2 - (a.left + a.width / 2);
  const y = target.top + target.height / 2 - (a.top + a.height / 2);
  return { transform: `translate(${x}px, ${y}px) scale(.2)`, opacity: 0 };
}
