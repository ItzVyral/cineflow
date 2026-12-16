// Fiche d'un titre (/film/:id, /serie/:id), séparée du lecteur comme sur
// HeiwaStream : bandeau (logo, infos, Regarder ou Reprendre, bande-annonce,
// liste, favori), épisodes de la saison, avis, titres similaires, infos.
import { Bookmark, Check, Heart, Play, Video } from "reicon-react"
import { SectionAvis } from "./Avis"
import { CarteAffiche } from "./Cartes"
import {
  annee,
  classification,
  dateLisible,
  deuxChiffres,
  duree,
  dureeCourte,
  etats as etatsDe,
  image,
  initiales,
  libelleKind,
  noteLisible,
  nomLangue,
  saisonsLisibles,
} from "./outils"
import type {
  Demande,
  DonneesAvis,
  Episode,
  EtatsUtilisateur,
  Langue,
  Media,
  MediaComplet,
  TypeMedia,
  Utilisateur,
} from "./types"

export interface ActionPrincipale {
  libelle: string
  lien: string
  /** Pourcentage déjà regardé (barre sous les boutons). */
  progression: number | null
}

export interface DonneesFiche {
  media: MediaComplet
  type: TypeMedia
  user: Utilisateur | null
  chemin: string
  favori: boolean
  dansListe: boolean
  etats: EtatsUtilisateur
  /** Regarder / Reprendre, ou null si le titre n'est pas disponible. */
  principal: ActionPrincipale | null
  /** Demande du titre quand il n'est pas disponible. */
  demande: Demande | null
  /** Séries : demande de la saison affichée quand elle n'a aucun épisode. */
  demandeSaison: Demande | null
  langues: Langue[]
  saison: number | null
  saisons: number[]
  episodes: Episode[]
  /** Épisode en cours pour un compte connecté (sinon public/app.js lit la progression locale). */
  enCours: { saison: number, episode: number, progression: number | null, reste: string } | null
  avis: DonneesAvis | null
  similaires: Media[]
}

function FormDemande({ demande }: { demande: Demande }) {
  return (
    <form className="demande" data-demande="" data-type={demande.type} data-id={demande.id}
      data-saison={demande.saison} data-episode={demande.episode}>
      <button className="btn btn-principal" type="submit">{demande.libelle}</button>
      <p className="form-msg" role="status" aria-live="polite" />
    </form>
  )
}

/** Bouton rond Ma liste / Favori, géré par public/app.js (data-action). */
function BoutonRond({ action, type, id, actif }: { action: "liste" | "favori", type: TypeMedia, id: number, actif: boolean }) {
  const favori = action === "favori"
  const libelle = favori
    ? (actif ? "Retirer des favoris" : "Ajouter aux favoris")
    : (actif ? "Retirer de ma liste" : "Ajouter à ma liste")
  const Icone = favori ? Heart : Bookmark
  return (
    <button type="button" className={`act act-rond${favori ? " coeur" : " plus"}`} data-action={action} data-media={type} data-id={id}
      aria-pressed={actif} aria-label={libelle} title={libelle}>
      <Icone className="ico-off" size={20} aria-hidden="true" focusable="false" />
      <Icone className="ico-on" size={20} weight="Filled" aria-hidden="true" focusable="false" />
    </button>
  )
}

function HerosFiche({ donnees }: { donnees: DonneesFiche }) {
  const { media, type, principal, demande, favori, dansListe } = donnees
  const titre = media.titre || "Sans titre"
  const fond = media.backdrop_path ?? media.poster_path
  const source = image(fond, "w1280")
  const sources = [[image(fond, "w780"), "780w"], [source, "1280w"], [image(fond, "original"), "1920w"]]
    .filter(([url]) => url).map(([url, largeur]) => `${url} ${largeur}`).join(", ")
  const logo = image(media.logo, "w500")
  const public_ = classification(media.classification)
  const infos = [noteLisible(media.note), annee(media.date), duree(media.runtime) || saisonsLisibles(media)].filter(Boolean)
  const etiquette = [libelleKind(media), ...(media.genres ?? []).slice(0, 2)].join(" · ")
  const progression = principal?.progression == null ? null : Math.max(0, Math.min(100, Math.round(principal.progression)))

  return (
    <section className="fiche-heros" aria-labelledby="titre-fiche">
      {source
        ? <img className="fiche-fond" src={source} srcSet={sources} sizes="100vw" alt="" fetchPriority="high" data-teinte="" />
        : null}
      <div className="fiche-heros-contenu">
        <p className="slide-etiquette"><span aria-hidden="true" />{etiquette}</p>
        <h1 id="titre-fiche" className="fiche-titre">
          {logo ? <img className="fiche-logo" src={logo} alt={titre} /> : titre}
        </h1>
        <p className="fiche-infos">
          {public_ ? <span className="badge-public" title={public_.texte}>{public_.badge}</span> : null}
          {public_ ? <span className="sr-only">{`${public_.texte}. `}</span> : null}
          {infos.join(" · ")}
        </p>
        {media.overview ? <p className="fiche-resume">{media.overview}</p> : null}
        <div className="fiche-actions">
          {principal
            ? (
              <a className="btn btn-principal" href={principal.lien} data-bouton-lecture="">
                <Play size={18} weight="Filled" aria-hidden="true" focusable="false" /><span>{principal.libelle}</span>
              </a>
            )
            : demande ? <FormDemande demande={demande} /> : null}
          {media.bandeAnnonce
            ? (
              <button type="button" className="btn btn-verre" data-bande-annonce={media.bandeAnnonce}>
                <Video size={18} aria-hidden="true" focusable="false" />Bande-annonce
              </button>
            )
            : null}
          <BoutonRond action="liste" type={type} id={Number(media.id)} actif={dansListe} />
          <BoutonRond action="favori" type={type} id={Number(media.id)} actif={favori} />
        </div>
        <div className="fiche-progression" data-progression-lecture="" hidden={progression == null}>
          <i style={{ width: `${progression ?? 0}%` }} />
          <span className="sr-only">{progression == null ? "" : `${progression} % déjà regardé`}</span>
        </div>
        {demande ? <p className="fiche-note">Pas encore disponible chez HeiwaStream : tu peux le demander.</p> : null}
      </div>
    </section>
  )
}

