// Point d'entrée des composants React TSX, compilé par esbuild en dist/ui.js
// (npm run build). Les routes Express (JS) n'utilisent que ces fonctions, qui
// renvoient du HTML : il n'y a pas de React dans le navigateur.
//
// Règle : ce dossier n'importe que des modules sans état (media.js,
// nameplate.js…), jamais db.js ni heiwa.js, sinon esbuild en ferait une
// deuxième copie dans dist/ui.js.
import type { ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Accueil, type DonneesAccueil } from "./Accueil"
import { CarteAffiche } from "./Cartes"
import { Fiche, type DonneesFiche } from "./Fiche"
import { Gabarit, type OptionsGabarit } from "./Gabarit"
import { Lecture, Panneau, type DonneesLecture, type DonneesPanneau } from "./Lecture"
import { Catalogue, Recherche, type DonneesCatalogue, type DonneesRecherche } from "./Parcourir"
import type { Media, OptionsCarte } from "./types"

export { themeNoelActif } from "./Noel"
export { avatarDecorationUrl, avatarUrl, lienDiscord } from "./outils"

// Repère remplacé par le contenu des pages encore écrites en chaînes de caractères.
const MARQUEUR = "@@CINEFLOW_CORPS@@"

/**
 * Document complet (avec le doctype). `corps` est soit un élément React, soit
 * du HTML déjà échappé par e() (pages pas encore passées en TSX).
 */
export function rendreDocument({ corps, ...options }: OptionsGabarit & { corps: ReactNode | string }): string {
  if (typeof corps === "string") {
    const html = renderToStaticMarkup(<Gabarit {...options}>{MARQUEUR}</Gabarit>)
    return `<!doctype html>\n${html.replace(MARQUEUR, () => corps)}`
  }
  return `<!doctype html>\n${renderToStaticMarkup(<Gabarit {...options}>{corps}</Gabarit>)}`
}

export function rendreAccueil(donnees: DonneesAccueil): string {
  return renderToStaticMarkup(<Accueil {...donnees} />)
}

/** Fiche d'un titre (/film/:id, /serie/:id). */
export function rendreFiche(donnees: DonneesFiche): string {
  return renderToStaticMarkup(<Fiche {...donnees} />)
}

/** Page du lecteur (/film/:id/regarder, /serie/:id/:saison/:episode). */
export function rendreLecture(donnees: DonneesLecture): string {
  return renderToStaticMarkup(<Lecture {...donnees} />)
}

/** Contenu du panneau des épisodes, renvoyé en JSON quand on change de saison. */
export function panneauHtml(donnees: DonneesPanneau, titre: string): string {
  return renderToStaticMarkup(<Panneau donnees={donnees} titre={titre} />)
}

export const rendreRecherche = (d: DonneesRecherche): string => renderToStaticMarkup(<Recherche {...d} />)
export const rendreCatalogue = (d: DonneesCatalogue): string => renderToStaticMarkup(<Catalogue {...d} />)

/** Carte d'affiche en HTML, pour les pages encore en chaînes de caractères. */
export function carteHtml(media: Media, options: OptionsCarte = {}): string {
  return renderToStaticMarkup(<CarteAffiche media={media} {...options} />)
}
