import express from "express"
import * as db from "../db.js"
import {
  avisTitre,
  catalogue,
  disponibilite,
  disponibilitesLot,
  episodes,
  fiche,
  sansPubActif,
  nouveautes,
  rechercherHeiwa,
  saisonTmdb,
  titreHeiwa,
  topTitres,
} from "../heiwa.js"
import {
  cleMedia,
  estTypeCatalogue,
  estTypeMedia,
  filtreRecherche,
  typeDepuisFiltre,
} from "../media.js"
import {
  apercuMedia,
  avecNameplate,
  avatarAvecDecoration,
  badgesDiscord,
  banniereUrl,
  carte,
  couleurAccent,
  e,
  etatVide,
  lienDiscord,
  page,
  pageErreur,
  panneauHtml,
  rendreAccueil,
  rendreCatalogue,
  rendreRecherche,
  rendreFiche as corpsFiche,
  rendreLecture as corpsLecture,
  tagServeur,
} from "../render.js"
import { effacerSession } from "../session.js"

export const pagesRouter = express.Router()

const SINGULIERS = {
  tous: "Aucun titre",
  movie: "Aucun film",
  tv: "Aucune série",
  anime: "Aucun animé",
}

const CATALOGUES = {
  movie: { libelle: "Films", texte: "Les derniers films ajoutés au catalogue HeiwaStream." },
  tv: { libelle: "Séries", texte: "Les dernières séries ajoutées au catalogue HeiwaStream." },
  anime: { libelle: "Animés", texte: "Les derniers animés ajoutés au catalogue HeiwaStream." },
}

async function etatsUtilisateur(user) {
  if (!user) return { favoris: new Set(), liste: new Set() }
  const [favoris, liste] = await Promise.all([db.idsFavoris(user.id), db.idsListe(user.id)])
  return { favoris, liste }
}

/**
 * Charge des fiches par petits lots : évite de déclencher la limite de débit
 * de TMDB quand une page contient beaucoup d'affiches.
 */
async function parLots(elements, transformer, taille = 8) {
  const resultats = []
  for (let i = 0; i < elements.length; i += taille) {
    resultats.push(...await Promise.all(elements.slice(i, i + taille).map(transformer)))
  }
  return resultats
}

/** Transforme un résultat HeiwaStream (`/find`, `/catalog`, `/news`) en carte. */
function depuisElement(element) {
  const type = element?.type === "tv" ? "tv" : "movie"
  const id = Number(element?.tmdb)
  if (!Number.isSafeInteger(id) || id <= 0) return null

  return {
    type,
    id,
    titre: element.title ?? "Sans titre",
    titreOriginal: "",
    overview: "",
    poster_path: null,
    backdrop_path: null,
    logo: null,
    date: element.year ? `${element.year}-01-01` : "",
    note: 0,
    runtime: null,
    saisons: 0,
    saisonListe: [],
    genres: [],
    langue: null,
    // `kind` vaut movie, series ou anime : il vient de l'API HeiwaStream.
    kind: element.kind ?? null,
  }
}

/**
 * Résultats HeiwaStream normalisés, dédupliqués et limités à `limite` titres.
 * `exclure` contient les clés `type:id` déjà affichées ailleurs sur la page.
 */
function elementsUniques(donnees, limite, exclure = new Set()) {
  const vus = new Set(exclure)
  const elements = []

  for (const element of Array.isArray(donnees?.results) ? donnees.results : []) {
    const normalise = depuisElement(element)
    if (!normalise) continue
    const cle = cleMedia(normalise.type, normalise.id)
    if (vus.has(cle)) continue
    vus.add(cle)
    elements.push(normalise)
    if (elements.length >= limite) break
  }

  return elements
}

/**
 * Complète les résultats avec TMDB (affiches, résumé, note), sans les bloquer.
 * `secoursHeiwa: false` : si TMDB ne répond pas, le titre reste tel quel au lieu
 * d'appeler /title chez HeiwaStream (utile pour les longues rangées).
 */
async function enrichir(elements, { secoursHeiwa = true } = {}) {
  const resultats = await parLots(elements, async (element) => {
    if (!element) return null
    try {
      const complete = await fiche(element.type, element.id, { secoursHeiwa })
      return { ...complete, kind: element.kind ?? complete.kind }
    } catch {
      return element
    }
  })
  return resultats.filter(Boolean)
}

function dateFr(sqlite) {
  if (!sqlite) return ""
  const date = sqlite instanceof Date ? sqlite : new Date(sqlite)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })
}

/** Rangée des derniers titres consultés par un compte connecté. */
async function blocRecemmentVus(user, etats, exclure = new Set()) {
  const lignes = await db.listerVues(user.id, 12)
  const cartes = (await parLots(lignes, async (ligne) => {
    const cle = cleMedia(ligne.media_type, ligne.tmdb_id)
    if (exclure.has(cle)) return ""
    try {
      const media = await fiche(ligne.media_type, ligne.tmdb_id)
      return carte(media, {
        favori: etats.favoris.has(cle),
        liste: etats.liste.has(cle),
      })
    } catch {
      return ""
    }
  })).join("")

  if (!cartes) return ""
  return `<h2>Récemment vus</h2><div class="rang">${cartes}</div>`
}

function listeSaisons(media) {
  if (media.saisonListe?.length) return media.saisonListe
  const nombre = Math.max(1, Number(media.saisons) || 1)
  return Array.from({ length: nombre }, (_, index) => ({
    saison: index + 1,
    episodes: 0,
    nom: "",
    date: "",
    poster_path: null,
  }))
}

// --- Lecteur ----------------------------------------------------------------

const LANGUES_LISIBLES = {
  vf: "VF",
  vostfr: "VOSTFR",
  vo: "VO",
  vovf: "VO/VF",
  multi: "Multi",
}

const DESCRIPTIONS_LANGUES = {
  vf: "Version française",
  vostfr: "Version originale sous-titrée en français",
  vo: "Version originale",
  vovf: "Version originale et version française",
  multi: "Plusieurs langues",
}

const PREFIXE_EMBED = "https://heiwastream.fr/embed"

function codeLangue(langue) {
  if (typeof langue === "string") return langue.trim().toLowerCase()
  if (!langue || typeof langue !== "object") return ""
  const valeur = langue.code ?? langue.lang ?? langue.language ?? langue.id ?? langue.name ?? ""
  return String(valeur).trim().toLowerCase()
}

function libelleLangue(code) {
  return LANGUES_LISIBLES[code] ?? String(code).toUpperCase()
}

function languesUniques(liste) {
  const vues = new Set()
  const langues = []
  for (const element of Array.isArray(liste) ? liste : []) {
    const code = codeLangue(element)
    if (!code || vues.has(code)) continue
    vues.add(code)
    langues.push({
      code,
      libelle: libelleLangue(code),
      description: DESCRIPTIONS_LANGUES[code] ?? "",
    })
  }
  return langues
}

function languesDeDispo(dispo, secours = []) {
  const source = Array.isArray(dispo?.languages) && dispo.languages.length
    ? dispo.languages
    : secours
  return languesUniques(source)
}

function langueActive(langues, demandee) {
  const code = codeLangue(demandee)
  return langues.find((langue) => langue.code === code)?.code ?? langues[0]?.code ?? ""
}

function codeEpisode(saison, episode) {
  return `S${String(saison).padStart(2, "0")}E${String(episode).padStart(2, "0")}`
}