function CarteEpisode({ serie, episode, enCours }: { serie: number, episode: Episode, enCours: DonneesFiche["enCours"] }) {
  const actif = Boolean(enCours && enCours.saison === episode.saison && enCours.episode === episode.episode)
  const vignette = image(episode.image, "w300")
  const progression = actif && enCours?.progression != null ? Math.max(0, Math.min(100, Math.round(enCours.progression))) : null
  return (
    <a className={`episode-carte${actif ? " en-cours" : ""}`} href={`/serie/${serie}/${episode.saison}/${episode.episode}`}
      data-saison={episode.saison} data-episode={episode.episode}>
      <span className="episode-image">
        {vignette
          ? <img src={vignette} alt="" loading="lazy" width={300} height={169} />
          : <span className="episode-sans-image" aria-hidden="true" />}
        <span className="episode-numero" aria-hidden="true">{deuxChiffres(episode.episode)}</span>
        {episode.duree ? <span className="episode-duree">{dureeCourte(episode.duree)}</span> : null}
        <span className="episode-vu" aria-hidden="true"><Check size={16} focusable="false" /></span>
        <span className="barre" aria-hidden="true" hidden={progression == null}><i style={{ width: `${progression ?? 0}%` }} /></span>
      </span>
      <span className="episode-nom"><span className="sr-only">{`Épisode ${episode.episode} : `}</span>{episode.titre}</span>
      <span className="episode-etat" data-episode-etat="">{actif ? enCours?.reste : ""}</span>
    </a>
  )
}

function Episodes({ donnees }: { donnees: DonneesFiche }) {
  const { media, saison, saisons, episodes, enCours, demandeSaison } = donnees
  const serie = Number(media.id)
  return (
    <section className="fiche-section" id="episodes" aria-labelledby="titre-episodes">
      <div className="fiche-section-tete">
        <h2 id="titre-episodes">{`Saison ${saison ?? 1}`}</h2>
        {saisons.length > 1
          ? (
            <nav className="saisons-choix" aria-label="Choisir la saison">
              {saisons.map((n) => (
                <a key={n} className={`onglet${n === saison ? " on" : ""}`} href={`/serie/${serie}?saison=${n}#episodes`}
                  aria-current={n === saison ? "page" : undefined}>{`Saison ${n}`}</a>
              ))}
            </nav>
          )
          : null}
      </div>
      {episodes.length
        ? (
          <ol className="episodes-grille" data-serie={serie}>
            {episodes.map((episode) => (
              <li key={episode.episode}><CarteEpisode serie={serie} episode={episode} enCours={enCours} /></li>
            ))}
          </ol>
        )
        : (
          <div className="episodes-vide">
            <p className="vide">Aucun épisode de cette saison n'est disponible pour le moment.</p>
            {demandeSaison ? <FormDemande demande={demandeSaison} /> : null}
          </div>
        )}
    </section>
  )
}

