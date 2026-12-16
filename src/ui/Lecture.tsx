// Page du lecteur (/film/:id/regarder, /serie/:id/:saison/:episode) : barre
// fine (Retour, titre et épisode, Copier le lien), lecteur HeiwaStream dans un
// cadre arrondi sur fond flouté, panneau des épisodes à droite pour les séries.
// Tout le comportement est dans public/player.js (data-* et classes gardés).
import type { CSSProperties } from "react"
import { CheckCircle, ChevronLeft, ChevronRight, Link } from "reicon-react"
import { codeEpisode, dateCourte, dateLisible, deuxChiffres, duree, dureeCourte, image, annee } from "./outils"
import type { Demande, Episode, Langue, MediaComplet, TypeMedia } from "./types"

export interface DonneesPanneau {
  saisons: { saison: number }[]
  affichee: number
  liste: Episode[]
  langues: Langue[]
  langue: string
  sansPub: boolean
  suivant: { saison: number, episode: number } | null
  actifSaison: number
  actifEpisode: number
}

export interface DonneesLecture {
  media: MediaComplet
  type: TypeMedia
  saison: number | null
  episode: number | null
  lienFiche: string
  /** Lecteur disponible : URL de l'iframe (base sans `lang` ni `t`, et URL finale). */
  lecteur: { src: string, srcBase: string, langue: string, reprise: number } | null
  /** Pas de lecteur : titre non disponible (demande) ou disponibilité inconnue. */
  indisponible: { demande: Demande | null } | null
  panneau: DonneesPanneau | null
  saisonLocale: unknown
  repriseAuto: boolean
  repriseTexte: string
  /** Séries : l'épisode en lecture, pour les infos sous le lecteur. */
  episodeCourant: Episode | null
}

