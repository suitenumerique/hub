// Proto jetable : interactions seulement, aucune donnée réelle, aucun réseau.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => s.replace(/ ([?!:;])/g, "\u00a0$1").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const ic = (name, size = 16) => ICONS[name].replace(/width="[^"]*" height="[^"]*"/, `width="${size}" height="${size}" aria-hidden="true"`);
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const clock = () => new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

const state = {
  active: "wg",
  filter: false,
  seen: new Set(), // discussions gardées visibles tant que le filtre est actif
  collapsed: new Set(),
  pending: null, // discussion en attente du nom de sa nouvelle section
  panel: { open: false, thread: null, filters: { unread: false, me: false, followed: false }, seen: new Set() },
  prefs: { desktop: true, sound: "none", email: false, theme: "system", split: false },
  now: 100,
};

/* ================= Règles ================= */
const threadsOf = (c) => c.messages.filter((x) => x.thread).map((x) => ({ root: x, t: x.thread }));
const mentionsMe = (msg) => msg.from !== "me" && msg.text.includes("@{me}");

// Suivi : auteur, a répondu, mentionné, ou niveau « Tous les messages ». Un choix explicite l'emporte.
const isFollowed = (c, root) =>
  root.thread.followed ??
  (root.from === "me" || root.thread.replies.some((r) => r.from === "me" || mentionsMe(r)) || c.level === "all");

const threadUnread = (c, root) => (c.level === "mute" ? 0 : root.thread.unread);
const threadMentions = (c, root) => (c.level === "mute" ? 0 : root.thread.mentions);
const pendingThreads = (c) =>
  threadsOf(c).filter(({ root }) => threadMentions(c, root) || (threadUnread(c, root) && isFollowed(c, root)));

function indicator(c) {
  if (c.level === "mute") return "mute";
  const threads = pendingThreads(c);
  if (c.mention || threads.some(({ root }) => threadMentions(c, root))) return "at";
  if (c.unread || c.manual || threads.length) return "dot";
  if (c.draft && c.id !== state.active) return "draft";
  return "";
}
const isUnread = (c) => ["at", "dot"].includes(indicator(c));

const personalOf = (id) => SECTIONS.find((s) => s.chats.includes(id));
function defaultSections() {
  const rest = Object.values(CHATS)
    .filter((c) => !personalOf(c.id))
    .sort((a, b) => (a.level === "mute") - (b.level === "mute") || b.ts - a.ts);
  const ids = (f) => rest.filter(f).map((c) => c.id);
  return state.prefs.split
    ? [
        { id: "dms", name: "Messages privés", auto: true, chats: ids((c) => c.kind !== "group") },
        { id: "groups", name: "Groupes", auto: true, chats: ids((c) => c.kind === "group") },
      ]
    : [{ id: "other", name: "Autres discussions", auto: true, chats: ids(() => true) }];
}

function moveChat(id, sectionId, beforeId = null, o = {}) {
  if (beforeId !== id) {
    for (const s of SECTIONS) s.chats = s.chats.filter((x) => x !== id);
    const target = SECTIONS.find((s) => s.id === sectionId);
    if (target) {
      const at = beforeId ? target.chats.indexOf(beforeId) : -1;
      target.chats.splice(at < 0 ? target.chats.length : at, 0, id);
    }
  }
  renderSide({ hero: ["c-" + id], ...o });
}
function moveSection(id, beforeId, o = {}) {
  if (id !== beforeId) {
    const s = SECTIONS.splice(SECTIONS.findIndex((x) => x.id === id), 1)[0];
    const at = beforeId ? SECTIONS.findIndex((x) => x.id === beforeId) : SECTIONS.length;
    SECTIONS.splice(at, 0, s);
  }
  renderSide(o);
}

/* ================= Rendu ================= */
function avatar(p, grey) {
  if (p.img) return `<img class="ava" src="assets/${p.img}" alt="">`;
  return `<span class="ava ${grey ? "ava--grey" : ""}" style="background:var(--c--contextuals--background--palette--${p.color}--primary)">${p.ini}</span>`;
}
function chatAvatar(c) {
  if (c.kind === "dm") return avatar(PEOPLE[c.who]);
  if (c.kind === "multi") return `<span class="ava" style="background:var(--c--contextuals--background--palette--purple--primary)">${ic("Shared")}</span>`;
  return `<span class="ava" style="background:${c.bg}"><img src="assets/${c.emoji}" alt=""></span>`;
}
const IND = {
  at: ["ind--at", () => ic("At", 14), "Mention non lue"],
  dot: ["ind--dot", () => "", "Non lu"],
  mute: ["", () => ic("Mute", 14), "Notifications coupées"],
  draft: ["", () => ic("Edit", 14), "Brouillon"],
};
const indHtml = (k, key = "") => (k ? `<span class="ind ${IND[k][0]}" ${key && `data-key="i-${key}-${k}"`} role="img" aria-label="${IND[k][2]}">${IND[k][1]()}</span>` : "");
const moreBtn = (label) => `<button class="btn btn--s more" data-more aria-label="${label}">${ic("More")}</button>`;

function visibleChats(s) {
  const chats = s.chats.map((id) => CHATS[id]);
  if (!state.filter) return chats;
  return chats.filter((c) => {
    if (c.level === "mute") return false;
    if (isUnread(c)) state.seen.add(c.id);
    return state.seen.has(c.id);
  });
}

