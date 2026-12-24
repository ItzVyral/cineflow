import "dotenv/config"
import { promisify } from "node:util"
import zlib from "node:zlib"
import * as db from "./db.js"
import { estTypeMedia } from "./media.js"

export { IMG } from "./media.js"

const BASE = "https://heiwastream.fr/api/v1"
const DELAI_MAX_MS = 12_000
const USER_AGENT = "CineFlow/1.2"

/** Durée de vie des listes HeiwaStream gardées en mémoire (catalogue, nouveautés, exports). */
const DOUZE_HEURES = 12 * 60

/** Erreur HTTP renvoyée par HeiwaStream, avec le corps JSON quand il existe. */
export class ErreurHeiwa extends Error {
  constructor(status, message, corps = null) {
    super(message)
    this.name = "ErreurHeiwa"
    this.status = status
    this.corps = corps
  }
}

/** Erreur HTTP renvoyée par TMDB (utilisée pour les fiches et les images). */
export class ErreurTmdb extends Error {
  constructor(status, message) {
    super(message)
    this.name = "ErreurTmdb"
    this.status = status
  }
}

// --- Coupe-circuit ------------------------------------------------------------
// Les 429 ont tous le code rate_limited. Seul le message précise le quota.
// En cas de format inconnu, on protège la clé entière.
const pauses = new Map()
let prochainNettoyage = 0

function portees(chemin, corps) {
  const cles = ["global"]
  if (chemin.startsWith("/export/")) cles.push("exports")
  if (chemin === "/requests" && corps) cles.push("demandes", `demandeur:${corps.requester}`)
  if (chemin === "/reviews" && corps) {
    cles.push("avis", `auteur:${corps.reviewer}`, `titre:${corps.type}:${corps.tmdb}`)
    if (corps.comment) cles.push("commentaires")
  }
  return cles
}

function quotaRefuse(message, cles) {
  if (cles.includes("exports") && message.startsWith("Export limit:")) return "exports"
  if (cles.includes("demandes") && message.startsWith("Request limit:")) {
    if (message.includes("same requester")) return cles.find(c => c.startsWith("demandeur:"))
    if (/per minute|per day for your key/.test(message)) return "demandes"
  }
  if (cles.includes("avis") && message.startsWith("Review limit:")) {
    if (message.includes("same reviewer")) return cles.find(c => c.startsWith("auteur:"))
    if (message.includes("same title")) return cles.find(c => c.startsWith("titre:"))
    if (message.includes("with a comment") && cles.includes("commentaires")) return "commentaires"
    if (/per minute|per day for your key/.test(message)) return "avis"
  }
  return "global"
}

function pauseActive(cles) {
  const maintenant = Date.now()
  if (maintenant >= prochainNettoyage) {
    for (const [cle, pause] of pauses) if (pause.fin <= maintenant) pauses.delete(cle)
    prochainNettoyage = maintenant + 60_000
  }
  let active
  for (const cle of cles) {
    const pause = pauses.get(cle)
    if (pause && pause.fin > (active?.fin ?? maintenant)) active = pause
  }
  return active
}

function secondesRetryAfter(reponse, defaut) {
  const valeur = Number(reponse.headers.get("Retry-After"))
  return Number.isFinite(valeur) && valeur > 0 ? valeur : defaut
}

function mettreEnPause(reponse, donnees, cles, defaut) {
  const cle = quotaRefuse(String(donnees?.message ?? ""), cles)
  const fin = Date.now() + secondesRetryAfter(reponse, defaut) * 1000
  if (fin > (pauses.get(cle)?.fin ?? 0)) pauses.set(cle, { fin, status: reponse.status })
  return fin
}

/**
 * Appelle l'API HeiwaStream. La clé ne quitte jamais le serveur.
 * `options.body` peut être un objet JSON : il est sérialisé automatiquement.
 */
export async function heiwa(chemin, options = {}) {
  const cle = process.env.HEIWA_CLE
  if (!cle) throw new ErreurHeiwa(503, "HEIWA_CLE est absent du .env")
  const cles = portees(chemin, options.body)
  const pause = pauseActive(cles)
  if (pause) {
    const erreur = new ErreurHeiwa(pause.status, "HeiwaStream en pause")
    erreur.retryAfter = Math.max(1, Math.ceil((pause.fin - Date.now()) / 1000))
    throw erreur
  }

  const entetes = {
    Authorization: `Bearer ${cle}`,
    "User-Agent": USER_AGENT,
    ...options.headers,
  }

  let corps = options.body
  if (corps && typeof corps === "object") {
    corps = JSON.stringify(corps)
    entetes["Content-Type"] = "application/json"
  }

  const reponse = await fetch(BASE + chemin, {
    ...options,
    body: corps,
    headers: entetes,
    signal: options.signal ?? AbortSignal.timeout(DELAI_MAX_MS),
  })

  const texte = await reponse.text().catch((erreur) => {
    if (reponse.status !== 429 && reponse.status !== 503) throw erreur
    return ""
  })
  let donnees = null
  if (texte) {
    try {
      donnees = JSON.parse(texte)
    } catch {
      donnees = null
    }
  }

  if (!reponse.ok) {
    const message = donnees?.message ?? donnees?.error ?? `HeiwaStream ${reponse.status}`
    const erreur = new ErreurHeiwa(reponse.status, message, donnees)
    if (reponse.status === 429 || reponse.status === 503) {
      const fin = mettreEnPause(reponse, donnees, cles, reponse.status === 429 ? 60 : 30)
      erreur.retryAfter = Math.max(1, Math.ceil((fin - Date.now()) / 1000))
    }
    throw erreur
  }

  return donnees
}