function sourceLecteur(type, id, saison = null, episode = null) {
  const parametres = new URLSearchParams()
  parametres.set("site", process.env.HEIWA_SITE ?? "")

  if (type === "tv") {
    parametres.set("color", "ff0033")
    parametres.set("progress", "ff0033")
    parametres.set("bg", "101012")
    parametres.set("name", "CineFlow")
    parametres.set("room", "0")
    parametres.set("report", "1")
    parametres.set("episodes", "0")
  } else {
    parametres.set("report", "1")
  }

  const chemin = type === "tv"
    ? `${PREFIXE_EMBED}/tv/${id}/${saison}/${episode}`
    : `${PREFIXE_EMBED}/movie/${id}`

  return {
    base: `${chemin}?${parametres.toString()}`,
    avecReprise(langue = "", reprise = 0) {
      const url = new URL(this.base)
      if (type === "tv" && langue) url.searchParams.set("lang", langue)
      if (reprise > 0) url.searchParams.set("t", String(Math.floor(reprise)))
      return url.toString()
    },
  }
}

function normaliserListeEpisodes(listeHeiwa, tmdbSaison, saison) {
  const details = new Map(
    (Array.isArray(tmdbSaison?.episodes) ? tmdbSaison.episodes : [])
      .map((element) => [Number(element?.episode_number), element]),
  )

  return (Array.isArray(listeHeiwa) ? listeHeiwa : [])
    .map((element) => {
      const numero = Number(element?.episode)
      if (!Number.isInteger(numero) || numero <= 0) return null
      const detail = details.get(numero) ?? null
      return {
        saison: Number(element?.season) || saison,
        episode: numero,
        titre: detail?.name || element?.title || `Épisode ${numero}`,
        image: detail?.still_path ?? null,
        duree: Number(detail?.runtime) || null,
        date: detail?.air_date ?? element?.air_date ?? "",
        resume: detail?.overview ?? "",
        langues: languesUniques(element?.languages),
      }
    })
    .filter(Boolean)
}

async function donneesPanneau({
  media,
  saisonAffichee,
  actifSaison,
  actifEpisode,
  langueDemandee,
  dispo = null,
  sansPub = null,
}) {
  const id = Number(media.id)
  const saisons = listeSaisons(media)
    .filter((element) => Number(element.saison) > 0)
    .sort((a, b) => Number(a.saison) - Number(b.saison))
  const affichee = saisons.some((element) => Number(element.saison) === Number(saisonAffichee))
    ? Number(saisonAffichee)
    : (Number(saisons[0]?.saison) || Number(saisonAffichee) || 1)

  const [donneesEpisodes, tmdbSaison, dispoActif, jeton] = await Promise.all([
    episodes(id, affichee).catch(() => null),
    saisonTmdb(id, affichee).catch(() => null),
    dispo ?? disponibilite("tv", id, actifSaison, actifEpisode).catch(() => null),
    sansPub === null ? sansPubActif() : sansPub,
  ])

  const bloc = (donneesEpisodes?.seasons ?? []).find((element) => Number(element.season) === affichee)
  const liste = normaliserListeEpisodes(bloc?.episodes, tmdbSaison, affichee)
  const langues = languesDeDispo(
    dispoActif,
    liste.find((element) => Number(element.episode) === Number(actifEpisode))?.langues ?? [],
  )
  const langue = langueActive(langues, langueDemandee)

  // Le bouton « Suivant » dépend de l'épisode réellement en lecture, même quand
  // le panneau affiche une autre saison.
  let listeActive = liste
  if (affichee !== Number(actifSaison)) {
    const donneesActives = await episodes(id, actifSaison).catch(() => null)
    const blocActif = (donneesActives?.seasons ?? []).find((element) => Number(element.season) === Number(actifSaison))
    listeActive = normaliserListeEpisodes(blocActif?.episodes, null, Number(actifSaison))
  }

  // Premier épisode de la saison suivante : cible du bouton « Suivant » après le
  // dernier épisode. Lu dans l'index en mémoire, sans appel HeiwaStream.
  let suiteSaison = null
  const prochaineSaison = saisons.find((element) => Number(element.saison) > Number(actifSaison))
  if (prochaineSaison && listeActive.length) {
    const donneesSuivantes = await episodes(id, prochaineSaison.saison).catch(() => null)
    const blocSuivant = (donneesSuivantes?.seasons ?? [])
      .find((element) => Number(element.season) === Number(prochaineSaison.saison))
    const listeSuivante = normaliserListeEpisodes(blocSuivant?.episodes, null, prochaineSaison.saison)
    if (listeSuivante.length) {
      suiteSaison = { saison: Number(prochaineSaison.saison), episode: listeSuivante[0].episode }
    }
  }

  const index = listeActive.findIndex((element) => Number(element.episode) === Number(actifEpisode))
  let suivant = null
  if (index >= 0 && index < listeActive.length - 1) {
    suivant = { saison: Number(actifSaison), episode: listeActive[index + 1].episode }
  } else if (index === listeActive.length - 1 && listeActive.length) {
    suivant = suiteSaison
  }

  // Toute la saison en lecture, gardée par le navigateur (localStorage) : passer à
  // l'épisode suivant met le panneau à jour sans redemander au serveur.
  const libellesLangues = {}
  const saisonLocale = {
    serie: id,
    saison: Number(actifSaison),
    episodes: listeActive.map((element) => {
      for (const langueEpisode of element.langues) {
        libellesLangues[langueEpisode.code] = [langueEpisode.libelle, langueEpisode.description]
      }
      return [element.episode, element.langues.map((langueEpisode) => langueEpisode.code)]
    }),
    suite: suiteSaison,
    langues: libellesLangues,
  }

  return {
    saisons,
    affichee,
    liste,
    langues,
    langue,
    sansPub: !!jeton,
    suivant,
    actifSaison: Number(actifSaison),
    actifEpisode: Number(actifEpisode),
    saisonLocale,
  }
}

async function similairesDisponibles(media) {
  const recommandations = Array.isArray(media.recommandations) ? media.recommandations : []
  if (!recommandations.length) return []
  try {
    const dispos = await disponibilitesLot(media.type, recommandations.map((element) => element.id))
    return recommandations
      .filter((element) => dispos.get(Number(element.id))?.available === true)
      .slice(0, 14)
  } catch {
    return []
  }
}

// --- Accueil ----------------------------------------------------------------

/**
 * Titres d'une liste HeiwaStream, dédoublonnés et complétés par TMDB. Une liste
 * indisponible donne une rangée vide, jamais une page en erreur.
 */
async function chargerListe(nom, charger, limite, options = {}) {
  try {
    return await enrichir(elementsUniques(await charger(), limite), options)
  } catch (erreur) {
    console.warn(`[CineFlow] ${nom} indisponible : ${erreur instanceof Error ? erreur.message : String(erreur)}`)
    return []
  }
}

/** « il reste 25 min », « il reste 1 h 05 », vide si la durée est inconnue. */
function resteAVoir(ligne) {
  const total = Number(ligne.duration)
  const reste = total - Number(ligne.progress)
  if (!(total > 0) || !(reste > 0)) return ""
  const minutes = Math.max(1, Math.round(reste / 60))
  return minutes < 60
    ? `il reste ${minutes} min`
    : `il reste ${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`
}

