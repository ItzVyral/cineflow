// Petites fonctions pures utilisées par les composants.
import { IMG, cleMedia, libelleKind } from "../media.js"
import type { EtatsUtilisateur, Media, TypeMedia, Utilisateur } from "./types"

export { IMG, cleMedia, libelleKind }

export const LIEN_GITHUB = "https://github.com/ItzVyral/cineflow"

// Un chemin TMDB ressemble à « /abc123.jpg » : tout le reste est ignoré.
const RE_CHEMIN_IMAGE = /^\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|svg|webp)$/

/** URL d'une image TMDB à la taille voulue (w92 … original), ou null. */
export function image(chemin: string | null | undefined, taille: string): string | null {
  return typeof chemin === "string" && RE_CHEMIN_IMAGE.test(chemin) ? `${IMG}${taille}${chemin}` : null
}

export const typeDe = (media: Pick<Media, "type">): TypeMedia => (media.type === "tv" ? "tv" : "movie")

/** Fiche d'un titre (bandeau, épisodes, avis, similaires, infos). */
export function lienMedia(media: Pick<Media, "type" | "id">): string {
  const id = Number(media.id)
  return typeDe(media) === "tv" ? `/serie/${id}` : `/film/${id}`
}

/** Lecteur : le film, ou la série au bon épisode (reprise gérée par le serveur et player.js). */
export function lienLecture(media: Pick<Media, "type" | "id">): string {
  return `${lienMedia(media)}/regarder`
}

export const annee = (date?: string | null): string => (date ? String(date).slice(0, 4) : "")

const dateDe = (valeur: string): Date =>
  /^\d{4}-\d{2}-\d{2}$/.test(valeur) ? new Date(`${valeur}T12:00:00Z`) : new Date(valeur)

/** 14 juin 2024 (ou le texte tel quel s'il n'est pas une date). */
export function dateLisible(valeur?: string | null): string {
  if (!valeur) return ""
  const date = dateDe(String(valeur))
  if (Number.isNaN(date.getTime())) return String(valeur)
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })
}

/** Date au mois abrégé : « 3 déc. 2026 ». */
export function dateCourte(valeur?: string | null): string {
  if (!valeur) return ""
  const date = dateDe(String(valeur))
  if (Number.isNaN(date.getTime())) return String(valeur)
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" })
}

/** 24 min, 1 h 05. */
export function dureeCourte(minutes?: number | null): string {
  const n = Number(minutes)
  if (!Number.isFinite(n) || n <= 0) return ""
  if (n < 60) return `${Math.round(n)} min`
  return `${Math.floor(n / 60)} h ${String(Math.round(n % 60)).padStart(2, "0")}`
}

export const deuxChiffres = (n: number): string => String(n).padStart(2, "0")

/** Nom d'une langue d'origine en français (« ja » → « Japonais »). */
export function nomLangue(code?: string | null): string {
  if (!code) return ""
  try {
    const nom = new Intl.DisplayNames(["fr"], { type: "language" }).of(code) ?? ""
    return nom ? nom[0].toUpperCase() + nom.slice(1) : ""
  } catch {
    return ""
  }
}

/** Classification française : badge court (« -12 », « TP ») et phrase complète. */
export function classification(valeur?: string | null): { badge: string, texte: string } | null {
  const brute = String(valeur ?? "").trim()
  if (!brute) return null
  if (/^(U|TP|0|tous publics?)$/i.test(brute)) return { badge: "TP", texte: "Tous publics" }
  const age = brute.match(/\d{1,2}/)?.[0]
  return age ? { badge: `-${age}`, texte: `Déconseillé aux moins de ${age} ans` } : { badge: brute, texte: brute }
}

export const initiales = (nom: string): string => String(nom ?? "")
  .split(/\s+/)
  .filter(Boolean)
  .slice(0, 2)
  .map((mot) => mot[0]?.toUpperCase() ?? "")
  .join("")

/** 2 h 45 min, 45 min. */
export function duree(minutes?: number | null): string {
  const n = Number(minutes)
  if (!Number.isFinite(n) || n <= 0) return ""
  if (n < 60) return `${Math.round(n)} min`
  return `${Math.floor(n / 60)} h ${String(Math.round(n % 60)).padStart(2, "0")} min`
}

export const codeEpisode = (saison: number, episode: number): string =>
  `S${String(saison).padStart(2, "0")}E${String(episode).padStart(2, "0")}`

export function saisonsLisibles(media: Pick<Media, "type" | "saisons">): string {
  const n = Number(media.saisons)
  if (media.type !== "tv" || !n) return ""
  return `${n} saison${n > 1 ? "s" : ""}`
}

export function noteLisible(note?: number | null): string {
  const n = Number(note)
  return Number.isFinite(n) && n > 0 ? `★ ${n.toFixed(1).replace(".", ",")}` : ""
}

/** Infos courtes d'un titre : « 2024 · 2 h 45 min · ★ 8,1 ». */
export function infosTitre(media: Media): string[] {
  return [annee(media.date), duree(media.runtime) || saisonsLisibles(media), noteLisible(media.note)].filter(Boolean)
}

export function etats(etats: EtatsUtilisateur | undefined, media: Pick<Media, "type" | "id">) {
  const cle = cleMedia(typeDe(media), media.id)
  return { favori: Boolean(etats?.favoris.has(cle)), liste: Boolean(etats?.liste.has(cle)) }
}

// --- Compte Discord ------------------------------------------------------------

export function avatarUrl(user: Utilisateur | null | undefined, taille = 64): string {
  if (!user) return ""
  if (user.avatar) {
    return `https://cdn.discordapp.com/avatars/${encodeURIComponent(user.id)}/${encodeURIComponent(user.avatar)}.png?size=${taille}`
  }
  let index = 0
  try {
    index = Number((BigInt(user.id) >> 22n) % 6n)
  } catch {
    index = 0
  }
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`
}

/** Décoration d'avatar Discord : un preset PNG de 288 px, superposé à l'avatar. */
export function avatarDecorationUrl(user: Utilisateur | null | undefined): string {
  if (!user?.avatar_decoration) return ""
  // `passthrough=true` : le CDN renvoie l'APNG animé (comme dans Discord).
  return `https://cdn.discordapp.com/avatar-decoration-presets/${encodeURIComponent(user.avatar_decoration)}.png?size=240&passthrough=true`
}

/**
 * Lien Admin du menu : admin principal (ADMIN_DISCORD_IDS) ou modérateur
 * (`moderateur` posé par server.js). L'accès est revérifié dans src/routes/admin.js.
 */
export function estAdmin(user: Utilisateur | null | undefined): boolean {
  if (user?.moderateur === true) return true
  const ids = String(process.env.ADMIN_DISCORD_IDS ?? "").split(",").map((id) => id.trim())
  return Boolean(user?.id) && ids.includes(String(user?.id))
}

/** Invitation Discord (DISCORD_SERVER_LINK), vide si absente ou mal formée. */
export function lienDiscord(): string {
  const valeur = String(process.env.DISCORD_SERVER_LINK ?? "").trim()
  return /^https:\/\/(discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]{2,64}$/.test(valeur) ? valeur : ""
}
