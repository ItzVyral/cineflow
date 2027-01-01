// Redirection générale (REDIRECTION_ACTIVE / REDIRECTION_URL) : node test/redirection.mjs
import assert from "node:assert/strict"
import express from "express"
import { lireRedirection, middlewareRedirection } from "../src/redirection.js"

console.error = () => {}
const URL_CIBLE = "https://example.com/page?a=1"
const lire = (active, url = URL_CIBLE) => lireRedirection({ REDIRECTION_ACTIVE: active, REDIRECTION_URL: url })

for (const v of ["1", "true", " ON ", "oui"]) assert.equal(lire(v)?.href, URL_CIBLE)
for (const v of [undefined, "", "0", "false", "off"]) assert.equal(lire(v), null)
for (const u of ["", "example.com", "javascript:alert(1)"]) assert.equal(lire("1", u), null)

async function essai(cible, options) {
  const app = express()
  app.use(middlewareRedirection(cible))
  app.use((req, res) => res.send("site"))
  const serveur = await new Promise((ok) => { const s = app.listen(0, () => ok(s)) })
  const r = await fetch(`http://localhost:${serveur.address().port}/film/550`, { redirect: "manual", ...options })
  serveur.close()
  return r
}

for (const method of ["GET", "POST"]) {
  const r = await essai(new URL(URL_CIBLE), { method })
  assert.equal(r.status, 302)
  assert.equal(r.headers.get("location"), URL_CIBLE)
  assert.equal(r.headers.get("cache-control"), "no-store")
}
assert.equal((await essai(null)).status, 200)

// Cible sur le domaine visité : pas de boucle.
const memeHote = middlewareRedirection(new URL("https://cineflow.test/"))
let suivi = false
memeHote({ get: () => "cineflow.test" }, {}, () => { suivi = true })
assert.ok(suivi)

console.log("redirection : ok")