/** Rangée « Reprendre » : titres commencés, avec l'épisode et le temps restant. */
async function donneesReprendre(lignes) {
  const reprises = await parLots(lignes, async (ligne) => {
    try {
      const media = await fiche(ligne.media_type, ligne.tmdb_id)
      const estSerie = ligne.media_type === "tv" && ligne.season > 0
      return {
        media,
        progression: ligne.duration > 0 ? (ligne.progress / ligne.duration) * 100 : null,
        sousTitre: [estSerie ? codeEpisode(ligne.season, ligne.episode) : "", resteAVoir(ligne)]
          .filter(Boolean).join(" · ") || "Reprendre",
        lien: estSerie ? `/serie/${ligne.tmdb_id}/${ligne.season}/${ligne.episode}` : `/film/${ligne.tmdb_id}/regarder`,
      }
    } catch {
      return null
    }
  })
  return reprises.filter(Boolean)
}

/** Derniers titres consultés par un compte connecté, sans ceux déjà dans « Reprendre ». */
async function donneesRecents(user, exclure) {
  const lignes = (await db.listerVues(user.id, 12))
    .filter((ligne) => !exclure.has(cleMedia(ligne.media_type, ligne.tmdb_id)))
  const medias = await parLots(lignes, (ligne) => fiche(ligne.media_type, ligne.tmdb_id).catch(() => null))
  return medias.filter(Boolean)
}

/**
 * « Parce que tu as regardé X » : recommandations TMDB du dernier titre en cours
 * (ou consulté), gardées seulement si l'index HeiwaStream les a. Aucun appel API.
 */
async function donneesParceQue(reprendre, recents) {
  const source = reprendre[0]?.media ?? recents[0] ?? null
  if (!source) return null
  const titres = await similairesDisponibles(source)
  return titres.length ? { source, titres } : null
}

pagesRouter.get("/", async (req, res, next) => {
  try {
    const user = req.user
    const etats = await etatsUtilisateur(user)

    // HeiwaStream : /news, /top/week et page 1 des trois catalogues, gardés 12 h
    // (catalogues partagés avec /catalogue). Les longues rangées n'appellent pas
    // /title si TMDB ne répond pas.
    const sansSecours = { secoursHeiwa: false }
    const [medias, top10, films, series, animes] = await Promise.all([
      chargerListe("Nouveautés", nouveautes, 14),
      chargerListe("Top 10", () => topTitres("week"), 10, sansSecours),
      chargerListe("Rangée Films", () => catalogue("movie", 1), 16, sansSecours),
      chargerListe("Rangée Séries", () => catalogue("tv", 1), 16, sansSecours),
      chargerListe("Rangée Animés", () => catalogue("anime", 1), 16, sansSecours),
    ])

    const lignesContinuer = user ? await db.historiqueContinu(user.id, 12) : []
    const reprendre = user ? await donneesReprendre(lignesContinuer) : []
    const dejaEnCours = new Set(lignesContinuer.map((ligne) => cleMedia(ligne.media_type, ligne.tmdb_id)))
    const recents = user ? await donneesRecents(user, dejaEnCours) : []
    const parceQue = user ? await donneesParceQue(reprendre, recents) : null

    res.send(page({
      titre: "Accueil",
      actif: "accueil",
      user,
      chemin: req.originalUrl,
      nomPage: "accueil",
      description: "Les derniers films, séries et animés arrivés, à regarder en streaming.",
      apercu: {
        titre: "CineFlow · Films, séries et animés en streaming",
        description: `Les derniers films, séries et animés arrivés, à regarder en streaming.${top10[0]?.titre ? `\n\nN°1 de la semaine : ${top10[0].titre}` : ""}`,
        image: apercuMedia(medias.find((m) => m.backdrop_path)).image ?? null,
      },
      corps: rendreAccueil({
        vedettes: medias.slice(0, 5),
        nouveautes: medias,
        top10,
        films,
        series,
        animes,
        reprendre,
        parceQue,
        recents,
        recentsLocaux: !user,
        etats,
        discord: lienDiscord(),
        compteSupprime: req.query.compte === "supprime",
      }),
    }))
  } catch (erreur) {
    next(erreur)
  }
})

// --- Lecteur ----------------------------------------------------------------

function entierPositif(valeur) {
  const nombre = Number(valeur)
  return Number.isSafeInteger(nombre) && nombre > 0 ? nombre : null
}

function introuvable(req, res, message = "Ce titre n'existe pas.") {
  return res.status(404).send(pageErreur(
    404,
    "Titre introuvable",
    message,
    { user: req.user, chemin: req.originalUrl },
  ))
}

/** « Reprise à 12 min 05 s (S01E03). », vide sans reprise. */
function repriseLisible(reprise, saison, episode, estSerie) {
  if (!reprise) return ""
  return `Reprise à ${Math.floor(reprise / 60)} min ${String(reprise % 60).padStart(2, "0")} s${estSerie ? ` (${codeEpisode(saison, episode)})` : ""}.`
}

