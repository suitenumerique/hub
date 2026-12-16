// Données fictives du proto. Recharger la page remet tout à zéro.
const PEOPLE = {
  me: { name: "Amandine Salambo", img: "me.png" },
  mathias: { name: "Mathias Paco", img: "mathias.png" },
  didier: { name: "Didier Salambo", ini: "DS", color: "orange" },
  anabelle: { name: "Anabelle Dupontel", ini: "AD", color: "yellow" },
  edmond: { name: "Edmond Notron", ini: "EN", color: "brand" },
  andre: { name: "André Campan", ini: "AC", color: "purple" },
  jean: { name: "Jean Dustaff", ini: "JD", color: "green" },
  berangere: { name: "Bérangère Becker", ini: "BB", color: "blue-1" },
  camille: { name: "Camille Roy", ini: "CR", color: "orange" },
};

// @{id} dans un texte = mention de la personne.
let uid = 0;
const m = (from, t, text, thread) => ({ id: "m" + ++uid, from, t, text, thread });
// followed : null = règle automatique, true / false = choix explicite.
const th = (replies, o = {}) => ({ id: "t" + ++uid, replies, unread: 0, mentions: 0, followed: null, ...o });

const CHATS = {
  didier: {
    name: "Didier Salambo", kind: "dm", who: "didier", ts: 50,
    messages: [
      m("didier", "09:02", "Bonjour ! Tu passes au bureau jeudi ?"),
      m("me", "09:10", "Oui, toute la journée."),
      m("didier", "09:11", "Parfait, on déjeune ensemble."),
    ],
  },
  wg: {
    name: "Groupe de travail", kind: "group", emoji: "tree.svg", bg: "rgb(194,219,187)", ts: 90,
    members: ["anabelle", "edmond", "mathias"],
    messages: [
      m("mathias", "09:12", "Le compte rendu de lundi est en ligne, dites-moi s'il manque quelque chose.",
        th([m("anabelle", "09:20", "Relu, rien à ajouter."), m("mathias", "09:21", "Merci !")])),
      m("edmond", "09:40", "Qui peut relire l'annexe budgétaire ?",
        th([
          m("mathias", "09:44", "Je peux regarder demain."),
          m("edmond", "09:45", "Top, merci."),
          m("mathias", "10:02", "C'est fait, trois remarques mineures."),
          m("edmond", "10:05", "Corrigé."),
        ], { unread: 2 })),
      m("anabelle", "10:09", "Et côté sécurité et RGPD pour cette mission ?",
        th([
          m("anabelle", "10:15", "J'ai déposé le périmètre révisé dans le dossier partagé, avec la partie conservation des données."),
          m("me", "10:23", "Merci Anabelle. Sur le 3.2 : tu as suivi la durée recommandée par la DINUM ou la plus courte ?"),
          m("edmond", "10:24", "Alignée sur la DINUM : 5 ans au lieu de 3. J'ai ajouté une note de bas de page."),
          m("anabelle", "10:26", "Parfait. La DPO va sûrement poser la question."),
          m("anabelle", "10:35", "Je le cite dans la note que je prépare pour jeudi."),
        ], { unread: 1 })),
      m("me", "10:38", "Je propose de réunir tout le monde jeudi à 14 h.",
        th([
          m("mathias", "10:40", "OK pour moi."),
          m("edmond", "10:41", "Pareil."),
          m("anabelle", "10:44", "@{me} tu peux réserver la salle ?"),
        ], { unread: 1, mentions: 1 })),
      m("anabelle", "10:52", "Bonne idée. Je rédige une courte note, tu en penses quoi @{me} ? Et @{mathias}, tu peux lancer le compte rendu ?"),
      m("me", "10:55", "Ça marche. @{mathias} je t'envoie le modèle."),
    ],
  },
  anabelle: {
    name: "Anabelle Dupontel", kind: "dm", who: "anabelle", ts: 88, unread: 2, mention: true,
    messages: [
      m("me", "Hier", "Je t'envoie la version finale ce soir.",
        th([m("anabelle", "Hier", "Bien reçue."), m("me", "Hier", "Super.")])),
      m("anabelle", "10:30", "Tout est validé de mon côté."),
      m("anabelle", "10:31", "@{me} tu peux prévenir le cabinet ?"),
    ],
  },
  fichiers: {
    name: "Équipe Fichiers", kind: "group", emoji: "jellyfish.svg", bg: "rgba(79,95,255,.25)", ts: 80,
    members: ["jean", "edmond"],
    messages: [
      m("jean", "08:50", "La recette du partage de dossiers commence aujourd'hui.",
        th([
          m("edmond", "08:58", "Je prends les droits d'accès."),
          m("jean", "09:30", "@{me} tu peux couvrir les liens publics ?"),
        ], { unread: 2, mentions: 1 })),
      m("edmond", "09:05", "Les comptes de test sont prêts."),
    ],
  },
  amnet: {
    name: "Groupe AMnet", kind: "group", emoji: "dino.svg", bg: "rgba(80,208,159,.28)", ts: 95, level: "mute",
    members: ["andre", "berangere"],
    messages: [
      m("andre", "10:50", "Maintenance prévue ce soir à 22 h."),
      m("berangere", "10:51", "Noté."),
    ],
  },
  andre: {
    name: "André Campan, Edmond Notron", kind: "multi", ts: 85, unread: 1,
    members: ["andre", "edmond"],
    messages: [
      m("me", "Hier", "Je vous mets tous les deux dans la boucle."),
      m("andre", "10:12", "Merci ! Je regarde le dossier et je reviens vers vous."),
    ],
  },
  jean: {
    name: "Jean Dustaff", kind: "dm", who: "jean", ts: 40,
    messages: [m("jean", "Hier", "Le lien de la démo : tout fonctionne."), m("me", "Hier", "Merci Jean !")],
  },
  berangere: {
    name: "Bérangère Becker", kind: "dm", who: "berangere", ts: 30, draft: "Bonjour Bérangère, je voulais te demander",
    messages: [m("berangere", "Lundi", "On se cale un point cette semaine ?")],
  },
  produit: {
    name: "Équipe Produit", kind: "group", emoji: "party.svg", bg: "rgba(207,135,89,.4)", ts: 86, unread: 2,
    members: ["berangere", "mathias"],
    messages: [
      m("me", "09:00", "La version est en ligne !"),
      m("mathias", "10:18", "Bravo à tous."),
      m("berangere", "10:19", "Premiers retours très positifs."),
    ],
  },
  support: {
    name: "Support utilisateurs", kind: "group", emoji: "thumbdown.svg", bg: "rgba(253,204,79,.4)", ts: 60,
    members: ["didier", "jean"],
    messages: [m("didier", "08:15", "Deux tickets ouverts ce matin, rien d'urgent.")],
  },
  camille: {
    name: "Camille Roy", kind: "dm", who: "camille", ts: 70,
    messages: [m("camille", "08:30", "Je t'ai partagé le planning."), m("me", "08:34", "Bien reçu, merci.")],
  },
  duo: {
    name: "Mathias Paco, Jean Dustaff", kind: "multi", ts: 55,
    members: ["mathias", "jean"],
    messages: [m("jean", "Hier", "On garde ce fil pour préparer la démo ?"), m("mathias", "Hier", "Oui.")],
  },
  ufo: {
    name: "Enquête OVNI", kind: "group", emoji: "robot.svg", bg: "rgba(198,164,184,.5)", ts: 20,
    members: ["edmond", "andre"],
    messages: [m("edmond", "Lundi", "Toujours aucune trace.")],
  },
};

// Niveau par défaut : message privé à deux = tous les messages, sinon mentions et suivis.
for (const [id, c] of Object.entries(CHATS)) {
  c.id = id;
  c.level ??= c.kind === "dm" ? "all" : "mentions";
  c.unread ??= 0;
  c.mention ??= false;
  c.draft ??= "";
  c.members ??= [c.who];
}

const SECTIONS = [
  { id: "fav", name: "Favoris", chats: ["didier", "wg"], fixed: true },
  { id: "s1", name: "Projets", chats: ["anabelle", "fichiers", "amnet"] },
  { id: "s2", name: "Cabinet", chats: ["andre", "jean", "berangere"] },
];

const SIM_TEXTS = ["Je viens de mettre à jour le document.", "Quelqu'un a cinq minutes ?", "C'est bon de mon côté.", "On en reparle cet après-midi ?"];
