// Types partagés par les composants. Les données viennent des routes
// (src/routes/*.js), déjà normalisées par src/heiwa.js.

export type TypeMedia = "movie" | "tv"

/** Fiche normalisée d'un titre (voir normaliserTmdb dans src/heiwa.js). */
export interface Media {
  type: string
  id: number
  titre: string
  titreOriginal?: string
  overview?: string
  slogan?: string
  poster_path?: string | null
  backdrop_path?: string | null
  logo?: string | null
  date?: string
  note?: number
  runtime?: number | null
  saisons?: number
  genres?: string[]
  langue?: string | null
  kind?: string | null
}

export interface Personne {
  nom: string
  personnage?: string
  photo?: string | null
}

export interface SaisonTmdb {
  saison: number
  episodes?: number
  nom?: string
  date?: string
  poster_path?: string | null
}

/** Fiche complète (page d'un titre, lecteur). */
export interface MediaComplet extends Media {
  casting?: Personne[]
  realisateurs?: string[]
  scenaristes?: string[]
  createurs?: string[]
  bandeAnnonce?: string | null
  classification?: string
  episodesTotal?: number
  saisonListe?: SaisonTmdb[]
}

export interface Langue {
  code: string
  libelle: string
  description: string
}

/** Épisode disponible : liste HeiwaStream complétée par la saison TMDB. */
export interface Episode {
  saison: number
  episode: number
  titre: string
  image: string | null
  duree: number | null
  date: string
  resume?: string
  langues: Langue[]
}

export interface Avis {
  author?: string
  rating?: number
  comment?: string
  spoiler?: boolean
  date?: string
}

/** Réponse de GET /reviews/{type}/{id}. */
export interface DonneesAvis {
  average?: number | null
  count?: number
  results?: Avis[]
}

/** Demande d'un titre manquant (POST /api/demande, géré par public/app.js). */
export interface Demande {
  type: TypeMedia
  id: number
  saison?: number
  episode?: number
  libelle: string
}

/** Compte Discord connecté (table users). */
export interface Utilisateur {
  id: string
  username: string
  avatar?: string | null
  avatar_decoration?: string | null
  /** Modérateur du panneau admin (posé par server.js). */
  moderateur?: boolean
}

/** Favoris et liste du compte, en clés `type:id`. */
export interface EtatsUtilisateur {
  favoris: ReadonlySet<string>
  liste: ReadonlySet<string>
}

/** Options communes à toutes les cartes. */
export interface OptionsCarte {
  favori?: boolean
  liste?: boolean
  /** Pourcentage 0-100 déjà regardé. */
  progression?: number | null
  /** Remplace la ligne d'infos sous la carte (« S03E04 · il reste 25 min »). */
  sousTitre?: string
  /** Lien de la carte, sinon la page du titre. */
  lien?: string | null
}
