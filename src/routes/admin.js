import express from "express"
import * as db from "../db.js"
import { fiche } from "../heiwa.js"
import { avatarUrl, e, page } from "../render.js"

export const adminRouter = express.Router()

/** Identifiants Discord des administrateurs (ADMIN_DISCORD_IDS, séparés par des virgules). */
export function estAdmin(user) {
  if (!user?.id) return false
  const ids = String(process.env.ADMIN_DISCORD_IDS ?? "").split(",").map((id) => id.trim()).filter((id) => /^\d{5,32}$/.test(id))
  return ids.includes(String(user.id))
}

// Tout ce qui est sous /admin : 404 pour les autres (on ne révèle pas que la page existe).
adminRouter.use((req, res, next) => {
  if (!estAdmin(req.user)) {
    return res.status(404).send(page({
      titre: "Page introuvable",
      user: req.user,
      chemin: req.originalUrl,
      corps: `<main class="page page-etroite"><p class="code-erreur">404</p><h1>Page introuvable</h1></main>`,
    }))
  }
  res.set("Cache-Control", "no-store")
  next()
})

const fmtDuree = (secondes) => {
  const s = Math.max(0, Math.round(Number(secondes) || 0))
  if (s < 60) return `${s} s`
  const minutes = Math.floor(s / 60)
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`
}

const fmtDate = (valeur) => new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
}).format(new Date(valeur))

function ilYa(valeur) {
  const secondes = Math.max(0, (Date.now() - new Date(valeur).getTime()) / 1000)
  if (secondes < 90) return "à l'instant"
  if (secondes < 3600) return `il y a ${Math.round(secondes / 60)} min`
  if (secondes < 86400) return `il y a ${Math.round(secondes / 3600)} h`
  return `il y a ${Math.round(secondes / 86400)} j`
}

/** Identifiant court et lisible d'un visiteur anonyme. */
const anonyme = (visiteur) => `anon-${String(visiteur).slice(0, 8)}`

/** Titres TMDB des sessions (en cache via fiche(), une requête par titre distinct). */
async function titres(lignes) {
  const cles = [...new Set(lignes.map((l) => `${l.media_type}:${l.tmdb_id}`))]
  const resultats = await Promise.all(cles.map(async (cle) => {
    const [type, id] = cle.split(":")
    const media = await fiche(type, Number(id)).catch(() => null)
    return [cle, media?.titre ?? media?.title ?? media?.name ?? `#${id}`]
  }))
  return new Map(resultats)
}

