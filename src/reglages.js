// Réglages du site modifiables depuis /admin (table reglages) et bans actifs,
// gardés en mémoire et relus toutes les 20 s : chaque instance (Netlify peut en
// lancer plusieurs) voit un changement en moins de 20 s, sans requête par page.
import crypto from "node:crypto"
import * as db from "./db.js"

const DUREE_CACHE_MS = 20_000

// Valeurs d'origine (variables d'environnement), restaurées quand un réglage revient à « auto ».
const ENV_ORIGINE = {
  THEME_NOEL: process.env.THEME_NOEL,
  DISCORD_SERVER_LINK: process.env.DISCORD_SERVER_LINK,
}

/** Réglages connus : clé → { défaut, validation }. Toute autre clé est refusée. */
export const REGLAGES = {
  discord: { defaut: "", valide: (v) => v === "" || /^https:\/\/(discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]{2,64}$/.test(v) },
  noel: { defaut: "auto", valide: (v) => ["auto", "on", "off"].includes(v) },
  annonce: { defaut: "", valide: (v) => v.length <= 280 },
  annonceLien: { defaut: "", valide: (v) => v === "" || /^(https:\/\/[^\s"<>]{1,300}|\/[^\s"<>]{0,300})$/.test(v) },
  annonceTon: { defaut: "info", valide: (v) => ["info", "alerte", "fete"].includes(v) },
  maintenance: { defaut: "off", valide: (v) => ["on", "off"].includes(v) },
  maintenanceMessage: { defaut: "", valide: (v) => v.length <= 280 },
}

let valeurs = Object.fromEntries(Object.entries(REGLAGES).map(([cle, r]) => [cle, r.defaut]))
let details = {}
let bans = []
let charge = 0
let enCours = null

function appliquerEnv() {
  // Thème de Noël et lien Discord sont lus par les composants via process.env.
  if (valeurs.noel === "auto") {
    if (ENV_ORIGINE.THEME_NOEL === undefined) delete process.env.THEME_NOEL
    else process.env.THEME_NOEL = ENV_ORIGINE.THEME_NOEL
  } else {
    process.env.THEME_NOEL = valeurs.noel
  }
  if (valeurs.discord) process.env.DISCORD_SERVER_LINK = valeurs.discord
  else if (ENV_ORIGINE.DISCORD_SERVER_LINK === undefined) delete process.env.DISCORD_SERVER_LINK
  else process.env.DISCORD_SERVER_LINK = ENV_ORIGINE.DISCORD_SERVER_LINK
}

async function recharger() {
  const [lignes, actifs] = await Promise.all([db.lireReglages(), db.bansActifs()])
  const suivant = Object.fromEntries(Object.entries(REGLAGES).map(([cle, r]) => [cle, r.defaut]))
  const suivantDetails = {}
  for (const ligne of lignes) {
    if (Object.hasOwn(REGLAGES, ligne.cle) && REGLAGES[ligne.cle].valide(ligne.valeur)) {
      suivant[ligne.cle] = ligne.valeur
      suivantDetails[ligne.cle] = { maj: ligne.maj, par: ligne.par }
    }
  }
  valeurs = suivant
  details = suivantDetails
  bans = actifs
  charge = Date.now()
  appliquerEnv()
}

/** Recharge si le cache a plus de 20 s (ou tout de suite avec forcer). Une base injoignable garde l'ancien état. */
export async function rafraichir({ forcer = false } = {}) {
  if (!forcer && Date.now() - charge < DUREE_CACHE_MS) return
  enCours ??= recharger().catch((erreur) => {
    charge = Date.now() - DUREE_CACHE_MS + 5_000 // nouvel essai dans 5 s
    console.warn(`[CineFlow] Réglages non relus : ${erreur instanceof Error ? erreur.message : String(erreur)}`)
  }).finally(() => { enCours = null })
  await enCours
}

export const reglage = (cle) => valeurs[cle]
export const tousLesReglages = () => ({ ...valeurs })
export const detailReglage = (cle) => details[cle] ?? null

/** Bandeau d'annonce à afficher sur toutes les pages, ou null. */
export function annonce() {
  if (!valeurs.annonce) return null
  return { texte: valeurs.annonce, lien: valeurs.annonceLien || null, ton: valeurs.annonceTon }
}

export const maintenanceActive = () => valeurs.maintenance === "on"

// --- IP -----------------------------------------------------------------------

// Clé de l'empreinte : SESSION_SECRET (obligatoire en production). L'IP n'est
// jamais stockée : seulement un HMAC, impossible à retourner sans le secret.
const CLE_IP = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex")

/**
 * IP du visiteur. Cloudflare (devant le site) donne CF-Connecting-IP, Netlify
 * x-nf-client-connection-ip ; sinon l'IP vue par Express.
 */
export function ipClient(req) {
  const brute = String(req.get("cf-connecting-ip") || req.get("x-nf-client-connection-ip") || req.ip || "").trim()
  return /^[0-9a-fA-F:.]{3,45}$/.test(brute) ? brute.toLowerCase() : ""
}

export function empreinteIp(ip) {
  if (!ip) return ""
  return crypto.createHmac("sha256", CLE_IP).update(`ip:${ip}`).digest("hex")
}

// --- Bans ---------------------------------------------------------------------

/** Ban actif qui touche cette requête (compte, appareil ou IP), ou null. */
export function banPour({ userId = null, visiteur = "", ipHash = "" }) {
  const maintenant = Date.now()
  return bans.find((b) => (!b.fin || new Date(b.fin).getTime() > maintenant) && (
    (b.kind === "compte" && userId && b.valeur === String(userId))
    || (b.kind === "appareil" && visiteur && b.valeur === visiteur)
    || (b.kind === "ip" && ipHash && b.valeur === ipHash)
  )) ?? null
}

export const listeBansEnCache = () => bans
