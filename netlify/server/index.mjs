// Point d'entrée Netlify Server : Netlify importe ce fichier et sert l'app Express.
// En local, `npm start` (server.js) reste la méthode normale.
import * as db from "../../src/db.js"
import { app } from "../../server.js"

// On attend les migrations au plus 5 s. Si la base ne répond pas, le site
// démarre quand même : les pages publiques restent accessibles, seules la
// connexion, les favoris et l'historique échouent tant qu'elle est absente.
// (Netlify abandonne une instance qui n'est pas prête dans les 10 s.)
const etat = await Promise.race([
  db.pret.then(() => "ok", (erreur) => erreur),
  new Promise((ok) => setTimeout(ok, 5_000, new Error("délai de 5 s dépassé"))),
])
if (etat !== "ok") {
  console.error("[CineFlow] Base de données indisponible au démarrage, le site démarre sans elle :", etat?.message ?? etat)
}

export default app

export const config = {
  // Fichiers lus au moment de l'exécution (non importés) : versions des assets
  // dans render.js et fichier de vérification HeiwaStream.
  // dist/ui.js : composants TSX compilés par `npm run build` (commande de build Netlify).
  // Chemins relatifs à la racine du dépôt (dossier de base Netlify), pas à ce fichier.
  includedFiles: ["public/**", "dist/**"],
}