function renderSide(o = {}) {
  const all = [...SECTIONS, ...defaultSections()];
  const html = all
    .map((s) => {
      const chats = visibleChats(s);
      if (!chats.length && (state.filter || s.auto)) return "";
      const closed = state.collapsed.has(s.id);
      const at = closed && s.chats.some((id) => indicator(CHATS[id]) === "at");
      const canEdit = !s.fixed && !s.auto;
      return `<section class="section" data-section="${s.id}" ${s.auto ? "data-auto" : ""} data-key="s-${s.id}">
        <div class="section__head ${canEdit ? "has-more" : ""}" data-key="h-${s.id}" data-flip>
          <button class="section__title" data-toggle aria-expanded="${!closed}"><span data-tick>${esc(s.name)}</span>${ic("ChevronDown")}</button>
          <span class="slot">${at ? indHtml("at", "h-" + s.id) : ""}${canEdit ? moreBtn("Actions de la section") : ""}</span>
        </div>
        ${closed ? "" : chats.map(rowHtml).join("") || `<p class="section__empty" data-key="e-${s.id}" data-flip>Glissez une discussion ici</p>`}
      </section>`;
    })
    .join("");
  const list = $("#list");
  const headOf = (id) => $(`[data-key="h-${id}"]`, list)?.getBoundingClientRect();

  flip(list, html || `<div class="side__empty" data-key="empty" data-flip>${ic("BadgeCheck", 32)}Vous avez lu tous vos messages !</div>`, {
    ...o,
    enter(el, before) {
      // Déplier : les discussions sortent de leur titre
      const head = o.opened && el.dataset.chat && headOf(o.opened);
      if (head) {
        const r = el.getBoundingClientRect();
        return anim(el, [{ transform: `translateY(${(head.top - r.top) * 0.6}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 340, easing: EASE.land });
      }
      // Replier : le @ d'une discussion remonte sur le titre, la mention n'est pas perdue
      if (o.closed && el.classList.contains("ind")) {
        const from = all.find((s) => s.id === o.closed).chats.map((id) => before.get(`i-${id}-at`)).find(Boolean);
        if (!from) return;
        const dy = from.top - el.getBoundingClientRect().top;
        const end = el.closest(".section__head").matches(":hover") ? 0 : 1;
        anim(el.parentNode.querySelector(".more"), [{ opacity: 0 }, { opacity: 0, offset: 0.85 }, {}], { duration: 620 });
        return anim(el, [{ transform: `translateY(${dy}px)`, opacity: 1 }, { transform: "none", opacity: 1, offset: 0.6 }, { transform: "scale(1.35)", opacity: 1, offset: 0.72 }, { transform: "none", opacity: 1, offset: 0.85 }, { opacity: end }], { duration: 620 });
      }
    },
    leave(el, r) {
      // Replier, ou ranger dans une section repliée : la discussion rentre dans le titre
      const s = el.dataset.chat && all.find((x) => x.chats.includes(el.dataset.chat));
      const head = s && state.collapsed.has(s.id) && headOf(s.id);
      if (!head) return;
      if (o.closed) $(".ind--at", el)?.remove();
      exit(el, r, [{ opacity: 1 }, o.closed ? { opacity: 0, offset: 0.45 } : {}, { opacity: 0, transform: `translate(${head.left - r.left}px, ${(head.top - r.top) * (o.closed ? 0.6 : 1)}px) scale(${o.closed ? 1 : 0.6})` }], { duration: o.closed ? 200 : 300, easing: EASE.out });
      return true;
    },
  });
  $("#filter").classList.toggle("is-on", state.filter);
  $("#filter").setAttribute("aria-pressed", state.filter);
  $("#filter").dataset.tip = state.filter ? "Afficher toutes les discussions ⌘U" : "Afficher les non lus ⌘U";
}
function rowHtml(c) {
  const k = indicator(c);
  return `<div class="row ${c.id === state.active ? "is-active" : ""} ${isUnread(c) ? "is-unread" : ""} ${state.pending === c.id ? "is-source" : ""}" data-chat="${c.id}" data-key="c-${c.id}" data-flip>
    <button class="row__open">${chatAvatar(c)}<span class="row__name">${esc(c.name)}</span></button>
    <span class="slot">${indHtml(k, c.id)}${moreBtn("Actions de la discussion")}</span>
  </div>`;
}

const fmt = (text) =>
  esc(text).replace(/@\{(\w+)\}/g, (_, id) => `<span class="mention ${id === "me" ? "mention--me" : ""}">${avatar(PEOPLE[id])}${PEOPLE[id].name}</span>`);
const plain = (text) => text.replace(/@\{(\w+)\}/g, (_, id) => "@" + PEOPLE[id].name);

function countLabel(c, root) {
  const n = plural(root.thread.replies.length, "réponse", "réponses");
  const at = threadMentions(c, root);
  const un = threadUnread(c, root);
  if (at) return { kind: "mention", text: `${n} • ${plural(at, "mention", "mentions")}` };
  if (un) return { kind: "unread", text: `${n} • ${plural(un, "non lue", "non lues")}` };
  return { kind: "", text: n };
}

function msgHtml(c, msg, inThread) {
  const me = msg.from === "me";
  let thread = "";
  if (!inThread && msg.thread?.replies.length) {
    const l = countLabel(c, msg);
    const cls = l.kind === "unread" && !isFollowed(c, msg) ? "quiet" : l.kind;
    thread = `<button class="tbtn ${cls ? "tbtn--" + cls : ""}" data-thread="${msg.id}" data-key="b-${msg.id}">${ic("ArrowCornerDownRight")}<span data-tick>${l.text}</span></button>`;
  }
  return `<div class="msg ${me ? "msg--me" : ""}" data-msg="${msg.id}" data-key="m-${msg.id}" data-flip>
    ${me ? "" : `<span class="msg__by">${PEOPLE[msg.from].name} • ${msg.t}</span>`}
    <div class="msg__line">${me ? "" : avatar(PEOPLE[msg.from])}<div class="bubble">${fmt(msg.text)}</div>
      ${inThread ? "" : `<button class="btn btn--s" data-msgmore aria-label="Actions du message">${ic("More")}</button>`}</div>
    ${me ? `<span class="msg__time">${msg.t}</span>` : ""}${thread}
  </div>`;
}
function listHtml(c, messages, newCount, inThread) {
  const at = newCount ? messages.length - newCount : -1;
  return messages.map((x, i) => (i === at ? `<div class="newsep" data-key="sep" data-flip>Non lu</div>` : "") + msgHtml(c, x, inThread)).join("");
}

function renderHead() {
  const c = CHATS[state.active];
  patch($("#head"), `
    <div class="pill"><button class="btn btn--name" id="chatMenu" aria-haspopup="menu">${chatAvatar(c)}${esc(c.name)}${ic("ChevronDown")}</button></div>
    <div class="pill"><button class="btn ${state.panel.open ? "is-on" : ""}" id="threadsBtn" data-tip="Fils de réponses" aria-pressed="${state.panel.open}">${ic("Thread", 24)}</button></div>`);
}
let shownChat;
let stick = true; // rester calé en bas quand la hauteur change
function renderMsgs(scroll) {
  const c = CHATS[state.active];
  const el = $("#msgs");
  const html = listHtml(c, c.messages, c.newCount || 0);
  const settle = () => (scroll || stick) && (el.scrollTop = el.scrollHeight);
  if (shownChat === c.id) return flip(el, html, { settle });
  // Changer de discussion est trop fréquent pour être animé
  shownChat = c.id;
  el.innerHTML = html;
  settle();
  if ($(".newsep", el)) drawSep($(".newsep", el));
}
function renderBanner() {
  const c = CHATS[state.active];
  const list = pendingThreads(c);
  const at = list.reduce((n, { root }) => n + threadMentions(c, root), 0);
  const box = $("#bannerbox");
  const instant = box.dataset.chat !== c.id;
  box.dataset.chat = c.id;
  box.inert = !list.length;
  if (list.length) {
    const label = plural(list.length, "fil de réponses non lu", "fils de réponses non lus") + (at ? ` • ${plural(at, "mention", "mentions")}` : "");
    $("#banner").classList.toggle("has-mention", at > 0);
    box.classList.remove("is-done");
    patch($("#banner"), `<button class="banner__open" data-banner="open">${ic("ArrowCornerDownRight")}<span data-tick>${label}</span></button>
      <button data-banner="read">${ic("CircleCheck")}Marquer comme lu</button>`);
  }
  if (instant) box.style.transition = "none";
  box.classList.toggle("is-open", list.length > 0);
  if (instant) (box.offsetHeight, (box.style.transition = ""));
}

// Ouvrir un fil = avancer d'un cran, revenir à la liste = reculer.
function mountView(key, cls, html, settle) {
  const el = $("#panel");
  const old = $(".pview:not(.is-out)", el);
  if (old?.dataset.view === key) {
    flip(old, html, { settle });
    return old;
  }
  const view = document.createElement("div");
  view.className = "pview " + cls;
  view.dataset.view = key;
  view.innerHTML = html;
  const [chatWas, was] = (old?.dataset.view || "").split("/");
  const [chat, now] = key.split("/");
  const travel = old && el.dataset.open === "true" && chatWas === chat;
  const dir = now === "list" ? -1 : was === "list" ? 1 : 0;
  if (old) {
    old.classList.add("is-out");
    $("#answer", old)?.removeAttribute("id");
  }
  dir < 0 ? el.prepend(view) : el.append(view);
  settle?.();
  if (!travel) old?.remove();
  else {
    const x = (n) => ({ transform: `translateX(${n}%)` });
    const o = { duration: 320, fill: "both" };
    anim(view, dir ? [x(dir > 0 ? 100 : -30), x(0)] : [{ opacity: 0 }, { opacity: 1 }], { ...o, fill: "backwards" });
    anim(old, dir ? [x(0), x(dir > 0 ? -30 : 100)] : [{ opacity: 1 }, { opacity: 1 }], o).done.then(() => old.remove());
  }
  if ($(".newsep", view)) drawSep($(".newsep", view));
  return view;
}

function renderPanel(scroll) {
  const { open, thread, filters } = state.panel;
  const el = $("#panel");
  const kept = $("#answer")?.value || "";
  const focused = document.activeElement?.id === "answer";
  const c = CHATS[state.active];
  const root = thread && c.messages.find((x) => x.id === thread);
  $("#panelcol").classList.toggle("is-open", open);
  el.inert = !open;
  if (!open) return (el.dataset.open = false);
  const close = `<button class="btn" data-panel="close" aria-label="Fermer">${ic("XMark", 24)}</button>`;

  if (root) {
    const f = isFollowed(c, root);
    const html = `<div class="panel__head">
        <div><button class="btn" data-panel="back" aria-label="Retour aux fils de réponses">${ic("ArrowLeft", 24)}</button><h2>Fil de réponses</h2></div>
        <div><button class="btn ${f ? "is-on" : ""}" data-panel="follow" aria-pressed="${f}" data-tip="${f ? "Ne plus suivre ce fil" : "Suivre ce fil"}">${ic(f ? "Bell" : "BellOff", 24)}</button>${close}</div>
      </div>
      <div class="panel__scroll">${msgHtml(c, root, true)}${listHtml(c, root.thread?.replies || [], root.thread?.newCount || 0, true)}</div>
      <div class="field"><textarea id="answer" rows="1" placeholder="Répondre"></textarea>
        <button class="btn btn--s btn--brand" data-panel="send" aria-label="Envoyer" ${kept ? "" : "disabled"}>${ic("ArrowUp")}</button></div>`;
    const fresh = $(".pview:not(.is-out)", el)?.dataset.view !== `${c.id}/${root.id}`;
    const view = mountView(`${c.id}/${root.id}`, "pview--thread", html, () => {
      const box = $(".pview:not(.is-out) .panel__scroll", el);
      if (box && (scroll || fresh)) box.scrollTop = box.scrollHeight;
    });
    el.dataset.open = true;
    // Suivi modifié, y compris parce qu'on vient de répondre
    if (view._followed !== undefined && view._followed !== f) ring($("[data-panel=follow] svg", view), f);
    view._followed = f;
    $("#answer").value = kept;
    if (scroll || focused) $("#answer").focus({ preventScroll: true });
    return;
  }

  const all = threadsOf(c).filter(({ t }) => t.replies.length).reverse();
  const list = all.filter(({ root: r, t }) => {
    if (filters.unread) {
      if (threadUnread(c, r) || threadMentions(c, r)) state.panel.seen.add(r.id);
      if (!state.panel.seen.has(r.id)) return false;
    }
    return (!filters.me || t.replies.some(mentionsMe) || mentionsMe(r)) && (!filters.followed || isFollowed(c, r));
  });
  const chip = (id, icon, label) => `<button class="chip ${filters[id] ? "is-on" : ""}" data-chip="${id}" aria-pressed="${filters[id]}">${icon}${label}</button>`;
  const empty = all.length
    ? `<div class="panel__empty">Aucun fil ne correspond à ces filtres.<button data-panel="clear">Effacer les filtres</button></div>`
    : `<div class="panel__empty">Aucun fil de réponses pour le moment</div>`;
  mountView(`${c.id}/list`, "", `<div class="panel__head"><h2>Fils de réponses</h2>${close}</div>
    <div class="chips">${chip("unread", "<i></i>", "Non lu")}${chip("me", ic("At"), "Me cite")}${chip("followed", ic("Bell"), "Suivi")}</div>
    ${list.length ? `<div class="threads">${list.map(({ root: r }) => threadItem(c, r)).join("")}</div>` : empty}`);
  el.dataset.open = true;
}
function threadItem(c, r) {
  const l = countLabel(c, r);
  const f = isFollowed(c, r);
  const ind = l.kind === "mention" ? "at" : l.kind === "unread" && f ? "dot" : "";
  return `<button class="titem ${f ? "" : "is-muted"}" data-thread="${r.id}" data-key="t-${r.id}" data-flip>
    <span class="titem__body">
      <span class="titem__by">${avatar(PEOPLE[r.from], !f)}<b>${PEOPLE[r.from].name}</b><small>${r.t}</small></span>
      <p>${esc(plain(r.text))}</p>
      <span class="titem__count ${l.kind ? "c-" + l.kind : ""}">${ic("ArrowCornerDownRight")}<span data-tick>${l.text}</span></span>
    </span>${ind ? indHtml(ind, r.id) : `<span class="ind"></span>`}</button>`;
}

function renderChat(scroll) {
  renderHead();
  renderMsgs(scroll);
  renderBanner();
  renderPanel();
}
const renderAll = () => (renderSide(), renderChat());

/* ================= Actions ================= */
function readChat(c) {
  c.newCount = c.unread;
  c.unread = 0;
  c.mention = c.manual = false;
}
function readThreads(c) {
  for (const { t } of threadsOf(c)) t.unread = t.mentions = 0;
}
function openChat(id) {
  if (id !== state.active) {
    CHATS[state.active].newCount = 0;
    state.active = id;
    state.panel.thread = null; // le panneau et ses filtres restent ouverts
    state.panel.seen.clear();
  }
  const cited = CHATS[id].mention;
  readChat(CHATS[id]);
  $("#input").value = CHATS[id].draft;
  renderSide();
  renderChat(true);
  if (cited) flashMention($("#msgs"));
  $("#input").focus({ preventScroll: true });
}
function openThread(id) {
  const root = CHATS[state.active].messages.find((x) => x.id === id);
  root.thread ??= th([]);
  root.thread.newCount = root.thread.unread;
  const cited = root.thread.mentions > 0;
  if (state.panel.filters.unread && root.thread.unread) state.panel.seen.add(id);
  root.thread.unread = root.thread.mentions = 0;
  state.panel.open = true;
  state.panel.thread = id;
  if ($("#answer")) $("#answer").value = "";
  renderAll();
  renderPanel(true);
  if (cited) flashMention($(".pview:not(.is-out)"));
}
function setFilter(on) {
  state.filter = on;
  state.seen.clear();
  // Activer : les lus s'effacent, puis le reste se resserre. Désactiver : on écarte, puis les lus reviennent.
  renderSide(on ? { moveDelay: 90 } : { enterDelay: 140 });
}
function send() {
  const text = $("#input").value.trim();
  if (!text) return;
  const c = CHATS[state.active];
  c.messages.push(m("me", clock(), text));
  c.ts = ++state.now;
  c.draft = $("#input").value = "";
  c.newCount = 0;
  renderSide(personalOf(c.id) ? {} : { hero: ["c-" + c.id] });
  renderChat(true);
}
function sendAnswer() {
  const text = $("#answer").value.trim();
  if (!text) return;
  const root = CHATS[state.active].messages.find((x) => x.id === state.panel.thread);
  root.thread.replies.push(m("me", clock(), text));
  root.thread.followed = true; // répondre = suivre
  root.thread.newCount = 0;
  $("#answer").value = "";
  renderAll();
  renderPanel(true);
}

/* ================= Menus ================= */
let closeMenu = () => {};
function openMenu(at, items, owner) {
  closeMenu();
  const menus = [];
  owner?.classList.add("menu-open");
  const build = (list, x, y, parentRect) => {
    const el = document.createElement("div");
    el.className = "menu";
    el.setAttribute("role", "menu");
    const depth = menus.length;
    list.forEach((it) => {
      if (it === "-") return el.append(document.createElement("hr"));
      const b = document.createElement("button");
      b.setAttribute("role", "menuitem");
      b.innerHTML = `${it.icon ? ic(it.icon) : ""}<span>${esc(it.label)}</span>${it.sub ? ic("ChevronRight") : it.checked ? ic("Checkmark") : ""}`;
      b.disabled = !!it.disabled;
      b.classList.toggle("is-checked", !!it.checked);
      const openSub = () => {
        if (b.classList.contains("is-open")) return;
        trim(depth + 1);
        $$(".is-open", el).forEach((o) => o.classList.remove("is-open"));
        if (!it.sub) return;
        b.classList.add("is-open");
        const r = b.getBoundingClientRect();
        build(it.sub, r.right - 2, r.top - 1, r);
      };
      b.onpointerenter = openSub;
      b.onclick = () => {
        if (it.sub) return openSub();
        closeMenu();
        it.run?.();
      };
      el.append(b);
    });
    $("#layer").append(el);
    menus.push(el);
    const r = el.getBoundingClientRect();
    if (x + r.width > innerWidth - 8) x = parentRect ? parentRect.left - r.width + 2 : innerWidth - r.width - 8;
    if (y + r.height > innerHeight - 8) y = innerHeight - r.height - 8;
    el.style.left = x + "px";
    el.style.top = y + "px";
    // Le menu s'ouvre depuis ce qu'on a cliqué
    const o = parentRect || { left: at.x, top: at.y, height: 0 };
    el.style.transformOrigin = `${Math.max(0, Math.min(r.width, o.left - x))}px ${o.top + o.height / 2 - y}px`;
    anim(el, [{ transform: "scale(.88)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 150 });
  };
  const trim = (n) =>
    menus.splice(n).forEach((el) => {
      el.classList.add("is-out");
      anim(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 90, fill: "both" }).done.then(() => el.remove());
    });
  const out = (e) => !e.target.closest?.(".menu") && closeMenu();
  closeMenu = () => {
    trim(0);
    owner?.classList.remove("menu-open");
    removeEventListener("pointerdown", out, true);
    closeMenu = () => {};
  };
  addEventListener("pointerdown", out, true);
  build(items, at.x, at.y);
}
const under = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.bottom + 4 };
};

const LEVELS = [
  ["all", "Tous les messages", "BellRing"],
  ["mentions", "Mentions & suivis", "Bell"],
  ["mute", "Aucune", "Mute"],
];
function chatMenuItems(c) {
  const cur = personalOf(c.id);
  const unread = isUnread(c);
  return [
    {
      label: unread ? "Marquer comme lu" : "Marquer comme non lu",
      icon: "Eye",
      disabled: c.level === "mute",
      run: () => {
        if (unread) (readChat(c), (c.newCount = 0), readThreads(c));
        else c.manual = true;
        renderAll();
      },
    },
    "-",
    {
      label: "Notifications",
      icon: LEVELS.find((l) => l[0] === c.level)[2],
      sub: LEVELS.map(([id, label, icon]) => ({ label, icon, checked: c.level === id, run: () => ((c.level = id), renderAll()) })),
    },
    "-",
    {
      label: "Déplacer vers une section",
      icon: "ArrowRight",
      sub: [
        ...SECTIONS.map((s) => ({ label: s.name, checked: s === cur, disabled: s === cur, run: () => moveChat(c.id, s.id) })),
        "-",
        { label: "Nouvelle section", icon: "Plus", run: () => newSection(c.id) },
      ],
    },
    ...(cur ? [{ label: "Retirer de la section", icon: "Minus", run: () => moveChat(c.id, null) }] : []),
  ];
}
function sectionMenuItems(s) {
  const customs = SECTIONS.filter((x) => !x.fixed);
  const i = customs.indexOf(s);
  return [
    { label: "Renommer", icon: "Edit", run: () => sectionModal({ title: "Renommer la section", value: s.name, cta: "Renommer", from: sectionRect(s.id), done: (v) => ((s.name = v), renderSide(), sectionRect(s.id)) }) },
    "-",
    { label: "Monter", icon: "ArrowUp", disabled: i === 0, run: () => moveSection(s.id, customs[i - 1].id) },
    { label: "Descendre", icon: "ArrowDown", disabled: i === customs.length - 1, run: () => moveSection(s.id, customs[i + 2]?.id) },
    "-",
    { label: "Supprimer", icon: "Trash", run: () => (SECTIONS.splice(SECTIONS.indexOf(s), 1), renderSide({ hero: s.chats.map((id) => "c-" + id) })) },
  ];
}

/* ================= Modales ================= */
function modal(cls, html, { from, onClose } = {}) {
  closeModal();
  const o = document.createElement("div");
  o.className = "overlay";
  o.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true">${html}<button class="btn modal__x" data-x aria-label="Fermer">${ic("XMark")}</button></div>`;
  o.onclick = (e) => (e.target === o || e.target.closest("[data-x]")) && closeModal();
  o._onClose = onClose;
  $("#layer").append(o);
  const box = $(".modal", o);
  anim(o, [{ backgroundColor: "transparent" }, {}], { duration: 260 });
  anim(box, [toward(box, from), { opacity: 1, offset: 0.4 }, { transform: "none" }], { duration: from ? 440 : 260, easing: from ? EASE.land : EASE.out });
  return o;
}
// to : là où va ce qu'on vient de valider. Sinon la modale repart d'où elle vient.
function closeModal(to) {
  const o = $(".overlay:not(.is-out)");
  if (!o) return;
  o.classList.add("is-out");
  o.inert = true;
  const back = o._onClose?.();
  const box = $(".modal", o);
  anim(o, [{}, { backgroundColor: "transparent" }], { duration: 240, fill: "both" });
  anim(box, [{ transform: "none", opacity: 1 }, toward(box, to || back)], { duration: to || back ? 260 : 160, easing: EASE.in, fill: "both" }).done.then(() => o.remove());
}
const sectionRect = (id) => $(`[data-key="h-${id}"]`, $("#list"))?.getBoundingClientRect();
const chatRect = (id) => $(`[data-key="c-${id}"]`, $("#list"))?.getBoundingClientRect();

// done() applique le changement et rend la position du résultat
function sectionModal({ title, text, value = "", cta, done, from, onClose }) {
  const o = modal("", `<form><h2>${title}</h2>${text ? `<p>${text}</p>` : ""}
    <input type="text" placeholder="Nom de la section" maxlength="40" aria-label="Nom de la section">
    <button class="wide wide--brand">${cta}</button><button type="button" class="wide" data-x>Annuler</button></form>`, { from, onClose: onClose || (() => from) });
  const input = $("input", o);
  const ok = $(".wide--brand", o);
  const sync = () => (ok.disabled = !input.value.trim());
  input.value = value;
  input.oninput = sync;
  sync();
  input.focus({ preventScroll: true });
  input.select();
  $("form", o).onsubmit = (e) => {
    e.preventDefault();
    if (!input.value.trim() || o.inert) return;
    closeModal(done(input.value.trim()));
  };
}
// La discussion reste en attente à sa place : Créer l'envoie dans la section, Annuler la rétablit.
function newSection(chatId, from = chatRect(chatId)) {
  state.pending = chatId;
  renderSide();
  sectionModal({
    title: "Nouvelle section",
    text: "Créez une section pour organiser vos discussions.",
    cta: "Créer",
    from,
    onClose() {
      if (!state.pending) return;
      state.pending = null;
      renderSide();
      return chatRect(chatId);
    },
    done(name) {
      const id = "s" + ++uid;
      state.pending = null;
      SECTIONS.push({ id, name, chats: [] });
      moveChat(chatId, id, null, { settle: () => $(`[data-section="${id}"]`).scrollIntoView({ block: "nearest" }) });
      return sectionRect(id);
    },
  });
}

function openPrefs(tab = "notifs") {
  const p = state.prefs;
  const o = modal("prefs", `<div class="prefs__nav"><h2>Préférences</h2></div><div class="prefs__body"></div>`);
  const tabs = { notifs: "Notifications", look: "Apparence", crypto: "Chiffrement" };
  const opts = (list, v) => list.map(([id, l]) => `<option value="${id}" ${id === v ? "selected" : ""}>${l}</option>`).join("");
  const sw = (key, label, text) => `<label class="switch"><input type="checkbox" role="switch" data-pref="${key}" ${p[key] ? "checked" : ""}><span>${label}<small>${text}</small></span></label>`;
  const draw = () => {
    $(".prefs__nav", o).innerHTML = `<h2>Préférences</h2>` + Object.entries(tabs).map(([id, l]) => `<button data-tab="${id}" class="${id === tab ? "is-on" : ""}">${l}</button>`).join("");
    const off = p.desktop ? "" : "disabled";
    patch($(".prefs__body", o), `<div class="prefs__tab" data-key="${tab}"><h2>${tabs[tab]}</h2>` + {
      notifs: `${sw("desktop", "Autoriser les notifications sur le bureau", "Vous recevrez des notifications en fonction des paramètres de chacune de vos discussions.")}
        <button class="outline" data-example ${off}>${ic("Bell", 20)}Afficher un exemple</button>
        <div class="prefs__line">Sons des notifications<select data-pref="sound" ${off}>${opts([["none", "Aucun"], ["soft", "Discret"], ["bright", "Clair"]], p.sound)}</select></div>
        <hr>${sw("email", "Recevoir les notifications par e-mail", "Chaque jour, vous recevrez un e-mail avec les notifications non lues de vos discussions.")}`,
      look: `<div class="prefs__line">Thème de l’application<select data-pref="theme">${opts([["system", "Paramètre du système"], ["light", "Clair"], ["dark", "Sombre"]], p.theme)}</select></div>
        <hr>${sw("split", "Afficher les messages privés et les groupes séparément", "Divise la section « Autres discussions » en deux. Vos favoris et sections personnalisées restent inchangés.")}`,
      crypto: `<p>Hors proto.</p>`,
    }[tab] + "</div>");
  };
  draw();
  o.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tab]");
    if (t) ((tab = t.dataset.tab), draw());
    if (e.target.closest("[data-example]")) (ring($("[data-example] svg", o)), notify(CHATS.anabelle, "Anabelle Dupontel", "Voici à quoi ressemble une notification."));
  });
  o.addEventListener("change", (e) => {
    const key = e.target.dataset.pref;
    p[key] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    if (key === "sound") beep();
    if (key === "theme") applyTheme();
    if (key === "split") renderSide();
    if (key === "desktop") draw();
  });
}
const darkMq = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const t = state.prefs.theme;
  document.documentElement.classList.toggle("cunningham-theme--dark", t === "dark" || (t === "system" && darkMq.matches));
}
darkMq.addEventListener("change", applyTheme);

/* ================= Notifications simulées ================= */
let audio;
function beep() {
  if (state.prefs.sound === "none" || !state.prefs.desktop) return;
  audio ??= new AudioContext();
  const f = state.prefs.sound === "soft" ? [440, 554] : [784, 1046];
  f.forEach((hz, i) => {
    const o = audio.createOscillator();
    const g = audio.createGain();
    const t = audio.currentTime + i * 0.12;
    o.frequency.value = hz;
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.26);
  });
}
function notify(c, title, text, go) {
  const el = document.createElement("button");
  el.className = "notif";
  el.innerHTML = `${chatAvatar(c)}<span><b>${esc(title)}</b><span>${esc(text)}</span></span>`;
  const box = $("#notifs");
  const shift = (change) => {
    const was = new Map([...box.children].map((x) => [x, x.getBoundingClientRect().top]));
    change();
    for (const [x, top] of was) if (x.isConnected && x !== el) anim(x, [{ transform: `translateY(${top - x.getBoundingClientRect().top}px)` }, { transform: "none" }], { duration: 360, easing: EASE.land });
  };
  const away = () => {
    if (!el.isConnected || el.parentNode !== box) return;
    const r = el.getBoundingClientRect();
    shift(() => el.remove());
    exit(el, r, [{ transform: "none" }, { transform: "translateX(calc(100% + 24px))" }], { duration: 220 });
  };
  el.onclick = () => (away(), go?.());
  shift(() => box.prepend(el));
  anim(el, [{ transform: "translateX(calc(100% + 24px))" }, { transform: "none" }], { duration: 480, easing: EASE.land });
  setTimeout(away, 5000 * Math.max(1, MOTION.k));
  beep();
}

function simulate(kind) {
  const c = CHATS[$("#simChat").value];
  const mention = kind.toLowerCase().includes("mention");
  const inThread = kind.startsWith("reply");
  const from = c.members[Math.floor(Math.random() * c.members.length)];
  const text = (mention ? "@{me} " : "") + SIM_TEXTS[Math.floor(Math.random() * SIM_TEXTS.length)];
  const msg = m(from, clock(), text);
  const here = c.id === state.active;
  let root, reading, followed;

  if (inThread) {
    const threads = threadsOf(c);
    root = here && state.panel.thread ? c.messages.find((x) => x.id === state.panel.thread) : (threads.find(({ root: r }) => isFollowed(c, r)) || threads.at(-1))?.root;
    if (!root) (root = c.messages.at(-1)).thread = th([]);
    root.thread.replies.push(msg);
    if (mention) root.thread.followed = null; // une mention remet le suivi automatique
    followed = isFollowed(c, root);
    reading = here && state.panel.open && state.panel.thread === root.id;
    if (!reading) (root.thread.unread++, (root.thread.mentions += mention));
  } else {
    c.messages.push(msg);
    reading = here;
    if (!here) (c.unread++, (c.mention ||= mention));
  }
  c.ts = ++state.now;
  renderSide(personalOf(c.id) ? {} : { hero: ["c-" + c.id] }); // elle remonte en tête de sa liste
  renderChat(here && !inThread);
  if (reading && inThread) renderPanel(true);

  const wants = c.level === "all" ? !inThread || followed : c.level === "mentions" && (mention || (inThread && followed));
  const why =
    c.level === "mute" ? "discussion réglée sur « Aucune »."
    : !state.prefs.desktop ? "désactivées dans les préférences."
    : reading ? "vous lisez déjà cette discussion."
    : inThread && !followed ? "ce fil n'est pas suivi."
    : !wants ? "réglage « Mentions & suivis »."
    : "";
  $("#simLog").textContent = why ? `Pas de notification : ${why}` : "Notification envoyée.";
  if (!why)
    notify(c, c.kind === "dm" ? c.name : `${PEOPLE[from].name} · ${c.name}`, (inThread ? "Fil : " : "") + plain(text), () => {
      openChat(c.id);
      if (root) openThread(root.id);
    });
}

/* ================= Glisser-déposer ================= */
let justDragged = false;
$("#list").addEventListener("pointerdown", (e) => {
  if (e.button || e.pointerType === "touch" || e.target.closest("[data-more]")) return;
  const row = e.target.closest(".row");
  const head = e.target.closest(".section__head.has-more");
  if (!row && !head) return;
  const src = row || head;
  const start = { x: e.clientX, y: e.clientY };
  const r = src.getBoundingClientRect();
  const id = row ? row.dataset.chat : head.closest(".section").dataset.section;
  const list = $("#list");
  let ghost, line, target, raf, last;

  const begin = () => {
    closeMenu();
    ghost = src.cloneNode(true);
    ghost.classList.add("ghost");
    ghost.classList.remove("is-active");
    document.body.append(ghost);
    line = document.createElement("div");
    line.className = "dropline";
    line.hidden = true;
    list.append(line);
    (row || head.closest(".section")).classList.add("is-source");
    document.body.classList.add("is-dragging");
    if (row) $("#side").classList.add("is-dragging-chat");
    const tick = () => {
      const b = list.getBoundingClientRect();
      if (last.y < b.top + 24 && last.y > b.top - 10) list.scrollTop -= 6;
      if (last.y > b.bottom - 24) list.scrollTop += 6;
      raf = requestAnimationFrame(tick);
    };
    tick();
  };
  // La ligne glisse d'une place à l'autre et les voisines s'écartent : on voit où ça va se poser
  const showLine = (y, prev, next) => {
    line.classList.toggle("is-still", line.hidden);
    line.hidden = y == null;
    if (y != null) line.style.top = y + "px";
    $$(".part-up, .part-down", list).forEach((x) => x !== prev && x !== next && x.classList.remove("part-up", "part-down"));
    prev?.classList.add("part-up");
    next?.classList.add("part-down");
  };
  const aim = () => {
    target = null;
    $$(".is-target", list).forEach((x) => x.classList.remove("is-target"));
    $("#dropzone").classList.remove("is-over");
    ghost.classList.remove("is-over-zone");
    let y = null, prev, next;
    try {
      find();
    } finally {
      showLine(y, prev, next);
    }
    function find() {
    const side = $("#side").getBoundingClientRect();
    if (last.x > side.right + 40) return;

    if (!row) {
      const customs = $$(".section:not([data-auto])", list).slice(1);
      if (!customs.length) return;
      const after = customs.find((s) => {
        const b = s.getBoundingClientRect();
        return last.y < b.top + b.height / 2;
      });
      target = { before: after?.dataset.section ?? null };
      const end = customs.at(-1);
      y = after ? after.offsetTop - 8 : end.offsetTop + end.offsetHeight + 8;
      return;
    }

    const z = $("#dropzone").getBoundingClientRect();
    if (last.y >= z.top - 6 && last.y <= z.bottom + 6) {
      $("#dropzone").classList.add("is-over");
      ghost.classList.add("is-over-zone");
      target = { create: true };
      return;
    }
    if (last.y < z.top) return;
    const dist = (s) => {
      const b = s.getBoundingClientRect();
      return Math.max(b.top - last.y, last.y - b.bottom, 0);
    };
    const sec = $$(".section", list).sort((a, b) => dist(a) - dist(b))[0];
    if (!sec) return;
    if ("auto" in sec.dataset) {
      if (!personalOf(id)) return;
      sec.classList.add("is-target");
      target = { section: null };
      return;
    }
    const rows = $$(".row", sec);
    next = rows.find((x) => {
      const b = x.getBoundingClientRect();
      return last.y < b.top + b.height / 2;
    });
    target = { section: sec.dataset.section, before: next?.dataset.chat ?? null };
    const end = rows.at(-1) || sec;
    y = next ? next.offsetTop - 2 : end.offsetTop + end.offsetHeight + 2;
    prev = next ? rows[rows.indexOf(next) - 1] : rows.at(-1);
    }
  };
  const move = (ev) => {
    last = { x: ev.clientX, y: ev.clientY };
    if (!ghost) {
      if (Math.hypot(last.x - start.x, last.y - start.y) < 5) return;
      begin();
    }
    ghost.style.transform = `translate(${r.left + last.x - start.x}px, ${r.top + last.y - start.y}px)`;
    aim();
  };
  const end = (drop) => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    removeEventListener("pointercancel", cancel);
    removeEventListener("keydown", key, true);
    if (!ghost) return;
    cancelAnimationFrame(raf);
    const landing = ghost.getBoundingClientRect();
    const zone = $("#dropzone").getBoundingClientRect();
    line.remove();
    document.body.classList.remove("is-dragging");
    $("#side").classList.remove("is-dragging-chat");
    $("#dropzone").classList.remove("is-over");
    justDragged = true;
    setTimeout(() => (justDragged = false));

    if (drop && target?.create) {
      // La discussion est absorbée par la zone, la modale en sort
      ghost.classList.remove("is-over-zone");
      exit(ghost, landing, [{ opacity: 1 }, toward(ghost, zone)], { duration: 200 }) ?? ghost.remove();
      return newSection(id, zone);
    }
    ghost.remove();
    // Posée ou annulée, elle repart de sous le curseur
    const o = { from: { [(row ? "c-" : "h-") + id]: landing }, hero: [(row ? "c-" : "h-") + id] };
    if (!drop || !target) return renderSide(o);
    if (!row) moveSection(id, target.before, o);
    else moveChat(id, target.section, target.before, o);
  };
  const up = () => end(true);
  const cancel = () => end(false);
  const key = (ev) => ev.key === "Escape" && (ev.stopPropagation(), end(false));
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", cancel);
  addEventListener("keydown", key, true);
});
$("#list").addEventListener("dragstart", (e) => e.preventDefault());

/* ================= Événements ================= */
$("#list").addEventListener("click", (e) => {
  if (justDragged) return;
  const row = e.target.closest(".row");
  const sec = e.target.closest(".section");
  const more = e.target.closest("[data-more]");
  if (more && row) return openMenu(under(more), chatMenuItems(CHATS[row.dataset.chat]), row);
  if (more) return openMenu(under(more), sectionMenuItems(SECTIONS.find((s) => s.id === sec.dataset.section)), more.closest(".section__head"));
  if (row) return openChat(row.dataset.chat);
  if (e.target.closest("[data-toggle]")) {
    const id = sec.dataset.section;
    const closed = state.collapsed.has(id);
    closed ? state.collapsed.delete(id) : state.collapsed.add(id);
    renderSide(closed ? { opened: id } : { closed: id });
  }
});
$("#list").addEventListener("contextmenu", (e) => {
  const row = e.target.closest(".row");
  const head = e.target.closest(".section__head.has-more");
  if (!row && !head) return;
  e.preventDefault();
  const at = { x: e.clientX, y: e.clientY };
  if (row) openMenu(at, chatMenuItems(CHATS[row.dataset.chat]), row);
  else openMenu(at, sectionMenuItems(SECTIONS.find((s) => s.id === head.closest(".section").dataset.section)), head);
});
$("#filter").onclick = () => setFilter(!state.filter);
$("#account").onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  openMenu({ x: r.left, y: r.top - 38 }, [{ label: "Préférences", icon: "Settings", run: () => openPrefs() }]);
};

