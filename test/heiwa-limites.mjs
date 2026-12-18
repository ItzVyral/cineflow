import test, { after } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const dossier = mkdtempSync(join(tmpdir(), "cineflow-test-"))
Object.assign(process.env, {
  DATABASE_URL: "", DATA_DIR: dossier, HEIWA_CLE: "test",
  HEIWA_WEBHOOK_SECRET: "", HEIWA_WEBHOOK_MDP: "",
})
const db = await import("../src/db.js")
after(async () => {
  await db.fermerBase()
  rmSync(dossier, { recursive: true, force: true })
})

async function simuler(t, message, secondes = 60) {
  const appels = []
  t.mock.method(globalThis, "fetch", async (url) => {
    appels.push(new URL(url).pathname.replace("/api/v1", ""))
    if (appels.length > 1) return Response.json({ results: [] })
    return Response.json({ error: "rate_limited", message }, {
      status: 429, headers: { "Retry-After": String(secondes) },
    })
  })
  const api = await import("../src/heiwa.js?" + encodeURIComponent(t.name))
  return { api, appels }
}

test("le plafond individuel ne bloque ni les autres visiteurs ni les lectures", async (t) => {
  const { api, appels } = await simuler(t, "Request limit: 3 per day for the same requester.", 3600)
  const demander = requester => api.demanderTitre({ type: "movie", tmdb: 42, requester })
  await assert.rejects(demander("alice"), { status: 429 })
  await assert.rejects(demander("alice"), { status: 429 })
  await demander("bob")
  await api.heiwa("/news")
  assert.deepEqual(appels, ["/requests", "/requests", "/news"])
})

test("le plafond des commentaires laisse passer les notes seules", async (t) => {
  const { api, appels } = await simuler(t, "Review limit: 100 reviews with a comment per day for your key. Ratings without a comment still work.")
  const avis = { type: "movie", tmdb: 42, reviewer: "alice", rating: 4 }
  await assert.rejects(api.publierAvis({ ...avis, comment: "Bien" }), { status: 429 })
  await assert.rejects(api.publierAvis({ ...avis, comment: "Super" }), { status: 429 })
  await api.publierAvis(avis)
  assert.equal(appels.length, 2)
})

test("les exports partagent leur limite et laissent les autres routes ouvertes", async (t) => {
  const { api, appels } = await simuler(t, "Export limit: 10 per hour, /export/titles and /export/episodes together.")
  await api.indexCatalogue()
  await api.episodes(42, 1)
  assert.deepEqual(appels, ["/export/titles", "/tv/42/1"])
})

test("un refus global suspend aussi les exports jusqu'à Retry-After", async (t) => {
  let maintenant = Date.now()
  t.mock.method(Date, "now", () => maintenant)
  const { api, appels } = await simuler(t, "Per-second limit reached. Retry in 2 s.", 2)
  await assert.rejects(api.heiwa("/news"), { status: 429 })
  maintenant += 1999
  await api.indexCatalogue()
  assert.deepEqual(appels, ["/news"])
  maintenant++
  await api.indexCatalogue()
  assert.deepEqual(appels, ["/news", "/export/titles"])
})

test("un refus global reçu sur un export suspend aussi les lectures", async (t) => {
  const { api, appels } = await simuler(t, "Daily limit reached. Retry in 60 s.")
  await api.indexCatalogue()
  await assert.rejects(api.heiwa("/news"), { status: 429 })
  assert.equal(appels.length, 1)
})

test("une limite à la minute indique le délai réel au navigateur", async (t) => {
  const { default: express } = await import("express")
  const { apiRouter } = await import("../src/routes/api.js")
  const app = express()
  app.use(express.json(), (req, res, next) => {
    req.requester = "alice"
    next()
  }, apiRouter)
  const serveur = app.listen(0, "127.0.0.1")
  t.after(() => serveur.close())
  await new Promise(resolve => serveur.once("listening", resolve))
  const local = globalThis.fetch
  const { appels } = await simuler(t, "Request limit: 10 per minute.", 25)
  for (let i = 0; i < 2; i++) {
    const reponse = await local(`http://127.0.0.1:${serveur.address().port}/demande`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "movie", id: 42 }),
    })
    assert.equal(reponse.status, 429)
    assert.equal(reponse.headers.get("Retry-After"), "25")
    assert.match((await reponse.json()).erreur, /dans 25 s/)
  }
  assert.deepEqual(appels, ["/requests"])
})
