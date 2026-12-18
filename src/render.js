import { AsyncLocalStorage } from "node:async_hooks"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
// Composants React TSX (src/ui), compilés en dist/ui.js par `npm run build`
// (lancé tout seul par `npm start`).
import {
  avatarDecorationUrl,
  avatarUrl,
  carteHtml,
  lienDiscord,
  panneauHtml,
  rendreAccueil,
  rendreCatalogue,
  rendreDocument,
  rendreFiche,
  rendreLecture,
  rendreRecherche,
  themeNoelActif,
} from "../dist/ui.js"
import { estPaletteNameplate, PALETTES_NAMEPLATE, urlNameplate } from "./nameplate.js"
import { IMG } from "./media.js"
import { annonce } from "./reglages.js"

export { avatarDecorationUrl, avatarUrl, lienDiscord, panneauHtml, rendreAccueil, rendreCatalogue, rendreFiche, rendreLecture, rendreRecherche, themeNoelActif }

const DOSSIER_PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public")

/** Ajoute un paramètre de version basé sur la date du fichier pour éviter les caches obsolètes. */
function asset(src) {
  if (!src.startsWith("/")) return src
  try {
    const { mtimeMs } = fs.statSync(path.join(DOSSIER_PUBLIC, src.slice(1)))
    return `${src}?v=${Math.floor(mtimeMs)}`
  } catch {
    return src
  }
}

// Échappement des pages encore écrites en chaînes de caractères. Les composants
// TSX n'en ont pas besoin : React échappe tout seul le texte et les attributs.
export const e = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
})[c])

/**
 * Avatar avec sa décoration Discord éventuelle. La décoration est rendue à
 * 120 % de l'avatar, la proportion prévue par les presets Discord.
 */
export function avatarAvecDecoration(user, { taille = 34, cdn = 64, classe = "avatar", alt = "" } = {}) {
  const deco = avatarDecorationUrl(user)
  return `<span class="pp">
    <img class="${classe}" src="${e(avatarUrl(user, cdn))}" alt="${e(alt)}" width="${taille}" height="${taille}">
    ${deco ? `<img class="deco-avatar" src="${e(deco)}" alt="" aria-hidden="true">` : ""}
  </span>`
}

/** Bannière du profil Discord (animée si le hash commence par `a_`), vide sinon. */
export function banniereUrl(user) {
  if (!user?.banner || !/^[A-Za-z0-9_]{1,64}$/.test(user.banner)) return ""
  const extension = user.banner.startsWith("a_") ? "gif" : "png"
  return `https://cdn.discordapp.com/banners/${encodeURIComponent(user.id)}/${user.banner}.${extension}?size=1024`
}

/** Couleur d'accent du profil Discord en `#rrggbb`, vide si absente. */
export function couleurAccent(user) {
  const n = user?.accent_color
  return Number.isInteger(n) && n >= 0 && n <= 0xffffff ? `#${n.toString(16).padStart(6, "0")}` : ""
}

const BADGES_DISCORD = [
  [1 << 0, "Équipe Discord"],
  [1 << 1, "Partenaire Discord"],
  [1 << 2, "HypeSquad Events"],
  [1 << 3, "Chasseur de bugs"],
  [1 << 14, "Chasseur de bugs (or)"],
  [1 << 6, "HypeSquad Bravery"],
  [1 << 7, "HypeSquad Brilliance"],
  [1 << 8, "HypeSquad Balance"],
  [1 << 9, "Soutien de la première heure"],
  [1 << 17, "Développeur de bot certifié"],
  [1 << 18, "Modérateur certifié"],
  [1 << 22, "Développeur actif"],
]
const NITRO = { 1: "Nitro Classic", 2: "Nitro", 3: "Nitro Basic" }

/** Badges du profil Discord déductibles de `identify` (Nitro + drapeaux publics). */
export function badgesDiscord(user) {
  const badges = []
  if (NITRO[user?.premium_type]) badges.push(NITRO[user.premium_type])
  const drapeaux = Number.isInteger(user?.public_flags) ? user.public_flags : 0
  for (const [bit, libelle] of BADGES_DISCORD) if (drapeaux & bit) badges.push(libelle)
  return badges
}

/** Tag de serveur Discord : `{ tag, badge }` (badge = URL ou vide), ou null. */
export function tagServeur(user) {
  if (!user?.guild_tag) return null
  const valide = /^\d{5,32}$/.test(String(user.guild_id ?? "")) && /^[A-Za-z0-9_]{1,64}$/.test(String(user.guild_badge ?? ""))
  return {
    tag: String(user.guild_tag),
    badge: valide ? `https://cdn.discordapp.com/guild-tag-badges/${user.guild_id}/${user.guild_badge}.png?size=32` : "",
  }
}

/** Nameplate Discord : bannière statique affichée derrière le pseudo du profil. */
export function nameplateUrl(user) {
  return urlNameplate(user?.nameplate_asset)
}

