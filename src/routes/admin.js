// Tableau de bord /admin : vue d'ensemble, lectures en direct (pause, message),
// visiteurs (fiche, ban), bans, demandes de titres, réglages du site, équipe et
// journal des actions. Réservé à l'admin principal (ADMIN_DISCORD_IDS) et aux
// modérateurs ; seul l'admin principal gère les modérateurs.
// Tout texte affiché passe par e(). Toutes les actions sont des POST vérifiés
// côté serveur (droits + origine), puis redirigées (303) avec un message.
import express from "express"
import * as db from "../db.js"
import { fiche } from "../heiwa.js"
import { IMG } from "../media.js"
import { REGLAGES, detailReglage, rafraichir, tousLesReglages } from "../reglages.js"
import { avatarUrl, e, page } from "../render.js"
import { avatarVisiteur, nomVisiteur } from "../visiteur.js"

export const adminRouter = express.Router()

// --- Droits -------------------------------------------------------------------

/**
 * Admin principal : identifiants Discord de ADMIN_DISCORD_IDS (séparés par des virgules).
 * Seul l'admin principal gère les modérateurs.
 */
export function estAdmin(user) {
  if (!user?.id) return false
  const ids = String(process.env.ADMIN_DISCORD_IDS ?? "").split(",").map((id) => id.trim()).filter((id) => /^\d{5,32}$/.test(id))
  return ids.includes(String(user.id))
}

// Liste des modérateurs gardée 30 s en mémoire (vidée à chaque ajout ou retrait).
let cacheModerateurs = null
let cacheModerateursDate = 0
export function oublierModerateurs() {
  cacheModerateurs = null
}

/** Modérateur : mêmes droits que l'admin sur /admin, sauf gérer les modérateurs. */
export async function estModerateur(user) {
  if (!user?.id) return false
  if (!cacheModerateurs || Date.now() - cacheModerateursDate > 30_000) {
    cacheModerateurs = new Set(await db.idsModerateurs())
    cacheModerateursDate = Date.now()
  }
  return cacheModerateurs.has(String(user.id))
}

/** Accès au panneau admin : admin principal ou modérateur. */
export async function aAccesAdmin(user) {
  return estAdmin(user) || await estModerateur(user).catch(() => false)
}

/** Compte de l'équipe (admin ou modérateur) : jamais bannissable. */
const estEquipe = async (userId) => Boolean(userId) && await aAccesAdmin({ id: String(userId) })

// Tout ce qui est sous /admin : 404 pour les autres (on ne révèle pas que la page existe).
adminRouter.use(async (req, res, next) => {
  if (!await aAccesAdmin(req.user)) {
    return res.status(404).send(page({
      titre: "Page introuvable",
      user: req.user,
      chemin: req.originalUrl,
      corps: `<main class="page page-etroite"><p class="code-erreur">404</p><h1>Page introuvable</h1></main>`,
    }))
  }
  res.set("Cache-Control", "no-store")
  next()
})

/** Origine (Origin ou Referer) présente et égale à ce site : exigée pour chaque action. */
function memeOrigine(req) {
  try {
    return new URL(req.get("origin") || req.get("referer") || "").host === req.get("host")
  } catch {
    return false
  }
}

function refuser(req, res, texte) {
  return res.status(403).send(page({
    titre: "Accès refusé",
    user: req.user,
    chemin: req.originalUrl,
    corps: `<main class="page page-etroite"><p class="code-erreur">403</p><h1>Accès refusé</h1><p>${e(texte)}</p></main>`,
  }))
}

const gardeEquipe = (req, res, next) => (memeOrigine(req) ? next() : refuser(req, res, "Cette action doit être lancée depuis le panneau admin."))
const gardeAdminPrincipal = (req, res, next) => (estAdmin(req.user) && memeOrigine(req)
  ? next()
  : refuser(req, res, "Seul l'admin principal peut gérer les modérateurs."))

/** Redirection après une action, avec un message (clé de MESSAGES) et une ancre. */
const retour = (res, chemin, code, ancre = "") => res.redirect(303, `${chemin}${chemin.includes("?") ? "&" : "?"}ok=${encodeURIComponent(code)}${ancre ? `#${ancre}` : ""}`)

const journal = (req, action, cible, details = "") => db.journaliser(req.user.id, action, cible, details).catch(() => {})

// --- Mise en forme ------------------------------------------------------------

const fmtDuree = (secondes) => {
  const s = Math.max(0, Math.round(Number(secondes) || 0))
  if (s < 60) return `${s} s`
  const minutes = Math.floor(s / 60)
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`
}

const fmtDate = (valeur) => new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
}).format(new Date(valeur))

const fmtNombre = (n) => new Intl.NumberFormat("fr-FR").format(Number(n) || 0)

function ilYa(valeur) {
  const secondes = Math.max(0, (Date.now() - new Date(valeur).getTime()) / 1000)
  if (secondes < 90) return "à l'instant"
  if (secondes < 3600) return `il y a ${Math.round(secondes / 60)} min`
  if (secondes < 86400) return `il y a ${Math.round(secondes / 3600)} h`
  return `il y a ${Math.round(secondes / 86400)} j`
}

function dans(valeur) {
  const secondes = (new Date(valeur).getTime() - Date.now()) / 1000
  if (secondes <= 0) return "expiré"
  if (secondes < 3600) return `encore ${Math.max(1, Math.round(secondes / 60))} min`
  if (secondes < 86400) return `encore ${Math.round(secondes / 3600)} h`
  return `encore ${Math.round(secondes / 86400)} j`
}

const VISITEUR = /^[a-f0-9]{32,64}$/
const sansAccents = (texte) => String(texte ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

/** Nom affiché d'une ligne (session, visiteur) : pseudo Discord ou prénom stable. */
const nomDe = (l) => (l.user_id ? e(l.username ?? "Compte supprimé") : e(nomVisiteur(l.visitor)))

function avatar(l, taille = 28) {
  return l.user_id
    ? `<img class="adm-avatar" src="${e(avatarUrl({ id: l.user_id, avatar: l.avatar }, 64))}" alt="" width="${taille}" height="${taille}" loading="lazy">`
    : `<img class="adm-avatar" src="${e(avatarVisiteur(l.visitor))}" alt="" width="${taille}" height="${taille}" loading="lazy">`
}

const badgeType = (l) => (l.user_id ? `<span class="adm-badge adm-badge-discord">Discord</span>` : `<span class="adm-badge">Sans compte</span>`)

const lienFiche = (visiteur) => `/admin/v/${encodeURIComponent(visiteur)}`

/** Fiches TMDB des lignes (en cache via fiche(), une requête par titre distinct). */
async function fiches(lignes) {
  const cles = [...new Set(lignes.map((l) => `${l.media_type}:${l.tmdb_id}`))]
  const resultats = await Promise.all(cles.map(async (cle) => {
    const [type, id] = cle.split(":")
    const media = await fiche(type, Number(id)).catch(() => null)
    return [cle, { titre: media?.titre ?? media?.title ?? media?.name ?? `#${id}`, poster: media?.poster_path ?? null, backdrop: media?.backdrop_path ?? null }]
  }))
  return new Map(resultats)
}

function outilsTitres(infos) {
  const code = (l) => (l.media_type === "tv" && Number(l.season) > 0 ? `S${String(l.season).padStart(2, "0")}E${String(l.episode).padStart(2, "0")}` : "")
  const titreDe = (l) => infos.get(`${l.media_type}:${l.tmdb_id}`)?.titre ?? `#${l.tmdb_id}`
  const hrefDe = (l) => (l.media_type === "tv" && Number(l.season) > 0 ? `/serie/${l.tmdb_id}/${l.season}/${l.episode}` : `/${l.media_type === "tv" ? "serie" : "film"}/${l.tmdb_id}`)
  const quoi = (l) => `<a href="${hrefDe(l)}">${e(titreDe(l))}</a>${code(l) ? ` <small>${code(l)}</small>` : ""}`
  const affiche = (l, taille = "w185", largeur = 46) => {
    const p = infos.get(`${l.media_type}:${l.tmdb_id}`)?.poster
    return p
      ? `<img class="adm-affiche" src="${IMG}${taille}${e(p)}" alt="" width="${largeur}" height="${Math.round(largeur * 1.5)}" loading="lazy">`
      : `<span class="adm-affiche adm-affiche-vide" style="width:${largeur}px;height:${Math.round(largeur * 1.5)}px"></span>`
  }
  const pourcent = (l) => (l.duration > 0 ? Math.min(100, Math.round((l.position / l.duration) * 100)) : null)
  return { code, titreDe, hrefDe, quoi, affiche, pourcent }
}