// --- Cache mémoire ----------------------------------------------------------

const memoire = new Map()
// Chargements en cours : dix visiteurs qui ouvrent la même page en même temps
// ne déclenchent qu'un seul appel.
const enVol = new Map()

function garder(cle, valeur, jusqua) {
  memoire.set(cle, { valeur, jusqua })

  // Évite de garder indéfiniment les clés de recherche / disponibilité.
  if (memoire.size > 1200) {
    const maintenant = Date.now()
    for (const [k, v] of memoire) {
      if (v.jusqua <= maintenant) memoire.delete(k)
    }
  }
}

function dedoublonner(cle, charger) {
  if (enVol.has(cle)) return enVol.get(cle)
  const promesse = Promise.resolve()
    .then(charger)
    .finally(() => enVol.delete(cle))
  enVol.set(cle, promesse)
  return promesse
}

export async function enCache(cle, minutes, charger) {
  const garde = memoire.get(cle)
  if (garde && garde.jusqua > Date.now()) return garde.valeur

  return dedoublonner(cle, async () => {
    const valeur = await charger()
    garder(cle, valeur, Date.now() + minutes * 60_000)
    return valeur
  })
}

/**
 * Comme `enCache`, avec une copie en base : une instance qui redémarre relit la
 * copie au lieu de rappeler HeiwaStream. Si l'appel échoue, la dernière copie
 * connue (même périmée) est servie.
 */
async function enCacheDurable(cle, minutes, charger) {
  const garde = memoire.get(cle)
  if (garde && garde.jusqua > Date.now()) return garde.valeur

  return dedoublonner(cle, async () => {
    const duree = minutes * 60_000
    const ligne = await db.lireCacheHeiwa(cle).catch(() => null)
    let copie
    if (ligne) {
      try {
        copie = JSON.parse(ligne.valeur)
      } catch {
        copie = undefined
      }
    }
    const date = ligne ? new Date(ligne.maj).getTime() : 0
    if (copie !== undefined && Date.now() - date < duree) {
      garder(cle, copie, date + duree)
      return copie
    }

    try {
      const valeur = await charger()
      garder(cle, valeur, Date.now() + duree)
      db.ecrireCacheHeiwa(cle, JSON.stringify(valeur)).catch(() => {})
      return valeur
    } catch (erreur) {
      if (copie === undefined) throw erreur
      // Copie périmée : on la ressert 5 min avant de réessayer.
      garder(cle, copie, Date.now() + 5 * 60_000)
      return copie
    }
  })
}

export function oublier(cle) {
  memoire.delete(cle)
}

// --- TMDB (fiches et images) -------------------------------------------------

function cleTmdb() {
  if (!process.env.TMDB_KEY) throw new ErreurTmdb(503, "TMDB_KEY est absent du .env")
  return process.env.TMDB_KEY
}

const tmdbBrut = (type, id) => enCache(`tmdb:${type}:${id}`, 60, async () => {
  // Une seule requête TMDB : la fiche, le casting, les vidéos, les
  // recommandations, les images et la classification (âge conseillé) arrivent
  // ensemble, puis restent en cache 1 h.
  const classification = type === "tv" ? "content_ratings" : "release_dates"
  const url = `https://api.themoviedb.org/3/${type}/${id}?language=fr-FR&include_image_language=fr,en,null&append_to_response=credits,videos,recommendations,images,${classification}&api_key=${cleTmdb()}`
  const reponse = await fetch(url, {
    headers: { "User-Agent": "CineFlow/1.3" },
    signal: AbortSignal.timeout(DELAI_MAX_MS),
  })
  if (!reponse.ok) throw new ErreurTmdb(reponse.status, `TMDB ${reponse.status}`)
  return reponse.json()
})

const tmdbSaisonBrut = (id, saison) => enCache(`tmdb:saison:${id}:${saison}`, 60, async () => {
  const url = `https://api.themoviedb.org/3/tv/${id}/season/${saison}?language=fr-FR&api_key=${cleTmdb()}`
  const reponse = await fetch(url, {
    headers: { "User-Agent": "CineFlow/1.3" },
    signal: AbortSignal.timeout(DELAI_MAX_MS),
  })
  if (reponse.status === 404) return null
  if (!reponse.ok) throw new ErreurTmdb(reponse.status, `TMDB ${reponse.status}`)
  return reponse.json()
})

function genresDe(donnees) {
  return (donnees?.genres ?? [])
    .map((genre) => (typeof genre === "string" ? genre : genre?.name))
    .filter(Boolean)
}

/** Un animé TMDB est une série japonaise classée « Animation ». */
function estAnime(donnees) {
  return donnees?.original_language === "ja" && genresDe(donnees).includes("Animation")
}

function logoDe(donnees) {
  const logos = donnees?.images?.logos ?? []
  return (logos.find((logo) => logo.iso_639_1 === "fr") ?? logos[0])?.file_path ?? null
}

function castingDe(donnees) {
  return (donnees?.credits?.cast ?? [])
    .map((personne) => ({
      nom: personne?.name ?? "",
      personnage: personne?.character ?? (Array.isArray(personne?.roles) ? personne.roles[0]?.character : "") ?? "",
      photo: personne?.profile_path ?? null,
    }))
    .filter((personne) => personne.nom)
    .slice(0, 12)
}

function nomsEquipe(crew, metiers) {
  const vus = new Set()
  const noms = []
  for (const personne of Array.isArray(crew) ? crew : []) {
    if (!metiers.includes(personne?.job)) continue
    const nom = String(personne?.name ?? "").trim()
    if (!nom || vus.has(nom)) continue
    vus.add(nom)
    noms.push(nom)
    if (noms.length >= 5) break
  }
  return noms
}

