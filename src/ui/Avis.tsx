// Avis d'un titre : moyenne, répartition des notes, « Ta note » et derniers
// avis. L'envoi passe par public/app.js (form[data-avis] → POST /api/avis).
import { Fragment } from "react"
import { ChevronDown, Discord, Star } from "reicon-react"
import { dateCourte } from "./outils"
import type { Avis, DonneesAvis, TypeMedia, Utilisateur } from "./types"

const noteSur5 = (valeur: unknown): number => Math.max(1, Math.min(5, Math.round(Number(valeur) || 0)))

/** Cinq étoiles, pleines jusqu'à la note (arrondie). */
export function Etoiles({ note, taille = 14 }: { note: number | null | undefined, taille?: number }) {
  const pleines = Math.round(Number(note) || 0)
  return (
    <span className="etoiles" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={taille} weight={n <= pleines ? "Filled" : "Outline"} className={n <= pleines ? "etoile-pleine" : "etoile-vide"} focusable="false" />
      ))}
    </span>
  )
}

function CarteAvis({ avis }: { avis: Avis }) {
  const auteur = avis.author || "Anonyme"
  const note = noteSur5(avis.rating)
  const commentaire = String(avis.comment ?? "").trim()
  return (
    <article className="avis">
      <div className="avis-tete">
        <span className="avis-pp" aria-hidden="true">{auteur[0]?.toUpperCase()}</span>
        <span className="avis-qui">
          <b>{auteur}</b>
          {avis.date ? <time dateTime={avis.date}>{dateCourte(avis.date)}</time> : null}
        </span>
        <span className="avis-note" role="img" aria-label={`${note} sur 5`}><Etoiles note={note} taille={13} /></span>
      </div>
      {commentaire
        ? avis.spoiler
          ? <details className="spoiler"><summary>Voir quand même (spoiler)</summary><p>{commentaire}</p></details>
          : <p>{commentaire}</p>
        : <p className="avis-sans-mot">A noté sans laisser de mot.</p>}
    </article>
  )
}

function FormulaireAvis({ type, id, user, chemin }: { type: TypeMedia, id: number, user: Utilisateur | null, chemin: string }) {
  if (!user) {
    return (
      <div className="avis-cta">
        <p className="avis-ta-note">Ta note</p>
        <p>Connecte-toi pour noter ce titre et laisser un commentaire.</p>
        <a className="discord" href={`/auth/discord?retour=${encodeURIComponent(chemin)}`}>
          <Discord size={18} weight="Filled" aria-hidden="true" focusable="false" />Se connecter avec Discord
        </a>
      </div>
    )
  }
  return (
    <form className="form-avis" data-avis={id} data-media={type}>
      <fieldset className="choix-note">
        <legend className="avis-ta-note">Ta note</legend>
        <p className="form-aide">Choisis une note, le commentaire est facultatif.</p>
        {/* Ordre inversé : le survol colore l'étoile et celles d'avant (CSS). */}
        <div className="etoiles-note">
          {[5, 4, 3, 2, 1].map((n) => (
            <Fragment key={n}>
              <input type="radio" id={`note-${type}-${id}-${n}`} name="note" value={n} required />
              <label htmlFor={`note-${type}-${id}-${n}`} title={`${n} étoile${n > 1 ? "s" : ""}`}>
                <span className="sr-only">{`${n} sur 5`}</span>
                <Star size={28} weight="Filled" aria-hidden="true" focusable="false" />
              </label>
            </Fragment>
          ))}
        </div>
      </fieldset>
      <label className="champ">
        <span>Commentaire <small>(facultatif, 2 caractères minimum)</small></span>
        <textarea name="comment" rows={2} maxLength={1000} placeholder="Ce que tu as pensé de ce titre…" />
      </label>
      <label className="case">
        <input type="checkbox" name="spoiler" />
        <span>Ce commentaire contient des spoilers</span>
      </label>
      <p className="form-aide">Les avis envoyés à HeiwaStream sont signés « Anonyme » : leur API ne transmet pas les pseudos Discord.</p>
      <p className="form-msg" role="status" aria-live="polite" />
      <button className="btn btn-principal" type="submit">Envoyer mon avis</button>
    </form>
  )
}

export function SectionAvis({ type, id, avis, user, chemin }: {
  type: TypeMedia, id: number, avis: DonneesAvis | null, user: Utilisateur | null, chemin: string
}) {
  const resultats = Array.isArray(avis?.results) ? avis.results : []
  const total = Number(avis?.count) || resultats.length
  const moyenne = avis?.average == null || !Number.isFinite(Number(avis.average)) ? null : Number(avis.average)
  const repartition = [5, 4, 3, 2, 1].map((n) => [n, resultats.filter((element) => noteSur5(element.rating) === n).length] as const)
  const plus = Math.max(1, ...repartition.map(([, nombre]) => nombre))

  return (
    <section className="fiche-section" id="avis" aria-labelledby="titre-avis">
      <div className="fiche-section-tete"><h2 id="titre-avis">Avis</h2></div>
      {avis === null
        ? <p className="vide">Les avis sont momentanément indisponibles.</p>
        : (
          <div className="avis-carte">
            <div className="avis-moyenne">
              <p className="note-moyenne">{moyenne == null ? "–" : moyenne.toFixed(1).replace(".", ",")}</p>
              <span role="img" aria-label={moyenne == null ? "Pas encore de note" : `Moyenne : ${moyenne.toFixed(1).replace(".", ",")} sur 5`}>
                <Etoiles note={moyenne} />
              </span>
              <p className="avis-total">{total ? `${total} avis` : "Pas encore d'avis"}</p>
            </div>
            <ul className="avis-barres" aria-label="Répartition des notes">
              {repartition.map(([n, nombre]) => (
                <li key={n}>
                  <span aria-hidden="true">{n}</span>
                  <span className="avis-barre" aria-hidden="true"><i style={{ width: `${(nombre / plus) * 100}%` }} /></span>
                  <span aria-hidden="true">{nombre}</span>
                  <span className="sr-only">{`${n} étoile${n > 1 ? "s" : ""} : ${nombre} avis`}</span>
                </li>
              ))}
            </ul>
            <FormulaireAvis type={type} id={id} user={user} chemin={chemin} />
          </div>
        )}
      {resultats.length
        ? <div className="avis-liste">{resultats.slice(0, 3).map((element, index) => <CarteAvis key={index} avis={element} />)}</div>
        : null}
      {resultats.length > 3
        ? (
          <details className="avis-plus">
            <summary>Voir les {resultats.length} avis<ChevronDown size={16} aria-hidden="true" focusable="false" /></summary>
            <div className="avis-liste">{resultats.slice(3).map((element, index) => <CarteAvis key={index} avis={element} />)}</div>
          </details>
        )
        : null}
    </section>
  )
}