/** Couleur de repli de la palette Discord, vide si la palette est inconnue. */
export function nameplateCouleur(user) {
  return estPaletteNameplate(user?.nameplate_palette) ? PALETTES_NAMEPLATE[user.nameplate_palette] : ""
}

/**
 * Enveloppe le bloc d'identité du profil avec sa nameplate. Sans nameplate,
 * le contenu est renvoyé inchangé : la page garde son rendu habituel.
 */
export function avecNameplate(user, contenu) {
  const url = nameplateUrl(user)
  if (!url) return contenu
  const couleur = nameplateCouleur(user)
  return `<div class="profil-nameplate"${couleur ? ` style="--np-couleur:${e(couleur)}"` : ""}>
    <video class="nameplate-image" aria-hidden="true" tabindex="-1" autoplay loop muted playsinline disablepictureinpicture
      poster="${e(url)}" src="${e(url.replace(/static\.png$/, "asset.webm"))}" width="672" height="126"></video>
    <div class="profil-nameplate-contenu">${contenu}</div>
  </div>`
}

/**
 * Carte d'affiche réutilisée partout (rangées, grilles, recherche, favoris).
 * `progression` est un pourcentage 0-100 pour la barre « Continuer de regarder ».
 * Le HTML vient du composant TSX CarteAffiche (src/ui/Cartes.tsx).
 */
export function carte(media, options = {}) {
  return carteHtml(media, options)
}

export function etatVide({ titre, texte, lien = "/", libelle = "Retour à l'accueil" }) {
  return `<div class="vide-boite">
    <p class="vide-titre">${e(titre)}</p>
    <p>${e(texte)}</p>
    <a class="play" href="${e(lien)}">${e(libelle)}</a>
  </div>`
}

export function pagination(pageActuelle, pages, type = "movie") {
  if (pages <= 1) return ""
  const base = `/catalogue?type=${encodeURIComponent(type)}`
  const liens = []
  if (pageActuelle > 1) liens.push(`<a class="page-lien" href="${e(`${base}&page=${pageActuelle - 1}`)}" rel="prev" aria-label="Page précédente">‹</a>`)
  for (let n = 1; n <= pages; n += 1) {
    liens.push(`<a class="page-lien${n === pageActuelle ? " on" : ""}" href="${e(`${base}&page=${n}`)}"
      ${n === pageActuelle ? 'aria-current="page"' : ""}>${n}</a>`)
  }
  if (pageActuelle < pages) liens.push(`<a class="page-lien" href="${e(`${base}&page=${pageActuelle + 1}`)}" rel="next" aria-label="Page suivante">›</a>`)
  return `<nav class="pagination" aria-label="Pagination du catalogue">${liens.join("")}</nav>`
}

// --- Aperçu des liens (Discord, réseaux sociaux) -----------------------------

// Contexte de la requête en cours, pour que page() connaisse l'adresse publique
// du site et sache si c'est un robot d'aperçu qui demande la page.
const contexteRequete = new AsyncLocalStorage()

// Robots qui construisent les aperçus de liens.
const ROBOTS_APERCU = /Discordbot|Twitterbot|facebookexternalhit|Slackbot|TelegramBot|WhatsApp/i

/** Origine publique : SITE_URL si défini, sinon déduite de la requête (https hors local). */
export function originePublique(req) {
  const site = String(process.env.SITE_URL ?? "").trim().replace(/\/+$/, "")
  if (/^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(site)) return site
  const hote = String(req.get("x-forwarded-host") || req.get("host") || "").split(",")[0].trim().toLowerCase()
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/.test(hote)) return ""
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(hote)
  return `${local ? req.protocol || "http" : "https"}://${hote}`
}

export function middlewareApercu(req, res, next) {
  contexteRequete.run({
    origine: originePublique(req),
    chemin: req.path,
    robot: ROBOTS_APERCU.test(String(req.get("user-agent") ?? "")),
  }, next)
}

const COULEUR_APERCU = "#ff0033"

/** Texte coupé proprement (sur un mot) pour une description d'aperçu. */
function couper(texte, max) {
  const propre = String(texte ?? "").replace(/\s+/g, " ").trim()
  if (propre.length <= max) return propre
  return `${propre.slice(0, max).replace(/\s+\S*$/, "")}…`
}

/**
 * Aperçu d'un film ou d'une série : titre, ligne d'infos (note, année, genres,
 * saisons), résumé et grande image du bandeau (backdrop TMDB).
 */