// --- Messages après une action ------------------------------------------------

const MESSAGES = {
  pause: "Pause envoyée : le lecteur la reçoit au prochain signal (15 s maximum).",
  message: "Message envoyé : il s'affiche au prochain signal du lecteur (15 s maximum).",
  ban: "Bannissement appliqué (actif partout en moins de 20 s).",
  deban: "Bannissement levé.",
  reglage: "Réglage enregistré (appliqué partout en moins de 20 s).",
  ajoute: "Modérateur ajouté.",
  retire: "Modérateur retiré.",
  deja: "Cette personne est déjà modératrice.",
  invalide: "Identifiant Discord invalide : c'est un nombre de 17 à 20 chiffres (clic droit sur le profil › Copier l'identifiant).",
  admin: "Cette personne est déjà admin principal.",
  introuvable: "Élément introuvable ou déjà traité.",
  equipe: "Impossible : on ne bannit pas un membre de l'équipe.",
  vide: "Choisis au moins une cible (compte, appareil ou IP).",
  erreur: "L'action n'a pas pu être enregistrée (base de données injoignable ?).",
  valeur: "Valeur refusée : vérifie le format.",
}

// --- Gabarit du tableau de bord -------------------------------------------------

const ICONES = {
  accueil: '<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  direct: '<circle cx="12" cy="12" r="3"/><path d="M6.3 6.3a8 8 0 0 0 0 11.4M17.7 6.3a8 8 0 0 1 0 11.4"/>',
  visiteurs: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
  bans: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
  demandes: '<path d="M4 5h16v11H8l-4 4z"/><path d="M9 10h6"/>',
  reglages: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  equipe: '<path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  journal: '<path d="M6 3h11a1 1 0 0 1 1 1v17l-3-2-3 2-3-2-3 2V4a1 1 0 0 1 1-1z"/><path d="M9 8h6M9 12h6"/>',
}
const icone = (nom) => `<svg class="adm-ico" viewBox="0 0 24 24" aria-hidden="true">${ICONES[nom]}</svg>`

const MENU = [
  { cle: "accueil", lien: "/admin", libelle: "Vue d'ensemble" },
  { cle: "direct", lien: "/admin/direct", libelle: "En direct" },
  { cle: "visiteurs", lien: "/admin/visiteurs", libelle: "Visiteurs" },
  { cle: "bans", lien: "/admin/bans", libelle: "Bannissements" },
  { cle: "demandes", lien: "/admin/demandes", libelle: "Demandes" },
  { cle: "reglages", lien: "/admin/reglages", libelle: "Réglages du site" },
  { cle: "equipe", lien: "/admin/equipe", libelle: "Équipe" },
  { cle: "journal", lien: "/admin/journal", libelle: "Journal" },
]

/**
 * Page du tableau de bord : menu latéral + contenu. `compteurs` ajoute une
 * pastille aux entrées du menu (en direct, bans).
 */
async function tableau(req, res, { actif, titre, sousTitre = "", actions = "", contenu }) {
  const [enDirect, bans] = await Promise.all([
    db.sessionsEnCours().then((l) => l.length).catch(() => null),
    db.bansActifs().then((l) => l.length).catch(() => null),
  ])
  const pastilles = { direct: enDirect, bans }
  const message = MESSAGES[String(req.query.ok ?? "")]
  const role = estAdmin(req.user) ? "Admin principal" : "Modérateur"
  res.send(page({
    titre: `${titre} · Admin`,
    user: req.user,
    chemin: req.originalUrl,
    nomPage: "admin",
    scripts: ["/app.js", "/admin.js"],
    corps: `<div class="adm">
      <aside class="adm-menu" aria-label="Tableau de bord">
        <div class="adm-moi">
          <img class="adm-avatar" src="${e(avatarUrl(req.user, 64))}" alt="" width="36" height="36">
          <span><b>${e(req.user.username ?? "Équipe")}</b><small>${role}</small></span>
        </div>
        <nav>
          ${MENU.map((m) => `<a href="${m.lien}" class="adm-lien${m.cle === actif ? " on" : ""}"${m.cle === actif ? ' aria-current="page"' : ""}>
            ${icone(m.cle)}<span>${e(m.libelle)}</span>${pastilles[m.cle] ? `<span class="adm-pastille${m.cle === "direct" ? " adm-pastille-direct" : ""}">${pastilles[m.cle]}</span>` : ""}
          </a>`).join("")}
        </nav>
        <a class="adm-lien adm-retour" href="/">‹ Retour au site</a>
      </aside>
      <main class="adm-contenu" id="contenu">
        <header class="adm-entete">
          <div><h1>${e(titre)}</h1>${sousTitre ? `<p>${sousTitre}</p>` : ""}</div>
          ${actions ? `<div class="adm-entete-actions">${actions}</div>` : ""}
        </header>
        ${message ? `<p class="adm-flash" role="status">${e(message)}</p>` : ""}
        ${contenu}
      </main>
    </div>`,
  }))
}

const carteChiffre = (valeur, libelle, detail = "", ton = "") => `<div class="adm-kpi${ton ? ` adm-kpi-${ton}` : ""}">
  <span class="adm-kpi-libelle">${libelle}</span>
  <b>${valeur}</b>
  ${detail ? `<small>${detail}</small>` : ""}
</div>`

const vide = (texte) => `<p class="adm-vide">${texte}</p>`

/** Formulaires d'action sur un lecteur (pause, message). */
function actionsLecteur(visiteur, { compact = false } = {}) {
  return `<div class="adm-actions-lecteur">
    <form method="post" action="/admin/lecteur/pause">
      <input type="hidden" name="visiteur" value="${e(visiteur)}">
      <button class="adm-btn" type="submit">⏸ Pause</button>
    </form>
    <form class="adm-form-message" method="post" action="/admin/lecteur/message">
      <input type="hidden" name="visiteur" value="${e(visiteur)}">
      <label class="sr-only" for="msg-${e(visiteur.slice(0, 12))}">Message à afficher sur son lecteur</label>
      <input id="msg-${e(visiteur.slice(0, 12))}" class="adm-champ" name="message" maxlength="300" required placeholder="${compact ? "Message…" : "Envoyer un message sur son écran…"}" autocomplete="off">
      <label class="adm-case"><input type="checkbox" name="pause" value="1"> + pause</label>
      <button class="adm-btn" type="submit">Envoyer</button>
    </form>
  </div>`
}

// --- Vue d'ensemble -----------------------------------------------------------

/** Histogramme SVG des heures regardées par jour (30 jours, fuseau Paris). */
function graphique(jours) {
  const parJour = new Map(jours.map((j) => [j.jour, j]))
  const liste = []
  const fmt = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" })
  for (let i = 29; i >= 0; i -= 1) {
    const cle = fmt.format(new Date(Date.now() - i * 86_400_000))
    liste.push({ cle, ...(parJour.get(cle) ?? { secondes: 0, visiteurs: 0, lectures: 0 }) })
  }
  const max = Math.max(3600, ...liste.map((j) => j.secondes))
  const L = 720
  const H = 180
  const pas = L / liste.length
  const barres = liste.map((j, i) => {
    const h = Math.max(j.secondes ? 3 : 0, Math.round((j.secondes / max) * (H - 24)))
    const [, m, d] = j.cle.split("-")
    return `<g>
      <rect x="${(i * pas + 3).toFixed(1)}" y="${H - 18 - h}" width="${(pas - 6).toFixed(1)}" height="${h}" rx="3" class="${i === liste.length - 1 ? "adm-barre adm-barre-auj" : "adm-barre"}"><title>${d}/${m} : ${fmtDuree(j.secondes)} regardées, ${j.visiteurs} visiteur${j.visiteurs > 1 ? "s" : ""}, ${j.lectures} lecture${j.lectures > 1 ? "s" : ""}</title></rect>
      ${i % 5 === 4 || i === liste.length - 1 ? `<text x="${(i * pas + pas / 2).toFixed(1)}" y="${H - 3}" text-anchor="middle">${d}/${m}</text>` : ""}
    </g>`
  }).join("")
  const total = liste.reduce((s, j) => s + j.secondes, 0)
  return `<figure class="adm-graph">
    <svg viewBox="0 0 ${L} ${H}" role="img" aria-label="Heures regardées par jour sur 30 jours : ${fmtDuree(total)} au total">
      <line x1="0" x2="${L}" y1="${H - 18}" y2="${H - 18}" class="adm-axe"/>
      ${barres}
    </svg>
    <figcaption>Pic : ${fmtDuree(max === 3600 && !liste.some((j) => j.secondes >= 3600) ? Math.max(...liste.map((j) => j.secondes)) : max)} en une journée · survole une barre pour le détail</figcaption>
  </figure>`
}

