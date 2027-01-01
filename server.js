import "dotenv/config"
import crypto from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"
import compression from "compression"
import express from "express"
import helmet from "helmet"
import { rateLimit } from "express-rate-limit"
import * as db from "./src/db.js"
import { authRouter } from "./src/auth.js"
import { lireCookie, middlewareSession } from "./src/session.js"
import { adminRouter, estAdmin, estModerateur } from "./src/routes/admin.js"
import { apiRouter } from "./src/routes/api.js"
import { embedRouter } from "./src/routes/embed.js"
import { pagesRouter } from "./src/routes/pages.js"
import { webhookRouter } from "./src/routes/webhook.js"
import { middlewareApercu, pageErreur, versionAsset } from "./src/render.js"
import { middlewareRedirection } from "./src/redirection.js"
import { banPour, empreinteIp, ipClient, maintenanceActive, rafraichir, reglage } from "./src/reglages.js"

const racine = path.dirname(fileURLToPath(import.meta.url))
const enProduction = process.env.NODE_ENV === "production"

const app = express()

app.disable("x-powered-by")
app.set("trust proxy", process.env.TRUST_PROXY === "1" ? 1 : false)

// Contrôle de santé de l'hébergeur, appelé toutes les quelques secondes : réponse
// minuscule, sans session, ni base, ni rendu de page.
app.get("/sante", (req, res) => {
  res.set("Cache-Control", "no-store").type("text/plain").send("ok")
})

// Redirection générale (REDIRECTION_ACTIVE) : avant tout le reste, seul /sante répond
// encore pour que l'hébergeur ne croie pas le site en panne.
app.use(middlewareRedirection())

// Pages, JSON, CSS et JS compressés (brotli ou gzip) : la bande passante sortante
// de l'hébergeur est limitée (5 Go par mois sur l'offre gratuite de Render).
app.use(compression())

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // Aucun script inline : tout le JS client est dans public/app.js et public/player.js.
      scriptSrc: ["'self'"],
      scriptSrcAttr: ["'none'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "https://image.tmdb.org", "https://cdn.discordapp.com", "https://api.dicebear.com"],
      frameSrc: [
        "https://heiwastream.fr",
        "https://www.youtube-nocookie.com",
        "https://www.youtube.com",
      ],
      connectSrc: ["'self'"],
      // cdn.discordapp.com : nameplate animée du profil (vidéo webm).
      mediaSrc: ["'self'", "https://heiwastream.fr", "https://cdn.discordapp.com"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
      baseUri: ["'self'"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: enProduction ? [] : null,
    },
  },
  // Le lecteur est une iframe externe : pas de COEP/COOP restrictif sur nos pages.
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: false,
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
}))

// Webhook HeiwaStream : avant les analyseurs de corps (il lui faut le corps brut
// pour la signature) et avant les cookies de session et de visiteur.
app.use(webhookRouter)

app.use(express.urlencoded({ extended: false, limit: "16kb" }))
app.use(express.json({ limit: "16kb" }))

// Fichier de vérification du domaine fourni par HeiwaStream (public/.well-known).
// Sur Netlify, le CDN le sert directement depuis public/ ; cette route sert en local et sur Render.
app.get("/.well-known/heiwastream.txt", (req, res, next) => {
  // `dotfiles` est nécessaire : send ignore par défaut les chemins contenant
  // un dossier commençant par un point.
  res.sendFile(path.join(racine, "public", ".well-known", "heiwastream.txt"), { dotfiles: "allow" }, (erreur) => {
    if (erreur && !res.headersSent) next()
  })
})

const dossierPublic = path.join(racine, "public")

app.use(express.static(dossierPublic, {
  maxAge: enProduction ? "1d" : 0,
  etag: true,
  // L'adresse contient l'empreinte du contenu (?v=…, voir asset() dans render.js) :
  // elle change avec le fichier, le navigateur peut donc le garder un an.
  setHeaders(res, fichier) {
    const version = res.req.query.v
    if (!enProduction || !version) return
    const src = `/${path.relative(dossierPublic, fichier).split(path.sep).join("/")}`
    if (version === versionAsset(src)) res.set("Cache-Control", "public, max-age=31536000, immutable")
  },
}))

app.use(middlewareApercu)
app.use(middlewareSession(db))