function bandeAnnonceDe(donnees) {
  const videos = (donnees?.videos?.results ?? []).filter((video) => video?.site === "YouTube" && video?.key)
  const trailer = videos.find((video) => video.type === "Trailer" && video.iso_639_1 === "fr")
    ?? videos.find((video) => video.type === "Trailer" && video.official)
    ?? videos.find((video) => video.type === "Trailer")
    ?? videos.find((video) => video.type === "Teaser")
  return trailer?.key ?? null
}

function recommandationsDe(donnees, type) {
  const vus = new Set()
  const recommandations = []
  for (const element of donnees?.recommendations?.results ?? []) {
    const id = Number(element?.id)
    if (!Number.isSafeInteger(id) || id <= 0 || vus.has(id)) continue
    vus.add(id)
    recommandations.push({
      type,
      id,
      titre: (type === "tv" ? element?.name : element?.title) ?? element?.original_name ?? element?.original_title ?? "Sans titre",
      poster_path: element?.poster_path ?? null,
      backdrop_path: element?.backdrop_path ?? null,
      date: (type === "tv" ? element?.first_air_date : element?.release_date) ?? "",
      note: Number(element?.vote_average) || 0,
      genres: [],
      langue: element?.original_language ?? null,
      kind: null,
    })
    if (recommandations.length >= 18) break
  }
  return recommandations
}

/** Classification française (« 12 », « 16 », « U »…), vide si TMDB n'en donne pas. */
function classificationDe(donnees, type) {
  if (type === "tv") {
    const fr = (donnees?.content_ratings?.results ?? []).find((element) => element?.iso_3166_1 === "FR")
    return String(fr?.rating ?? "").trim().slice(0, 8)
  }
  const fr = (donnees?.release_dates?.results ?? []).find((element) => element?.iso_3166_1 === "FR")
  return (fr?.release_dates ?? [])
    .map((date) => String(date?.certification ?? "").trim())
    .find(Boolean)?.slice(0, 8) ?? ""
}

function normaliserTmdb(type, id, donnees) {
  const estSerie = type === "tv"
  const genres = genresDe(donnees)
  const crew = donnees?.credits?.crew ?? []

  return {
    type,
    id: Number(donnees?.id ?? id),
    titre: (estSerie ? donnees?.name : donnees?.title)
      ?? donnees?.original_name
      ?? donnees?.original_title
      ?? "Sans titre",
    titreOriginal: (estSerie ? donnees?.original_name : donnees?.original_title) ?? "",
    overview: donnees?.overview ?? "",
    slogan: donnees?.tagline ?? "",
    poster_path: donnees?.poster_path ?? null,
    backdrop_path: donnees?.backdrop_path ?? null,
    logo: logoDe(donnees),
    date: (estSerie ? donnees?.first_air_date : donnees?.release_date) ?? "",
    note: Number(donnees?.vote_average) || 0,
    runtime: estSerie ? null : (Number(donnees?.runtime) || null),
    dureeEpisodes: estSerie ? (Number(donnees?.episode_run_time?.[0]) || null) : null,
    saisons: estSerie ? (Number(donnees?.number_of_seasons) || 0) : 0,
    episodesTotal: estSerie ? (Number(donnees?.number_of_episodes) || 0) : 0,
    classification: classificationDe(donnees, type),
    saisonListe: estSerie
      ? (donnees?.seasons ?? [])
        .filter((saison) => Number(saison.season_number) > 0)
        .map((saison) => ({
          saison: Number(saison.season_number),
          episodes: Number(saison.episode_count) || 0,
          nom: saison.name ?? "",
          date: saison.air_date ?? "",
          poster_path: saison.poster_path ?? null,
          overview: saison.overview ?? "",
        }))
      : [],
    genres,
    langue: donnees?.original_language ?? null,
    kind: estSerie ? (estAnime(donnees) ? "anime" : "series") : "movie",
    casting: castingDe(donnees),
    realisateurs: nomsEquipe(crew, ["Director"]),
    scenaristes: nomsEquipe(crew, ["Screenplay", "Writer", "Story", "Teleplay"]),
    createurs: (donnees?.created_by ?? []).map((personne) => personne?.name).filter(Boolean),
    bandeAnnonce: bandeAnnonceDe(donnees),
    recommandations: recommandationsDe(donnees, type),
  }
}

function normaliserHeiwa(type, id, donnees) {
  const estSerie = type === "tv"

  return {
    type,
    id: Number(donnees?.tmdb ?? id),
    titre: donnees?.title ?? "Sans titre",
    titreOriginal: donnees?.original_title ?? "",
    overview: donnees?.overview ?? "",
    slogan: donnees?.tagline ?? "",
    poster_path: donnees?.poster ?? null,
    backdrop_path: donnees?.backdrop ?? null,
    logo: donnees?.logo ?? null,
    date: donnees?.release_date ?? "",
    note: 0,
    runtime: estSerie ? null : (Number(donnees?.runtime) || null),
    dureeEpisodes: null,
    saisons: estSerie
      ? (typeof donnees?.seasons === "number" ? donnees.seasons : (donnees?.seasons?.length ?? 0))
      : 0,
    saisonListe: estSerie && Array.isArray(donnees?.seasons)
      ? donnees.seasons
        .filter((saison) => Number(saison?.season ?? saison?.season_number) > 0)
        .map((saison) => ({
          saison: Number(saison.season ?? saison.season_number),
          episodes: Number(saison.episodes?.length ?? saison.episode_count) || 0,
          nom: saison.name ?? "",
          date: saison.air_date ?? "",
          poster_path: saison.poster ?? saison.poster_path ?? null,
          overview: "",
        }))
      : [],
    genres: genresDe(donnees),
    langue: null,
    kind: estSerie ? "series" : "movie",
    casting: [],
    realisateurs: [],
    scenaristes: [],
    createurs: [],
    bandeAnnonce: donnees?.trailer ?? null,
    recommandations: [],
  }
}