adminRouter.get("/", async (req, res, next) => {
  try {
    // Anciennes adresses : /admin?visiteur=… → fiche du visiteur.
    if (VISITEUR.test(String(req.query.visiteur ?? ""))) return res.redirect(301, lienFiche(String(req.query.visiteur)))
    const [resume, enCours, jours, top, site, journalRecents, demandes] = await Promise.all([
      db.resumeActivite(),
      db.sessionsEnCours(),
      db.activiteParJour(30),
      db.titresPopulaires(7, 8),
      db.compteursSite(),
      db.lireJournal({ limite: 6 }).catch(() => ({ lignes: [] })),
      db.titresDemandes(5).catch(() => []),
    ])
    const bans = await db.bansActifs().catch(() => [])
    const infos = await fiches([...enCours, ...top, ...demandes])
    const t = outilsTitres(infos)

    const contenu = `
      <div class="adm-kpis">
        ${carteChiffre(`<span class="adm-point-direct" aria-hidden="true"></span>${enCours.length}`, "En train de regarder", `<a href="/admin/direct">Voir en direct ›</a>`, "direct")}
        ${carteChiffre(fmtNombre(resume.visiteurs24), "Spectateurs (24 h)", `${resume.comptes24} connectés · ${resume.anonymes24} sans compte`)}
        ${carteChiffre(fmtDuree(resume.secondes24), "Regardé (24 h)", `${fmtDuree(resume.secondes7)} sur 7 jours`)}
        ${carteChiffre(fmtNombre(site.visiteurs30), "Spectateurs (30 j)", `${fmtDuree(site.secondes30)} regardées`)}
        ${carteChiffre(fmtNombre(site.comptes), "Comptes Discord", `+${site.comptes7} cette semaine`)}
        ${carteChiffre(bans.length, "Bans actifs", `<a href="/admin/bans">Gérer ›</a>`, bans.length ? "alerte" : "")}
      </div>

      <section class="adm-carte">
        <header class="adm-carte-entete"><h2>Activité sur 30 jours</h2><span class="adm-doux">Heures regardées par jour</span></header>
        ${graphique(jours)}
      </section>

      <div class="adm-grille-2">
        <section class="adm-carte">
          <header class="adm-carte-entete"><h2>Les plus regardés (7 j)</h2></header>
          ${top.length ? `<ol class="adm-classement">${top.map((l, i) => `<li>
            <span class="adm-rang">${i + 1}</span>${t.affiche(l, "w92", 34)}
            <span class="adm-classement-texte"><a href="/${l.media_type === "tv" ? "serie" : "film"}/${l.tmdb_id}">${e(t.titreDe(l))}</a><small>${fmtDuree(l.secondes)} · ${l.spectateurs} spectateur${l.spectateurs > 1 ? "s" : ""}</small></span>
          </li>`).join("")}</ol>` : vide("Pas encore de lectures cette semaine.")}
        </section>
        <div class="adm-pile">
          <section class="adm-carte">
            <header class="adm-carte-entete"><h2>Les plus demandés (30 j)</h2><a class="adm-lien-doux" href="/admin/demandes">Tout voir ›</a></header>
            ${demandes.length ? `<ol class="adm-classement">${demandes.map((l, i) => `<li>
              <span class="adm-rang">${i + 1}</span>${t.affiche(l, "w92", 34)}
              <span class="adm-classement-texte"><a href="/${l.media_type === "tv" ? "serie" : "film"}/${l.tmdb_id}">${e(t.titreDe(l))}</a><small>${l.demandes} demande${l.demandes > 1 ? "s" : ""} · ${l.personnes} personne${l.personnes > 1 ? "s" : ""}</small></span>
            </li>`).join("")}</ol>` : vide("Aucune demande de titre pour l'instant.")}
          </section>
          <section class="adm-carte">
            <header class="adm-carte-entete"><h2>Dernières actions de l'équipe</h2><a class="adm-lien-doux" href="/admin/journal">Journal ›</a></header>
            ${journalRecents.lignes.length ? `<ul class="adm-journal adm-journal-court">${journalRecents.lignes.map(ligneJournal).join("")}</ul>` : vide("Aucune action pour l'instant.")}
          </section>
        </div>
      </div>`

    await tableau(req, res, { actif: "accueil", titre: "Vue d'ensemble", sousTitre: `Bonjour ${e(req.user.username ?? "")} 👋 Voici ce qui se passe sur CineFlow.`, contenu })
  } catch (erreur) {
    next(erreur)
  }
})

// --- En direct ----------------------------------------------------------------

async function contenuDirect() {
  const [enCours, attente] = await Promise.all([db.sessionsEnCours(), db.commandesEnAttente().catch(() => [])])
  const enAttente = new Map(attente.map((c) => [c.visitor, c]))
  const infos = await fiches(enCours)
  const t = outilsTitres(infos)
  if (!enCours.length) return `<div id="adm-direct" data-rafraichir="15">${vide("Personne ne regarde quelque chose en ce moment. Cette page se met à jour toute seule.")}</div>`
  return `<div id="adm-direct" data-rafraichir="15"><ul class="adm-lives">${enCours.map((l) => {
    const p = t.pourcent(l) ?? 0
    const fond = infos.get(`${l.media_type}:${l.tmdb_id}`)?.backdrop
    const cmd = enAttente.get(l.visitor)
    return `<li class="adm-live">
      <div class="adm-live-haut"${fond ? ` style="background-image:linear-gradient(180deg,#16161acc,#16161a),url('${IMG}w780${e(fond)}')"` : ""}>
        ${t.affiche(l, "w185", 54)}
        <div class="adm-live-texte">
          <a class="adm-qui" href="${lienFiche(l.visitor)}">${avatar(l, 22)}<b>${nomDe(l)}</b></a>
          <span class="adm-live-quoi">${t.quoi(l)}</span>
          <span class="adm-barre-prog" role="img" aria-label="${p} % regardé"><span style="width:${p}%"></span></span>
          <small class="adm-doux">${t.pourcent(l) === null ? "" : `${p} % · `}${fmtDuree(l.position)} / ${fmtDuree(l.duration)} · ${ilYa(l.last_at)}</small>
          ${cmd ? `<small class="adm-attente">⏳ ${cmd.commande === "pause" ? "Pause" : "Message"} en attente de livraison</small>` : ""}
        </div>
      </div>
      <div class="adm-live-bas">
        ${actionsLecteur(l.visitor, { compact: true })}
        <a class="adm-btn adm-btn-danger" href="${lienFiche(l.visitor)}#bannir">Bannir…</a>
      </div>
    </li>`
  }).join("")}</ul></div>`
}

adminRouter.get("/direct", async (req, res, next) => {
  try {
    const contenu = await contenuDirect()
    // Rafraîchissement automatique (public/admin.js) : seulement le fragment.
    if (req.query.fragment === "1") return res.send(contenu)
    await tableau(req, res, {
      actif: "direct",
      titre: "En direct",
      sousTitre: "Les lectures en cours, mises à jour toutes les 15 secondes. La pause et les messages arrivent au prochain signal du lecteur (15 s maximum).",
      contenu,
    })
  } catch (erreur) {
    next(erreur)
  }
})

