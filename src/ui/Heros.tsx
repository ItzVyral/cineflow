// Bandeau d'accueil : image plein écran, logo du titre, résumé sur deux lignes,
// « Regarder » et « Plus d'infos ». Les vignettes à droite remplacent les
// points ; public/app.js fait tourner les diapos (pause au survol, au focus
// et avec le bouton).
import { InfoCircle, Pause, Play } from "reicon-react"
import { image, infosTitre, libelleKind, lienLecture, lienMedia } from "./outils"
import type { Media } from "./types"

function Diapo({ media, index, total }: { media: Media, index: number, total: number }) {
  const titre = media.titre || "Sans titre"
  const lien = lienMedia(media)
  const lecture = lienLecture(media)
  const active = index === 0
  const fond = media.backdrop_path ?? media.poster_path
  const source = image(fond, "w1280")
  const sources = [
    [image(fond, "w780"), "780w"],
    [source, "1280w"],
    [image(fond, "original"), "1920w"],
  ].filter(([url]) => url).map(([url, largeur]) => `${url} ${largeur}`).join(", ")
  const logo = image(media.logo, "w500")
  const etiquette = [libelleKind(media), media.genres?.[0] ?? "Nouveauté"].join(" · ")
  const infos = infosTitre(media)

  return (
    <article className={`slide${active ? " on" : ""}`} role="group" aria-roledescription="diapositive"
      aria-label={`${index + 1} sur ${total} : ${titre}`} aria-hidden={active ? undefined : true} inert={active ? undefined : true}>
      {source
        ? <img className="slide-fond" src={source} srcSet={sources} sizes="100vw" alt=""
          fetchPriority={active ? "high" : "low"} loading={active ? undefined : "lazy"} />
        : null}
      <div className="slide-contenu">
        <p className="slide-etiquette"><span aria-hidden="true" />{etiquette}</p>
        <div className="slide-titre">
          {logo ? <img className="slide-logo" src={logo} alt={titre} /> : <h2>{titre}</h2>}
        </div>
        {infos.length ? <p className="slide-infos">{infos.join(" · ")}</p> : null}
        {media.overview ? <p className="slide-resume">{media.overview}</p> : null}
        <div className="slide-actions">
          <a className="btn btn-principal" href={lecture}>
            <Play size={18} weight="Filled" aria-hidden="true" focusable="false" />Regarder
          </a>
          <a className="btn btn-verre" href={lien}>
            <InfoCircle size={18} aria-hidden="true" focusable="false" />Plus d'infos
          </a>
        </div>
      </div>
    </article>
  )
}

export function Heros({ vedettes }: { vedettes: Media[] }) {
  if (!vedettes.length) return null
  return (
    <section className="hero" aria-roledescription="carrousel" aria-label="À la une" data-hero="">
      {vedettes.map((media, index) => (
        <Diapo key={`${media.type}:${media.id}`} media={media} index={index} total={vedettes.length} />
      ))}
      {vedettes.length > 1
        ? (
          <div className="hero-vignettes" role="group" aria-label="Choisir le titre à la une">
            {vedettes.map((media, index) => {
              const vignette = image(media.backdrop_path ?? media.poster_path, "w300")
              return (
                <button key={`${media.type}:${media.id}`} type="button" className={`hero-vignette${index === 0 ? " on" : ""}`}
                  aria-label={`Afficher ${media.titre || "ce titre"}`} aria-pressed={index === 0}>
                  {vignette ? <img src={vignette} alt="" loading="lazy" width={300} height={169} /> : null}
                  <i className="hero-vignette-barre" aria-hidden="true" />
                </button>
              )
            })}
            <button type="button" className="hero-pause" data-hero-pause="" aria-pressed="false" aria-label="Mettre en pause le défilement">
              <Pause className="ico-off" size={16} weight="Filled" aria-hidden="true" focusable="false" />
              <Play className="ico-on" size={16} weight="Filled" aria-hidden="true" focusable="false" />
            </button>
          </div>
        )
        : null}
    </section>
  )
}