/**
 * Fiche normalisée d'un film ou d'une série. TMDB fournit les affiches, le
 * logo et la note ; l'API HeiwaStream sert de secours si TMDB est indisponible
 * (sauf `secoursHeiwa: false`, pour ne pas multiplier les appels /title).
 */
export async function fiche(type, id, { secoursHeiwa = true } = {}) {
  if (!estTypeMedia(type)) throw new ErreurTmdb(404, "Type de média invalide")
  const numero = Number(id)
  if (!Number.isSafeInteger(numero) || numero <= 0) throw new ErreurTmdb(404, "Titre introuvable")

  try {
    const donnees = await tmdbBrut(type, numero)
    return normaliserTmdb(type, numero, donnees)
  } catch (erreur) {
    if (!secoursHeiwa) throw erreur
    try {
      const donnees = await titreHeiwa(type, numero)
      return normaliserHeiwa(type, numero, donnees)
    } catch {
      throw erreur
    }
  }
}
// --- Index du catalogue (/export/titles et /export/episodes) ------------------
// Doc : https://heiwastream.fr/docs/api-importer. Tout le catalogue en deux appels,
// au lieu d'appels /available, /tv et /find titre par titre.
// - 10 exports par heure au plus, par compte, titres et épisodes ensemble ;
//   un 304 (If-None-Match avec l'ETag précédent) ne compte pas.
// - On rafraîchit toutes les 12 h. Une copie compacte est gardée en base pour
//   qu'une instance qui redémarre ne refasse pas l'export.

const EXPORTS = {
  titres: { chemin: "/export/titles", cle: "export:titres:v1", compacter: compacterTitres, lire: lireTitres },
  episodes: { chemin: "/export/episodes", cle: "export:episodes:v1", compacter: compacterEpisodes, lire: lireEpisodes },
}

const etatsExport = {
  titres: { index: null, etag: null, maj: 0, prochainEssai: 0, enCours: null, copieLue: false },
  episodes: { index: null, etag: null, maj: 0, prochainEssai: 0, enCours: null, copieLue: false },
}

/** Les combinaisons de langues se répètent : on les range dans une table. */
function tableLangues() {
  const liste = []
  const positions = new Map()
  return {
    liste,
    indice(langues) {
      const cle = (Array.isArray(langues) ? langues : []).map(String).join(",")
      if (!positions.has(cle)) {
        positions.set(cle, liste.length)
        liste.push(cle)
      }
      return positions.get(cle)
    },
  }
}

const languesDepuis = (liste, indice) => {
  const cle = liste[indice]
  return cle ? cle.split(",") : []
}

function compacterTitres(donnees) {
  const langues = tableLangues()
  const lignes = []
  for (const titre of Array.isArray(donnees?.results) ? donnees.results : []) {
    const id = Number(titre?.tmdb)
    if ((titre?.type !== "movie" && titre?.type !== "tv") || !Number.isSafeInteger(id) || id <= 0) continue
    lignes.push([
      titre.type,
      id,
      String(titre.title ?? ""),
      Number(titre.year) || 0,
      titre.kind ?? null,
      langues.indice(titre.languages),
      titre.quality ?? null,
      Number(titre.rating) || 0,
    ])
  }
  return { langues: langues.liste, lignes }
}