$("#chat").addEventListener("click", (e) => {
  const on = (s) => e.target.closest(s);
  const c = CHATS[state.active];
  const p = state.panel;
  if (on("#chatMenu")) return openMenu(under(on("#chatMenu")), chatMenuItems(c));
  if (on("#threadsBtn")) return ((p.open = !p.open), (p.thread = null), renderHead(), renderPanel());
  if (on("[data-thread]")) return openThread(on("[data-thread]").dataset.thread);
  if (on("[data-msgmore]")) {
    const msg = on(".msg");
    return openMenu(under(on("[data-msgmore]")), [
      { label: "Répondre", icon: "Reply", run: () => openThread(msg.dataset.msg) },
      { label: "Copier", icon: "Copy", run: () => navigator.clipboard?.writeText($(".bubble", msg).textContent).catch(() => {}) },
    ], msg);
  }
  if (on("[data-chip]")) {
    const k = on("[data-chip]").dataset.chip;
    p.filters[k] = !p.filters[k];
    p.seen.clear();
    return renderPanel();
  }
  const banner = on("[data-banner]")?.dataset.banner;
  if (banner === "read") {
    // La coche répond, puis le bandeau rentre derrière le champ
    anim($("[data-banner=read] svg"), [{ transform: "scale(.5)" }, { transform: "none" }], { duration: 420, easing: EASE.pop });
    $("#bannerbox").classList.add("is-done");
    return (readThreads(c), renderAll());
  }
  if (banner === "open") {
    const list = pendingThreads(c);
    if (list.length === 1) return openThread(list[0].root.id);
    Object.assign(p, { open: true, thread: null });
    return (renderHead(), renderPanel());
  }
  const action = on("[data-panel]")?.dataset.panel;
  if (action === "close") return (Object.assign(p, { open: false, thread: null }), renderHead(), renderPanel());
  if (action === "back") return ((p.thread = null), renderPanel());
  if (action === "clear") return ((p.filters = { unread: false, me: false, followed: false }), renderPanel());
  if (action === "send") return sendAnswer();
  if (action === "follow") {
    const root = c.messages.find((x) => x.id === p.thread);
    root.thread.followed = !isFollowed(c, root);
    return renderAll();
  }
  if (on("#send")) send();
});
$("#chat").addEventListener("input", (e) => {
  if (e.target.id === "input") CHATS[state.active].draft = e.target.value;
  if (e.target.id === "answer") $("[data-panel=send]").disabled = !e.target.value.trim();
});
$("#chat").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.target.tagName !== "TEXTAREA") return;
  e.preventDefault();
  e.target.id === "input" ? send() : sendAnswer();
});
addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "u") (e.preventDefault(), setFilter(!state.filter));
  if (e.key === "Escape") $(".menu:not(.is-out)") ? closeMenu() : closeModal();
});

