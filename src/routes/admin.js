import express from "express"
import * as db from "../db.js"
import { fiche } from "../heiwa.js"
import { IMG } from "../media.js"
import { avatarUrl, e, page } from "../render.js"
import { avatarVisiteur, nomVisiteur } from "../visiteur.js"

export const adminRouter = express.Router()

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

function ilYa(valeur) {
  const secondes = Math.max(0, (Date.now() - new Date(valeur).getTime()) / 1000)
  if (secondes < 90) return "à l'instant"
  if (secondes < 3600) return `il y a ${Math.round(secondes / 60)} min`
  if (secondes < 86400) return `il y a ${Math.round(secondes / 3600)} h`
  return `il y a ${Math.round(secondes / 86400)} j`
}

/** Prénom stable d'un visiteur sans compte (src/visiteur.js). */
const anonyme = (visiteur) => e(nomVisiteur(visiteur))

/** Fiches TMDB des sessions (en cache via fiche(), une requête par titre distinct). */
async function fiches(lignes) {
  const cles = [...new Set(lignes.map((l) => `${l.media_type}:${l.tmdb_id}`))]
  const resultats = await Promise.all(cles.map(async (cle) => {
    const [type, id] = cle.split(":")
    const media = await fiche(type, Number(id)).catch(() => null)
    return [cle, { titre: media?.titre ?? media?.title ?? media?.name ?? `#${id}`, poster: media?.poster_path ?? null }]
  }))
  return new Map(resultats)
}

const sansAccents = (texte) => String(texte ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()

// Filtres de la page (paramètres GET, tous validés ici).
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
    visiteur: /^[a-f0-9]{32,64}$/.test(String(query.visiteur ?? "")) ? String(query.visiteur) : null,
    page: Math.max(1, Math.min(1000, Number.parseInt(query.p, 10) || 1)),
  }
}

/** URL de la page admin avec les filtres courants, modifiés par `changes`. */
function urlAdmin(filtres, changes = {}) {
  const f = { ...filtres, ...changes }
  const params = new URLSearchParams()
  if (f.q) params.set("q", f.q)
  if (f.periode !== "7j") params.set("periode", f.periode)
  if (f.qui !== "tous") params.set("qui", f.qui)
  if (f.type !== "tous") params.set("type", f.type)
  if (f.visiteur) params.set("visiteur", f.visiteur)
  if (f.page > 1) params.set("p", String(f.page))
  const texte = params.toString()
  return texte ? `/admin?${texte}` : "/admin"
}