function Infos({ donnees }: { donnees: DonneesFiche }) {
  const { media, langues } = donnees
  const estSerie = donnees.type === "tv"
  const note = Number(media.note)
  const titreOriginal = media.titreOriginal && media.titreOriginal !== media.titre ? media.titreOriginal : ""
  const faits = ([
    [estSerie ? "Première diffusion" : "Sortie", dateLisible(media.date)],
    estSerie
      ? ["Saisons", [saisonsLisibles(media), media.episodesTotal ? `${media.episodesTotal} épisodes` : ""].filter(Boolean).join(" · ")]
      : ["Durée", duree(media.runtime)],
    ["Genres", (media.genres ?? []).join(", ")],
    [estSerie ? "Création" : "Réalisation", ((estSerie ? media.createurs : media.realisateurs) ?? []).join(", ")],
    ["Scénario", (media.scenaristes ?? []).join(", ")],
    ["Public", classification(media.classification)?.texte ?? ""],
    ["Langues disponibles", langues.map((langue) => langue.libelle).join(", ")],
    ["Langue d'origine", nomLangue(media.langue)],
    ["Titre original", titreOriginal],
    ["Note TMDB", Number.isFinite(note) && note > 0 ? `${note.toFixed(1).replace(".", ",")} / 10` : ""],
  ] as [string, string][]).filter(([, valeur]) => valeur)
  const casting = media.casting ?? []

  return (
    <section className="fiche-section" id="infos" aria-labelledby="titre-infos">
      <div className="fiche-section-tete"><h2 id="titre-infos">Infos</h2></div>
      <div className={`infos-grille${casting.length ? "" : " sans-casting"}`}>
        {casting.length
          ? (
            <ul className="casting-grille" aria-label="Casting">
              {casting.map((personne, index) => {
                const photo = image(personne.photo, "w185")
                return (
                  <li key={`${personne.nom}-${index}`} className="personne">
                    <span className="personne-photo">
                      {photo
                        ? <img src={photo} alt="" loading="lazy" width={96} height={96} />
                        : <span className="personne-sans-photo" aria-hidden="true">{initiales(personne.nom)}</span>}
                    </span>
                    <span className="personne-nom">{personne.nom}</span>
                    {personne.personnage ? <span className="personne-role">{personne.personnage}</span> : null}
                  </li>
                )
              })}
            </ul>
          )
          : null}
        <div className="infos-texte">
          {media.slogan ? <p className="slogan">« {media.slogan} »</p> : null}
          <p className="resume">{media.overview || "Synopsis indisponible."}</p>
          <dl className="faits">
            {faits.map(([terme, valeur]) => <div key={terme}><dt>{terme}</dt><dd>{valeur}</dd></div>)}
          </dl>
        </div>
      </div>
    </section>
  )
}

function ModaleBandeAnnonce() {
  return (
    <div className="modale" data-modale="" hidden>
      <div className="modale-fond" data-fermer="" />
      <div className="modale-boite" role="dialog" aria-modal="true" aria-labelledby="titre-bande-annonce">
        <button type="button" className="modale-fermer" data-fermer="" aria-label="Fermer la bande-annonce">×</button>
        <h2 className="sr-only" id="titre-bande-annonce">Bande-annonce</h2>
        <div className="modale-video">
          <iframe data-video-bande-annonce="" title="Bande-annonce" allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen />
        </div>
      </div>
    </div>
  )
}

export function Fiche(donnees: DonneesFiche) {
  const { media, type, similaires, etats, avis } = donnees
  const affiche = image(media.poster_path, "w342") ?? ""
  const moyenne = avis?.average == null || !Number.isFinite(Number(avis.average)) ? null : Number(avis.average)

  return (
    <main className="fiche-page" data-vue-type={type} data-vue-id={media.id} data-vue-titre={media.titre}
      data-vue-affiche={affiche} data-vue-kind={media.kind ?? (type === "tv" ? "series" : "movie")}>
      <HerosFiche donnees={donnees} />
      <div className="fiche-corps">
        <nav className="fiche-sections" aria-label="Sur cette page">
          {type === "tv" ? <a href="#episodes">Épisodes</a> : null}
          <a href="#avis">Avis{moyenne == null ? null : <span className="fiche-sections-note">{` ★ ${moyenne.toFixed(1).replace(".", ",")}`}</span>}</a>
          {similaires.length ? <a href="#similaires">Similaires</a> : null}
          <a href="#infos">Infos</a>
        </nav>

        {type === "tv" ? <Episodes donnees={donnees} /> : null}

        <SectionAvis type={type} id={Number(media.id)} avis={avis} user={donnees.user} chemin={donnees.chemin} />

        {similaires.length
          ? (
            <section className="fiche-section" id="similaires" aria-labelledby="titre-similaires">
              <div className="fiche-section-tete"><h2 id="titre-similaires">Dans le même esprit</h2></div>
              <div className="grille grille-similaires">
                {similaires.map((titre) => <CarteAffiche key={`${titre.type}:${titre.id}`} media={titre} {...etatsDe(etats, titre)} />)}
              </div>
            </section>
          )
          : null}

        <Infos donnees={donnees} />
      </div>
      {media.bandeAnnonce ? <ModaleBandeAnnonce /> : null}
    </main>
  )
}
