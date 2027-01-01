// Redirection générale du site (REDIRECTION_ACTIVE et REDIRECTION_URL du .env).
// Activée, tous les visiteurs partent vers REDIRECTION_URL et CineFlow ne sert plus rien.

const ACTIF = new Set(["1", "true", "on", "oui"])

/** Adresse de redirection, `null` si l'option est coupée ou l'adresse inutilisable. */
export function lireRedirection(env = process.env) {
  if (!ACTIF.has(String(env.REDIRECTION_ACTIVE ?? "").trim().toLowerCase())) return null
  try {
    const url = new URL(String(env.REDIRECTION_URL ?? "").trim())
    if (url.protocol === "https:" || url.protocol === "http:") return url
  } catch {
    // Adresse absente ou invalide : signalée ci-dessous.
  }
  console.error("[CineFlow] REDIRECTION_ACTIVE est activé mais REDIRECTION_URL est vide ou invalide (adresse complète en https://…) : le site reste affiché.")
  return null
}

export function middlewareRedirection(cible = lireRedirection()) {
  return (req, res, next) => {
    // Adresse sur le domaine déjà visité : rediriger bouclerait sans fin.
    if (!cible || req.get("host")?.toLowerCase() === cible.host) return next()
    // 302 sans cache : les visiteurs retrouvent CineFlow dès que l'option est coupée.
    res.set("Cache-Control", "no-store").redirect(302, cible.href)
  }
}
