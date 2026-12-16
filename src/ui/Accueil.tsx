// Page d'accueil : bandeau à la une puis rangées. Les rangées vides ne
// s'affichent pas ; les données sont préparées par src/routes/pages.js.
import type { ReactNode } from "react"
import { Discord } from "reicon-react"
import { CarteAffiche, CartePaysage, CarteTop10 } from "./Cartes"
import { Heros } from "./Heros"
import { etats as etatsDe } from "./outils"
import { Rangee } from "./Rangee"
import type { EtatsUtilisateur, Media } from "./types"

export interface Reprise {
  media: Media
  progression: number | null
  sousTitre: string
  lien: string
}

export interface DonneesAccueil {
  vedettes: Media[]
  nouveautes: Media[]
  top10: Media[]
  films: Media[]
  series: Media[]
  animes: Media[]
  reprendre: Reprise[]
  parceQue: { source: Media, titres: Media[] } | null
  /** Récemment vus d'un compte connecté. */
  recents: Media[]
  /** Visiteur : section vide, remplie par public/app.js (localStorage). */
  recentsLocaux: boolean
  etats: EtatsUtilisateur
  discord: string
  compteSupprime?: boolean
}

export function EtatVide({ titre, texte, lien = "/", libelle = "Retour à l'accueil" }: {
  titre: string, texte: string, lien?: string, libelle?: string
}) {
  return (
    <div className="vide-boite">
      <p className="vide-titre">{titre}</p>
      <p>{texte}</p>
      <a className="btn btn-principal" href={lien}>{libelle}</a>
    </div>
  )
}

function BanniereDiscord({ lien }: { lien: string }) {
  return (
    <section className="banniere-discord" aria-labelledby="titre-discord">
      <Discord className="bd-motif" size={320} weight="Filled" aria-hidden="true" focusable="false" />
      <div className="bd-texte">
        <p className="bd-etiquette">Communauté</p>
        <h2 id="titre-discord">Rejoins CineFlow sur Discord</h2>
        <p>Discute films, séries et animés avec la communauté CineFlow.</p>
      </div>
      <a className="btn btn-blanc" href={lien} target="_blank" rel="noopener noreferrer">
        <Discord size={20} weight="Filled" aria-hidden="true" focusable="false" />Rejoindre le Discord
      </a>
    </section>
  )
}

function RangeeAffiches({ id, titre, lien, medias, etats }: {
  id: string, titre: ReactNode, lien?: string, medias: Media[], etats: EtatsUtilisateur
}) {
  if (!medias.length) return null
  return (
    <Rangee id={id} titre={titre} lien={lien}>
      {medias.map((media) => <CarteAffiche key={`${media.type}:${media.id}`} media={media} {...etatsDe(etats, media)} />)}
    </Rangee>
  )
}

export function Accueil(donnees: DonneesAccueil) {
  const { vedettes, nouveautes, top10, films, series, animes, reprendre, parceQue, recents, recentsLocaux, etats, discord } = donnees
  const rien = !vedettes.length && !nouveautes.length && !top10.length && !films.length && !series.length && !animes.length

  return (
    <main className="accueil">
      <h1 className="sr-only">CineFlow : films, séries et animés en streaming</h1>
      {donnees.compteSupprime
        ? <p className="bandeau-succes" role="status">Ton compte et toutes tes données ont bien été supprimés.</p>
        : null}
      <Heros vedettes={vedettes} />

      <div className={`accueil-rangees${vedettes.length ? "" : " sans-heros"}`}>
        {reprendre.length
          ? (
            <Rangee id="rangee-reprendre" titre="Reprendre" variante="paysage">
              {reprendre.map(({ media, progression, sousTitre, lien }) => (
                <CartePaysage key={`${media.type}:${media.id}`} media={media} progression={progression}
                  sousTitre={sousTitre} lien={lien} {...etatsDe(etats, media)} />
              ))}
            </Rangee>
          )
          : null}

        {top10.length
          ? (
            <Rangee id="rangee-top10" titre="Top 10 de la semaine" variante="top10">
              {top10.map((media, index) => (
                <CarteTop10 key={`${media.type}:${media.id}`} media={media} rang={index + 1} {...etatsDe(etats, media)} />
              ))}
            </Rangee>
          )
          : null}

        {nouveautes.length
          ? (
            <Rangee id="rangee-nouveautes" titre="Nouveautés" variante="paysage">
              {nouveautes.map((media) => (
                <CartePaysage key={`${media.type}:${media.id}`} media={media} {...etatsDe(etats, media)} />
              ))}
            </Rangee>
          )
          : null}

        {parceQue?.titres.length
          ? (
            <RangeeAffiches id="rangee-parce-que" medias={parceQue.titres} etats={etats}
              titre={<>Parce que tu as regardé <em>{parceQue.source.titre}</em></>} />
          )
          : null}

        <RangeeAffiches id="rangee-films" titre="Films" lien="/catalogue?type=movie" medias={films} etats={etats} />
        <RangeeAffiches id="rangee-series" titre="Séries" lien="/catalogue?type=tv" medias={series} etats={etats} />
        <RangeeAffiches id="rangee-animes" titre="Animés" lien="/catalogue?type=anime" medias={animes} etats={etats} />

        {recents.length
          ? <RangeeAffiches id="rangee-recents" titre="Récemment vus" medias={recents} etats={etats} />
          : null}
        {recentsLocaux
          ? <Rangee id="rangee-recents" titre="Récemment vus" attributs={{ "data-recents-locaux": "", hidden: true }} />
          : null}

        {rien
          ? (
            <EtatVide titre="Aucune nouveauté disponible"
              texte="Le catalogue est momentanément vide ou indisponible. Réessaie dans un instant."
              lien="/catalogue" libelle="Voir le catalogue" />
          )
          : null}

        {discord ? <BanniereDiscord lien={discord} /> : null}
      </div>
    </main>
  )
}