/** Contenu du panneau des épisodes (aussi renvoyé en JSON par /serie/:id/:saison/panneau). */
export function Panneau({ donnees, titre }: { donnees: DonneesPanneau, titre: string }) {
  const { saisons, affichee, liste, langues, langue, sansPub, suivant, actifSaison, actifEpisode } = donnees
  const libelleSuivant = suivant ? `Suivant · Saison ${suivant.saison} · E${deuxChiffres(suivant.episode)} ›` : "Dernier épisode"

  return (
    <>
      <div className="panneau-entete">
        <p className="panneau-sur-titre">En lecture</p>
        <p className="panneau-titre">{titre}</p>
        <p className="panneau-sous-titre">
          <span className="panneau-code" data-panneau-code="">{codeEpisode(actifSaison, actifEpisode)}</span>
          {sansPub ? <span className="badge-sans-pub"><CheckCircle size={13} weight="Filled" aria-hidden="true" focusable="false" />Sans publicité</span> : null}
        </p>
      </div>

      <div className="panneau-onglets" role="tablist" aria-label="Détails de la série">
        <button type="button" className="panneau-onglet" role="tab" id="onglet-langues"
          aria-controls="panneau-langues" aria-selected="false" tabIndex={-1}>{`Langues · ${langues.length}`}</button>
        <button type="button" className="panneau-onglet on" role="tab" id="onglet-episodes"
          aria-controls="panneau-episodes" aria-selected="true" tabIndex={0}>{`Épisodes · ${liste.length}`}</button>
      </div>

      <div className="panneau-onglet-contenu" id="panneau-episodes" role="tabpanel" aria-labelledby="onglet-episodes">
        {saisons.length > 1
          ? (
            <label className="panneau-saison">
              <span>Saison</span>
              <select data-saison-panneau="" aria-label="Choisir la saison affichée" defaultValue={String(affichee)}>
                {saisons.map((element) => <option key={element.saison} value={element.saison}>{`Saison ${element.saison}`}</option>)}
              </select>
            </label>
          )
          : null}
        <div className="episodes-liste">
          {liste.length
            ? liste.map((element) => {
              const actif = affichee === actifSaison && element.episode === actifEpisode
              const mini = image(element.image, "w300")
              const infos = [
                dureeCourte(element.duree),
                element.langues.map((langueEpisode) => langueEpisode.libelle).join(" · "),
                dateCourte(element.date),
              ].filter(Boolean).join(" · ")
              return (
                <button key={element.episode} type="button" className={`episode${actif ? " on" : ""}`}
                  data-saison={element.saison} data-episode={element.episode} aria-current={actif ? "true" : undefined}
                  aria-label={`Épisode ${element.episode}${element.titre ? ` : ${element.titre}` : ""}`}>
                  {mini
                    ? <img loading="lazy" src={mini} alt="" width={150} height={84} />
                    : <span className="episode-sans-image" aria-hidden="true">{`E${deuxChiffres(element.episode)}`}</span>}
                  <span className="episode-corps">
                    <span className="episode-titre">{`E${deuxChiffres(element.episode)} · ${element.titre}`}</span>
                    {infos ? <span className="episode-meta">{infos}</span> : null}
                  </span>
                  {actif ? <span className="episode-actif">En lecture</span> : null}
                </button>
              )
            })
            : <p className="vide panneau-vide">Aucun épisode disponible pour cette saison.</p>}
        </div>
      </div>

      <div className="panneau-onglet-contenu" id="panneau-langues" role="tabpanel" aria-labelledby="onglet-langues" hidden>
        <div className="langues-liste">
          {langues.length
            ? langues.map((element) => {
              const actif = element.code === langue
              return (
                <button key={element.code} type="button" className={`langue${actif ? " on" : ""}`} data-lang={element.code} aria-pressed={actif}>
                  <span className="langue-code">{element.libelle}</span>
                  {element.description ? <span className="langue-desc">{element.description}</span> : null}
                  <span className="langue-etat">{actif ? "En lecture" : "Choisir"}</span>
                </button>
              )
            })
            : <p className="vide panneau-vide">Aucune langue annoncée pour cet épisode.</p>}
        </div>
      </div>

      <div className="panneau-pied">
        <button type="button" className="suivant" data-suivant="" disabled={!suivant}
          data-saison={suivant?.saison} data-episode={suivant?.episode}>{libelleSuivant}</button>
      </div>
    </>
  )
}

function Indisponible({ demande }: { demande: Demande | null }) {
  if (!demande) {
    return (
      <div className="indisponible">
        <p className="indisponible-titre">Disponibilité inconnue</p>
        <p>Impossible de vérifier la disponibilité pour le moment. Recharge la page dans un instant.</p>
      </div>
    )
  }
  const estSerie = demande.type === "tv"
  return (
    <div className="indisponible">
      <p className="indisponible-titre">Pas encore disponible</p>
      <p>{estSerie ? "Cet épisode" : "Ce film"} n'est pas encore proposé par HeiwaStream. Tu peux envoyer une demande pour le voir arriver sur la plateforme.</p>
      <form className="demande" data-demande="" data-type={demande.type} data-id={demande.id}
        data-saison={demande.saison} data-episode={demande.episode}>
        <button className="btn btn-principal" type="submit">{demande.libelle}</button>
        <p className="form-msg" role="status" aria-live="polite" />
      </form>
      <p className="demande-note">Trois demandes par visiteur et par jour au maximum.</p>
    </div>
  )
}

