// Gabarit commun : document HTML, en-tête, contenu de la page, pied de page.
// Aucun script inline (CSP « script-src 'self' ») : tout le JS est dans public/.
import type { ReactNode } from "react"
import { Entete } from "./Entete"
import { themeNoelActif } from "./Noel"
import { PiedDePage } from "./PiedDePage"
import type { Utilisateur } from "./types"

/** Aperçu du lien (Discord, réseaux sociaux) : balises Open Graph. */
export interface Apercu {
  titre?: string
  description?: string
  /** URL absolue d'une image (Discord n'affiche pas le SVG). */
  image?: string | null
  /** Grande image sous le texte (true) ou vignette à droite (false). */
  grandeImage?: boolean
  type?: string
  /** URL absolue de la page. */
  url?: string
  /** URL absolue du JSON « component embed » de Discord (container v2). */
  composant?: string
  /** Couleur de la barre de l'aperçu Discord (balise theme-color servie aux robots d'aperçu). */
  couleur?: string
}

/** Bandeau d'annonce réglé depuis /admin. */
export interface Annonce {
  texte: string
  lien?: string | null
  ton?: string
}

export interface OptionsGabarit {
  titre: string
  actif?: string
  user?: Utilisateur | null
  recherche?: string
  chemin?: string
  nomPage?: string
  description?: string
  scripts?: string[]
  /** Ajoute la version (empreinte du fichier) aux URL de public/ : voir asset() dans src/render.js. */
  asset?: (src: string) => string
  /** Page du lecteur : pas d'en-tête du site, la barre du lecteur le remplace. */
  immersif?: boolean
  apercu?: Apercu
  annonce?: Annonce | null
}

export function Gabarit({
  titre,
  actif = "",
  user = null,
  recherche = "",
  chemin = "/",
  nomPage = "",
  description = "",
  scripts = ["/app.js"],
  asset = (src) => src,
  immersif = false,
  apercu = {},
  annonce = null,
  children,
}: OptionsGabarit & { children?: ReactNode }) {
  // Thème de Noël : CSS et JS chargés seulement pendant la saison.
  const noel = themeNoelActif()
  const listeScripts = [...new Set([...scripts, "/motion.js", ...(noel ? ["/noel.js"] : [])])]

  return (
    <html lang="fr">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
        <meta name="theme-color" content={apercu.couleur ?? "#101012"} />
        <title>{`${titre} · CineFlow`}</title>
        {description ? <meta name="description" content={description} /> : null}
        <meta property="og:site_name" content="CineFlow" />
        <meta property="og:locale" content="fr_FR" />
        <meta property="og:type" content={apercu.type ?? "website"} />
        <meta property="og:title" content={apercu.titre ?? titre} />
        {apercu.description ?? description ? <meta property="og:description" content={apercu.description ?? description} /> : null}
        {apercu.url ? <meta property="og:url" content={apercu.url} /> : null}
        {apercu.image ? <meta property="og:image" content={apercu.image} /> : null}
        {apercu.image ? <meta property="og:image:alt" content={apercu.titre ?? titre} /> : null}
        {apercu.composant ? <link rel="discord:component-embed" type="application/json" href={apercu.composant} /> : null}
        <meta name="twitter:card" content={apercu.image && apercu.grandeImage !== false ? "summary_large_image" : "summary"} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
        <link rel="icon" type="image/svg+xml" href="/icone.svg" />
        <link rel="stylesheet" href={asset("/style.css")} />
        <link rel="stylesheet" href={asset("/pages.css")} />
        {noel ? <link rel="stylesheet" href={asset("/noel.css")} /> : null}
      </head>
      <body className={[noel ? "noel" : "", immersif ? "immersif" : ""].filter(Boolean).join(" ") || undefined}
        data-connecte={user ? 1 : 0} data-page={nomPage}>
        {annonce && !immersif
          ? (
            <div className={`annonce annonce-${annonce.ton ?? "info"}`} role="status">
              <span>{annonce.texte}</span>
              {annonce.lien ? <a href={annonce.lien}>En savoir plus</a> : null}
            </div>
          )
          : null}
        {immersif ? null : <Entete actif={actif} user={user} recherche={recherche} chemin={chemin} noel={noel} />}
        {children}
        <PiedDePage noel={noel} />
        {listeScripts.map((src) => <script key={src} src={asset(src)} defer />)}
      </body>
    </html>
  )
}
