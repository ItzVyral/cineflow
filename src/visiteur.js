// Nom et avatar d'un visiteur sans compte, déduits de son identifiant aléatoire
// (cookie cineflow_requester) : toujours le même prénom et le même avatar pour
// un même appareil, sans rien stocker de plus.
//
// Le prénom vient des 8 premiers caractères hexadécimaux du MD5 de l'identifiant ;
// la même formule existe en SQL (sqlIndexPrenom) pour la recherche dans /admin.
// L'avatar DiceBear reçoit un autre morceau du MD5, jamais l'identifiant lui-même.
import crypto from "node:crypto"

export const PRENOMS = [
  "Patrick", "Jean", "Paul", "Pierre", "Jacques", "Michel", "Philippe", "Alain", "Bernard", "André",
  "Louis", "Lucas", "Hugo", "Arthur", "Jules", "Léo", "Gabriel", "Raphaël", "Adam", "Nathan",
  "Thomas", "Nicolas", "Julien", "Maxime", "Antoine", "Alexandre", "Romain", "Clément", "Mathieu", "Vincent",
  "François", "Olivier", "Laurent", "Thierry", "Éric", "Christophe", "Sébastien", "Guillaume", "Benoît", "Damien",
  "Kevin", "Florian", "Quentin", "Théo", "Enzo", "Noah", "Tom", "Ethan", "Sacha", "Victor",
  "Marie", "Julie", "Sophie", "Camille", "Léa", "Manon", "Chloé", "Emma", "Inès", "Jade",
  "Louise", "Alice", "Lina", "Rose", "Anna", "Zoé", "Lola", "Sarah", "Clara", "Eva",
  "Nathalie", "Isabelle", "Sylvie", "Catherine", "Christine", "Valérie", "Sandrine", "Céline", "Aurélie", "Émilie",
  "Laura", "Pauline", "Marion", "Lucie", "Margaux", "Océane", "Mathilde", "Juliette", "Charlotte", "Agathe",
  "Hélène", "Claire", "Anne", "Monique", "Brigitte", "Françoise", "Martine", "Nicole", "Danielle", "Colette",
  "Marcel", "René", "Roger", "Gérard", "Henri", "Robert", "Georges", "Yves", "Denis", "Serge",
  "Gilles", "Patrice", "Pascal", "Didier", "Frédéric", "Stéphane", "Jérôme", "Cédric", "Fabien", "Yann",
]

const md5 = (texte) => crypto.createHash("md5").update(String(texte)).digest("hex")

const indexPrenom = (visiteur) => parseInt(md5(visiteur).slice(0, 8), 16) % PRENOMS.length

/** Prénom stable d'un visiteur sans compte. */
export const nomVisiteur = (visiteur) => PRENOMS[indexPrenom(visiteur)]

/** Avatar DiceBear « sprouts » stable d'un visiteur sans compte. */
export const avatarVisiteur = (visiteur) => `https://api.dicebear.com/10.x/sprouts/svg?seed=${md5(visiteur).slice(8, 24)}`

/**
 * Même index qu'indexPrenom, en SQL (PostgreSQL et PGlite), base 1 :
 * `(${sqlIndexPrenom("s.visitor")})` à utiliser avec le tableau PRENOMS en paramètre.
 */
export const sqlIndexPrenom = (colonne) =>
  `(('x' || lpad(substr(md5(${colonne}), 1, 8), 16, '0'))::bit(64)::bigint % ${PRENOMS.length}) + 1`
