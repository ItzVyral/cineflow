import crypto from "node:crypto"
import express from "express"
import { recevoirWebhook, webhookConfigure } from "../heiwa.js"

/**
 * Webhook HeiwaStream (https://heiwastream.fr/docs/api-webhooks).
 * Adresse à déclarer dans le panel HeiwaStream > Webhooks :
 *   https://<ton-domaine>/heiwa/webhook
 * Vérification, au choix ou les deux :
 * - HEIWA_WEBHOOK_SECRET : secret `whsec_…`, en-tête X-Heiwa-Signature
 *   (`sha256=` + HMAC SHA-256 hexadécimal du corps brut) ;
 * - HEIWA_WEBHOOK_MDP : en-tête privé `Authorization: Bearer <mot de passe>`.
 */
export const webhookRouter = express.Router()

/** Comparaison en temps constant, même pour des longueurs différentes. */
function egaux(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest()
  const hb = crypto.createHash("sha256").update(String(b)).digest()
  return crypto.timingSafeEqual(ha, hb) && String(a).length === String(b).length
}

function authentique(req, corps) {
  const secret = process.env.HEIWA_WEBHOOK_SECRET
  const motDePasse = process.env.HEIWA_WEBHOOK_MDP

  if (secret) {
    // La clé du HMAC est le secret tel quel, `whsec_` compris.
    const attendu = `sha256=${crypto.createHmac("sha256", secret).update(corps).digest("hex")}`
    if (!egaux(req.get("X-Heiwa-Signature") ?? "", attendu)) return false
  }
  if (motDePasse && !egaux(req.get("Authorization") ?? "", `Bearer ${motDePasse}`)) return false
  return Boolean(secret || motDePasse)
}

// Corps brut : la signature se calcule sur les octets reçus, pas sur le JSON relu.
webhookRouter.post("/heiwa/webhook", express.raw({ type: () => true, limit: "1mb" }), async (req, res) => {
  if (!webhookConfigure()) return res.sendStatus(404)

  const corps = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
  if (!authentique(req, corps)) return res.sendStatus(401)

  let message
  try {
    message = JSON.parse(corps.toString("utf8"))
  } catch {
    return res.sendStatus(400)
  }

  // HeiwaStream compte l'envoi comme raté au-delà de 5 s. Le traitement (mémoire
  // et une écriture en base) est fait avant de répondre, pour qu'il ne soit pas
  // gelé par un hébergeur serverless, mais jamais plus de 3 s.
  const traitement = recevoirWebhook(message).catch((erreur) => {
    console.warn(`[CineFlow] Webhook HeiwaStream non traité : ${erreur?.message ?? erreur}`)
  })
  await Promise.race([traitement, new Promise((resoudre) => setTimeout(resoudre, 3000))])
  res.sendStatus(200)
})