async function commande(req, res, type) {
  const visiteur = String(req.body?.visiteur ?? "")
  const message = String(req.body?.message ?? "").trim().slice(0, 300)
  const retourVers = VISITEUR.test(visiteur) && String(req.get("referer") ?? "").includes("/admin/v/") ? lienFiche(visiteur) : "/admin/direct"
  if (!VISITEUR.test(visiteur) || (type === "message" && !message)) return retour(res, retourVers, "valeur")
  // Un message avec la case « + pause » met aussi le lecteur en pause.
  const finale = type === "message" && req.body?.pause === "1" ? "pause" : type
  try {
    await db.commanderLecteur(visiteur, finale, message, req.user.id)
  } catch {
    return retour(res, retourVers, "erreur")
  }
  await journal(req, finale === "pause" ? "pause" : "message", visiteur, message)
  return retour(res, retourVers, type === "message" ? "message" : "pause")
}

adminRouter.post("/lecteur/pause", gardeEquipe, (req, res) => commande(req, res, "pause"))
adminRouter.post("/lecteur/message", gardeEquipe, (req, res) => commande(req, res, "message"))

// --- Visiteurs ----------------------------------------------------------------

const PERIODES = { "24h": { heures: 24, jours: 1, libelle: "24 h" }, "7j": { heures: 168, jours: 7, libelle: "7 jours" }, "30j": { heures: 720, jours: 30, libelle: "30 jours" } }
const QUI = { tous: "Tout le monde", comptes: "Connectés", anonymes: "Sans compte" }
const TYPES = { tous: "Films et séries", movie: "Films", tv: "Séries" }
const PAR_PAGE = 50

function lireFiltres(query) {
  const choix = (valeur, liste, defaut) => (Object.hasOwn(liste, String(valeur)) ? String(valeur) : defaut)
  return {
    q: String(query.q ?? "").trim().slice(0, 60),
    periode: choix(query.periode, PERIODES, "7j"),
    qui: choix(query.qui, QUI, "tous"),
    type: choix(query.type, TYPES, "tous"),
    page: Math.max(1, Math.min(1000, Number.parseInt(query.p, 10) || 1)),
  }
}

function urlVisiteurs(filtres, changes = {}) {
  const f = { ...filtres, ...changes }
  const params = new URLSearchParams()
  if (f.q) params.set("q", f.q)
  if (f.periode !== "7j") params.set("periode", f.periode)
  if (f.qui !== "tous") params.set("qui", f.qui)
  if (f.type !== "tous") params.set("type", f.type)
  if (f.page > 1) params.set("p", String(f.page))
  const texte = params.toString()
  return texte ? `/admin/visiteurs?${texte}` : "/admin/visiteurs"
}

adminRouter.get("/visiteurs", async (req, res, next) => {
  try {
    const filtres = lireFiltres(req.query)
    const periode = PERIODES[filtres.periode]

    // Recherche par titre : les titres vus sur la période, retrouvés par leur nom TMDB (en cache).
    let cles = []
    if (filtres.q) {
      const vus = await db.titresVus(periode.heures, 300)
      const noms = await fiches(vus)
      const cherche = sansAccents(filtres.q)
      cles = [...noms].filter(([, m]) => sansAccents(m.titre).includes(cherche)).map(([cle]) => cle)
    }

    const activite = await db.activiteParVisiteur({
      heures: periode.heures,
      qui: filtres.qui === "tous" ? null : filtres.qui,
      type: filtres.type === "tous" ? null : filtres.type,
      nom: filtres.q || null,
      cles,
      page: filtres.page,
      parPage: PAR_PAGE,
      parVisiteur: 1,
    })
    const infos = await fiches(activite.visiteurs.flatMap((v) => v.sessions))
    const t = outilsTitres(infos)
    const pages = Math.max(1, Math.ceil(activite.total / PAR_PAGE))
    const bans = await db.bansActifs().catch(() => [])
    const banni = (v) => bans.some((b) => (b.kind === "appareil" && b.valeur === v.visitor) || (b.kind === "compte" && v.user_id && b.valeur === String(v.user_id)))

    const puces = (nom, liste, actuel) => `<div class="adm-puces" role="group" aria-label="${{ periode: "Période", qui: "Visiteurs", type: "Type de titre" }[nom]}">${Object.entries(liste).map(([cle, libelle]) => {
      const valeur = typeof libelle === "string" ? libelle : libelle.libelle
      return `<a class="adm-puce${cle === actuel ? " on" : ""}" href="${e(urlVisiteurs(filtres, { [nom]: cle, page: 1 }))}"${cle === actuel ? ' aria-current="true"' : ""}>${e(valeur)}</a>`
    }).join("")}</div>`
    const filtreActif = filtres.q || filtres.qui !== "tous" || filtres.type !== "tous"

    const navPages = pages > 1 ? `<nav class="adm-pages" aria-label="Pages">
      ${filtres.page > 1 ? `<a class="adm-btn" rel="prev" href="${e(urlVisiteurs(filtres, { page: filtres.page - 1 }))}">‹ Précédent</a>` : `<span class="adm-btn" aria-disabled="true">‹ Précédent</span>`}
      <span class="adm-doux">Page ${filtres.page} / ${pages}</span>
      ${filtres.page < pages ? `<a class="adm-btn" rel="next" href="${e(urlVisiteurs(filtres, { page: filtres.page + 1 }))}">Suivant ›</a>` : `<span class="adm-btn" aria-disabled="true">Suivant ›</span>`}
    </nav>` : ""

    const lignes = activite.visiteurs.map((v) => {
      const derniere = v.sessions[0]
      return `<tr>
        <td><a class="adm-qui" href="${lienFiche(v.visitor)}">${avatar(v, 30)}<span><b>${nomDe(v)}</b>${badgeType(v)}${banni(v) ? `<span class="adm-badge adm-badge-ban">Banni</span>` : ""}</span></a></td>
        <td class="adm-col-titre">${derniere ? `${t.affiche(derniere, "w92", 26)}<span>${t.quoi(derniere)}</span>` : ""}</td>
        <td class="adm-num">${v.lectures}</td>
        <td class="adm-num">${fmtDuree(v.secondes)}</td>
        <td>${ilYa(v.last_at)}</td>
        <td class="adm-col-action"><a class="adm-btn" href="${lienFiche(v.visitor)}">Ouvrir</a></td>
      </tr>`
    }).join("")

    const contenu = `
      <section class="adm-carte">
        <form class="adm-recherche" method="get" action="/admin/visiteurs" role="search">
          <label class="sr-only" for="adm-q">Rechercher un nom, un prénom ou un titre</label>
          <input id="adm-q" class="adm-champ" type="search" name="q" value="${e(filtres.q)}" placeholder="Rechercher un pseudo, un prénom ou un titre…" maxlength="60" autocomplete="off">
          ${filtres.periode !== "7j" ? `<input type="hidden" name="periode" value="${e(filtres.periode)}">` : ""}
          ${filtres.qui !== "tous" ? `<input type="hidden" name="qui" value="${e(filtres.qui)}">` : ""}
          ${filtres.type !== "tous" ? `<input type="hidden" name="type" value="${e(filtres.type)}">` : ""}
          <button class="adm-btn adm-btn-principal" type="submit">Rechercher</button>
          ${filtreActif ? `<a class="adm-lien-doux" href="${e(urlVisiteurs({ periode: filtres.periode, qui: "tous", type: "tous", q: "", page: 1 }))}">Effacer les filtres</a>` : ""}
        </form>
        <div class="adm-puces-zone">
          ${puces("periode", PERIODES, filtres.periode)}
          ${puces("qui", QUI, filtres.qui)}
          ${puces("type", TYPES, filtres.type)}
        </div>
        ${activite.visiteurs.length ? `<div class="adm-table-zone"><table class="adm-table">
          <thead><tr><th scope="col">Personne</th><th scope="col">Dernier titre</th><th scope="col" class="adm-num">Lectures</th><th scope="col" class="adm-num">Temps</th><th scope="col">Vu</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead>
          <tbody>${lignes}</tbody>
        </table></div>${navPages}`
          : activite.total ? vide(`Cette page n'existe pas (${pages} au total). <a href="${e(urlVisiteurs(filtres, { page: 1 }))}">Revenir à la page 1</a>`)
          : vide(filtreActif ? "Personne ne correspond à ces filtres." : `Aucune lecture sur les ${periode.libelle} écoulés.`)}
      </section>`

    await tableau(req, res, {
      actif: "visiteurs",
      titre: "Visiteurs",
      sousTitre: `${fmtNombre(activite.total)} personne${activite.total > 1 ? "s" : ""} sur ${periode.libelle}. Ouvre une fiche pour voir l'historique, mettre en pause ou bannir.`,
      contenu,
    })
  } catch (erreur) {
    next(erreur)
  }
})

