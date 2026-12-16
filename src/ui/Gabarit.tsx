// Gabarit commun : document HTML, en-tête, contenu de la page, pied de page.
// Aucun script inline (CSP « script-src 'self' ») : tout le JS est dans public/.
import type { ReactNode } from "react"
import { Entete } from "./Entete"
import { themeNoelActif } from "./Noel"
import { PiedDePage } from "./PiedDePage"
import type { Utilisateur } from "./types"

export interface OptionsGabarit {
  titre: string
  actif?: string
  user?: Utilisateur | null
  recherche?: string
  chemin?: string
  nomPage?: string
  description?: string
  scripts?: string[]
  /** Ajoute la version (date du fichier) aux URL de public/ : voir asset() dans src/render.js. */
  asset?: (src: string) => string
  /** Page du lecteur : pas d'en-tête du site, la barre du lecteur le remplace. */
  immersif?: boolean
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
        <meta name="theme-color" content="#101012" />
        <title>{`${titre} · CineFlow`}</title>
        {description ? <meta name="description" content={description} /> : null}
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
        {immersif ? null : <Entete actif={actif} user={user} recherche={recherche} chemin={chemin} noel={noel} />}
        {children}
        <PiedDePage noel={noel} />
        {listeScripts.map((src) => <script key={src} src={asset(src)} defer />)}
      </body>
    </html>
  )
}