/** « 25 min restantes », « 1 h 05 restantes », vide si la durée est inconnue. */
function minutesRestantes(ligne) {
  const total = Number(ligne?.duration)
  const reste = total - Number(ligne?.progress)
  if (!(total > 0) || !(reste > 0)) return ""
  const minutes = Math.max(1, Math.round(reste / 60))
  return minutes < 60
    ? `${minutes} min restantes`
    : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} restantes`
}

/** Vue enregistrée côté serveur pour les comptes connectés (les visiteurs : localStorage, voir public/app.js). */
async function noterVue(user, type, id) {
  if (!user) return
  try {
    await db.enregistrerVue(user.id, type, id)
  } catch (erreur) {
    console.warn(`[CineFlow] Vue non enregistrée : ${erreur instanceof Error ? erreur.message : String(erreur)}`)
  }
}

/** Page du lecteur : film (/film/:id/regarder) ou épisode (/serie/:id/:saison/:episode). */
async function rendreLecture(req, res, next, {
  type,
  id,
  saison = null,
  episode = null,
  repriseAuto = false,
}) {
  let media
  try {
    media = await fiche(type, id)
  } catch (erreur) {
    if (erreur?.status === 404) return introuvable(req, res)
    return next(erreur)
  }

  await noterVue(req.user, type, id)

  const estSerie = type === "tv"
  const historique = req.user ? await db.progression(req.user.id, type, id) : null
  const memeEpisode = !estSerie
    || (Number(historique?.season) === Number(saison) && Number(historique?.episode) === Number(episode))
  const dejaVu = historique && historique.duration > 0 && historique.progress / historique.duration < 0.95
  const reprise = dejaVu && memeEpisode && historique.progress > 10
    ? Math.floor(historique.progress)
    : 0

  const dispo = await disponibilite(type, id, estSerie ? saison : null, estSerie ? episode : null).catch(() => null)
  const disponible = dispo?.available === true
  const panneau = estSerie
    ? await donneesPanneau({
      media,
      saisonAffichee: saison,
      actifSaison: saison,
      actifEpisode: episode,
      langueDemandee: req.query.lang,
      dispo,
    })
    : null
  const langue = panneau?.langue ?? ""
  const source = sourceLecteur(type, id, saison, episode)
  const titrePage = estSerie ? `${media.titre} · ${codeEpisode(saison, episode)}` : media.titre
  const episodeCourant = estSerie && panneau.affichee === Number(saison)
    ? panneau.liste.find((element) => Number(element.episode) === Number(episode)) ?? null
    : null

  res.send(page({
    titre: titrePage,
    user: req.user,
    chemin: req.originalUrl,
    nomPage: "lecture",
    immersif: true,
    description: media.overview?.slice(0, 160),
    apercu: apercuMedia(media, { lecture: true, episode: episodeCourant ?? (estSerie ? { saison, episode } : null) }),
    scripts: ["/app.js", "/player.js"],
    corps: corpsLecture({
      media,
      type,
      saison: estSerie ? saison : null,
      episode: estSerie ? episode : null,
      lienFiche: estSerie ? `/serie/${id}` : `/film/${id}`,
      lecteur: disponible
        ? { src: source.avecReprise(langue, reprise), srcBase: source.base, langue, reprise }
        : null,
      // Disponibilité inconnue (HeiwaStream injoignable) : pas de demande possible.
      indisponible: disponible
        ? null
        : {
          demande: dispo
            ? {
              type,
              id,
              ...(estSerie ? { saison, episode } : {}),
              libelle: estSerie ? "Demander cet épisode" : "Demander ce film",
            }
            : null,
        },
      panneau,
      saisonLocale: panneau?.saisonLocale ?? null,
      repriseAuto,
      repriseTexte: repriseLisible(reprise, saison, episode, estSerie),
      episodeCourant,
    }),
  }))
}

/**
 * Fiche d'un titre (/film/:id, /serie/:id) : bandeau, épisodes de la saison,
 * avis, titres similaires et infos. Appels : fiche TMDB (1 h), avis (1 h),
 * saison TMDB (séries, 1 h) ; disponibilité et épisodes lus dans l'index.
 */
async function rendreFiche(req, res, next, { type, id, saisonDemandee = null }) {
  let media
  try {
    media = await fiche(type, id)
  } catch (erreur) {
    if (erreur?.status === 404) return introuvable(req, res)
    return next(erreur)
  }

  await noterVue(req.user, type, id)

  const estSerie = type === "tv"
  const [historique, etats, avis, similaires, dispo] = await Promise.all([
    req.user ? db.progression(req.user.id, type, id).catch(() => null) : null,
    etatsUtilisateur(req.user),
    avisTitre(type, id).catch(() => null),
    similairesDisponibles(media),
    disponibilite(type, id).catch(() => null),
  ])

  let principal = null
  let saison = null
  let saisons = []
  let episodesListe = []
  let langues = []
  let enCours = null

  if (estSerie) {
    saisons = listeSaisons(media)
      .map((element) => Number(element.saison))
      .filter((n) => n > 0)
      .sort((a, b) => a - b)
    const commence = entierPositif(historique?.season) && entierPositif(historique?.episode) ? historique : null
    const voulue = entierPositif(saisonDemandee) ?? entierPositif(commence?.season) ?? saisons[0] ?? 1
    saison = saisons.includes(voulue) ? voulue : (saisons[0] ?? 1)

    const [donneesEpisodes, tmdbSaison] = await Promise.all([
      episodes(id, saison).catch(() => null),
      saisonTmdb(id, saison).catch(() => null),
    ])
    const bloc = (donneesEpisodes?.seasons ?? []).find((element) => Number(element.season) === saison)
    episodesListe = normaliserListeEpisodes(bloc?.episodes, tmdbSaison, saison)
    langues = languesUniques(episodesListe.flatMap((element) => element.langues.map((langue) => langue.code)))

    if (commence) {
      const total = Number(commence.duration)
      enCours = {
        saison: Number(commence.season),
        episode: Number(commence.episode),
        progression: total > 0 ? (Number(commence.progress) / total) * 100 : null,
        reste: minutesRestantes(commence),
      }
      principal = {
        libelle: `Reprendre ${codeEpisode(enCours.saison, enCours.episode)}`,
        lien: `/serie/${id}/${enCours.saison}/${enCours.episode}`,
        progression: enCours.progression,
      }
    } else {
      // Visiteur : public/app.js remplace par « Reprendre SxxExx » si le navigateur
      // garde une progression ; /serie/:id/regarder fait la même chose côté lecteur.
      const premier = saison === saisons[0] ? episodesListe[0] : null
      principal = {
        libelle: premier ? `Regarder ${codeEpisode(premier.saison, premier.episode)}` : "Regarder",
        lien: `/serie/${id}/regarder`,
        progression: null,
      }
    }
  } else {
    langues = languesDeDispo(dispo)
    const total = Number(historique?.duration)
    const position = Number(historique?.progress)
    const commence = total > 0 && position > 10 && position / total < 0.95
    principal = {
      libelle: commence ? "Reprendre" : "Regarder",
      lien: `/film/${id}/regarder`,
      progression: commence ? (position / total) * 100 : null,
    }
  }

  // Absent du catalogue HeiwaStream : le bouton principal devient une demande.
  // (L'API de CineFlow demande une saison et un épisode pour une série.)
  let demande = null
  if (dispo?.available === false) {
    principal = null
    demande = estSerie
      ? { type, id, saison: saison ?? 1, episode: 1, libelle: "Demander cette série" }
      : { type, id, libelle: "Demander ce film" }
  }
  const demandeSaison = estSerie && !demande && !episodesListe.length
    ? { type, id, saison, episode: 1, libelle: `Demander la saison ${saison}` }
    : null

  const cle = cleMedia(type, id)
  res.send(page({
    titre: media.titre,
    user: req.user,
    chemin: req.originalUrl,
    nomPage: "fiche",
    description: media.overview?.slice(0, 160),
    apercu: apercuMedia(media),
    corps: corpsFiche({
      media,
      type,
      user: req.user ?? null,
      chemin: req.originalUrl,
      favori: etats.favoris.has(cle),
      dansListe: etats.liste.has(cle),
      etats,
      principal,
      demande,
      demandeSaison,
      langues,
      saison,
      saisons,
      episodes: episodesListe,
      enCours,
      avis,
      similaires,
    }),
  }))
}

pagesRouter.get("/film/:id", async (req, res, next) => {
  const id = entierPositif(req.params.id)
  if (!id) return introuvable(req, res)
  try {
    await rendreFiche(req, res, next, { type: "movie", id })
  } catch (erreur) {
    next(erreur)
  }
})

pagesRouter.get("/film/:id/regarder", async (req, res, next) => {
  const id = entierPositif(req.params.id)
  if (!id) return introuvable(req, res)
  try {
    await rendreLecture(req, res, next, { type: "movie", id })
  } catch (erreur) {
    next(erreur)
  }
})

// Le panneau est déclaré avant la route générique : `panneau` ne doit pas être
// interprété comme un numéro d'épisode.
pagesRouter.get("/serie/:id/:saison/panneau", async (req, res, next) => {
  const id = entierPositif(req.params.id)
  const saison = entierPositif(req.params.saison)
  if (!id || !saison) return res.status(404).json({ erreur: "Série introuvable." })

  try {
    const media = await fiche("tv", id)
    const actifSaison = entierPositif(req.query.actifSaison) ?? saison
    const actifEpisode = entierPositif(req.query.actifEpisode) ?? 0
    const donnees = await donneesPanneau({
      media,
      saisonAffichee: saison,
      actifSaison,
      actifEpisode,
      langueDemandee: req.query.lang,
    })

    res.set("Cache-Control", "no-store")
    return res.json({
      html: panneauHtml(donnees, media.titre),
      saison: donnees.affichee,
      actifSaison: donnees.actifSaison,
      actifEpisode: donnees.actifEpisode,
      langue: donnees.langue,
      saisonLocale: donnees.saisonLocale,
    })
  } catch (erreur) {
    if (erreur?.status === 404) return res.status(404).json({ erreur: "Série introuvable." })
    return next(erreur)
  }
})

// Bouton « Regarder » d'une série : déclaré avant /serie/:id/:saison, sinon
// « regarder » serait lu comme un numéro de saison.
pagesRouter.get("/serie/:id/regarder", async (req, res, next) => {
  const id = entierPositif(req.params.id)
  if (!id) return introuvable(req, res)

  const parametres = new URLSearchParams()
  if (typeof req.query.lang === "string" && req.query.lang) parametres.set("lang", req.query.lang)
  const suffixe = parametres.toString() ? `?${parametres.toString()}` : ""

  // Un compte connecté reprend directement son dernier épisode.
  if (req.user) {
    const historique = await db.progression(req.user.id, "tv", id)
    if (entierPositif(historique?.season) && entierPositif(historique?.episode)) {
      return res.redirect(302, `/serie/${id}/${historique.season}/${historique.episode}${suffixe}`)
    }
  }

  let media
  try {
    media = await fiche("tv", id)
  } catch (erreur) {
    if (erreur?.status === 404) return introuvable(req, res)
    return next(erreur)
  }

  const saisons = listeSaisons(media)
    .filter((element) => Number(element.saison) > 0)
    .sort((a, b) => Number(a.saison) - Number(b.saison))
  const saison = Number(saisons[0]?.saison) || 1
  let episode = 1
  try {
    const donnees = await episodes(id, saison)
    const bloc = (donnees?.seasons ?? []).find((element) => Number(element.season) === saison)
    const premier = (bloc?.episodes ?? []).find((element) => entierPositif(element?.episode))
    if (premier) episode = Number(premier.episode)
  } catch {
    // Le premier épisode reste le point de départ : la page indiquera que
    // l'épisode n'est pas encore disponible.
  }

  // `reprise=1` autorise player.js à remplacer cet épisode par le dernier
  // épisode regardé dans le navigateur (visiteur non connecté).
  parametres.set("reprise", "1")
  res.redirect(302, `/serie/${id}/${saison}/${episode}?${parametres.toString()}`)
})

pagesRouter.get("/serie/:id/:saison/:episode", async (req, res, next) => {
  const id = entierPositif(req.params.id)
  const saison = entierPositif(req.params.saison)
  const episode = entierPositif(req.params.episode)
  if (!id || !saison || !episode) return introuvable(req, res)

  try {
    await rendreLecture(req, res, next, {
      type: "tv",
      id,
      saison,
      episode,
      repriseAuto: req.query.reprise === "1",
    })
  } catch (erreur) {
    next(erreur)
  }
})

// Ancien lien d'une saison : premier épisode disponible de la saison, dans le lecteur.
pagesRouter.get("/serie/:id/:saison", async (req, res, next) => {
  const id = entierPositif(req.params.id)
  const saison = entierPositif(req.params.saison)
  if (!id || !saison) return introuvable(req, res)

  let episode = 1
  try {
    const donnees = await episodes(id, saison)
    const bloc = (donnees?.seasons ?? []).find((element) => Number(element.season) === saison)
    const premier = (bloc?.episodes ?? []).find((element) => entierPositif(element?.episode))
    if (premier) episode = Number(premier.episode)
  } catch (erreur) {
    if (erreur?.status === 404) return introuvable(req, res, "Cette saison n'existe pas.")
  }

  const parametres = new URLSearchParams()
  if (typeof req.query.lang === "string" && req.query.lang) parametres.set("lang", req.query.lang)
  const suffixe = parametres.toString() ? `?${parametres.toString()}` : ""
  res.redirect(302, `/serie/${id}/${saison}/${episode}${suffixe}`)
})

pagesRouter.get("/serie/:id", async (req, res, next) => {
  const id = entierPositif(req.params.id)
  if (!id) return introuvable(req, res)
  try {
    await rendreFiche(req, res, next, { type: "tv", id, saisonDemandee: req.query.saison })
  } catch (erreur) {
    next(erreur)
  }
})

// Ancienne adresse : conservée pour les liens déjà partagés.
pagesRouter.get("/titre/:type/:id", (req, res) => {
  const type = req.params.type
  const id = entierPositif(req.params.id)
  if (!estTypeMedia(type) || !id) {
    return res.status(404).send(pageErreur(
      404,
      "Titre introuvable",
      "Ce titre n'existe pas.",
      { user: req.user, chemin: req.originalUrl },
    ))
  }

  const parametres = new URLSearchParams()
  if (typeof req.query.lang === "string" && req.query.lang) parametres.set("lang", req.query.lang)
  const suffixe = parametres.toString() ? `?${parametres.toString()}` : ""

  if (type === "movie") {
    return res.redirect(301, `/film/${id}${suffixe}`)
  }

  const saison = entierPositif(req.query.season)
  const episode = entierPositif(req.query.episode)
  const cible = saison && episode
    ? `/serie/${id}/${saison}/${episode}`
    : saison
      ? `/serie/${id}/${saison}`
      : `/serie/${id}`
  return res.redirect(301, `${cible}${suffixe}`)
})

// --- Recherche --------------------------------------------------------------

pagesRouter.get("/recherche", async (req, res, next) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : ""
  const filtre = filtreRecherche(req.query.type)
  const texte = (valeur) => (typeof valeur === "string" ? valeur.slice(0, 60) : "")
  const genre = texte(req.query.genre)
  const annee = /^\d{4}$/.test(texte(req.query.annee)) ? req.query.annee : ""
  const tri = ["note", "recent", "titre"].includes(req.query.tri) ? req.query.tri : "pertinence"
  const etats = await etatsUtilisateur(req.user)

  let tous = []
  let message = ""
  if (q.length >= 2) {
    try {
      const donnees = await rechercherHeiwa(q, { type: typeDepuisFiltre(filtre) })
      let resultats = donnees.results
      if (filtre === "anime") resultats = resultats.filter((element) => element?.kind === "anime")
      tous = await enrichir(resultats.map(depuisElement).filter(Boolean))
    } catch (erreur) {
      console.warn(`[CineFlow] Recherche indisponible : ${erreur instanceof Error ? erreur.message : String(erreur)}`)
      message = "La recherche est momentanément indisponible. Réessaie dans un instant."
    }
  } else if (q) {
    message = "Écris au moins 2 caractères pour lancer une recherche."
  }

  // Genre, année et tri s'appliquent aux résultats déjà chargés : aucun appel en plus.
  const genres = [...new Set(tous.flatMap((media) => media.genres ?? []))].sort((a, b) => a.localeCompare(b, "fr"))
  const annees = [...new Set(tous.map((media) => String(media.date ?? "").slice(0, 4)).filter(Boolean))].sort().reverse()
  let medias = tous.filter((media) => (!genre || (media.genres ?? []).includes(genre)) && (!annee || String(media.date ?? "").startsWith(annee)))
  if (tri === "note") medias = [...medias].sort((a, b) => (Number(b.note) || 0) - (Number(a.note) || 0))
  if (tri === "recent") medias = [...medias].sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")))
  if (tri === "titre") medias = [...medias].sort((a, b) => String(a.titre).localeCompare(String(b.titre), "fr"))

  res.send(page({
    titre: q ? `Recherche : ${q}` : "Recherche",
    user: req.user,
    recherche: q,
    chemin: req.originalUrl,
    nomPage: "recherche",
    corps: rendreRecherche({
      q, filtre, medias, message, etats, genres, annees, genre, annee, tri,
      vide: q.length >= 2 && !message && !medias.length
        ? `${SINGULIERS[filtre]} disponible chez HeiwaStream pour « ${q} »${genre || annee ? " avec ces filtres" : ""}.`
        : "",
    }),
  }))
})

// --- Catalogue paginé -------------------------------------------------------

pagesRouter.get("/catalogue", async (req, res, next) => {
  const type = estTypeCatalogue(req.query.type) ? req.query.type : "movie"
  const pageDemandee = Number.parseInt(req.query.page, 10)
  const numero = Number.isInteger(pageDemandee) ? Math.max(1, Math.min(20, pageDemandee)) : 1
  const etats = await etatsUtilisateur(req.user)
  const infos = CATALOGUES[type]

  try {
    const donnees = await catalogue(type, numero)
    const elements = Array.isArray(donnees?.results) ? donnees.results : []
    const medias = await enrichir(elements.map(depuisElement).filter(Boolean))
    const pages = Math.max(1, Math.min(20, Number(donnees?.pages) || 1))

    res.send(page({
      titre: `Catalogue ${infos.libelle}`,
      actif: "catalogue",
      user: req.user,
      chemin: req.originalUrl,
      nomPage: "catalogue",
      description: `Le catalogue de ${infos.libelle.toLowerCase()} disponible chez HeiwaStream, page par page.`,
      corps: rendreCatalogue({ type, texte: infos.texte, medias, etats, numero, pages }),
    }))
  } catch (erreur) {
    next(erreur)
  }
})

// --- Favoris / liste de lecture --------------------------------------------

async function pageListe(req, res, { actif, nomPage, titre, lignes, videTitre, videTexte }) {
  const etats = await etatsUtilisateur(req.user)
  const icone = actif === "favoris"
    ? '<path d="M12 20.5s-7.5-4.4-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.7-7.5 10.1-7.5 10.1z"/>'
    : '<path d="M4 6h11M4 12h11M4 18h7M18 15v6M15 18h6"/>'

  // Grand état vide : repères aux angles, affiches fantômes en fond.
  const vide = ({ titreVide, texte, lien, libelle }) => `<section class="pl-vide">
        <span class="pf-croix pf-croix-hg" aria-hidden="true"></span>
        <span class="pf-croix pf-croix-hd" aria-hidden="true"></span>
        <span class="pf-croix pf-croix-bg" aria-hidden="true"></span>
        <span class="pf-croix pf-croix-bd" aria-hidden="true"></span>
        <div class="pl-fantomes" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
        <span class="pl-vide-icone" aria-hidden="true"><svg viewBox="0 0 24 24">${icone}</svg></span>
        <p class="pl-vide-titre">${e(titreVide)}</p>
        <p class="pl-vide-texte">${e(texte)}</p>
        <a class="play" href="${e(lien)}">${e(libelle)}</a>
      </section>`

  const entete = (compte) => `<div class="pl-tete">
        <div>
          <p class="pl-etiquette">( ${titre} )</p>
          <h1 class="pl-titre">${titre}</h1>
        </div>
        ${compte == null ? "" : `<p class="pl-compte" data-pl-compte="${compte}">${compte} titre${compte > 1 ? "s" : ""}</p>`}
      </div>`

  if (!req.user) {
    return res.send(page({
      titre,
      actif,
      user: null,
      chemin: req.originalUrl,
      nomPage,
      corps: `<main class="page page-liste">
        ${entete(null)}
        ${vide({
          titreVide: "Connecte-toi pour retrouver tes titres",
          texte: "Tes favoris et ta liste sont liés à ton compte Discord, sur tous tes appareils.",
          lien: `/auth/discord?retour=${encodeURIComponent(req.originalUrl)}`,
          libelle: "Se connecter avec Discord",
        })}
      </main>`,
    }))
  }

  const medias = (await parLots(lignes, async (ligne) => {
    try {
      return await fiche(ligne.media_type, ligne.tmdb_id)
    } catch {
      return null
    }
  })).filter(Boolean)

  res.send(page({
    titre,
    actif,
    user: req.user,
    chemin: req.originalUrl,
    nomPage,
    corps: `<main class="page page-liste">
      ${entete(medias.length)}
      ${medias.length
        ? `<div class="grille">${medias.map((media) => carte(media, {
          favori: etats.favoris.has(cleMedia(media.type, media.id)),
          liste: etats.liste.has(cleMedia(media.type, media.id)),
        })).join("")}</div>`
        : vide({ titreVide: videTitre, texte: videTexte, lien: "/catalogue", libelle: "Découvrir des titres" })}
    </main>`,
  }))
}

pagesRouter.get("/favoris", async (req, res, next) => {
  try {
    const lignes = req.user ? await db.listerFavoris(req.user.id) : []
    await pageListe(req, res, {
      actif: "favoris",
      nomPage: "favoris",
      titre: "Favoris",
      lignes,
      videTitre: "Aucun favori pour l'instant",
      videTexte: "Clique sur le cœur d'un film, d'une série ou d'un animé pour le retrouver ici.",
    })
  } catch (erreur) {
    next(erreur)
  }
})

pagesRouter.get("/liste", async (req, res, next) => {
  try {
    const lignes = req.user ? await db.listerListe(req.user.id) : []
    await pageListe(req, res, {
      actif: "liste",
      nomPage: "liste",
      titre: "Ma liste",
      lignes,
      videTitre: "Ta liste est vide",
      videTexte: "Clique sur « + » sur une affiche pour garder un titre à regarder plus tard.",
    })
  } catch (erreur) {
    next(erreur)
  }
})

// --- Profil -----------------------------------------------------------------

// --- Statistiques de visionnage (profil) -----------------------------------------

const MOIS_COURTS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]

/** Date du jour à Paris, en `YYYY-MM-DD`. */
function aujourdhuiParis() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date())
}

/** `YYYY-MM-DD` ↔ jours depuis l'époque (calcul en UTC, sans fuseau). */
const versJour = (iso) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000)
const versIso = (n) => new Date(n * 86_400_000).toISOString().slice(0, 10)

/** 3 h 05 min, 42 min, 120 h… */
function dureeVisionnage(secondes) {
  const minutes = Math.round(secondes / 60)
  if (minutes < 60) return `${minutes} min`
  const heures = Math.floor(minutes / 60)
  if (heures >= 100) return `${heures} h`
  return `${heures} h ${String(minutes % 60).padStart(2, "0")} min`
}

function jourCourt(iso) {
  const [, mois, jour] = iso.split("-").map(Number)
  return `${jour} ${MOIS_COURTS[mois - 1]}`
}

function blocStatistiques(lignes) {
  const aujourdhui = versJour(aujourdhuiParis())
  const parJour = new Map()
  for (const { jour, type, secondes } of lignes) {
    const n = versJour(jour)
    const entree = parJour.get(n) ?? { movie: 0, tv: 0 }
    entree[type === "tv" ? "tv" : "movie"] += secondes
    parJour.set(n, entree)
  }
  const total = (entree) => entree.movie + entree.tv

  // Résumé d'une période : depuis `debut` (inclus) jusqu'à aujourd'hui.
  const resume = (debut) => {
    let films = 0
    let series = 0
    let actifs = 0
    let meilleur = null
    for (const [n, entree] of parJour) {
      if (n < debut || n > aujourdhui) continue
      films += entree.movie
      series += entree.tv
      if (total(entree) > 0) actifs += 1
      if (!meilleur || total(entree) > total(parJour.get(meilleur))) meilleur = n
    }
    return { films, series, somme: films + series, actifs, jours: aujourdhui - debut + 1, meilleur }
  }
  const premier = [...parJour.keys()].sort((a, b) => a - b)[0] ?? aujourdhui
  const periodes = [
    { cle: "tout", libelle: "Depuis le début", ...resume(premier) },
    { cle: "30", libelle: "30 derniers jours", ...resume(aujourdhui - 29) },
  ]

  const panneau = (p) => {
    const films = p.somme > 0 ? Math.floor(p.somme / 7200) : 0
    const phrase = p.somme <= 0
      ? "Lance un film ou un épisode : ton temps de visionnage s'affichera ici."
      : films >= 1
        ? `Ça représente environ ${films} film${films > 1 ? "s" : ""} de 2 heures.`
        : `Encore ${dureeVisionnage(7200 - p.somme)} pour atteindre l'équivalent d'un film de 2 heures.`
    return `<div class="st-panneau st-${p.cle}">
        <dl class="st-chiffres">
          <div><dt>Temps de visionnage</dt><dd>${dureeVisionnage(p.somme)}</dd></div>
          <div><dt>Jours actifs</dt><dd>${p.actifs}/${p.jours}</dd></div>
          <div><dt>Jour le plus actif</dt><dd>${p.meilleur != null && p.somme > 0 ? jourCourt(versIso(p.meilleur)) : "—"}</dd></div>
          <div><dt>Moyenne par jour actif</dt><dd>${p.actifs ? dureeVisionnage(p.somme / p.actifs) : "—"}</dd></div>
        </dl>
        <table class="st-table">
          <thead><tr><th scope="col">Visionnage</th><th scope="col">${p.libelle}</th></tr></thead>
          <tbody>
            <tr><th scope="row">Films</th><td>${dureeVisionnage(p.films)}</td></tr>
            <tr><th scope="row">Séries et animés</th><td>${dureeVisionnage(p.series)}</td></tr>
          </tbody>
          <tfoot><tr><th scope="row">Total</th><td>${dureeVisionnage(p.somme)}</td></tr></tfoot>
        </table>
        <p class="st-phrase">${phrase}</p>
      </div>`
  }

  // Carte d'activité : 26 semaines, une colonne par semaine (lundi en haut).
  // Palette : 1 min (n1) → 4 h (n4), répartie également entre les bornes.
  const SEMAINES = 26
  const VISIONNAGE_MIN = 60
  const VISIONNAGE_MAX = 4 * 3600
  const PAS_COULEUR = (VISIONNAGE_MAX - VISIONNAGE_MIN) / 3
  const jourSemaine = (n) => (new Date(n * 86_400_000).getUTCDay() + 6) % 7
  const lundi = aujourdhui - jourSemaine(aujourdhui) - (SEMAINES - 1) * 7
  const niveau = (s) => {
    if (s <= 0) return 0
    if (s < VISIONNAGE_MIN) return 1
    return Math.min(4, 1 + Math.floor((Math.min(s, VISIONNAGE_MAX) - VISIONNAGE_MIN) / PAS_COULEUR))
  }
  let cases = ""
  let mois = ""
  for (let n = lundi; n <= aujourdhui; n += 1) {
    const colonne = Math.floor((n - lundi) / 7)
    const iso = versIso(n)
    const s = parJour.has(n) ? total(parJour.get(n)) : 0
    cases += `<i class="st-case n${niveau(s)}" style="grid-column:${colonne + 1};grid-row:${jourSemaine(n) + 1}" title="${jourCourt(iso)} : ${s > 0 ? dureeVisionnage(s) : "rien"}"></i>`
    // Étiquette de mois sur la colonne où il commence. Celle de la première
    // colonne n'apparaît que s'il reste au moins 3 semaines avant le mois suivant.
    const debutMois = iso.endsWith("-01")
    if (debutMois || (n === lundi && Number(iso.slice(8, 10)) <= 10)) {
      const m = Number(iso.slice(5, 7)) - 1
      mois += `<span style="grid-column:${colonne + 1}">${MOIS_COURTS[m]}</span>`
    }
  }

  return `<section class="st" aria-labelledby="st-titre">
      <input class="sr-only" type="radio" name="st-periode" id="st-tout" checked>
      <input class="sr-only" type="radio" name="st-periode" id="st-30">
      <div class="st-entete">
        <h2 id="st-titre">Statistiques</h2>
        <div class="st-choix" role="group" aria-label="Période">
          <label for="st-tout">Depuis le début</label>
          <label for="st-30">30 jours</label>
        </div>
      </div>
      <div class="st-carte" role="img" aria-label="Activité de visionnage sur les 26 dernières semaines">
        <div class="st-mois" aria-hidden="true">${mois}</div>
        <div class="st-grille-zone">
          <div class="st-jours" aria-hidden="true"><span>lun.</span><span></span><span>mer.</span><span></span><span>ven.</span><span></span><span></span></div>
          <div class="st-grille">${cases}</div>
        </div>
        <p class="st-legende" aria-hidden="true">${dureeVisionnage(VISIONNAGE_MIN)} <i class="st-case n0"></i><i class="st-case n1"></i><i class="st-case n2"></i><i class="st-case n3"></i><i class="st-case n4"></i> ${dureeVisionnage(VISIONNAGE_MAX)}</p>
      </div>
      ${periodes.map(panneau).join("")}
    </section>`
}

pagesRouter.get("/mentions-legales", (req, res) => {
  res.send(page({
    titre: "Mentions légales",
    user: req.user,
    chemin: req.originalUrl,
    nomPage: "mentions",
    description: "Mentions légales de CineFlow : éditeur, hébergement, données personnelles et crédits.",
    corps: `<main class="page page-etroite page-legal">
      <p class="pl-etiquette">( Informations )</p>
      <h1 class="pl-titre">Mentions légales</h1>

      <h2>Éditeur</h2>
      <p>CineFlow est un projet personnel, non commercial, édité par ItzVyral. Le site ne vend rien, n'affiche aucune publicité et ne génère aucun revenu. Contact : via le serveur Discord ou le dépôt GitHub indiqués en bas de page.</p>

      <h2>Hébergement</h2>
      <p>Le site est hébergé par Render (Render Services, Inc., San Francisco, États-Unis). La base de données est hébergée par Supabase.</p>

      <h2>Contenus</h2>
      <p>CineFlow n'héberge aucune vidéo. Les fiches, affiches et images proviennent de TMDB. Le lecteur est fourni par un service tiers, intégré dans la page. Ce site utilise l'API TMDB mais n'est ni approuvé ni certifié par TMDB.</p>
      <p>Pour signaler un contenu, utilise le drapeau de signalement du lecteur ou contacte-nous sur Discord.</p>

      <h2>Données personnelles</h2>
      <p>La connexion se fait avec Discord. CineFlow enregistre uniquement ton identifiant Discord, ton pseudo et les éléments publics de ton profil (avatar, décoration, bannière, badges), ainsi que tes favoris, ta liste, ta progression de lecture et tes titres récemment vus. Aucune adresse e-mail n'est collectée.</p>
      <p>Pour suivre la fréquentation, chaque lecture est enregistrée (titre, épisode, heure, durée regardée), que tu sois connecté ou non. Sans compte, la lecture est rattachée à un identifiant aléatoire stocké dans un cookie (et à un prénom et un avatar choisis automatiquement à partir de cet identifiant). Ces données ne sont visibles que par l'équipe du site (administrateur et modérateurs) et sont supprimées au bout de 90 jours.</p>
      <p>Pour pouvoir bloquer un abus (bannissement), le site garde aussi une empreinte chiffrée de ton adresse IP, calculée avec une clé secrète : ton adresse IP n'est jamais enregistrée ni affichée en clair, et l'empreinte ne permet pas de la retrouver. Elle est supprimée au bout de 90 jours sans lecture. Les demandes de titres envoyées depuis le site sont gardées 90 jours pour l'équipe.</p>
      <p>Tu peux supprimer ton compte et toutes ces données à tout moment depuis la page <a class="lien" href="/profil">Profil</a>.</p>

      <h2>Cookies</h2>
      <p>Le site utilise seulement des cookies nécessaires à son fonctionnement : la session de connexion et un identifiant aléatoire anonyme, qui sert à limiter les abus et à compter les lectures. Aucun cookie publicitaire ni traceur tiers n'est déposé par CineFlow.</p>
    </main>`,
  }))
})

pagesRouter.get("/profil", async (req, res) => {
  if (!req.user) {
    return res.send(page({
      titre: "Profil",
      user: null,
      chemin: req.originalUrl,
      nomPage: "profil",
      corps: `<main class="page page-etroite">
        <h1>Profil</h1>
        ${etatVide({
          titre: "Connecte-toi pour voir ton profil",
          texte: "Ton avatar, tes compteurs et tes données sont liés à ton compte Discord.",
          lien: `/auth/discord?retour=${encodeURIComponent(req.originalUrl)}`,
          libelle: "Se connecter avec Discord",
        })}
      </main>`,
    }))
  }

  const [comptes, etats, jours] = await Promise.all([
    db.compteurs(req.user.id),
    etatsUtilisateur(req.user),
    db.joursVisionnage(req.user.id).catch(() => []),
  ])
  const recents = await blocRecemmentVus(req.user, etats).catch(() => "")
  const membreDepuis = dateFr(req.user.created_at)
  // Le grand pseudo est posé sur la nameplate Discord (animée) quand il y en a une.
  const titre = avecNameplate(req.user, `<h1>${e(req.user.username)}</h1>`)
  const banniere = banniereUrl(req.user)
  const accent = couleurAccent(req.user)
  const tag = tagServeur(req.user)
  const badges = badgesDiscord(req.user)
  const compte = [
    req.user.handle ? `<span class="pf-handle">@${e(req.user.handle)}</span>` : "",
    tag ? `<span class="pf-tag" title="Tag de serveur Discord">${tag.badge ? `<img src="${e(tag.badge)}" alt="" aria-hidden="true" width="14" height="14">` : ""}${e(tag.tag)}</span>` : "",
  ].filter(Boolean).join('<span class="pf-point" aria-hidden="true">•</span>')

  // Colonne de statistique : index, nombre (odomètre côté client), libellé qui roule.
  const stat = (index, valeur, libelle, href) => {
    const nombre = Number(valeur) || 0
    const contenu = `<span class="pf-index">${index}</span>
        <b class="pf-nombre" data-compte="${nombre}">${nombre}</b>
        <span class="pf-libelle"><span class="roule"><span>${libelle}</span><span aria-hidden="true">${libelle}</span></span></span>`
    return href
      ? `<a class="pf-stat" href="${href}">${contenu}<span class="pf-fleche" aria-hidden="true"><i>→</i><i>→</i></span></a>`
      : `<div class="pf-stat">${contenu}</div>`
  }

  res.send(page({
    titre: "Profil",
    user: req.user,
    chemin: req.originalUrl,
    nomPage: "profil",
    corps: `<main class="page page-profil">
      <section class="pf" aria-label="Ton profil">
        <span class="pf-croix pf-croix-hg" aria-hidden="true"></span>
        <span class="pf-croix pf-croix-hd" aria-hidden="true"></span>
        <span class="pf-croix pf-croix-bg" aria-hidden="true"></span>
        <span class="pf-croix pf-croix-bd" aria-hidden="true"></span>
        <div class="pf-banniere${banniere ? "" : " pf-banniere-vide"}"${accent ? ` style="--pf-accent:${e(accent)}"` : ""}>
          ${banniere ? `<img src="${e(banniere)}" alt="" aria-hidden="true">` : ""}
        </div>
        <div class="pf-tete">
          <div class="pf-avatar">
            ${avatarAvecDecoration(req.user, { taille: 148, cdn: 256, classe: "avatar-geant", alt: `Avatar de ${req.user.username}` })}
          </div>
          <p class="pf-etiquette">
            <span class="pf-masque"><span>( Profil )</span></span>
            <span class="pf-masque"><span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.6 5.3A16.5 16.5 0 0 0 15.5 4l-.5 1a15 15 0 0 0-6 0l-.5-1a16.5 16.5 0 0 0-4.1 1.3C1.8 9.2 1.1 13 1.4 16.7A16.6 16.6 0 0 0 6.5 19.3l1-1.6a10.7 10.7 0 0 1-1.7-.8l.4-.3a11.8 11.8 0 0 0 11.6 0l.4.3a10.7 10.7 0 0 1-1.7.8l1 1.6a16.6 16.6 0 0 0 5.1-2.6c.4-4.3-.7-8-3-11.4zM8.7 14.5c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2zm6.6 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2z"/></svg>Connecté avec Discord</span></span>
          </p>
        </div>
        <div class="pf-nom">
          ${titre}
          ${compte ? `<p class="pf-compte">${compte}</p>` : ""}
          ${badges.length ? `<p class="pf-badges" aria-label="Badges Discord">${badges.map((b) => `<span class="pf-badge">${e(b)}</span>`).join("")}</p>` : ""}
          ${membreDepuis ? `<p class="vide">Membre depuis le ${e(membreDepuis)}</p>` : ""}
        </div>
        <span class="pf-filet" aria-hidden="true"></span>
      </section>

      <div class="pf-stats">
        ${stat("01", comptes.favoris, "Favoris", "/favoris")}
        ${stat("02", comptes.liste, "Ma liste", "/liste")}
        ${stat("03", comptes.vus, "Titres terminés")}
      </div>

      ${blocStatistiques(jours)}

      ${recents ? `<section class="profil-recents">${recents}</section>` : ""}

      <details class="zone-danger">
        <summary>Supprimer mon compte et mes données</summary>
        <div class="zone-danger-corps">
          <p>Cette action supprime définitivement ton compte, tes favoris, ta liste de lecture, ton historique et tes titres récemment vus. Aucune récupération n'est possible.</p>
          <form method="post" action="/profil/supprimer" data-suppression>
            <label class="champ">
              <span>Écris <b>SUPPRIMER</b> pour confirmer</span>
              <input type="text" name="confirmation" autocomplete="off" required pattern="SUPPRIMER">
            </label>
            <p class="form-msg" role="alert"></p>
            <button class="danger" type="submit">Supprimer définitivement</button>
          </form>
        </div>
      </details>
    </main>`,
  }))
})

pagesRouter.post("/profil/supprimer", async (req, res) => {
  if (!req.user) return res.redirect("/")

  const confirmation = String(req.body?.confirmation ?? "").trim()
  if (confirmation !== "SUPPRIMER") {
    return res.status(400).send(pageErreur(
      400,
      "Suppression non confirmée",
      "Écris exactement SUPPRIMER pour confirmer la suppression de ton compte.",
      { user: req.user, chemin: "/profil" },
    ))
  }

  await db.supprimerUtilisateur(req.user.id)
  effacerSession(res)
  res.redirect("/?compte=supprime")
})