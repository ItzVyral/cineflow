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

/**
 * Page complète : gabarit TSX (src/ui/Gabarit.tsx). `corps` est soit du HTML
 * déjà échappé par e(), soit un élément React. Tout ce qui vient de la base ou
 * de TMDB doit être passé par e() dans les gabarits en chaînes.
 */
export function page({ titre, corps, actif = "", user = null, recherche = "", chemin = "/", nomPage = "", description = "", scripts = ["/app.js"], immersif = false }) {
  return rendreDocument({ titre, corps, actif, user, recherche, chemin, nomPage, description, scripts, asset, immersif })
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