adminRouter.get("/", async (req, res, next) => {
  try {
    const filtre = /^[a-f0-9]{32,64}$/.test(String(req.query.visiteur ?? "")) ? String(req.query.visiteur) : null
    const [resume, enCours, sessions, top] = await Promise.all([
      db.resumeActivite(),
      db.sessionsEnCours(),
      db.sessionsRecentes({ visiteur: filtre, limite: 150 }),
      db.titresPopulaires(7, 10),
    ])
    const noms = await titres([...enCours, ...sessions, ...top])

    const qui = (l) => {
      const lien = `/admin?visiteur=${encodeURIComponent(l.visitor)}`
      if (l.user_id) {
        return `<a class="ad-qui" href="${lien}"><img src="${e(avatarUrl({ id: l.user_id, avatar: l.avatar }, 32))}" alt="" width="24" height="24">
          <span>${e(l.username ?? "Compte supprimé")}</span><small>Discord</small></a>`
      }
      return `<a class="ad-qui" href="${lien}"><span class="ad-anon" aria-hidden="true">?</span><span>${anonyme(l.visitor)}</span><small>Sans compte</small></a>`
    }
    const quoi = (l) => {
      const nom = noms.get(`${l.media_type}:${l.tmdb_id}`) ?? `#${l.tmdb_id}`
      const href = l.media_type === "tv" ? `/serie/${l.tmdb_id}/${l.season}/${l.episode}` : `/film/${l.tmdb_id}`
      const code = l.media_type === "tv" ? ` <small>S${String(l.season).padStart(2, "0")}E${String(l.episode).padStart(2, "0")}</small>` : ""
      return `<a href="${href}">${e(nom)}</a>${code}`
    }
    const avancement = (l) => (l.duration > 0 ? `${Math.min(100, Math.round((l.position / l.duration) * 100))} %` : "—")

    const carte = (valeur, libelle) => `<div class="ad-carte"><b>${valeur}</b><span>${libelle}</span></div>`

    res.send(page({
      titre: "Admin",
      user: req.user,
      chemin: req.originalUrl,
      nomPage: "admin",
      corps: `<main class="page page-admin">
        <p class="pl-etiquette">( Admin )</p>
        <h1 class="pl-titre">Statistiques</h1>

        <div class="ad-cartes">
          ${carte(enCours.length, "en train de regarder")}
          ${carte(resume.visiteurs24, "visiteurs ayant lancé une lecture (24 h)")}
          ${carte(`${resume.comptes24} / ${resume.anonymes24}`, "connectés / sans compte (24 h)")}
          ${carte(fmtDuree(resume.secondes24), "regardées (24 h)")}
          ${carte(fmtDuree(resume.secondes7), "regardées (7 j)")}
          ${carte(resume.sessions7, "lectures (7 j)")}
        </div>

        <section class="ad-bloc">
          <h2>En ce moment</h2>
          ${enCours.length ? `<ul class="ad-direct">${enCours.map((l) => `<li><span class="ad-point" aria-hidden="true"></span>${qui(l)}<span class="ad-quoi">${quoi(l)}</span><span class="ad-doux">${avancement(l)} · ${ilYa(l.last_at)}</span></li>`).join("")}</ul>`
            : `<p class="ad-doux">Personne ne regarde quelque chose en ce moment.</p>`}
        </section>

        <section class="ad-bloc">
          <h2>${filtre ? `Lectures de ${sessions[0] ? (sessions[0].user_id ? e(sessions[0].username ?? "ce compte") : anonyme(filtre)) : anonyme(filtre)} <a class="ad-reset" href="/admin">Tout afficher</a>` : "Dernières lectures"}</h2>
          ${sessions.length ? `<div class="ad-table-zone"><table class="ad-table">
            <thead><tr><th scope="col">Qui</th><th scope="col">Quoi</th><th scope="col">Début</th><th scope="col">Dernière activité</th><th scope="col">Regardé</th><th scope="col">Avancement</th></tr></thead>
            <tbody>${sessions.map((l) => `<tr>
              <td>${qui(l)}</td><td>${quoi(l)}</td>
              <td>${fmtDate(l.started_at)}</td><td>${ilYa(l.last_at)}</td>
              <td>${fmtDuree(l.seconds)}</td><td>${avancement(l)}</td>
            </tr>`).join("")}</tbody>
          </table></div>` : `<p class="ad-doux">Aucune lecture enregistrée pour l'instant.</p>`}
        </section>

        <section class="ad-bloc">
          <h2>Titres les plus regardés (7 j)</h2>
          ${top.length ? `<ol class="ad-top">${top.map((l) => `<li><span class="ad-quoi">${quoi({ ...l, season: 1, episode: 1, media_type: l.media_type })}</span><span class="ad-doux">${fmtDuree(l.secondes)} · ${l.spectateurs} spectateur${l.spectateurs > 1 ? "s" : ""}</span></li>`).join("")}</ol>`
            : `<p class="ad-doux">Pas encore de données.</p>`}
        </section>
        <p class="ad-doux ad-note">Les lectures sont conservées 90 jours. Les visiteurs sans compte sont identifiés par un identifiant aléatoire (cookie), jamais par leur adresse IP.</p>
      </main>`,
    }))
  } catch (erreur) {
    next(erreur)
  }
})