export function Lecture(donnees: DonneesLecture) {
  const { media, type, saison, episode, lienFiche, lecteur, indisponible, panneau, episodeCourant } = donnees
  const estSerie = type === "tv"
  const titre = media.titre || "Sans titre"
  const code = estSerie && saison && episode ? codeEpisode(saison, episode) : ""
  const fond = image(media.backdrop_path ?? media.poster_path, "w1280")
  const style = fond ? ({ "--fond": `url("${fond}")` } as CSSProperties) : undefined
  const affiche = image(media.poster_path, "w342") ?? ""

  return (
    <main className="lecture" style={style} data-lecture="" data-type={type} data-id={media.id}
      data-saison={estSerie ? saison ?? undefined : undefined} data-episode={estSerie ? episode ?? undefined : undefined}
      data-titre={titre} data-reprise-auto={donnees.repriseAuto ? 1 : 0} data-fiche={lienFiche}
      data-vue-type={type} data-vue-id={media.id} data-vue-titre={titre} data-vue-affiche={affiche}
      data-vue-kind={media.kind ?? (estSerie ? "series" : "movie")}>
      <div className="barre-lecteur">
        <button type="button" className="barre-retour" data-retour="">
          <ChevronLeft size={18} aria-hidden="true" focusable="false" /><span>Retour</span>
        </button>
        <p className="barre-titre">
          <b data-titre-lecteur="">{titre}</b>
          {estSerie ? <span className="barre-code" data-code-episode="">{code}</span> : null}
        </p>
        <button type="button" className="barre-copier" data-copier="" aria-label="Copier le lien de cette page">
          <Link size={17} aria-hidden="true" focusable="false" /><span>Copier le lien</span>
        </button>
        <span className="sr-only" data-copie-msg="" role="status" aria-live="polite" />
      </div>

      <section className="lecteur-zone" aria-label="Lecteur vidéo">
        <div className="lecteur-cadre">
          <div className={`lecteur-corps${panneau ? " avec-panneau" : ""}`}>
            <div className="lecteur-video">
              {lecteur
                ? (
                  <iframe data-lecteur="" data-media={type} data-id={media.id}
                    data-season={estSerie ? saison ?? undefined : undefined} data-episode={estSerie ? episode ?? undefined : undefined}
                    data-lang={estSerie ? lecteur.langue : undefined} data-reprise={lecteur.reprise} data-src-base={lecteur.srcBase}
                    src={lecteur.src} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen
                    title={`Lecteur HeiwaStream pour ${estSerie ? `${titre} ${code}` : titre}`} />
                )
                : <Indisponible demande={indisponible?.demande ?? null} />}
            </div>
            {panneau
              ? (
                <aside className="panneau" aria-label="Épisodes et langues de la série">
                  <div className="panneau-contenu" data-panneau-contenu="" data-saison-locale={JSON.stringify(donnees.saisonLocale)}>
                    <Panneau donnees={panneau} titre={titre} />
                  </div>
                </aside>
              )
              : null}
          </div>
          <div className="suite-lecture" data-suite="" hidden role="status" aria-live="polite">
            <span data-suite-texte="">Épisode suivant dans 5 s…</span>
            <button type="button" className="btn-ligne" data-suite-maintenant="">Lire maintenant</button>
            <button type="button" className="btn-ligne" data-suite-annuler="">Annuler</button>
          </div>
        </div>
        {donnees.repriseTexte ? <p className="reprise-info">{donnees.repriseTexte}</p> : null}
      </section>

      <section className="sous-lecteur" aria-label="À propos de cette lecture">
        <div className="sous-lecteur-texte">
          {estSerie && episodeCourant
            ? (
              <>
                <p className="sous-lecteur-titre">{`${code} · ${episodeCourant.titre}`}</p>
                <p className="sous-lecteur-infos">{[dateLisible(episodeCourant.date), dureeCourte(episodeCourant.duree)].filter(Boolean).join(" · ")}</p>
                {episodeCourant.resume ? <p className="sous-lecteur-resume">{episodeCourant.resume}</p> : null}
              </>
            )
            : (
              <>
                <p className="sous-lecteur-titre">{titre}</p>
                <p className="sous-lecteur-infos">{[annee(media.date), duree(media.runtime)].filter(Boolean).join(" · ")}</p>
              </>
            )}
        </div>
        <a className="btn btn-verre" href={lienFiche}>
          {estSerie ? "Fiche de la série" : "Fiche du film"}<ChevronRight size={18} aria-hidden="true" focusable="false" />
        </a>
      </section>
    </main>
  )
}