// Modérateurs : le menu du compte affiche le lien Admin (l'accès est revérifié sous /admin).
app.use(async (req, res, next) => {
  if (req.user && !estAdmin(req.user)) {
    req.user = { ...req.user, moderateur: await estModerateur(req.user).catch(() => false) }
  }
  next()
})

// Identifiant anonyme et stable du visiteur pour les demandes de titres.
// Cookie httpOnly : le navigateur ne peut pas le lire, et il ne contient
// aucune donnée personnelle.
const NOM_DEMANDEUR = "cineflow_requester"

// Durée glissante : le cookie est reposé à chaque page (400 jours, le maximum
// accepté par les navigateurs), il n'expire donc que sans visite pendant 400 jours.
// Il ne dépend pas de l'adresse IP : un VPN ne le change pas.
const DUREE_DEMANDEUR_MS = 400 * 24 * 60 * 60 * 1000

app.use((req, res, next) => {
  let demandeur = lireCookie(req, NOM_DEMANDEUR)
  if (!demandeur || !/^[a-f0-9]{32,64}$/.test(demandeur)) {
    demandeur = crypto.randomBytes(24).toString("hex")
  }
  res.cookie(NOM_DEMANDEUR, demandeur, {
    httpOnly: true,
    sameSite: "lax",
    secure: enProduction,
    maxAge: DUREE_DEMANDEUR_MS,
    path: "/",
  })
  req.requester = demandeur
  next()
})

// Bans et maintenance (réglés depuis /admin). L'équipe (admin, modérateurs) n'est
// jamais bloquée ; /auth reste ouvert pour pouvoir se connecter, /embed pour les
// aperçus Discord. L'IP ne sert qu'à calculer une empreinte comparée aux bans.
const dateBan = (valeur) => new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
}).format(new Date(valeur))

app.use(async (req, res, next) => {
  await rafraichir()
  req.ipHash = empreinteIp(ipClient(req))
  const equipe = req.user && (estAdmin(req.user) || req.user.moderateur)
  if (equipe || req.path.startsWith("/auth") || req.path.startsWith("/embed/")) return next()

  const ban = banPour({ userId: req.user?.id, visiteur: req.requester, ipHash: req.ipHash })
  if (ban) {
    const texte = `${ban.motif ? `Motif : ${ban.motif}. ` : ""}${ban.fin ? `Fin de la suspension : ${dateBan(ban.fin)}.` : "Cette suspension est définitive."}`
    if (req.path.startsWith("/api")) return res.status(403).json({ erreur: "Accès suspendu.", motif: ban.motif || null, fin: ban.fin || null })
    return res.status(403).send(pageErreur(403, "Accès suspendu", texte, { user: req.user, chemin: "/" }))
  }

  if (maintenanceActive() && !req.path.startsWith("/admin")) {
    res.set("Retry-After", "600")
    const message = reglage("maintenanceMessage") || "CineFlow est en maintenance. Reviens dans quelques minutes."
    if (req.path.startsWith("/api")) return res.status(503).json({ erreur: message })
    return res.status(503).send(pageErreur(503, "Maintenance en cours", message, { user: req.user, chemin: "/" }))
  }
  next()
})

// Les pages contiennent le pseudo et l'état de connexion : jamais de cache partagé.
app.use((req, res, next) => {
  res.set("Cache-Control", "private, no-cache")
  next()
})

// CSRF : le cookie est déjà SameSite=Lax. En plus, toute requête qui modifie des
// données et qui vient d'un autre site est refusée (l'absence d'Origin reste
// acceptée pour les clients non-navigateur).
app.use((req, res, next) => {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next()

  const origine = req.get("origin")
  if (!origine) return next()

  let hote = null
  try {
    hote = new URL(origine).host
  } catch {
    hote = null
  }

  if (hote === req.get("host")) return next()

  if (req.originalUrl?.startsWith("/api")) {
    return res.status(403).json({ erreur: "Origine refusée." })
  }
  return res.status(403).send(pageErreur(
    403,
    "Requête refusée",
    "Cette action doit être lancée depuis le site CineFlow.",
    { user: req.user, chemin: "/" },
  ))
})

const limiteurAuth = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).send(pageErreur(
      429,
      "Trop de tentatives",
      "Trop de demandes de connexion. Réessaie dans quelques minutes.",
      { user: req.user, chemin: "/" },
    ))
  },
})