adminRouter.get("/", async (req, res, next) => {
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

    const [resume, enCours, activite, top] = await Promise.all([
      db.resumeActivite(),
      db.sessionsEnCours(),
      db.activiteParVisiteur({
        heures: periode.heures,
        qui: filtres.qui === "tous" ? null : filtres.qui,
        type: filtres.type === "tous" ? null : filtres.type,
        nom: filtres.q || null,
        cles,
        visiteur: filtres.visiteur,
        page: filtres.page,
        parPage: PAR_PAGE,
      }),
      db.titresPopulaires(periode.jours, 10),
    ])
    const toutesSessions = activite.visiteurs.flatMap((v) => v.sessions)
    const infos = await fiches([...enCours, ...toutesSessions, ...top])
    const pages = Math.max(1, Math.ceil(activite.total / PAR_PAGE))

    const nomDe = (l) => (l.user_id ? e(l.username ?? "Compte supprimé") : anonyme(l.visitor))
    const avatar = (l, taille = 28) => (l.user_id
      ? `<img class="ad-avatar" src="${e(avatarUrl({ id: l.user_id, avatar: l.avatar }, 64))}" alt="" width="${taille}" height="${taille}">`
      : `<img class="ad-avatar ad-anon" src="${e(avatarVisiteur(l.visitor))}" alt="" width="${taille}" height="${taille}" loading="lazy">`)
    const lienVisiteur = (l) => urlAdmin(filtres, { visiteur: l.visitor, page: 1 })
    const code = (l) => (l.media_type === "tv" ? `S${String(l.season).padStart(2, "0")}E${String(l.episode).padStart(2, "0")}` : "")
    const titreDe = (l) => infos.get(`${l.media_type}:${l.tmdb_id}`)?.titre ?? `#${l.tmdb_id}`
    const hrefDe = (l) => (l.media_type === "tv" ? `/serie/${l.tmdb_id}/${l.season}/${l.episode}` : `/film/${l.tmdb_id}`)
    const quoi = (l) => `<a href="${hrefDe(l)}">${e(titreDe(l))}</a>${code(l) ? ` <small>${code(l)}</small>` : ""}`
    const pourcent = (l) => (l.duration > 0 ? Math.min(100, Math.round((l.position / l.duration) * 100)) : null)
    const avancement = (l) => (pourcent(l) === null ? "—" : `${pourcent(l)} %`)

    // --- En ce moment : grille de cartes compactes ---
    const carteDirect = (l) => {
      const poster = infos.get(`${l.media_type}:${l.tmdb_id}`)?.poster
      const p = pourcent(l) ?? 0
      return `<li class="ad-live">
        <a class="ad-live-affiche" href="${hrefDe(l)}" tabindex="-1" aria-hidden="true">${poster
          ? `<img src="${IMG}w185${e(poster)}" alt="" width="62" height="93" loading="lazy">`
          : `<span></span>`}</a>
        <div class="ad-live-texte">
          <a class="ad-live-qui" href="${e(lienVisiteur(l))}">${avatar(l, 20)}<span>${nomDe(l)}</span></a>
          <span class="ad-live-quoi">${quoi(l)}</span>
          <span class="ad-live-barre" role="img" aria-label="${p} % regardé"><span style="width:${p}%"></span></span>
          <span class="ad-doux">${pourcent(l) === null ? "" : `${p} % · `}${ilYa(l.last_at)}</span>
        </div>
      </li>`
    }

    // --- Une ligne dépliable par visiteur ---
    const ligneVisiteur = (v) => {
      const derniere = v.sessions[0]
      return `<details class="ad-pers"${filtres.visiteur ? " open" : ""}>
        <summary>
          <span class="ad-pers-qui">${avatar(v)}<span><b>${nomDe(v)}</b><small>${v.user_id ? "Discord" : "Sans compte"}</small></span></span>
          <span class="ad-pers-dernier">${derniere ? quoi(derniere) : ""}</span>
          <span class="ad-pers-chiffre"><b>${v.lectures}</b> lecture${v.lectures > 1 ? "s" : ""}</span>
          <span class="ad-pers-chiffre"><b>${fmtDuree(v.secondes)}</b></span>
          <span class="ad-pers-quand">${ilYa(v.last_at)}</span>
        </summary>
        <div class="ad-pers-detail">
          <table class="ad-table">
            <thead><tr><th scope="col">Titre</th><th scope="col">Début</th><th scope="col">Dernière activité</th><th scope="col">Regardé</th><th scope="col">Avancement</th></tr></thead>
            <tbody>${v.sessions.map((l) => `<tr>
              <td>${quoi(l)}</td><td>${fmtDate(l.started_at)}</td><td>${ilYa(l.last_at)}</td>
              <td>${fmtDuree(l.seconds)}</td><td>${avancement(l)}</td>
            </tr>`).join("")}</tbody>
          </table>
          ${v.lectures > v.sessions.length ? `<p class="ad-doux">${v.sessions.length} lectures les plus récentes sur ${v.lectures}. <a href="${e(lienVisiteur(v))}">Voir seulement ce visiteur</a></p>`
            : filtres.visiteur ? "" : `<p class="ad-doux"><a href="${e(lienVisiteur(v))}">Voir seulement ce visiteur</a></p>`}
        </div>
      </details>`
    }

    const puces = (nom, liste, actuel) => `<div class="ad-puces" role="group" aria-label="${{ periode: "Période", qui: "Visiteurs", type: "Type de titre" }[nom]}">${Object.entries(liste).map(([cle, libelle]) => {
      const valeur = typeof libelle === "string" ? libelle : libelle.libelle
      return `<a class="ad-puce${cle === actuel ? " on" : ""}" href="${e(urlAdmin(filtres, { [nom]: cle, page: 1 }))}"${cle === actuel ? ' aria-current="true"' : ""}>${e(valeur)}</a>`
    }).join("")}</div>`

    const filtreActif = filtres.q || filtres.qui !== "tous" || filtres.type !== "tous" || filtres.visiteur
    const nomFiltre = filtres.visiteur
      ? (activite.visiteurs[0] ? nomDe(activite.visiteurs[0]) : anonyme(filtres.visiteur))
      : ""

    const navPages = pages > 1 ? `<nav class="ad-pages" aria-label="Pages">
      ${filtres.page > 1 ? `<a class="btn" rel="prev" href="${e(urlAdmin(filtres, { page: filtres.page - 1 }))}">‹ Précédent</a>` : `<span class="btn" aria-disabled="true">‹ Précédent</span>`}
      <span class="ad-doux">Page ${filtres.page} / ${pages}</span>
      ${filtres.page < pages ? `<a class="btn" rel="next" href="${e(urlAdmin(filtres, { page: filtres.page + 1 }))}">Suivant ›</a>` : `<span class="btn" aria-disabled="true">Suivant ›</span>`}
    </nav>` : ""

    const carte = (valeur, libelle) => `<div class="ad-carte"><b>${valeur}</b><span>${libelle}</span></div>`

    const blocModerateurs = await htmlModerateurs(req)

    res.send(page({
      titre: "Admin",
      user: req.user,
      chemin: req.originalUrl,
      nomPage: "admin",
      corps: `<main class="page page-admin">
        <p class="pl-etiquette">( Admin )</p>
        <h1 class="pl-titre">Statistiques</h1>

        <div class="ad-cartes">
          ${carte(enCours.length, "en train de regarder")}
          ${carte(resume.visiteurs24, "visiteurs ayant lancé une lecture (24 h)")}
          ${carte(`${resume.comptes24} / ${resume.anonymes24}`, "connectés / sans compte (24 h)")}
          ${carte(fmtDuree(resume.secondes24), "regardées (24 h)")}
          ${carte(fmtDuree(resume.secondes7), "regardées (7 j)")}
          ${carte(resume.sessions7, "lectures (7 j)")}
        </div>

        <section class="ad-bloc">
          <h2>En ce moment <span class="ad-compte">${enCours.length}</span></h2>
          ${enCours.length ? `<ul class="ad-lives">${enCours.map(carteDirect).join("")}</ul>`
            : `<p class="ad-doux">Personne ne regarde quelque chose en ce moment.</p>`}
        </section>

        <section class="ad-bloc">
          <h2>${filtres.visiteur ? `Lectures de ${nomFiltre}` : "Qui a regardé quoi"} <span class="ad-compte">${activite.total} ${activite.total > 1 ? "personnes" : "personne"}</span></h2>
          <form class="ad-filtres" method="get" action="/admin" role="search">
            <label class="sr-only" for="ad-q">Rechercher un nom ou un titre</label>
            <input id="ad-q" class="ad-champ" type="search" name="q" value="${e(filtres.q)}" placeholder="Rechercher un nom ou un titre…" maxlength="60" autocomplete="off">
            ${filtres.periode !== "7j" ? `<input type="hidden" name="periode" value="${e(filtres.periode)}">` : ""}
            ${filtres.qui !== "tous" ? `<input type="hidden" name="qui" value="${e(filtres.qui)}">` : ""}
            ${filtres.type !== "tous" ? `<input type="hidden" name="type" value="${e(filtres.type)}">` : ""}
            ${filtres.visiteur ? `<input type="hidden" name="visiteur" value="${e(filtres.visiteur)}">` : ""}
            <button class="btn" type="submit">Rechercher</button>
            ${filtreActif ? `<a class="ad-reset" href="${e(urlAdmin({ periode: filtres.periode, qui: "tous", type: "tous", q: "", visiteur: null, page: 1 }))}">Effacer les filtres</a>` : ""}
          </form>
          <div class="ad-puces-zone">
            ${puces("periode", PERIODES, filtres.periode)}
            ${puces("qui", QUI, filtres.qui)}
            ${puces("type", TYPES, filtres.type)}
          </div>
          ${activite.visiteurs.length ? `<div class="ad-liste">${activite.visiteurs.map(ligneVisiteur).join("")}</div>${navPages}`
            : activite.total ? `<p class="ad-doux">Cette page n'existe pas (${pages} au total). <a class="ad-reset" href="${e(urlAdmin(filtres, { page: 1 }))}">Revenir à la page 1</a></p>`
            : `<p class="ad-doux">${filtreActif ? "Aucune lecture ne correspond à ces filtres." : `Aucune lecture sur les ${periode.libelle} écoulés.`}</p>`}
        </section>

        <section class="ad-bloc">
          <h2>Titres les plus regardés (${periode.libelle})</h2>
          ${top.length ? `<ol class="ad-top">${top.map((l) => `<li><span class="ad-quoi"><a href="/${l.media_type === "tv" ? "serie" : "film"}/${l.tmdb_id}">${e(titreDe(l))}</a></span><span class="ad-doux">${fmtDuree(l.secondes)} · ${l.spectateurs} spectateur${l.spectateurs > 1 ? "s" : ""}</span></li>`).join("")}</ol>`
            : `<p class="ad-doux">Pas encore de données.</p>`}
        </section>
        ${blocModerateurs}
        <p class="ad-doux ad-note">Les lectures sont conservées 90 jours. Les visiteurs sans compte sont identifiés par un identifiant aléatoire (cookie), jamais par leur adresse IP.</p>
      </main>`,
    }))
  } catch (erreur) {
    next(erreur)
  }
})

// --- Modérateurs (admin principal uniquement) --------------------------------

const MESSAGES_MOD = {
  ajoute: "Modérateur ajouté.",
  retire: "Modérateur retiré.",
  deja: "Cette personne est déjà modératrice.",
  invalide: "Identifiant Discord invalide : c'est un nombre de 17 à 20 chiffres (clic droit sur le profil › Copier l'identifiant).",
  admin: "Cette personne est déjà admin principal.",
  introuvable: "Cette personne n'était pas modératrice.",
}

async function htmlModerateurs(req) {
  if (!estAdmin(req.user)) return ""
  const mods = await db.listerModerateurs().catch(() => null)
  const message = MESSAGES_MOD[String(req.query.mod ?? "")]
  const ligne = (m) => `<li class="ad-mod">
      ${m.username
        ? `<img class="ad-avatar" src="${e(avatarUrl({ id: m.user_id, avatar: m.avatar }, 64))}" alt="" width="32" height="32">`
        : `<span class="ad-avatar ad-anon" aria-hidden="true" style="width:32px;height:32px">?</span>`}
      <span class="ad-mod-nom"><b>${e(m.username ?? "Jamais connecté")}</b><small>${e(m.user_id)} · ajouté ${fmtDate(m.added_at)}${m.added_by_name ? ` par ${e(m.added_by_name)}` : ""}</small></span>
      <form method="post" action="/admin/moderateurs/retirer">
        <input type="hidden" name="id" value="${e(m.user_id)}">
        <button class="btn ad-btn-retirer" type="submit" aria-label="Retirer ${e(m.username ?? m.user_id)} des modérateurs">Retirer</button>
      </form>
    </li>`
  return `<section class="ad-bloc" id="moderateurs">
    <h2>Modérateurs <span class="ad-compte">${mods ? mods.length : "—"}</span></h2>
    <p class="ad-doux">Ils ont accès à tout le panneau admin, sauf à cette section : ils ne peuvent pas ajouter ni retirer de modérateurs.</p>
    ${message ? `<p class="ad-message" role="status">${e(message)}</p>` : ""}
    ${mods === null ? `<p class="ad-doux">Liste indisponible (base de données injoignable).</p>`
      : mods.length ? `<ul class="ad-mods">${mods.map(ligne).join("")}</ul>` : `<p class="ad-doux">Aucun modérateur pour l'instant.</p>`}
    <form class="ad-filtres ad-mod-ajout" method="post" action="/admin/moderateurs">
      <label class="sr-only" for="ad-mod-id">Identifiant Discord du nouveau modérateur</label>
      <input id="ad-mod-id" class="ad-champ" name="id" inputmode="numeric" pattern="[0-9]{5,32}" maxlength="32" required autocomplete="off" placeholder="Identifiant Discord (ex. 123456789012345678)">
      <button class="btn btn-principal" type="submit">Ajouter</button>
    </form>
  </section>`
}

/**
 * POST réservés à l'admin principal. En plus du filtre d'origine global (server.js),
 * on exige ici une origine (Origin ou Referer) présente et égale à ce site.
 */
function gardeAdminPrincipal(req, res, next) {
  const source = req.get("origin") || req.get("referer") || ""
  let hote = null
  try {
    hote = new URL(source).host
  } catch {
    hote = null
  }
  if (!estAdmin(req.user) || hote !== req.get("host")) {
    return res.status(403).send(page({
      titre: "Accès refusé",
      user: req.user,
      chemin: req.originalUrl,
      corps: `<main class="page page-etroite"><p class="code-erreur">403</p><h1>Accès refusé</h1><p>Seul l'admin principal peut gérer les modérateurs.</p></main>`,
    }))
  }
  next()
}

const retourMods = (res, code) => res.redirect(303, `/admin?mod=${code}#moderateurs`)

adminRouter.post("/moderateurs", gardeAdminPrincipal, async (req, res) => {
  const id = String(req.body?.id ?? "").trim()
  if (!/^\d{5,32}$/.test(id)) return retourMods(res, "invalide")
  if (estAdmin({ id })) return retourMods(res, "admin")
  const ajoute = await db.ajouterModerateur(id, req.user.id)
  oublierModerateurs()
  return retourMods(res, ajoute ? "ajoute" : "deja")
})

adminRouter.post("/moderateurs/retirer", gardeAdminPrincipal, async (req, res) => {
  const id = String(req.body?.id ?? "").trim()
  if (!/^\d{5,32}$/.test(id)) return retourMods(res, "invalide")
  const retire = await db.retirerModerateur(id)
  oublierModerateurs()
  return retourMods(res, retire ? "retire" : "introuvable")
})