export function apercuMedia(media, { episode = null, lecture = false } = {}) {
  if (!media) return {}
  const serie = media.type === "tv"
  const annee = String(media.date ?? "").slice(0, 4)
  const note = Number(media.note) > 0 ? `★ ${Number(media.note).toFixed(1).replace(".", ",")}/10` : ""
  const duree = !serie && Number(media.runtime) > 0
    ? `${Math.floor(media.runtime / 60) ? `${Math.floor(media.runtime / 60)} h ` : ""}${String(media.runtime % 60).padStart(2, "0")} min`
    : ""
  const saisons = serie && Number(media.saisons) > 0 ? `${media.saisons} saison${media.saisons > 1 ? "s" : ""}` : ""
  const infos = [note, annee, serie ? "Série" : "Film", saisons, duree, (media.genres ?? []).slice(0, 3).join(", ")]
    .filter(Boolean).join(" · ")
  const code = episode ? `S${String(episode.saison).padStart(2, "0")}E${String(episode.episode).padStart(2, "0")}` : ""
  const titre = lecture
    ? `▶ ${media.titre}${code ? ` · ${code}` : ""}${episode?.titre && !/^Épisode \d+$/.test(episode.titre) ? ` « ${episode.titre} »` : ""}`
    : `${media.titre}${annee ? ` (${annee})` : ""}`
  const resume = couper(episode?.resume || media.overview || media.slogan || "", 240)
  const imageEpisode = lecture && episode?.image ? `${IMG}w780${episode.image}` : null
  const image = imageEpisode ?? (media.backdrop_path ? `${IMG}w1280${media.backdrop_path}` : media.poster_path ? `${IMG}w500${media.poster_path}` : null)
  return {
    titre,
    description: [infos, resume].filter(Boolean).join("\n\n"),
    image,
    grandeImage: Boolean(imageEpisode || media.backdrop_path),
    type: serie ? (episode ? "video.episode" : "video.tv_show") : "video.movie",
    // JSON du container Discord (src/routes/embed.js).
    composant: episode && serie
      ? `/embed/tv/${Number(media.id)}/${Number(episode.saison)}/${Number(episode.episode)}.json`
      : `/embed/${serie ? "tv" : "movie"}/${Number(media.id)}.json`,
  }
}

/**
 * Page complète : gabarit TSX (src/ui/Gabarit.tsx). `corps` est soit du HTML
 * déjà échappé par e(), soit un élément React. Tout ce qui vient de la base ou
 * de TMDB doit être passé par e() dans les gabarits en chaînes.
 */
export function page({ titre, corps, actif = "", user = null, recherche = "", chemin = "/", nomPage = "", description = "", scripts = ["/app.js"], immersif = false, apercu = {} }) {
  const contexte = contexteRequete.getStore()
  const apercuComplet = {
    ...apercu,
    url: apercu.url ?? (contexte?.origine ? `${contexte.origine}${contexte.chemin}` : undefined),
    // Discord exige une URL absolue sur le même domaine.
    composant: apercu.composant && contexte?.origine ? `${contexte.origine}${apercu.composant}` : undefined,
    // Barre rouge de l'aperçu Discord : servie aux seuls robots, pour ne pas
    // colorer en rouge la barre d'adresse des navigateurs mobiles.
    couleur: contexte?.robot ? COULEUR_APERCU : undefined,
  }
  return rendreDocument({ titre, corps, actif, user, recherche, chemin, nomPage, description, scripts, asset, immersif, apercu: apercuComplet, annonce: annonce() })
}

const SCENES_ERREUR = {
  403: "Accès coupé",
  404: "Scène introuvable",
  429: "Projection saturée",
  500: "Bobine bloquée",
  502: "Projecteur en panne",
  503: "Salle fermée",
}

// Pendant le thème de Noël.
const SCENES_ERREUR_NOEL = {
  403: "Réservé aux lutins",
  404: "Le traîneau s'est perdu",
  429: "Embouteillage de traîneaux",
  500: "Bobine gelée",
  502: "Guirlande en court-circuit",
  503: "Fermé pour le réveillon",
}

export function pageErreur(statut, titre, message, { user = null, chemin = "/" } = {}) {
  const code = String(statut)
  const scene = (themeNoelActif() ? SCENES_ERREUR_NOEL[statut] : null) ?? SCENES_ERREUR[statut] ?? "Hors champ"
  return page({
    titre,
    user,
    chemin,
    nomPage: "erreur",
    corps: `<main class="page page-erreur">
      <section class="erreur" aria-labelledby="err-titre">
        <p class="slide-etiquette"><span aria-hidden="true"></span>Erreur ${code} · ${e(scene)}</p>
        <p class="erreur-code" aria-hidden="true">${code}</p>
        <h1 class="erreur-titre" id="err-titre">${e(titre)}</h1>
        <p class="erreur-texte">${e(message)}</p>
        <form class="barre-recherche erreur-recherche" action="/recherche" method="get" role="search">
          <label class="sr-only" for="err-q">Rechercher un film, une série ou un animé</label>
          <input id="err-q" type="search" name="q" placeholder="Un titre à retrouver ?" minlength="2" required autocomplete="off">
          <button type="submit" class="btn btn-blanc">Rechercher</button>
        </form>
        <nav class="erreur-liens" aria-label="Pages utiles">
          <a class="btn btn-principal" href="/">Retour à l'accueil</a>
          <a class="btn btn-verre" href="/catalogue">Explorer le catalogue</a>
        </nav>
      </section>
    </main>`,
  })
}