// Bulles d'aide
let tip;
addEventListener("pointerover", (e) => {
  tip?.remove();
  const el = e.target.closest?.("[data-tip]");
  if (!el || document.body.classList.contains("is-dragging")) return;
  tip = document.createElement("div");
  tip.className = "tip";
  tip.textContent = el.dataset.tip;
  document.body.append(tip);
  const r = el.getBoundingClientRect();
  const w = tip.offsetWidth;
  tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  tip.style.top = (r.bottom + 34 > innerHeight ? r.top - 30 : r.bottom + 6) + "px";
});
addEventListener("pointerdown", () => tip?.remove());

/* ================= Démarrage ================= */
$$("[data-ic]").forEach((b) => {
  b.innerHTML = ic(b.dataset.ic, +b.dataset.size || 16);
  if (b.dataset.tip) b.setAttribute("aria-label", b.dataset.tip);
});
$$("[data-off]").forEach((b) => (b.dataset.tip = (b.dataset.tip ? b.dataset.tip + " · " : "") + "hors proto"));
$("#simChat").innerHTML = Object.values(CHATS).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
$("#simChat").value = "produit";
$$("[data-sim]").forEach((b) => (b.onclick = () => simulate(b.dataset.sim)));
$("#speed").value = MOTION.k;
$("#speed").onchange = (e) => setMotion(+e.target.value);
$("#msgs").addEventListener("scroll", (e) => (stick = e.target.scrollHeight - e.target.scrollTop - e.target.clientHeight < 40));
new ResizeObserver(() => stick && ($("#msgs").scrollTop = $("#msgs").scrollHeight)).observe($("#msgs"));
$("#reset").onclick = () => location.reload();
applyTheme();
openChat("wg");
