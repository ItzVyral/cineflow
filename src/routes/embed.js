// Aperçu Discord en composants (« component embed ») : quand un lien CineFlow
// est collé sur Discord, son robot lit la balise
// <link rel="discord:component-embed"> de la page et va chercher ici un JSON
// contenant un Container (affiche, infos, boutons « Regarder », « Fiche »…).
// Doc : https://docs.discord.com/developers/link-previews/component-embeds
// Limites : 3 000 octets, 40 composants, boutons de type lien (style 5) seulement.
// Les balises Open Graph restent l'aperçu de secours.
import express from "express"
import { fiche, saisonTmdb } from "../heiwa.js"
import { IMG } from "../media.js"
import { originePublique } from "../render.js"

export const embedRouter = express.Router()

const TAILLE_MAX = 3000
const ROUGE = 0xff0033

/** Échappe le markdown Discord dans un texte venant de TMDB. */
const md = (texte) => String(texte ?? "").replace(/\s+/g, " ").trim()
  .replace(/[\\*_~`|[\]()<>]/g, "\\$&")
  .replace(/^([#>-])/, "\\$1")

function couper(texte, max) {
  const propre = String(texte ?? "").replace(/\s+/g, " ").trim()
  if (propre.length <= max) return propre
  return `${propre.slice(0, max).replace(/\s+\S*$/, "")}…`
}

const code = (saison, episode) => `S${String(saison).padStart(2, "0")}E${String(episode).padStart(2, "0")}`

function lienBandeAnnonce(valeur) {
  if (typeof valeur !== "string" || !valeur) return null
  if (/^[\w-]{6,20}$/.test(valeur)) return `https://www.youtube.com/watch?v=${valeur}`
  return /^https:\/\/[^\s]{1,500}$/.test(valeur) ? valeur : null
}

const bouton = (label, url, emoji) => ({ type: 2, style: 5, label, url, ...(emoji ? { emoji: { name: emoji } } : {}) })

/**
 * Container d'un film, d'une série ou d'un épisode. `resume` est raccourci tant
 * que le JSON dépasse la limite de Discord.
 */
function container({ media, origine, episode = null }) {
  const serie = media.type === "tv"
  const base = serie ? `${origine}/serie/${media.id}` : `${origine}/film/${media.id}`
  const lienLecture = episode ? `${base}/${episode.saison}/${episode.episode}` : `${base}/regarder`
  const annee = String(media.date ?? "").slice(0, 4)
  const note = Number(media.note) > 0 ? `⭐ **${Number(media.note).toFixed(1).replace(".", ",")}**/10` : ""
  const duree = !serie && Number(media.runtime) > 0
    ? `${Math.floor(media.runtime / 60) ? `${Math.floor(media.runtime / 60)} h ` : ""}${String(media.runtime % 60).padStart(2, "0")} min`
    : ""
  const saisons = serie && Number(media.saisons) > 0 ? `${media.saisons} saison${media.saisons > 1 ? "s" : ""}` : ""
  // Classification française : « 12 » devient « 12+ ».
  const age = /^\d{1,2}$/.test(String(media.classification ?? "")) ? `${media.classification}+` : media.classification
  const infos = [note, annee, serie ? (media.kind === "anime" ? "Animé" : "Série") : "Film", saisons, duree, age]
    .filter(Boolean).map((morceau) => (morceau === note ? morceau : md(morceau))).join("  ·  ")
  const genres = (media.genres ?? []).slice(0, 4).map(md).join(" · ")

  // Les aperçus de liens n'interprètent ni « -# » ni un simple retour à la ligne :
  // titre, infos et résumé sont donc trois blocs de texte distincts.
  const titre = episode
    ? `## ▶ [${md(media.titre)}](${lienLecture})`
    : `## [${md(media.titre)}](${base})`
  const ligneEpisode = episode
    ? `**${code(episode.saison, episode.episode)}**${episode.titre ? ` · ${md(episode.titre)}` : ""}`
    : ""
  const ligneInfos = [ligneEpisode, infos].filter(Boolean).join("  ·  ")
  const affiche = media.poster_path ? `${IMG}w342${media.poster_path}` : null
  const imageLarge = episode?.image
    ? `${IMG}w780${episode.image}`
    : media.backdrop_path ? `${IMG}w780${media.backdrop_path}` : null
  const bandeAnnonce = lienBandeAnnonce(media.bandeAnnonce)

  const construire = (resume) => {
    // Une section accepte jusqu'à 3 blocs de texte à côté de la vignette.
    const textes = [titre, ligneInfos, resume ? md(resume) : ""]
      .filter(Boolean).map((content) => ({ type: 10, content }))
    const composants = affiche
      ? [{ type: 9, components: textes, accessory: { type: 11, media: { url: affiche }, description: md(media.titre).slice(0, 200) } }]
      : textes
    if (imageLarge) composants.push({ type: 12, items: [{ media: { url: imageLarge } }] })
    if (genres) composants.push({ type: 10, content: `🎭 ${genres}` })
    composants.push({ type: 14, spacing: 1 })
    composants.push({
      type: 1,
      components: [
        bouton(episode ? "Regarder l'épisode" : "Regarder", lienLecture, "▶️"),
        ...(episode ? [bouton("Fiche de la série", base, "📺")] : []),
        ...(bandeAnnonce && !episode ? [bouton("Bande-annonce", bandeAnnonce, "🎬")] : []),
        bouton("CineFlow", `${origine}/`, "🍿"),
      ],
    })
    return { component: { type: 17, accent_color: ROUGE, components: composants } }
  }

  // Résumé de plus en plus court jusqu'à tenir dans les 3 000 octets.
  const resumeComplet = episode?.resume || media.overview || media.slogan || ""
  for (const max of [320, 220, 140, 60, 0]) {
    const charge = construire(couper(resumeComplet, max))
    if (Buffer.byteLength(JSON.stringify(charge)) <= TAILLE_MAX) return charge
  }
  return null
}

function envoyer(res, charge) {
  if (!charge) return res.status(404).json({ erreur: "Aperçu indisponible." })
  res.set("Cache-Control", "public, max-age=3600")
  return res.json(charge)
}

const idValide = (valeur) => /^\d{1,9}$/.test(String(valeur))

// Film ou série : /embed/movie/550.json, /embed/tv/1396.json
embedRouter.get("/embed/:type/:id.json", async (req, res, next) => {
  try {
    const { type, id } = req.params
    if (!["movie", "tv"].includes(type) || !idValide(id)) return envoyer(res, null)
    const media = await fiche(type, Number(id)).catch(() => null)
    if (!media) return envoyer(res, null)
    return envoyer(res, container({ media: { ...media, type }, origine: originePublique(req) }))
  } catch (erreur) {
    next(erreur)
  }
})

// Épisode : /embed/tv/1396/1/1.json
embedRouter.get("/embed/tv/:id/:saison/:episode.json", async (req, res, next) => {
  try {
    const { id, saison, episode } = req.params
    if (![id, saison, episode].every(idValide)) return envoyer(res, null)
    const [media, detailsSaison] = await Promise.all([
      fiche("tv", Number(id)).catch(() => null),
      saisonTmdb(Number(id), Number(saison)).catch(() => null),
    ])
    if (!media) return envoyer(res, null)
    const detail = (detailsSaison?.episodes ?? []).find((element) => Number(element?.episode_number) === Number(episode))
    return envoyer(res, container({
      media: { ...media, type: "tv" },
      origine: originePublique(req),
      episode: {
        saison: Number(saison),
        episode: Number(episode),
        titre: detail?.name && !/^Épisode \d+$/.test(detail.name) ? detail.name : "",
        image: detail?.still_path ?? null,
        resume: detail?.overview ?? "",
      },
    }))
  } catch (erreur) {
    next(erreur)
  }
})
