// Pied de page : carte à colonnes, mention TMDB (obligatoire), « Built by »
// et le grand mot CineFlow. Pendant les fêtes, la carte de vœux s'y ajoute.
import { Discord, Github } from "reicon-react"
import { CarteVoeux } from "./Noel"
import { LIEN_GITHUB, lienDiscord } from "./outils"

export function PiedDePage({ noel = false }: { noel?: boolean }) {
  const discord = lienDiscord()
  const colonnes: [string, [string, string, boolean?][]][] = [
    ["Regarder", [
      ["Accueil", "/"],
      ["Films", "/catalogue?type=movie"],
      ["Séries", "/catalogue?type=tv"],
      ["Animés", "/catalogue?type=anime"],
    ]],
    ["Mon espace", [
      ["Favoris", "/favoris"],
      ["Ma liste", "/liste"],
      ["Profil", "/profil"],
    ]],
    ["CineFlow", [
      ["Mentions légales", "/mentions-legales"],
      ...(discord ? [["Discord", discord, true] as [string, string, boolean]] : []),
      ["GitHub", LIEN_GITHUB, true],
    ]],
  ]

  return (
    <footer className="pied">
      <div className="pied-carte">
        <div className="pied-marque">
          <img src="/logo.svg" alt="CineFlow" height={28} />
          <p>Films, séries et animés en streaming, à partir du catalogue HeiwaStream.</p>
          <div className="pied-reseaux">
            {discord
              ? <a href={discord} target="_blank" rel="noopener noreferrer" aria-label="Serveur Discord de CineFlow"><Discord size={20} weight="Filled" aria-hidden="true" focusable="false" /></a>
              : null}
            <a href={LIEN_GITHUB} target="_blank" rel="noopener noreferrer" aria-label="Code source sur GitHub"><Github size={20} weight="Filled" aria-hidden="true" focusable="false" /></a>
          </div>
        </div>
        <nav className="pied-colonnes" aria-label="Liens du pied de page">
          {colonnes.map(([titre, liens]) => (
            <div key={titre} className="pied-colonne">
              <p className="pied-titre">{titre}</p>
              <ul>
                {liens.map(([libelle, href, externe]) => (
                  <li key={href}>
                    {externe
                      ? <a href={href} target="_blank" rel="noopener noreferrer">{libelle}</a>
                      : <a href={href}>{libelle}</a>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <p className="pied-tmdb">
          Données et images : TMDB. Ce site utilise l'API TMDB mais n'est ni approuvé ni certifié par TMDB.
          <br />
          Catalogue, lecteur et avis grâce à l'API{" "}
          <a href="https://heiwastream.fr" target="_blank" rel="noopener noreferrer">HeiwaStream</a>, qui a aussi inspiré le design du site
          {" "}(<a href="https://discord.gg/heiwastream" target="_blank" rel="noopener noreferrer">Discord HeiwaStream</a>).
        </p>
      </div>
      {noel ? <CarteVoeux /> : null}
      <div className="pied-bas">
        <span className="built" tabIndex={0}>Built by ItzVyral<span className="built-plus"><span><i>…and ✺ Claude too</i></span></span></span>
      </div>
      <div className="pied-geant" aria-hidden="true"><span>Cine</span><span>Flow</span></div>
    </footer>
  )
}
