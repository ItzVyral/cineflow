// Pages Recherche et Catalogue, inspirées de HeiwaStream : grand titre, champ
// pilule avec les types dedans, filtres (genre, année, tri), grandes affiches
// avec la note en badge.
import { ChevronLeft, ChevronRight, Search, X } from "reicon-react"
import { EtatVide } from "./Accueil"
import { CarteAffiche } from "./Cartes"
import { etats as etatsDe } from "./outils"
import type { EtatsUtilisateur, Media } from "./types"

const TYPES_RECHERCHE: [string, string][] = [["tous", "Tout"], ["movie", "Films"], ["tv", "Séries"], ["anime", "Animés"]]
const TYPES_CATALOGUE: [string, string][] = [["movie", "Films"], ["tv", "Séries"], ["anime", "Animés"]]
export const TRIS: [string, string][] = [["pertinence", "Pertinence"], ["note", "Mieux notés"], ["recent", "Plus récents"], ["titre", "Titre (A → Z)"]]

function Grille({ medias, etats }: { medias: Media[], etats: EtatsUtilisateur }) {
  return (
    <div className="grille grille-grande">
      {medias.map((media) => <CarteAffiche key={`${media.type}:${media.id}`} media={media} note {...etatsDe(etats, media)} />)}
    </div>
  )
}

function Choix({ nom, libelle, valeur, options }: { nom: string, libelle: string, valeur: string, options: [string, string][] }) {
  return (
    <label className="filtre">
      <span className="sr-only">{libelle}</span>
      <select name={nom} defaultValue={valeur}>
        {options.map(([cle, texte]) => <option key={cle} value={cle}>{texte}</option>)}
      </select>
    </label>
  )
}

export interface DonneesRecherche {
  q: string
  filtre: string
  medias: Media[]
  message: string
  vide: string
  etats: EtatsUtilisateur
  genres: string[]
  annees: string[]
  genre: string
  annee: string
  tri: string
}

export function Recherche(d: DonneesRecherche) {
  const lien = (type: string) => `/recherche?${new URLSearchParams({ ...(d.q ? { q: d.q } : {}), type }).toString()}`
  return (
    <main className="page page-parcourir">
      <div className="parcourir-tete">
        <h1 className="parcourir-titre">Recherche</h1>
        {d.q && !d.message ? <span className="parcourir-compte">{`${d.medias.length} titre${d.medias.length > 1 ? "s" : ""}`}</span> : null}
      </div>

      <form className="barre-recherche" action="/recherche" method="get" role="search">
        <Search className="barre-loupe" size={20} aria-hidden="true" focusable="false" />
        <label className="sr-only" htmlFor="q-page">Rechercher un film, une série ou un animé</label>
        <input id="q-page" type="search" name="q" defaultValue={d.q} placeholder="Rechercher un film, une série, un animé…" autoComplete="off" />
        <input type="hidden" name="type" value={d.filtre} />
        {d.q
          ? <a className="barre-effacer" href={`/recherche?type=${d.filtre}`} aria-label="Effacer la recherche"><X size={18} aria-hidden="true" focusable="false" /></a>
          : null}
        <nav className="barre-types" aria-label="Type de titre">
          {TYPES_RECHERCHE.map(([cle, texte]) => (
            <a key={cle} className={`type-pilule${cle === d.filtre ? " on" : ""}`} href={lien(cle)}
              aria-current={cle === d.filtre ? "page" : undefined}>{texte}</a>
          ))}
        </nav>
      </form>

      {d.q && (d.medias.length || d.genre || d.annee)
        ? (
          <form className="filtres" action="/recherche" method="get" data-auto-filtre="">
            <input type="hidden" name="q" value={d.q} />
            <input type="hidden" name="type" value={d.filtre} />
            <Choix nom="genre" libelle="Genre" valeur={d.genre} options={[["", "Genre"], ...d.genres.map((g) => [g, g] as [string, string])]} />
            <Choix nom="annee" libelle="Année" valeur={d.annee} options={[["", "Année"], ...d.annees.map((a) => [a, a] as [string, string])]} />
            <span className="filtres-droite">
              <Choix nom="tri" libelle="Trier" valeur={d.tri} options={TRIS} />
              <button type="submit" className="btn-ligne filtres-ok">Filtrer</button>
            </span>
          </form>
        )
        : null}

      {d.message ? <p className="vide">{d.message}</p> : null}
      {d.medias.length
        ? <Grille medias={d.medias} etats={d.etats} />
        : d.vide ? <EtatVide titre="Aucun résultat disponible" texte={d.vide} lien="/catalogue" libelle="Parcourir le catalogue" /> : null}
    </main>
  )
}

export interface DonneesCatalogue {
  type: string
  texte: string
  medias: Media[]
  etats: EtatsUtilisateur
  numero: number
  pages: number
}

function Pagination({ numero, pages, type }: { numero: number, pages: number, type: string }) {
  if (pages <= 1) return null
  const lien = (n: number) => `/catalogue?type=${encodeURIComponent(type)}&page=${n}`
  return (
    <nav className="pagination" aria-label="Pagination du catalogue">
      {numero > 1 ? <a className="page-lien" href={lien(numero - 1)} rel="prev" aria-label="Page précédente"><ChevronLeft size={18} aria-hidden="true" focusable="false" /></a> : null}
      {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
        <a key={n} className={`page-lien${n === numero ? " on" : ""}`} href={lien(n)} aria-current={n === numero ? "page" : undefined}>{n}</a>
      ))}
      {numero < pages ? <a className="page-lien" href={lien(numero + 1)} rel="next" aria-label="Page suivante"><ChevronRight size={18} aria-hidden="true" focusable="false" /></a> : null}
    </nav>
  )
}

export function Catalogue(d: DonneesCatalogue) {
  return (
    <main className="page page-parcourir">
      <div className="parcourir-tete">
        <h1 className="parcourir-titre">Catalogue</h1>
        <span className="parcourir-compte">{d.texte}</span>
      </div>
      <nav className="barre-types barre-types-seule" aria-label="Type de catalogue">
        {TYPES_CATALOGUE.map(([cle, texte]) => (
          <a key={cle} className={`type-pilule${cle === d.type ? " on" : ""}`} href={`/catalogue?type=${cle}`}
            aria-current={cle === d.type ? "page" : undefined}>{texte}</a>
        ))}
      </nav>
      {d.medias.length
        ? <Grille medias={d.medias} etats={d.etats} />
        : <EtatVide titre="Catalogue vide" texte="Aucun titre sur cette page." lien="/" libelle="Retour à l'accueil" />}
      <Pagination numero={d.numero} pages={d.pages} type={d.type} />
    </main>
  )
}