const limiteurApi = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({ erreur: "Trop de requêtes. Réessaie dans un instant." })
  },
})

app.use("/auth", limiteurAuth, authRouter)
app.use("/api", limiteurApi, apiRouter)
app.use("/admin", adminRouter)
app.use(embedRouter)
app.use(pagesRouter)

app.use((req, res) => {
  res.status(404).send(pageErreur(
    404,
    "Page introuvable",
    "Cette adresse n'existe pas ou n'existe plus.",
    { user: req.user, chemin: "/" },
  ))
})

app.use((erreur, req, res, next) => {
  const statut = Number.isInteger(erreur?.status) && erreur.status >= 400 && erreur.status < 600
    ? erreur.status
    : 500

  // Les erreurs de parsing JSON ou de corps trop volumineux ne sont pas des bugs serveur.
  if (statut >= 500) console.error("[CineFlow] Erreur :", erreur)

  if (req.originalUrl?.startsWith("/api")) {
    const message = statut === 400
      ? "Requête invalide."
      : statut === 413
        ? "Requête trop volumineuse."
        : "Erreur interne."
    return res.status(statut).json({ erreur: message })
  }

  const titre = statut === 400 || statut === 413 ? "Requête invalide" : "Oups"
  const message = statut === 400 || statut === 413
    ? "La requête est invalide."
    : "Impossible de charger cette page. Réessaie dans un instant."

  res.status(statut).send(pageErreur(statut, titre, message, { user: req.user, chemin: "/" }))
})

function avertissements() {
  for (const [nom, valeur] of [
    ["HEIWA_CLE", process.env.HEIWA_CLE],
    ["HEIWA_SITE", process.env.HEIWA_SITE],
    ["TMDB_KEY", process.env.TMDB_KEY],
  ]) {
    if (!valeur) console.warn(`[CineFlow] ${nom} est absent du .env : certaines pages ne fonctionneront pas.`)
  }

  if (!process.env.HEIWA_WEBHOOK_SECRET && !process.env.HEIWA_WEBHOOK_MDP) {
    console.warn("[CineFlow] Webhook HeiwaStream non configuré (HEIWA_WEBHOOK_SECRET) : les nouveautés n'arrivent qu'avec l'export, toutes les 12 h.")
  }

  if (!process.env.DISCORD_CLIENT_ID || !process.env.DISCORD_CLIENT_SECRET) {
    console.warn("[CineFlow] DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET absents : la connexion Discord est désactivée.")
  }

  if (!enProduction) {
    console.warn("[CineFlow] Mode développement : cookies non « secure ». Utilise NODE_ENV=production derrière HTTPS.")
  }
}

const port = Number(process.env.PORT) || 3000
const fichierPrincipal = fileURLToPath(import.meta.url)

if (process.argv[1] && path.resolve(process.argv[1]) === fichierPrincipal) {
  avertissements()

  // PORT vide dans le .env : on prend le premier port libre à partir de 3000
  const portAuto = !String(process.env.PORT ?? "").trim()

  const demarrer = (p) => {
    // Express 5 appelle aussi ce callback en cas d'erreur : on l'ignore ici
    const serveur = app.listen(p, (erreur) => {
      if (erreur) return
      console.log(`[CineFlow] Ouvre http://localhost:${p}`)
      console.log(`[CineFlow] Base : ${db.descriptionBase}`)
    })

    serveur.on("error", (erreur) => {
      if (erreur?.code === "EADDRINUSE" && portAuto && p < 65535) {
        console.warn(`[CineFlow] Port ${p} occupé, essai du ${p + 1}…`)
        demarrer(p + 1)
        return
      }
      if (erreur?.code === "EADDRINUSE") {
        console.error(`[CineFlow] Le port ${p} est déjà utilisé. Change PORT dans le .env (ou laisse-le vide).`)
      } else {
        console.error("[CineFlow] Impossible de démarrer le serveur :", erreur)
      }
      process.exitCode = 1
    })
  }

  // La base est migrée avant d’accepter des requêtes. Si elle est injoignable,
  // le site démarre quand même : les pages publiques restent accessibles.
  db.pret.then(
    () => demarrer(port),
    (erreur) => {
      console.error("[CineFlow] Base de données inaccessible (DATABASE_URL ?), démarrage sans elle :", erreur?.message ?? erreur)
      demarrer(port)
    },
  )
}

export { app }
