// En-tête : logo et liens texte à gauche, recherche et compte à droite.
// Sur mobile, la navigation devient une barre fixe en bas, avec icônes.
import type { ComponentType } from "react"
import { Bookmark, Category, Discord, Heart, Home, Logout, Search, Setting, User } from "reicon-react"
import type { IconProps } from "reicon-react"
import { BoutonNeige } from "./Noel"
import { avatarDecorationUrl, avatarUrl, estAdmin } from "./outils"
import type { Utilisateur } from "./types"

const LIENS: [string, string, string, ComponentType<IconProps>][] = [
  ["accueil", "/", "Accueil", Home],
  ["catalogue", "/catalogue", "Catalogue", Category],
  ["favoris", "/favoris", "Favoris", Heart],
  ["liste", "/liste", "Ma liste", Bookmark],
]

/** Avatar avec sa décoration Discord éventuelle (rendue à 120 %, comme dans Discord). */
export function Avatar({ user, taille = 34, cdn = 64, classe = "avatar", alt = "" }: {
  user: Utilisateur, taille?: number, cdn?: number, classe?: string, alt?: string
}) {
  const deco = avatarDecorationUrl(user)
  return (
    <span className="pp">
      <img className={classe} src={avatarUrl(user, cdn)} alt={alt} width={taille} height={taille} />
      {deco ? <img className="deco-avatar" src={deco} alt="" aria-hidden="true" /> : null}
    </span>
  )
}

function Compte({ user, chemin }: { user: Utilisateur | null, chemin: string }) {
  if (!user) {
    return (
      <a className="discord" href={`/auth/discord?retour=${encodeURIComponent(chemin)}`} aria-label="Se connecter avec Discord">
        <Discord size={19} weight="Filled" aria-hidden="true" focusable="false" />
        <span className="discord-texte">Se connecter</span>
      </a>
    )
  }
  return (
    <details className="compte">
      <summary aria-label={`Menu de ${user.username}`}>
        <Avatar user={user} />
        <span className="nom-compte">{user.username}</span>
      </summary>
      <div className="menu-compte">
        <p className="menu-nom">{user.username}</p>
        <a href="/profil" role="menuitem"><User size={18} aria-hidden="true" focusable="false" />Profil</a>
        {estAdmin(user)
          ? <a href="/admin" role="menuitem"><Setting size={18} aria-hidden="true" focusable="false" />Admin</a>
          : null}
        <form method="post" action="/auth/logout">
          <input type="hidden" name="retour" value={chemin} />
          <button type="submit" role="menuitem"><Logout size={18} aria-hidden="true" focusable="false" />Déconnexion</button>
        </form>
      </div>
    </details>
  )
}

export function Entete({ actif = "", user = null, recherche = "", chemin = "/", noel = false }: {
  actif?: string, user?: Utilisateur | null, recherche?: string, chemin?: string, noel?: boolean
}) {
  return (
    <header>
      <a className="logo" href="/" aria-label="CineFlow, accueil">
        <picture>
          <source media="(max-width:400px)" srcSet="/icone.svg" />
          <img src="/logo.svg" alt="CineFlow" />
        </picture>
      </a>
      {noel ? <BoutonNeige /> : null}
      <nav className="nav-principale" aria-label="Navigation principale">
        {LIENS.map(([cle, href, libelle, Icone]) => (
          <a key={cle} className={`lien-nav${actif === cle ? " on" : ""}`} href={href}
            aria-current={actif === cle ? "page" : undefined}>
            <Icone className="lien-nav-icone" size={23} weight={actif === cle ? "Filled" : "Outline"} aria-hidden="true" focusable="false" />
            <span>{libelle}</span>
          </a>
        ))}
      </nav>
      <div className="entete-droite">
        <form className="recherche" action="/recherche" method="get" role="search">
          <button type="submit" aria-label="Lancer la recherche">
            <Search size={18} aria-hidden="true" focusable="false" />
          </button>
          <label className="sr-only" htmlFor="recherche-q">Rechercher un film, une série ou un animé</label>
          <input id="recherche-q" type="search" name="q" defaultValue={recherche}
            placeholder="Rechercher un titre…" autoComplete="off" />
        </form>
        <Compte user={user} chemin={chemin} />
      </div>
    </header>
  )
}
