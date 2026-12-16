// Les trois cartes du site : affiche (2:3), paysage (16:9, avec le logo du
// titre) et Top 10 (grand chiffre détouré). Les boutons favori / liste sont
// gérés par public/app.js (data-action, aria-pressed).
import { Check, Heart, Plus } from "reicon-react"
import { annee, image, libelleKind, lienMedia, noteLisible, typeDe } from "./outils"
import type { Media, OptionsCarte, TypeMedia } from "./types"

const pourcentage = (valeur: number | null | undefined): number | null =>
  valeur == null || !Number.isFinite(Number(valeur)) ? null : Math.max(0, Math.min(100, Math.round(Number(valeur))))

export function BoutonFavori({ type, id, actif }: { type: TypeMedia, id: number, actif: boolean }) {
  const libelle = actif ? "Retirer des favoris" : "Ajouter aux favoris"
  return (
    <button type="button" className="act coeur" data-action="favori" data-media={type} data-id={id}
      aria-pressed={actif} aria-label={libelle} title={libelle}>
      <Heart className="ico-off" size={17} aria-hidden="true" focusable="false" />
      <Heart className="ico-on" weight="Filled" size={17} aria-hidden="true" focusable="false" />
    </button>
  )
}

export function BoutonListe({ type, id, actif }: { type: TypeMedia, id: number, actif: boolean }) {
  const libelle = actif ? "Retirer de ma liste" : "Ajouter à ma liste"
  return (
    <button type="button" className="act plus" data-action="liste" data-media={type} data-id={id}
      aria-pressed={actif} aria-label={libelle} title={actif ? libelle : "À regarder plus tard"}>
      <Plus className="ico-off" size={18} aria-hidden="true" focusable="false" />
      <Check className="ico-on" size={18} aria-hidden="true" focusable="false" />
    </button>
  )
}

function Actions({ media, favori = false, liste = false }: { media: Media, favori?: boolean, liste?: boolean }) {
  const type = typeDe(media)
  const id = Number(media.id)
  return (
    <div className="actions-carte">
      <BoutonFavori type={type} id={id} actif={favori} />
      <BoutonListe type={type} id={id} actif={liste} />
    </div>
  )
}

function Progression({ valeur }: { valeur: number | null }) {
  if (valeur == null) return null
  return (
    <>
      <span className="barre" aria-hidden="true"><i style={{ width: `${valeur}%` }} /></span>
      <span className="sr-only">{`${valeur} % déjà regardé`}</span>
    </>
  )
}

/** « 2024 · Film » sous les cartes. */
export const infosCarte = (media: Media): string => [annee(media.date), libelleKind(media)].filter(Boolean).join(" · ")

/** Carte d'affiche : rangées d'affiches, grilles, recherche, favoris. */
/** `note` : badge « ★ 8,1 » sur l'affiche (recherche, catalogue). */
export function CarteAffiche({ media, favori, liste, progression, sousTitre, lien, note = false }: { media: Media, note?: boolean } & OptionsCarte) {
  const titre = media.titre || "Sans titre"
  const href = lien ?? lienMedia(media)
  const affiche = image(media.poster_path, "w342")
  return (
    <article className="carte carte-affiche" data-media={typeDe(media)} data-id={Number(media.id)}>
      <a className="affiche" href={href}>
        {affiche
          ? <img loading="lazy" src={affiche} alt={`Affiche de ${titre}`} width={342} height={513} />
          : <span className="sans-affiche"><span>{titre}</span></span>}
        {note && noteLisible(media.note) ? <span className="badge-note">{noteLisible(media.note)}</span> : null}
        <Progression valeur={pourcentage(progression)} />
      </a>
      <Actions media={media} favori={favori} liste={liste} />
      <a className="titre-carte" href={href} title={titre}>{titre}</a>
      <span className="sous-titre-carte">{sousTitre || infosCarte(media)}</span>
    </article>
  )
}

/** Carte paysage : image de fond, logo du titre, infos dessous (Nouveautés, Reprendre). */
export function CartePaysage({ media, favori, liste, progression, sousTitre, lien }: { media: Media } & OptionsCarte) {
  const titre = media.titre || "Sans titre"
  const href = lien ?? lienMedia(media)
  const fond = image(media.backdrop_path, "w780") ?? image(media.poster_path, "w780")
  const logo = image(media.logo, "w500")
  return (
    <article className="carte carte-paysage" data-media={typeDe(media)} data-id={Number(media.id)}>
      <a className="affiche affiche-paysage" href={href}>
        {fond
          ? <img className="paysage-fond" loading="lazy" src={fond} alt="" width={780} height={439} />
          : <span className="paysage-vide" aria-hidden="true" />}
        <span className="paysage-voile" aria-hidden="true" />
        {logo
          ? <img className="paysage-logo" loading="lazy" src={logo} alt={titre} />
          : <span className="paysage-titre">{titre}</span>}
        <Progression valeur={pourcentage(progression)} />
      </a>
      <Actions media={media} favori={favori} liste={liste} />
      <a className="titre-carte" href={href} title={titre} tabIndex={-1}>{titre}</a>
      <span className="sous-titre-carte">{sousTitre || infosCarte(media)}</span>
    </article>
  )
}

/** Carte du Top 10 : grand chiffre détouré, affiche posée dessus. */
export function CarteTop10({ media, rang, favori, liste }: { media: Media, rang: number } & OptionsCarte) {
  const titre = media.titre || "Sans titre"
  const href = lienMedia(media)
  const affiche = image(media.poster_path, "w342")
  return (
    <article className="carte carte-top10" data-media={typeDe(media)} data-id={Number(media.id)} data-rang={rang}>
      <span className="top10-rang" aria-hidden="true">{rang}</span>
      <a className="affiche" href={href}>
        <span className="sr-only">{`Numéro ${rang} : `}</span>
        {affiche
          ? <img loading="lazy" src={affiche} alt={titre} width={342} height={513} />
          : <span className="sans-affiche"><span>{titre}</span></span>}
      </a>
      <Actions media={media} favori={favori} liste={liste} />
    </article>
  )
}