/** Pour la recherche locale : minuscules, sans accents ni ponctuation. */
export function normaliserTexte(texte) {
  return String(texte ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

function lireTitres(compact) {
  const map = new Map()
  const langues = Array.isArray(compact?.langues) ? compact.langues : []
  for (const [type, tmdb, titre, annee, kind, indice, quality, note] of compact?.lignes ?? []) {
    map.set(`${type}:${tmdb}`, {
      type,
      tmdb,
      title: titre,
      year: annee || null,
      kind,
      languages: languesDepuis(langues, indice),
      quality,
      rating: note,
      recherche: normaliserTexte(titre),
    })
  }
  return map.size ? map : null
}

function compacterEpisodes(donnees) {
  const langues = tableLangues()
  const series = {}
  for (const serie of Array.isArray(donnees?.results) ? donnees.results : []) {
    const id = Number(serie?.tmdb)
    if (!Number.isSafeInteger(id) || id <= 0) continue
    const saisons = []
    for (const saison of Array.isArray(serie?.seasons) ? serie.seasons : []) {
      const numero = Number(saison?.season)
      if (!Number.isInteger(numero) || numero < 0) continue
      const liste = []
      for (const episode of Array.isArray(saison?.episodes) ? saison.episodes : []) {
        const n = Number(episode?.episode)
        if (Number.isInteger(n) && n > 0) liste.push([n, langues.indice(episode.languages)])
      }
      if (liste.length) saisons.push([numero, liste])
    }
    if (saisons.length) series[id] = saisons
  }
  return { langues: langues.liste, series }
}

function lireEpisodes(compact) {
  const map = new Map()
  const langues = Array.isArray(compact?.langues) ? compact.langues : []
  for (const [id, saisons] of Object.entries(compact?.series ?? {})) {
    const parSaison = new Map()
    for (const [numero, liste] of saisons) {
      parSaison.set(Number(numero), liste.map(([n, indice]) => ({
        episode: n,
        languages: languesDepuis(langues, indice),
      })))
    }
    map.set(Number(id), parSaison)
  }
  return map.size ? { series: map } : null
}

// Les copies d'export pèsent plusieurs Mo et partent vers la base deux fois par
// jour : ce trafic sortant compte dans la bande passante de l'hébergeur. Elles sont
// donc compressées (« br: » + base64) ; les anciennes copies en JSON restent lisibles.
const PREFIXE_BROTLI = "br:"
const compresser = promisify(zlib.brotliCompress)
const decompresser = promisify(zlib.brotliDecompress)

async function emballerCopie(compact) {
  const octets = await compresser(JSON.stringify(compact), {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
  })
  return PREFIXE_BROTLI + octets.toString("base64")
}

async function deballerCopie(valeur) {
  if (!valeur.startsWith(PREFIXE_BROTLI)) return JSON.parse(valeur)
  const octets = await decompresser(Buffer.from(valeur.slice(PREFIXE_BROTLI.length), "base64"))
  return JSON.parse(octets.toString("utf8"))
}

async function rafraichirExport(nom) {
  const conf = EXPORTS[nom]
  const etat = etatsExport[nom]
  const duree = DOUZE_HEURES * 60_000

  // 1. Copie en base (une seule lecture par instance).
  if (!etat.copieLue) {
    etat.copieLue = true
    const ligne = await db.lireCacheHeiwa(conf.cle).catch(() => null)
    if (ligne) {
      try {
        const index = conf.lire(await deballerCopie(ligne.valeur))
        if (index) {
          etat.index = index
          etat.etag = ligne.etag
          etat.maj = new Date(ligne.maj).getTime()
          appliquerAjouts(nom)
        }
      } catch {
        // Copie illisible : on refait l'export.
      }
    }
    if (etat.index && Date.now() - etat.maj < duree) return
  }

  // 2. Export HeiwaStream, conditionnel si on a déjà une version.
  const cle = process.env.HEIWA_CLE
  const cles = portees(conf.chemin)
  if (!cle || Date.now() < etat.prochainEssai || pauseActive(cles)) return

  const reponse = await fetch(BASE + conf.chemin, {
    headers: {
      Authorization: `Bearer ${cle}`,
      "User-Agent": USER_AGENT,
      "Accept-Encoding": "gzip, br",
      ...(etat.etag && etat.index ? { "If-None-Match": etat.etag } : {}),
    },
    signal: AbortSignal.timeout(120_000),
  })

  if (reponse.status === 304) {
    etat.maj = Date.now()
    db.toucherCacheHeiwa(conf.cle).catch(() => {})
    return
  }
  if (!reponse.ok) {
    if (reponse.status === 429) {
      mettreEnPause(reponse, await reponse.json().catch(() => null), cles, 15 * 60)
      return
    }
    // Un export en préparation (503) ne bloque pas l’autre.
    etat.prochainEssai = Date.now() + secondesRetryAfter(reponse, 15 * 60) * 1000
    console.warn(`[CineFlow] ${conf.chemin} : HeiwaStream ${reponse.status}, nouvel essai plus tard.`)
    await reponse.body?.cancel().catch(() => {})
    return
  }

  const compact = conf.compacter(await reponse.json())
  const index = conf.lire(compact)
  if (!index) {
    etat.prochainEssai = Date.now() + 15 * 60_000
    return
  }
  etat.index = index
  etat.etag = reponse.headers.get("ETag")
  etat.maj = Date.now()
  appliquerAjouts(nom)
  emballerCopie(compact)
    .then((copie) => db.ecrireCacheHeiwa(conf.cle, copie, etat.etag))
    .catch((erreur) => {
      console.warn(`[CineFlow] Copie de ${conf.chemin} non enregistrée : ${erreur?.message ?? erreur}`)
    })
}

/**
 * Index d'un export, ou null s'il n'a pas pu être chargé. Le premier chargement
 * est attendu ; ensuite la version gardée est servie pendant le rafraîchissement.
 */
async function indexExport(nom) {
  const etat = etatsExport[nom]
  synchroniserAjouts()
  const perime = Date.now() - etat.maj >= DOUZE_HEURES * 60_000
  if ((perime || !etat.index) && !etat.enCours && Date.now() >= etat.prochainEssai) {
    etat.enCours = rafraichirExport(nom)
      .catch((erreur) => {
        etat.prochainEssai = Date.now() + 15 * 60_000
        console.warn(`[CineFlow] Export ${nom} indisponible : ${erreur?.message ?? erreur}`)
      })
      .finally(() => { etat.enCours = null })
  }
  if (!etat.index && etat.enCours) await etat.enCours
  return etat.index
}

/** Index `type:tmdb` des titres lisibles, ou null s'il n'a pas encore pu être chargé. */
export const indexCatalogue = () => indexExport("titres")

/** Index des épisodes lisibles `{ series: Map(tmdb -> Map(saison -> [{episode, languages}])) }`. */
const indexEpisodes = () => indexExport("episodes")

// --- Webhook « news » ----------------------------------------------------------
// Doc : https://heiwastream.fr/docs/api-webhooks. HeiwaStream envoie chaque film et
// épisode ajouté (moins d'une minute après) : on l'ajoute aux index en mémoire et
// aux nouveautés, sans aucun appel. Les ajouts des dernières 24 h sont gardés en
// base (`webhook:ajouts:v1`) : les autres instances les relisent (une lecture en
// base par minute au plus) et les réappliquent après chaque export.

const CLE_AJOUTS = "webhook:ajouts:v1"
const GARDER_AJOUTS_MS = 24 * 60 * 60_000
const MAX_AJOUTS = 5000

let ajouts = [] // du plus récent au plus ancien
let versionAjouts = null
let dernierControleAjouts = 0

/** Webhook branché : HEIWA_WEBHOOK_SECRET (signature) ou HEIWA_WEBHOOK_MDP (en-tête privé). */
export function webhookConfigure() {
  return Boolean(process.env.HEIWA_WEBHOOK_SECRET || process.env.HEIWA_WEBHOOK_MDP)
}

function normaliserAjout(element) {
  const type = element?.type === "tv" ? "tv" : element?.type === "movie" ? "movie" : null
  const tmdb = Number(element?.tmdb)
  if (!type || !Number.isSafeInteger(tmdb) || tmdb <= 0) return null
  const season = Number(element?.season)
  const episode = Number(element?.episode)
  if (type === "tv" && (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode <= 0)) return null
  const at = Date.parse(element?.at)
  return {
    type,
    tmdb,
    title: typeof element?.title === "string" ? element.title.slice(0, 300) : "",
    ...(type === "tv" ? { season, episode } : {}),
    languages: (Array.isArray(element?.languages) ? element.languages : []).map(String).slice(0, 10),
    at: Number.isFinite(at) ? at : Date.now(),
  }
}

const cleAjout = (ajout) => `${ajout.type}:${ajout.tmdb}:${ajout.season ?? ""}:${ajout.episode ?? ""}`

/** Fusionne, dédoublonne (le plus récent gagne) et oublie ce qui a plus de 24 h. */
function fusionnerAjouts(...listes) {
  const limite = Date.now() - GARDER_AJOUTS_MS
  const parCle = new Map()
  for (const ajout of listes.flat()) {
    if (!ajout || ajout.at < limite) continue
    const cle = cleAjout(ajout)
    const deja = parCle.get(cle)
    if (!deja || ajout.at > deja.at) parCle.set(cle, ajout)
  }
  return [...parCle.values()].sort((a, b) => b.at - a.at).slice(0, MAX_AJOUTS)
}

function ajouterAuxIndex(ajout, nom) {
  if (nom === "titres") {
    const index = etatsExport.titres.index
    if (!index) return
    const cle = `${ajout.type}:${ajout.tmdb}`
    const connu = index.get(cle)
    if (!connu) {
      index.set(cle, {
        type: ajout.type,
        tmdb: ajout.tmdb,
        title: ajout.title,
        year: null,
        kind: ajout.type === "tv" ? null : "movie",
        languages: ajout.languages,
        quality: null,
        rating: 0,
        recherche: normaliserTexte(ajout.title),
      })
    } else if (ajout.type === "movie" && ajout.languages.length) {
      connu.languages = ajout.languages
    }
    return
  }

  if (ajout.type !== "tv") return
  const index = etatsExport.episodes.index
  if (!index) return
  let serie = index.series.get(ajout.tmdb)
  if (!serie) {
    serie = new Map()
    index.series.set(ajout.tmdb, serie)
  }
  const liste = serie.get(ajout.season) ?? []
  const existant = liste.find((element) => element.episode === ajout.episode)
  if (existant) {
    if (ajout.languages.length) existant.languages = ajout.languages
  } else {
    liste.push({ episode: ajout.episode, languages: ajout.languages })
    liste.sort((a, b) => a.episode - b.episode)
  }
  serie.set(ajout.season, liste)
}

/** Réapplique les ajouts connus sur un index (après une copie en base ou un export). */
function appliquerAjouts(nom) {
  for (const ajout of [...ajouts].reverse()) ajouterAuxIndex(ajout, nom)
}

/** Relit les ajouts en base si une autre instance a reçu le webhook (au plus une fois par minute). */
function synchroniserAjouts() {
  if (!webhookConfigure() || Date.now() - dernierControleAjouts < 60_000) return
  dernierControleAjouts = Date.now()
  db.lireCacheHeiwa(CLE_AJOUTS)
    .then((ligne) => {
      if (!ligne) return
      const version = new Date(ligne.maj).toISOString()
      if (version === versionAjouts) return
      versionAjouts = version
      const lus = JSON.parse(ligne.valeur)
      const nouveaux = fusionnerAjouts(Array.isArray(lus) ? lus.map(normaliserAjout) : [])
      const connus = new Set(ajouts.map(cleAjout))
      ajouts = fusionnerAjouts(nouveaux, ajouts)
      for (const ajout of [...nouveaux].reverse()) {
        if (connus.has(cleAjout(ajout))) continue
        ajouterAuxIndex(ajout, "titres")
        ajouterAuxIndex(ajout, "episodes")
      }
    })
    .catch(() => {})
}

/**
 * Traite un message du webhook (déjà authentifié). Seul `news` touche au
 * catalogue ; `test`, `report` et `request` sont seulement notés.
 */
export async function recevoirWebhook(message) {
  const evenement = message?.event
  if (evenement !== "news") {
    if (evenement === "test") console.log("[CineFlow] Webhook HeiwaStream : test reçu.")
    return
  }

  const nouveaux = fusionnerAjouts((Array.isArray(message.items) ? message.items : []).map(normaliserAjout))
  for (const ajout of [...nouveaux].reverse()) {
    ajouterAuxIndex(ajout, "titres")
    ajouterAuxIndex(ajout, "episodes")
  }
  ajouts = fusionnerAjouts(nouveaux, ajouts)

  // `more` > 0 : des ajouts ne tenaient pas dans l'envoi. On redemandera /news
  // une fois, à la prochaine visite de l'accueil.
  if (Number(message.more) > 0) {
    oublier("nouveautes:v1")
    await db.perimerCacheHeiwa("nouveautes:v1").catch(() => {})
  }

  // Fusion avec ce que les autres instances ont déjà écrit, puis copie en base.
  const ligne = await db.lireCacheHeiwa(CLE_AJOUTS).catch(() => null)
  let enBase = []
  try {
    enBase = ligne ? JSON.parse(ligne.valeur).map(normaliserAjout) : []
  } catch {
    enBase = []
  }
  const connus = new Set(ajouts.map(cleAjout))
  for (const ajout of fusionnerAjouts(enBase).reverse()) {
    if (connus.has(cleAjout(ajout))) continue
    ajouterAuxIndex(ajout, "titres")
    ajouterAuxIndex(ajout, "episodes")
  }
  ajouts = fusionnerAjouts(ajouts, enBase)
  await db.ecrireCacheHeiwa(CLE_AJOUTS, JSON.stringify(ajouts))
  dernierControleAjouts = Date.now()
}

/** Ajoute le titre connu de l'index aux éléments réduits à leur identifiant. */
async function avecTitres(elements) {
  const index = await indexCatalogue().catch(() => null)
  return elements.map((element) => {
    const connu = index?.get(`${element.type}:${element.tmdb}`)
    return connu
      ? { ...element, title: connu.title, year: connu.year, kind: element.kind ?? connu.kind }
      : element
  })
}

/** Garde seulement `{ type, tmdb, kind }` : les images et textes viennent de TMDB. */
function identifiants(resultats) {
  return (Array.isArray(resultats) ? resultats : [])
    .map((element) => ({
      type: element?.type === "tv" ? "tv" : "movie",
      tmdb: Number(element?.tmdb),
      kind: element?.kind ?? null,
    }))
    .filter((element) => Number.isSafeInteger(element.tmdb) && element.tmdb > 0)
}

// --- HeiwaStream -------------------------------------------------------------

/**
 * Recherche dans le catalogue, uniquement dans l'index interne (export + webhook) :
 * aucun appel HeiwaStream, jamais de /find.
 */
export async function rechercherHeiwa(requete, { type = null } = {}) {
  const q = String(requete ?? "").trim().slice(0, 100)
  if (q.length < 2) return { query: q, results: [] }

  const typeValide = estTypeMedia(type) ? type : null
  const index = await indexCatalogue().catch(() => null)
  // Index pas encore chargé : la page affiche « recherche indisponible ».
  if (!index) throw new ErreurHeiwa(503, "Catalogue pas encore chargé")

  {
    const cherche = normaliserTexte(q)
    const mots = cherche.split(" ").filter(Boolean)
    const trouves = []
    if (mots.length) {
      for (const titre of index.values()) {
        if (typeValide && titre.type !== typeValide) continue
        const texte = titre.recherche
        if (!mots.every((mot) => texte.includes(mot))) continue
        const rang = texte === cherche ? 0
          : texte.startsWith(cherche) ? 1
            : ` ${texte}`.includes(` ${cherche}`) ? 2
              : texte.includes(cherche) ? 3
                : 4
        trouves.push({ rang, titre })
      }
    }
    trouves.sort((a, b) => a.rang - b.rang || b.titre.rating - a.titre.rating)
    const results = trouves.slice(0, 20).map(({ titre }) => ({
      type: titre.type,
      tmdb: titre.tmdb,
      title: titre.title,
      year: titre.year,
      kind: titre.kind,
    }))
    return { query: q, results }
  }
}

/**
 * Nouveautés mixtes (films et épisodes) : celles reçues par le webhook d'abord,
 * puis la dernière liste /news (identifiants gardés 12 h).
 */
export async function nouveautes() {
  synchroniserAjouts()
  const donnees = await enCacheDurable("nouveautes:v1", DOUZE_HEURES, async () => {
    const brut = await heiwa("/news")
    return { results: identifiants(brut?.results) }
  }).catch((erreur) => {
    if (!ajouts.length) throw erreur
    return { results: [] }
  })
  const recus = ajouts.map((ajout) => ({ type: ajout.type, tmdb: ajout.tmdb, kind: null }))
  return { results: await avecTitres([...recus, ...(donnees?.results ?? [])]) }
}

/** Classement des titres les plus regardés (`week` ou `month`), titres lus dans l'index. */
export async function topTitres(periode = "week") {
  const periodeValide = periode === "month" ? "month" : "week"
  const donnees = await enCacheDurable(`top:${periodeValide}:v1`, DOUZE_HEURES, async () => {
    const brut = await heiwa(`/top/${periodeValide}`)
    return { results: identifiants(brut?.results) }
  })
  return { results: await avecTitres(donnees?.results ?? []) }
}

/** Catalogue paginé (`movie`, `tv` ou `anime`) : identifiants gardés 12 h. */
export async function catalogue(type = "movie", page = 1) {
  const typeValide = type === "tv" || type === "anime" ? type : "movie"
  const numero = Math.max(1, Math.min(20, Number(page) || 1))
  const donnees = await enCacheDurable(`catalogue:${typeValide}:${numero}:v1`, DOUZE_HEURES, async () => {
    const brut = await heiwa(`/catalog/${typeValide}?sort=added&page=${numero}`)
    return { pages: Number(brut?.pages) || 1, results: identifiants(brut?.results) }
  })
  return { pages: donnees?.pages ?? 1, results: await avecTitres(donnees?.results ?? []) }
}

/** Fiche brute HeiwaStream (secours de `fiche` quand TMDB ne répond pas). */
export const titreHeiwa = (type, id) => enCache(`titre:${type}:${id}`, DOUZE_HEURES,
  () => heiwa(`/title/${type}/${id}`))

/**
 * Épisodes lisibles d'une saison, au format de /tv/{id}/{saison}
 * (`{ seasons: [{ season, episodes: [{ episode, languages }] }] }`), lus dans
 * l'export des épisodes et les ajouts du webhook. /tv n'est appelé que si
 * l'export est indisponible, ou, sans webhook, pour une série connue dont la
 * saison est arrivée depuis le dernier export.
 */
export async function episodes(id, saison) {
  const numero = Number(id)
  const numeroSaison = Number(saison)
  const index = await indexEpisodes().catch(() => null)
  const serie = index?.series.get(numero)
  const liste = serie?.get(numeroSaison)
  if (liste) return { tmdb: numero, seasons: [{ season: numeroSaison, episodes: liste }] }

  if (index) {
    // Avec le webhook, l'index est à jour : ce qui n'y est pas n'est pas lisible.
    if (webhookConfigure()) return { tmdb: numero, seasons: [] }
    const titres = await indexCatalogue().catch(() => null)
    const connue = serie || titres?.has(`tv:${numero}`)
    if (!connue) return { tmdb: numero, seasons: [] }
  }
  return enCache(`episodes:${numero}:${numeroSaison}`, 60, () => heiwa(`/tv/${numero}/${numeroSaison}`))
}

/** Détail TMDB d'une saison : titres, dates, durées et miniatures des épisodes. */
export async function saisonTmdb(id, saison) {
  return tmdbSaisonBrut(Number(id), Number(saison))
}

/**
 * Disponibilité d'un film ou d'un épisode, lue dans les exports et les ajouts du
 * webhook. Sans webhook, /available est appelé (1 h de cache) pour un titre
 * absent du dernier export, qui a pu arriver depuis ; avec, jamais (sauf si
 * l'export n'a pas pu être chargé).
 */
export async function disponibilite(type, id, saison = null, episode = null) {
  if (!estTypeMedia(type)) throw new ErreurHeiwa(404, "Type de média invalide")
  const numero = Number(id)
  const estEpisode = type === "tv" && saison && episode

  if (estEpisode) {
    const donnees = await episodes(numero, saison).catch(() => null)
    const trouve = (donnees?.seasons?.[0]?.episodes ?? [])
      .find((element) => Number(element.episode) === Number(episode))
    if (trouve) return { available: true, languages: trouve.languages }
    if (webhookConfigure() && etatsExport.episodes.index) return { available: false }
  } else {
    const index = await indexCatalogue().catch(() => null)
    const titre = index?.get(`${type}:${numero}`)
    if (titre) return { available: true, languages: titre.languages, quality: titre.quality }
    if (webhookConfigure() && index) return { available: false }
  }

  const suffixe = estEpisode ? `/${Number(saison)}/${Number(episode)}` : ""
  return enCache(`dispo:${type}:${numero}:${saison ?? ""}:${episode ?? ""}`, 60, async () => {
    try {
      return await heiwa(`/available/${type}/${numero}${suffixe}`)
    } catch (erreur) {
      // Un 404 est une réponse : on la garde aussi, pour ne pas redemander à chaque visite.
      if (erreur?.status === 404) return { available: false }
      throw erreur
    }
  })
}

/**
 * Disponibilité de plusieurs titres, lue uniquement dans l'index du catalogue :
 * jamais de /available en lot (plafonné à 100 000 titres par jour).
 * Renvoie une Map `id -> fiche de disponibilité`.
 */
export async function disponibilitesLot(type, ids) {
  if (!estTypeMedia(type)) throw new ErreurHeiwa(404, "Type de média invalide")

  const numeros = [...new Set((Array.isArray(ids) ? ids : [])
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0))]

  const sortie = new Map()
  const index = await indexCatalogue()
  for (const id of numeros) {
    const titre = index?.get(`${type}:${id}`)
    if (titre) sortie.set(id, { languages: titre.languages, quality: titre.quality, available: true })
  }
  return sortie
}

/** Demande d'un titre manquant. `requester` est un identifiant anonyme stable. */
export function demanderTitre({ type, tmdb, season = null, episode = null, requester }) {
  const corps = { type, tmdb: Number(tmdb), requester: String(requester) }
  if (type === "tv" && season && episode) {
    corps.season = Number(season)
    corps.episode = Number(episode)
  }
  return heiwa("/requests", { method: "POST", body: corps })
}

// « Sans publicité » pour tout le site : c'est le réglage Sans pub de la page
// Publicités du panel HeiwaStream (domaine prouvé, site vérifié), sans code.
// Le jeton GET /key/ad-free est prévu pour un abonné à la fois, pas pour être
// partagé entre tous les visiteurs. HEIWA_SANS_PUB=1 n'affiche donc que le badge.
export function sansPubActif() {
  return process.env.HEIWA_SANS_PUB === "1"
}

// On ne filtre pas avec ?text=1 : les notes sans commentaire restent utiles
// pour afficher la moyenne et les étoiles. Une heure de cache : un avis publié
// depuis CineFlow vide le cache de son titre tout de suite.
export const avisTitre = (type, id) => enCache(`avis:${type}:${id}`, 60,
  () => heiwa(`/reviews/${type}/${id}`))

export async function publierAvis(avis) {
  const resultat = await heiwa("/reviews", { method: "POST", body: avis })
  // Le cache des avis doit refléter l'envoi dès la prochaine visite.
  oublier(`avis:${avis.type}:${avis.tmdb}`)
  return resultat
}
