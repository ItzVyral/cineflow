// Point d'entrée Netlify Server : Netlify importe ce fichier et sert l'app Express.
// En local, `npm start` (server.js) reste la méthode normale.
import * as db from "../../src/db.js"
import { app } from "../../server.js"

// Les migrations doivent être appliquées avant d'accepter des requêtes.
await db.pret

export default app

export const config = {
  // Fichiers lus au moment de l'exécution (non importés) : versions des assets
  // dans render.js et fichier de vérification HeiwaStream.
  // dist/ui.js : composants TSX compilés par `npm run build` (commande de build Netlify).
  // Chemins relatifs à la racine du dépôt (dossier de base Netlify), pas à ce fichier.
  includedFiles: ["public/**", "dist/**"],
}