// --- Fiche d'un visiteur --------------------------------------------------------

const DUREES_BAN = { 1: "1 heure", 24: "24 heures", 168: "7 jours", 720: "30 jours", def: "Définitif" }

adminRouter.get("/v/:visiteur", async (req, res, next) => {
  try {
    const visiteur = String(req.params.visiteur)
    if (!VISITEUR.test(visiteur)) return next()
    const [resume, sessions, enCours, ipHash, bans] = await Promise.all([
      db.resumeVisiteur(visiteur),
      db.sessionsRecentes({ visiteur, limite: 100 }),
      db.sessionsEnCours(),
      db.ipVisiteur(visiteur).catch(() => null),
      db.bansActifs().catch(() => []),
    ])
    if (!resume) {
      return tableau(req, res, { actif: "visiteurs", titre: "Visiteur introuvable", contenu: vide("Aucune lecture enregistrée pour ce visiteur (les données sont gardées 90 jours). <a href=\"/admin/visiteurs\">Retour aux visiteurs</a>") })
    }
    const memeIp = ipHash ? await db.appareilsMemeIp(ipHash).catch(() => 0) : 0
    const appareils = resume.user_id ? await db.appareilsCompte(resume.user_id).catch(() => []) : []
    const infos = await fiches(sessions)
    const t = outilsTitres(infos)
    const direct = enCours.find((l) => l.visitor === visiteur)
    const equipe = await estEquipe(resume.user_id)
    const bansVisiteur = bans.filter((b) => (b.kind === "appareil" && b.valeur === visiteur)
      || (b.kind === "compte" && resume.user_id && b.valeur === String(resume.user_id))
      || (b.kind === "ip" && ipHash && b.valeur === ipHash))
    const nom = nomDe(resume)

    const contenu = `
      <section class="adm-carte adm-profil">
        ${avatar(resume, 72)}
        <div class="adm-profil-texte">
          <h2>${nom} ${badgeType(resume)}${direct ? `<span class="adm-badge adm-badge-direct">● En train de regarder</span>` : ""}${equipe ? `<span class="adm-badge adm-badge-equipe">Équipe</span>` : ""}</h2>
          <p class="adm-doux">${resume.user_id ? `Discord ${e(resume.user_id)} · ` : `Prénom attribué automatiquement · `}premier passage ${fmtDate(resume.premier)} · dernier ${ilYa(resume.dernier)}</p>
          <div class="adm-mini-kpis">
            <span><b>${resume.lectures}</b> lectures</span>
            <span><b>${fmtDuree(resume.secondes)}</b> regardées</span>
            <span><b>${resume.titres}</b> titres différents</span>
            <span><b>${memeIp ? memeIp : "—"}</b> appareil${memeIp > 1 ? "s" : ""} sur cette IP</span>
          </div>
        </div>
      </section>

      ${bansVisiteur.length ? `<section class="adm-carte adm-carte-alerte">
        <header class="adm-carte-entete"><h2>Bannissements actifs</h2></header>
        <ul class="adm-bans">${bansVisiteur.map(ligneBan).join("")}</ul>
      </section>` : ""}

      <div class="adm-grille-2">
        <section class="adm-carte">
          <header class="adm-carte-entete"><h2>Son lecteur</h2></header>
          ${direct ? `<p class="adm-doux">En train de regarder ${t.quoi(direct)} (${t.pourcent(direct) ?? 0} %).</p>` : `<p class="adm-doux">Pas de lecture en cours : une commande attend 10 minutes qu'il relance un titre.</p>`}
          ${actionsLecteur(visiteur)}
        </section>

        <section class="adm-carte" id="bannir">
          <header class="adm-carte-entete"><h2>Bannir</h2></header>
          ${equipe ? `<p class="adm-doux">C'est un membre de l'équipe : il ne peut pas être banni.</p>` : `<form class="adm-form-ban" method="post" action="/admin/bans" data-confirmer="Bannir ${e(nomDe(resume))} ?">
            <input type="hidden" name="visiteur" value="${e(visiteur)}">
            <fieldset>
              <legend>Cibles</legend>
              ${resume.user_id ? `<label class="adm-case"><input type="checkbox" name="cible" value="compte" checked> Compte Discord <small>(sur tous ses appareils)</small></label>` : ""}
              <label class="adm-case"><input type="checkbox" name="cible" value="appareil" checked> Cet appareil <small>(son cookie)</small></label>
              <label class="adm-case"><input type="checkbox" name="cible" value="ip"${ipHash ? " checked" : " disabled"}> Son adresse IP ${ipHash ? `<small>(${memeIp > 1 ? `bloque aussi ${memeIp - 1} autre${memeIp > 2 ? "s" : ""} appareil${memeIp > 2 ? "s" : ""} sur la même connexion` : "même connexion internet"})</small>` : "<small>(inconnue)</small>"}</label>
            </fieldset>
            <label class="adm-label">Durée
              <select class="adm-champ" name="duree">${Object.entries(DUREES_BAN).map(([v, l]) => `<option value="${v}"${v === "24" ? " selected" : ""}>${l}</option>`).join("")}</select>
            </label>
            <label class="adm-label">Motif <small>(affiché à la personne)</small>
              <input class="adm-champ" name="motif" maxlength="300" placeholder="Ex. spam de demandes" autocomplete="off">
            </label>
            <button class="adm-btn adm-btn-danger" type="submit">Bannir</button>
          </form>`}
        </section>
      </div>

      ${appareils.length > 1 ? `<section class="adm-carte">
        <header class="adm-carte-entete"><h2>Ses appareils</h2><span class="adm-doux">${appareils.length} appareils liés à ce compte</span></header>
        <ul class="adm-appareils">${appareils.map((a) => `<li><a class="adm-qui" href="${lienFiche(a.visitor)}"><img class="adm-avatar" src="${e(avatarVisiteur(a.visitor))}" alt="" width="24" height="24"> <span>${e(nomVisiteur(a.visitor))}${a.visitor === visiteur ? " (celui-ci)" : ""}</span></a><small class="adm-doux">${ilYa(a.dernier)}</small></li>`).join("")}</ul>
      </section>` : ""}

      <section class="adm-carte">
        <header class="adm-carte-entete"><h2>Historique</h2><span class="adm-doux">${sessions.length} dernières lectures</span></header>
        <div class="adm-table-zone"><table class="adm-table">
          <thead><tr><th scope="col">Titre</th><th scope="col">Début</th><th scope="col">Dernière activité</th><th scope="col" class="adm-num">Regardé</th><th scope="col" class="adm-num">Avancement</th></tr></thead>
          <tbody>${sessions.map((l) => `<tr>
            <td class="adm-col-titre">${t.affiche(l, "w92", 26)}<span>${t.quoi(l)}</span></td><td>${fmtDate(l.started_at)}</td><td>${ilYa(l.last_at)}</td>
            <td class="adm-num">${fmtDuree(l.seconds)}</td><td class="adm-num">${t.pourcent(l) === null ? "—" : `${t.pourcent(l)} %`}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </section>
      <p class="adm-note">L'adresse IP n'est jamais affichée ni stockée en clair : seule une empreinte chiffrée sert au ban.</p>`

    await tableau(req, res, {
      actif: "visiteurs",
      titre: resume.user_id ? (resume.username ?? "Compte supprimé") : nomVisiteur(visiteur),
      sousTitre: `<a href="/admin/visiteurs">‹ Tous les visiteurs</a>`,
      contenu,
    })
  } catch (erreur) {
    next(erreur)
  }
})

// --- Bannissements --------------------------------------------------------------

const LIBELLES_BAN = { compte: "Compte Discord", appareil: "Appareil", ip: "Adresse IP" }

function ligneBan(b) {
  return `<li class="adm-ban">
    <span class="adm-badge adm-badge-${b.kind}">${LIBELLES_BAN[b.kind]}</span>
    <span class="adm-ban-texte">
      <b>${e(b.libelle || (b.kind === "compte" ? b.valeur : b.kind === "appareil" ? nomVisiteur(b.valeur) : "IP masquée"))}</b>
      <small>${b.motif ? `« ${e(b.motif)} » · ` : ""}par ${e(b.par_nom ?? b.par)} ${ilYa(b.cree)} · ${b.fin ? dans(b.fin) : "définitif"}</small>
    </span>
    <form method="post" action="/admin/bans/lever" data-confirmer="Lever ce bannissement ?">
      <input type="hidden" name="id" value="${Number(b.id)}">
      <button class="adm-btn" type="submit">Lever</button>
    </form>
  </li>`
}

adminRouter.get("/bans", async (req, res, next) => {
  try {
    const [actifs, passes] = await Promise.all([db.bansActifs(), db.historiqueBans(30)])
    const contenu = `
      <section class="adm-carte">
        <header class="adm-carte-entete"><h2>Actifs <span class="adm-compte">${actifs.length}</span></h2></header>
        ${actifs.length ? `<ul class="adm-bans">${actifs.map(ligneBan).join("")}</ul>` : vide("Aucun bannissement en cours.")}
      </section>

      <section class="adm-carte">
        <header class="adm-carte-entete"><h2>Bannir un compte Discord</h2></header>
        <p class="adm-doux">Pour un compte qui n'a encore rien regardé. Sinon, passe par sa fiche (onglet Visiteurs) : tu pourras aussi bannir son appareil et son IP.</p>
        <form class="adm-form-ligne" method="post" action="/admin/bans" data-confirmer="Bannir ce compte Discord ?">
          <input type="hidden" name="cible" value="compte">
          <label class="sr-only" for="ban-id">Identifiant Discord</label>
          <input id="ban-id" class="adm-champ" name="compte" inputmode="numeric" pattern="[0-9]{5,32}" maxlength="32" required placeholder="Identifiant Discord" autocomplete="off">
          <label class="sr-only" for="ban-duree">Durée</label>
          <select id="ban-duree" class="adm-champ" name="duree">${Object.entries(DUREES_BAN).map(([v, l]) => `<option value="${v}"${v === "24" ? " selected" : ""}>${l}</option>`).join("")}</select>
          <label class="sr-only" for="ban-motif">Motif</label>
          <input id="ban-motif" class="adm-champ" name="motif" maxlength="300" placeholder="Motif (affiché à la personne)" autocomplete="off">
          <button class="adm-btn adm-btn-danger" type="submit">Bannir</button>
        </form>
      </section>

      <section class="adm-carte">
        <header class="adm-carte-entete"><h2>Historique</h2><span class="adm-doux">Levés ou expirés</span></header>
        ${passes.length ? `<div class="adm-table-zone"><table class="adm-table">
          <thead><tr><th scope="col">Cible</th><th scope="col">Motif</th><th scope="col">Banni</th><th scope="col">Fin</th></tr></thead>
          <tbody>${passes.map((b) => `<tr>
            <td><span class="adm-badge adm-badge-${b.kind}">${LIBELLES_BAN[b.kind]}</span> ${e(b.libelle || "—")}</td>
            <td>${e(b.motif || "—")}</td>
            <td>${fmtDate(b.cree)} par ${e(b.par_nom ?? b.par)}</td>
            <td>${b.leve ? `levé ${fmtDate(b.leve)}${b.leve_par_nom ? ` par ${e(b.leve_par_nom)}` : ""}` : `expiré ${fmtDate(b.fin)}`}</td>
          </tr>`).join("")}</tbody>
        </table></div>` : vide("Rien pour l'instant.")}
      </section>
      <p class="adm-note">Un ban d'appareil se contourne en effaçant ses cookies ; un ban d'IP bloque toute la connexion (box, réseau d'école, partage mobile…). Le plus sûr : combiner les deux, et le compte Discord s'il y en a un.</p>`
    await tableau(req, res, { actif: "bans", titre: "Bannissements", sousTitre: "Une personne bannie voit une page « Accès suspendu » avec le motif et la date de fin.", contenu })
  } catch (erreur) {
    next(erreur)
  }
})

adminRouter.post("/bans", gardeEquipe, async (req, res) => {
  const cibles = [].concat(req.body?.cible ?? []).map(String)
  const visiteur = String(req.body?.visiteur ?? "")
  const depuisFiche = VISITEUR.test(visiteur)
  const retourVers = depuisFiche ? lienFiche(visiteur) : "/admin/bans"
  const motif = String(req.body?.motif ?? "").trim().slice(0, 300)
  const duree = String(req.body?.duree ?? "24")
  const heures = duree === "def" ? null : Object.hasOwn(DUREES_BAN, duree) ? Number(duree) : 24
  if (!cibles.length) return retour(res, retourVers, "vide", "bannir")

  try {
    let compte = null
    let libelle = ""
    if (depuisFiche) {
      const resume = await db.resumeVisiteur(visiteur)
      compte = resume?.user_id ?? null
      libelle = resume?.user_id ? (resume.username ?? resume.user_id) : nomVisiteur(visiteur)
    } else {
      compte = String(req.body?.compte ?? "").trim()
      if (!/^\d{5,32}$/.test(compte)) return retour(res, retourVers, "invalide")
      libelle = (await db.utilisateur(compte).catch(() => null))?.username ?? compte
    }
    if (await estEquipe(compte)) return retour(res, retourVers, "equipe", "bannir")

    const faits = []
    if (cibles.includes("compte") && compte) {
      await db.bannir({ kind: "compte", valeur: compte, motif, libelle, heures, par: req.user.id })
      faits.push("compte")
    }
    if (cibles.includes("appareil") && depuisFiche) {
      await db.bannir({ kind: "appareil", valeur: visiteur, motif, libelle, heures, par: req.user.id })
      faits.push("appareil")
    }
    if (cibles.includes("ip") && depuisFiche) {
      const ipHash = await db.ipVisiteur(visiteur)
      if (ipHash) {
        await db.bannir({ kind: "ip", valeur: ipHash, motif, libelle: `IP de ${libelle}`, heures, par: req.user.id })
        faits.push("IP")
      }
    }
    if (!faits.length) return retour(res, retourVers, "vide", "bannir")
    await journal(req, "ban", libelle, `${faits.join(" + ")} · ${heures ? DUREES_BAN[duree] : "définitif"}${motif ? ` · ${motif}` : ""}`)
    await rafraichir({ forcer: true })
    return retour(res, retourVers, "ban")
  } catch {
    return retour(res, retourVers, "erreur")
  }
})

adminRouter.post("/bans/lever", gardeEquipe, async (req, res) => {
  const leve = await db.leverBan(req.body?.id, req.user.id).catch(() => null)
  if (!leve) return retour(res, "/admin/bans", "introuvable")
  await journal(req, "deban", leve.libelle || leve.kind, LIBELLES_BAN[leve.kind] ?? leve.kind)
  await rafraichir({ forcer: true })
  const depuisFiche = String(req.get("referer") ?? "").match(/\/admin\/v\/([a-f0-9]{32,64})/)
  return retour(res, depuisFiche ? lienFiche(depuisFiche[1]) : "/admin/bans", "deban")
})

// --- Demandes de titres -----------------------------------------------------------

adminRouter.get("/demandes", async (req, res, next) => {
  try {
    const numero = Math.max(1, Math.min(1000, Number.parseInt(req.query.p, 10) || 1))
    const [top, liste] = await Promise.all([db.titresDemandes(12), db.listerDemandes({ limite: 50, page: numero })])
    const infos = await fiches([...top, ...liste.lignes])
    const t = outilsTitres(infos)
    const pages = Math.max(1, Math.ceil(liste.total / 50))
    const STATUTS = { received: "Envoyée", joined: "Ajoutée à une demande existante", already_requested: "Déjà demandée", already_available: "Déjà disponible" }
    const contenu = `
      <section class="adm-carte">
        <header class="adm-carte-entete"><h2>Les plus demandés (30 j)</h2></header>
        ${top.length ? `<ul class="adm-affiches">${top.map((l) => `<li>
          <a href="/${l.media_type === "tv" ? "serie" : "film"}/${l.tmdb_id}">${t.affiche(l, "w185", 110)}</a>
          <b>${e(t.titreDe(l))}</b><small>${l.demandes} demande${l.demandes > 1 ? "s" : ""} · ${l.personnes} pers.</small>
        </li>`).join("")}</ul>` : vide("Aucune demande pour l'instant.")}
      </section>
      <section class="adm-carte">
        <header class="adm-carte-entete"><h2>Toutes les demandes <span class="adm-compte">${liste.total}</span></h2></header>
        ${liste.lignes.length ? `<div class="adm-table-zone"><table class="adm-table">
          <thead><tr><th scope="col">Titre</th><th scope="col">Par</th><th scope="col">Réponse de HeiwaStream</th><th scope="col">Quand</th></tr></thead>
          <tbody>${liste.lignes.map((d) => `<tr>
            <td class="adm-col-titre">${t.affiche(d, "w92", 26)}<span>${t.quoi({ ...d, season: d.season ?? 0, episode: d.episode ?? 0 })}</span></td>
            <td><a class="adm-qui" href="${lienFiche(d.visitor)}">${avatar({ ...d }, 22)}<span>${d.user_id ? e(d.username ?? "Compte") : e(nomVisiteur(d.visitor))}</span></a></td>
            <td>${e(STATUTS[d.statut] ?? (d.statut || "—"))}</td>
            <td>${ilYa(d.cree)}</td>
          </tr>`).join("")}</tbody>
        </table></div>
        ${pages > 1 ? `<nav class="adm-pages" aria-label="Pages">
          ${numero > 1 ? `<a class="adm-btn" href="/admin/demandes?p=${numero - 1}">‹ Précédent</a>` : `<span class="adm-btn" aria-disabled="true">‹ Précédent</span>`}
          <span class="adm-doux">Page ${numero} / ${pages}</span>
          ${numero < pages ? `<a class="adm-btn" href="/admin/demandes?p=${numero + 1}">Suivant ›</a>` : `<span class="adm-btn" aria-disabled="true">Suivant ›</span>`}
        </nav>` : ""}` : vide("Aucune demande enregistrée.")}
      </section>
      <p class="adm-note">Les demandes envoyées depuis CineFlow (bouton « Demander ce titre »). HeiwaStream ne fournit pas de liste globale : son API ne rend les demandes que visiteur par visiteur. Les signalements du lecteur partent directement chez HeiwaStream et n'apparaissent pas ici.</p>`
    await tableau(req, res, { actif: "demandes", titre: "Demandes de titres", sousTitre: "Ce que les visiteurs aimeraient voir arriver au catalogue.", contenu })
  } catch (erreur) {
    next(erreur)
  }
})

// --- Réglages du site -----------------------------------------------------------

/** Groupes de réglages enregistrés ensemble (un formulaire par carte). */
const GROUPES = {
  discord: ["discord"],
  noel: ["noel"],
  annonce: ["annonce", "annonceLien", "annonceTon"],
  maintenance: ["maintenance", "maintenanceMessage"],
}

adminRouter.get("/reglages", async (req, res, next) => {
  try {
    await rafraichir({ forcer: true })
    const r = tousLesReglages()
    const modifie = (cle) => {
      const d = detailReglage(cle)
      return d ? `<small class="adm-doux">Modifié ${ilYa(d.maj)}</small>` : ""
    }
    const radio = (nom, valeur, actuel, libelle, aide) => `<label class="adm-choix${valeur === actuel ? " on" : ""}">
      <input type="radio" name="${nom}" value="${valeur}"${valeur === actuel ? " checked" : ""}>
      <span><b>${libelle}</b><small>${aide}</small></span>
    </label>`
    const discordEnv = String(process.env.DISCORD_SERVER_LINK ?? "")

    const contenu = `<div class="adm-grille-2">
      <section class="adm-carte">
        <header class="adm-carte-entete"><h2>Lien du serveur Discord</h2>${modifie("discord")}</header>
        <p class="adm-doux">Utilisé par les boutons « Rejoindre le Discord » du site. Vide = valeur du fichier .env.</p>
        <form method="post" action="/admin/reglages" class="adm-form-pile">
          <input type="hidden" name="groupe" value="discord">
          <label class="sr-only" for="r-discord">Lien d'invitation Discord</label>
          <input id="r-discord" class="adm-champ" name="discord" value="${e(r.discord)}" placeholder="${e(discordEnv || "https://discord.gg/…")}" type="url" maxlength="120" autocomplete="off">
          <button class="adm-btn adm-btn-principal" type="submit">Enregistrer</button>
        </form>
      </section>

      <section class="adm-carte">
        <header class="adm-carte-entete"><h2>Thème de Noël</h2>${modifie("noel")}</header>
        <form method="post" action="/admin/reglages" class="adm-form-pile">
          <input type="hidden" name="groupe" value="noel">
          <div class="adm-choix-zone" role="radiogroup" aria-label="Thème de Noël">
            ${radio("noel", "auto", r.noel, "Automatique", "Du 1er décembre au 6 janvier")}
            ${radio("noel", "on", r.noel, "Activé", "Neige, guirlandes, compte à rebours")}
            ${radio("noel", "off", r.noel, "Désactivé", "Le site reste sobre")}
          </div>
          <button class="adm-btn adm-btn-principal" type="submit">Enregistrer</button>
        </form>
      </section>

      <section class="adm-carte">
        <header class="adm-carte-entete"><h2>Bandeau d'annonce</h2>${modifie("annonce")}</header>
        <p class="adm-doux">Affiché en haut de toutes les pages (sauf le lecteur). Vide = pas de bandeau.</p>
        <form method="post" action="/admin/reglages" class="adm-form-pile">
          <input type="hidden" name="groupe" value="annonce">
          <label class="adm-label">Texte
            <input class="adm-champ" name="annonce" value="${e(r.annonce)}" maxlength="280" placeholder="Ex. Nouveaux épisodes de From chaque lundi !" autocomplete="off">
          </label>
          <label class="adm-label">Lien <small>(facultatif, ex. /serie/124364)</small>
            <input class="adm-champ" name="annonceLien" value="${e(r.annonceLien)}" maxlength="300" placeholder="/serie/124364 ou https://…" autocomplete="off">
          </label>
          <div class="adm-choix-zone adm-choix-zone-3" role="radiogroup" aria-label="Couleur du bandeau">
            ${radio("annonceTon", "info", r.annonceTon, "Sobre", "Gris foncé")}
            ${radio("annonceTon", "alerte", r.annonceTon, "Important", "Rouge CineFlow")}
            ${radio("annonceTon", "fete", r.annonceTon, "Fête", "Rouge et vert")}
          </div>
          <button class="adm-btn adm-btn-principal" type="submit">Enregistrer</button>
        </form>
      </section>

      <section class="adm-carte${r.maintenance === "on" ? " adm-carte-alerte" : ""}">
        <header class="adm-carte-entete"><h2>Mode maintenance</h2>${modifie("maintenance")}</header>
        <p class="adm-doux">Les visiteurs voient une page « Maintenance en cours ». L'équipe garde l'accès à tout le site.</p>
        <form method="post" action="/admin/reglages" class="adm-form-pile"${r.maintenance === "on" ? "" : ' data-confirmer="Mettre le site en maintenance ? Les visiteurs ne pourront plus rien regarder."'}>
          <input type="hidden" name="groupe" value="maintenance">
          <div class="adm-choix-zone" role="radiogroup" aria-label="Maintenance">
            ${radio("maintenance", "off", r.maintenance, "Site ouvert", "Fonctionnement normal")}
            ${radio("maintenance", "on", r.maintenance, "En maintenance", "Accès réservé à l'équipe")}
          </div>
          <label class="adm-label">Message affiché
            <input class="adm-champ" name="maintenanceMessage" value="${e(r.maintenanceMessage)}" maxlength="280" placeholder="CineFlow est en maintenance. Reviens dans quelques minutes." autocomplete="off">
          </label>
          <button class="adm-btn ${r.maintenance === "on" ? "adm-btn-principal" : "adm-btn-danger"}" type="submit">Enregistrer</button>
        </form>
      </section>
    </div>`
    await tableau(req, res, { actif: "reglages", titre: "Réglages du site", sousTitre: "Appliqués à tout le site en moins de 20 secondes, sans redéployer.", contenu })
  } catch (erreur) {
    next(erreur)
  }
})

adminRouter.post("/reglages", gardeEquipe, async (req, res) => {
  const groupe = GROUPES[String(req.body?.groupe ?? "")]
  if (!groupe) return retour(res, "/admin/reglages", "valeur")
  const nouvelles = {}
  for (const cle of groupe) {
    const valeur = String(req.body?.[cle] ?? REGLAGES[cle].defaut).trim()
    if (!REGLAGES[cle].valide(valeur)) return retour(res, "/admin/reglages", "valeur")
    nouvelles[cle] = valeur
  }
  try {
    for (const [cle, valeur] of Object.entries(nouvelles)) await db.ecrireReglage(cle, valeur, req.user.id)
  } catch {
    return retour(res, "/admin/reglages", "erreur")
  }
  await journal(req, "reglage", String(req.body.groupe), Object.entries(nouvelles).map(([c, v]) => `${c} = ${v || "(vide)"}`).join(" · "))
  await rafraichir({ forcer: true })
  return retour(res, "/admin/reglages", "reglage")
})

// --- Équipe -----------------------------------------------------------------------

adminRouter.get("/equipe", async (req, res, next) => {
  try {
    const principal = estAdmin(req.user)
    const mods = await db.listerModerateurs().catch(() => null)
    const ligne = (m) => `<li class="adm-membre">
      ${m.username
        ? `<img class="adm-avatar" src="${e(avatarUrl({ id: m.user_id, avatar: m.avatar }, 64))}" alt="" width="40" height="40">`
        : `<span class="adm-avatar adm-avatar-vide" aria-hidden="true">?</span>`}
      <span class="adm-membre-texte"><b>${e(m.username ?? "Jamais connecté")}</b><small>${e(m.user_id)} · ajouté ${fmtDate(m.added_at)}${m.added_by_name ? ` par ${e(m.added_by_name)}` : ""}</small></span>
      ${principal ? `<form method="post" action="/admin/moderateurs/retirer" data-confirmer="Retirer ${e(m.username ?? m.user_id)} des modérateurs ?">
        <input type="hidden" name="id" value="${e(m.user_id)}">
        <button class="adm-btn adm-btn-danger" type="submit">Retirer</button>
      </form>` : ""}
    </li>`
    const contenu = `
      <section class="adm-carte">
        <header class="adm-carte-entete"><h2>Modérateurs <span class="adm-compte">${mods ? mods.length : "—"}</span></h2></header>
        <p class="adm-doux">Ils ont accès à tout le tableau de bord (pause, messages, bans, réglages), sauf à la gestion des modérateurs. Personne de l'équipe ne peut être banni.</p>
        ${mods === null ? vide("Liste indisponible (base de données injoignable).")
          : mods.length ? `<ul class="adm-membres">${mods.map(ligne).join("")}</ul>` : vide("Aucun modérateur pour l'instant.")}
        ${principal ? `<form class="adm-form-ligne" method="post" action="/admin/moderateurs">
          <label class="sr-only" for="mod-id">Identifiant Discord du nouveau modérateur</label>
          <input id="mod-id" class="adm-champ" name="id" inputmode="numeric" pattern="[0-9]{5,32}" maxlength="32" required autocomplete="off" placeholder="Identifiant Discord (ex. 123456789012345678)">
          <button class="adm-btn adm-btn-principal" type="submit">Ajouter un modérateur</button>
        </form>` : `<p class="adm-note">Seul l'admin principal peut ajouter ou retirer des modérateurs.</p>`}
      </section>`
    await tableau(req, res, { actif: "equipe", titre: "Équipe", sousTitre: "Qui peut accéder au tableau de bord.", contenu })
  } catch (erreur) {
    next(erreur)
  }
})

adminRouter.post("/moderateurs", gardeAdminPrincipal, async (req, res) => {
  const id = String(req.body?.id ?? "").trim()
  if (!/^\d{5,32}$/.test(id)) return retour(res, "/admin/equipe", "invalide")
  if (estAdmin({ id })) return retour(res, "/admin/equipe", "admin")
  const ajoute = await db.ajouterModerateur(id, req.user.id).catch(() => null)
  if (ajoute === null) return retour(res, "/admin/equipe", "erreur")
  oublierModerateurs()
  if (ajoute) await journal(req, "mod_ajout", id)
  return retour(res, "/admin/equipe", ajoute ? "ajoute" : "deja")
})

adminRouter.post("/moderateurs/retirer", gardeAdminPrincipal, async (req, res) => {
  const id = String(req.body?.id ?? "").trim()
  if (!/^\d{5,32}$/.test(id)) return retour(res, "/admin/equipe", "invalide")
  const retire = await db.retirerModerateur(id).catch(() => false)
  oublierModerateurs()
  if (retire) await journal(req, "mod_retrait", id)
  return retour(res, "/admin/equipe", retire ? "retire" : "introuvable")
})

// --- Journal ----------------------------------------------------------------------

const ACTIONS = {
  ban: { icone: "⛔", texte: "a banni" },
  deban: { icone: "✅", texte: "a levé le ban de" },
  pause: { icone: "⏸", texte: "a mis en pause" },
  message: { icone: "💬", texte: "a envoyé un message à" },
  reglage: { icone: "⚙️", texte: "a modifié le réglage" },
  mod_ajout: { icone: "🛡️", texte: "a nommé modérateur" },
  mod_retrait: { icone: "🛡️", texte: "a retiré des modérateurs" },
}

function ligneJournal(j) {
  const a = ACTIONS[j.action] ?? { icone: "•", texte: j.action }
  const cible = VISITEUR.test(j.cible)
    ? `<a href="${lienFiche(j.cible)}">${e(nomVisiteur(j.cible))}</a>`
    : `<b>${e(j.cible)}</b>`
  return `<li>
    <span class="adm-journal-icone" aria-hidden="true">${a.icone}</span>
    <span class="adm-journal-texte"><b>${e(j.par_nom ?? j.par)}</b> ${e(a.texte)} ${cible}${j.details ? `<small>${e(j.details)}</small>` : ""}</span>
    <time datetime="${new Date(j.cree).toISOString()}" title="${fmtDate(j.cree)}">${ilYa(j.cree)}</time>
  </li>`
}

adminRouter.get("/journal", async (req, res, next) => {
  try {
    const numero = Math.max(1, Math.min(1000, Number.parseInt(req.query.p, 10) || 1))
    const { total, lignes } = await db.lireJournal({ limite: 50, page: numero })
    const pages = Math.max(1, Math.ceil(total / 50))
    const contenu = `<section class="adm-carte">
      ${lignes.length ? `<ul class="adm-journal">${lignes.map(ligneJournal).join("")}</ul>` : vide("Aucune action enregistrée pour l'instant.")}
      ${pages > 1 ? `<nav class="adm-pages" aria-label="Pages">
        ${numero > 1 ? `<a class="adm-btn" href="/admin/journal?p=${numero - 1}">‹ Plus récentes</a>` : `<span class="adm-btn" aria-disabled="true">‹ Plus récentes</span>`}
        <span class="adm-doux">Page ${numero} / ${pages}</span>
        ${numero < pages ? `<a class="adm-btn" href="/admin/journal?p=${numero + 1}">Plus anciennes ›</a>` : `<span class="adm-btn" aria-disabled="true">Plus anciennes ›</span>`}
      </nav>` : ""}
    </section>`
    await tableau(req, res, { actif: "journal", titre: "Journal", sousTitre: `${fmtNombre(total)} action${total > 1 ? "s" : ""} de l'équipe : bans, pauses, messages, réglages, modérateurs.`, contenu })
  } catch (erreur) {
    next(erreur)
  }
})
