// Thème de Noël : saison, carte de vœux du pied de page et bouton de la neige.
// Le style est dans public/noel.css, l'animation dans public/noel.js.
import { Snowflake } from "reicon-react"

/** Date du jour à Paris : la saison suit l'heure française, pas celle du serveur (souvent en UTC). */
function dateParis(date = new Date()) {
  try {
    const parties = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Paris",
      year: "numeric",
      month: "numeric",
      day: "numeric",
    }).formatToParts(date).map(({ type, value }) => [type, Number(value)]))
    return { annee: parties.year, mois: parties.month, jour: parties.day }
  } catch {
    return { annee: date.getUTCFullYear(), mois: date.getUTCMonth() + 1, jour: date.getUTCDate() }
  }
}

/**
 * Thème de Noël : THEME_NOEL=on l'impose, off le coupe. Sinon (auto ou vide),
 * il est actif du 1er décembre au 6 janvier, heure de Paris.
 */
export function themeNoelActif(date = new Date()): boolean {
  const reglage = String(process.env.THEME_NOEL ?? "").trim().toLowerCase()
  if (["on", "1", "oui", "true"].includes(reglage)) return true
  if (["off", "0", "non", "false"].includes(reglage)) return false
  const { mois, jour } = dateParis(date)
  return mois === 12 || (mois === 1 && jour <= 6)
}

/** Minuit à Paris. Décembre et janvier sont toujours à l'heure d'hiver (UTC+1). */
const minuitParis = (annee: number, mois: number, jour: number) => Date.UTC(annee, mois - 1, jour) - 60 * 60 * 1000

const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? "s" : ""}`

/** Phrase pour les lecteurs d'écran : « Noël dans 8 jours et 14 heures » (même règle dans public/noel.js). */
function resteLisible(libelle: string, ms: number): string {
  const minutes = Math.floor(ms / 60000)
  const j = Math.floor(minutes / 1440)
  const h = Math.floor(minutes / 60) % 24
  const m = minutes % 60
  const morceaux = j > 0
    ? [pluriel(j, "jour"), h ? pluriel(h, "heure") : ""]
    : h > 0
      ? [pluriel(h, "heure"), m ? pluriel(m, "minute") : ""]
      : [m > 0 ? pluriel(m, "minute") : "moins d'une minute"]
  return `${libelle} ${morceaux.filter(Boolean).join(" et ")}`
}

interface Saison {
  titre: string
  phrase: string
  decompte: { libelle: string, cible: number, fin: string } | null
}

/** Message du pied de page et cible du compte à rebours, selon le moment de la saison. */
function saisonNoel(date = new Date()): Saison {
  const { annee, mois, jour } = dateParis(date)
  if (mois === 1 && jour <= 6) {
    return { titre: `Bonne année ${annee}`, phrase: "Que cette nouvelle année soit pleine de grands films.", decompte: null }
  }
  if (mois === 12 && jour >= 25) {
    return {
      titre: jour <= 26 ? "Joyeux Noël" : "Bonnes fêtes",
      phrase: jour <= 26
        ? "Bon film, et joyeux Noël de la part de CineFlow."
        : "Les derniers marathons de l'année, c'est maintenant.",
      decompte: { libelle: "Nouvel an dans", cible: minuitParis(annee + 1, 1, 1), fin: `Bonne année ${annee + 1} !` },
    }
  }
  return {
    titre: "Joyeuses fêtes",
    phrase: "Plaid, chocolat chaud et grands films : la saison des marathons est ouverte.",
    decompte: { libelle: "Noël dans", cible: minuitParis(annee, 12, 25), fin: "Joyeux Noël !" },
  }
}

const UNITES_DECOMPTE = [["j", "Jours"], ["h", "Heures"], ["m", "Minutes"], ["s", "Secondes"]] as const

/** Carte de vœux du pied de page. Les valeurs sont justes sans JS ; noel.js les fait défiler. */
export function CarteVoeux({ date = new Date() }: { date?: Date }) {
  const saison = saisonNoel(date)
  let decompte = null
  if (saison.decompte) {
    const { libelle, cible, fin } = saison.decompte
    const reste = Math.max(0, cible - date.getTime())
    const secondes = Math.floor(reste / 1000)
    const valeurs = {
      j: Math.floor(secondes / 86400),
      h: Math.floor(secondes / 3600) % 24,
      m: Math.floor(secondes / 60) % 60,
      s: secondes % 60,
    }
    decompte = (
      <div className="noel-decompte" data-noel-decompte="" data-cible={cible} data-libelle={libelle} data-fin={fin}>
        <p className="noel-decompte-libelle" data-noel-libelle="">{libelle}</p>
        <p className="noel-decompte-chiffres" aria-hidden="true">
          {UNITES_DECOMPTE.map(([u, nom]) => (
            <span key={u} className={`noel-unite-${u}`}>
              <b data-u={u}>{String(valeurs[u]).padStart(2, "0")}</b><small>{nom}</small>
            </span>
          ))}
        </p>
        <p className="sr-only" data-noel-lisible="">{resteLisible(libelle, reste)}</p>
      </div>
    )
  }
  return (
    <div className="noel-voeux">
      <span className="noel-boules" aria-hidden="true">
        <span className="noel-boule"><i /></span>
        <span className="noel-boule noel-boule-or"><i /></span>
        <span className="noel-boule noel-boule-argent"><i /></span>
      </span>
      <div className="noel-voeux-texte">
        <p className="noel-voeux-etiquette">( Saison des fêtes )</p>
        <p className="noel-voeux-titre">{saison.titre}</p>
        <p className="noel-voeux-phrase">{saison.phrase}</p>
      </div>
      {decompte}
    </div>
  )
}

/** Bouton de l'en-tête qui coupe ou relance la neige (géré par noel.js). */
export function BoutonNeige() {
  return (
    <button type="button" className="noel-bouton-neige" data-neige="" aria-pressed="true" aria-label="Neige" title="Couper la neige">
      <Snowflake size={18} aria-hidden="true" focusable="false" />
    </button>
  )
}
