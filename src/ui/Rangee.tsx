// Rangée horizontale : titre (barre rouge), lien « Tout voir », flèches de
// défilement (activées par public/motion.js) et piste de cartes.
import type { ReactNode } from "react"
import { ChevronLeft, ChevronRight } from "reicon-react"

export type VarianteRangee = "affiches" | "paysage" | "top10"

export function Rangee({ id, titre, lien, variante = "affiches", children, attributs }: {
  id: string
  titre: ReactNode
  lien?: string
  variante?: VarianteRangee
  children?: ReactNode
  /** Attributs data-* posés sur la section (ex. data-recents-locaux). */
  attributs?: Record<string, string | boolean>
}) {
  return (
    <section className={`rangee rangee-${variante}`} aria-labelledby={id} {...attributs}>
      <div className="rangee-tete">
        {/* Le span garde le titre en un seul bloc à côté de la barre rouge. */}
        <h2 id={id}><span>{titre}</span></h2>
        {lien
          ? <a className="rangee-lien" href={lien}>Tout voir<ChevronRight size={16} aria-hidden="true" focusable="false" /></a>
          : null}
      </div>
      <div className="rang-cadre">
        <button type="button" className="rang-fleche rang-fleche-gauche" aria-label="Défiler vers la gauche">
          <ChevronLeft size={22} aria-hidden="true" focusable="false" />
        </button>
        <div className={`rang rang-${variante}`}>{children}</div>
        <button type="button" className="rang-fleche rang-fleche-droite" aria-label="Défiler vers la droite">
          <ChevronRight size={22} aria-hidden="true" focusable="false" />
        </button>
      </div>
    </section>
  )
}
