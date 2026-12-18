import "dotenv/config"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { cleMedia, estTypeMedia } from "./media.js"
import { PRENOMS, sqlIndexPrenom } from "./visiteur.js"

/**
 * Base PostgreSQL.
 * - En ligne : DATABASE_URL (Supabase, chaîne « Session pooler »), via `pg`.
 * - En local sans DATABASE_URL : PGlite, un Postgres embarqué stocké dans DATA_DIR.
 * Le SQL est le même dans les deux cas. Toutes les fonctions sont asynchrones.
 */

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const urlBase = String(process.env.DATABASE_URL ?? "").trim()

let moteur // { query(sql, params) -> { rows, rowCount }, transaction(fn), fermer() }
export let descriptionBase = ""

if (urlBase) {
  const { default: pg } = await import("pg")
  const locale = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(urlBase)
  const pool = new pg.Pool({
    connectionString: urlBase,
    // Supabase impose TLS ; son certificat n'est pas dans le magasin par défaut de Node.
    ssl: locale ? false : { rejectUnauthorized: false },
    max: Number(process.env.DATABASE_POOL_MAX) || 5,
    idleTimeoutMillis: 30_000,
    // Sans délai, une base injoignable bloque la connexion indéfiniment
    // (et le démarrage avec elle) : on abandonne au bout de 5 s.
    connectionTimeoutMillis: 5_000,
  })
  // Une connexion inactive coupée par le serveur ne doit pas faire tomber le processus.
  pool.on("error", (erreur) => console.warn("[CineFlow] Connexion Postgres perdue :", erreur.message))

  moteur = {
    query: (sql, params = []) => pool.query(sql, params),
    async transaction(fn) {
      const client = await pool.connect()
      try {
        await client.query("BEGIN")
        const resultat = await fn({ query: (sql, params = []) => client.query(sql, params) })
        await client.query("COMMIT")
        return resultat
      } catch (erreur) {
        await client.query("ROLLBACK").catch(() => {})
        throw erreur
      } finally {
        client.release()
      }
    },
    fermer: () => pool.end(),
  }
  descriptionBase = `PostgreSQL (${new URL(urlBase).hostname})`
} else {
  const { PGlite } = await import("@electric-sql/pglite")
  const dossier = path.resolve(racine, process.env.DATA_DIR ?? "data", "pglite")
  fs.mkdirSync(dossier, { recursive: true })
  const pg = new PGlite(dossier)
  const adapter = (cible) => async (sql, params = []) => {
    const r = await cible.query(sql, params)
    return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length }
  }
  moteur = {
    query: adapter(pg),
    transaction: (fn) => pg.transaction((tx) => fn({ query: adapter(tx) })),
    fermer: () => pg.close(),
  }
  descriptionBase = `PGlite local (${dossier})`
}

const query = (sql, params) => moteur.query(sql, params)
export const fermerBase = () => moteur.fermer()

/**
 * Migrations versionnées (table schema_version).
 * Ajouter une migration = pousser une chaîne SQL, jamais modifier les précédentes.
 */
const migrations = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    avatar TEXT,
    avatar_decoration TEXT,
    nameplate_asset TEXT,
    nameplate_palette TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  CREATE TABLE favorites (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    media_type TEXT NOT NULL DEFAULT 'movie' CHECK (media_type IN ('movie', 'tv')),
    tmdb_id INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (user_id, media_type, tmdb_id)
  );

  CREATE TABLE watchlist (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    media_type TEXT NOT NULL DEFAULT 'movie' CHECK (media_type IN ('movie', 'tv')),
    tmdb_id INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (user_id, media_type, tmdb_id)
  );

  CREATE TABLE history (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    media_type TEXT NOT NULL DEFAULT 'movie' CHECK (media_type IN ('movie', 'tv')),
    tmdb_id INTEGER NOT NULL,
    season INTEGER NOT NULL DEFAULT 0,
    episode INTEGER NOT NULL DEFAULT 0,
    progress DOUBLE PRECISION NOT NULL DEFAULT 0,
    duration DOUBLE PRECISION NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (user_id, media_type, tmdb_id)
  );

  CREATE TABLE recently_viewed (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    media_type TEXT NOT NULL DEFAULT 'movie' CHECK (media_type IN ('movie', 'tv')),
    tmdb_id INTEGER NOT NULL,
    viewed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (user_id, media_type, tmdb_id)
  );

  CREATE INDEX idx_favorites_user ON favorites(user_id, created_at DESC);
  CREATE INDEX idx_watchlist_user ON watchlist(user_id, created_at DESC);
  CREATE INDEX idx_history_user ON history(user_id, updated_at DESC);
  CREATE INDEX idx_recently_viewed_user ON recently_viewed(user_id, viewed_at DESC);
  `,
  // Migration 2 : bannière de profil Discord et couleur d'accent (scope `identify`).
  `
  ALTER TABLE users ADD COLUMN banner TEXT;
  ALTER TABLE users ADD COLUMN accent_color INTEGER
  `,
  // Migration 3 : identité Discord affichée sur le profil (pseudo, badges, Nitro, tag de serveur).
  `
  ALTER TABLE users ADD COLUMN handle TEXT;
  ALTER TABLE users ADD COLUMN public_flags INTEGER;
  ALTER TABLE users ADD COLUMN premium_type INTEGER;
  ALTER TABLE users ADD COLUMN guild_tag TEXT;
  ALTER TABLE users ADD COLUMN guild_id TEXT;
  ALTER TABLE users ADD COLUMN guild_badge TEXT
  `,
  // Migration 4 : temps de visionnage par jour (heure de Paris) et par type, pour les statistiques du profil.
  `
  CREATE TABLE watch_days (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
    seconds INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day, media_type)
  )
  `,
  // Sessions de lecture (connectés ou non) pour le panneau admin. visitor = cookie anonyme.
  `
  CREATE TABLE watch_sessions (
    id BIGSERIAL PRIMARY KEY,
    visitor TEXT NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
    tmdb_id INTEGER NOT NULL,
    season INTEGER NOT NULL DEFAULT 0,
    episode INTEGER NOT NULL DEFAULT 0,
    seconds INTEGER NOT NULL DEFAULT 0,
    position DOUBLE PRECISION NOT NULL DEFAULT 0,
    duration DOUBLE PRECISION NOT NULL DEFAULT 0,
    started_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    last_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
  );
  CREATE INDEX idx_watch_sessions_last ON watch_sessions(last_at DESC);
  CREATE INDEX idx_watch_sessions_visitor ON watch_sessions(visitor, last_at DESC)
  `,
  // Copie des réponses HeiwaStream (exports, nouveautés, catalogue) : une instance qui
  // redémarre (Netlify, Render en veille) la relit au lieu de rappeler l'API.
  `
  CREATE TABLE heiwa_cache (
    cle TEXT PRIMARY KEY,
    valeur TEXT NOT NULL,
    etag TEXT,
    maj TIMESTAMPTZ NOT NULL DEFAULT now()
  )
  `,
]

async function migrer() {
  await moteur.transaction(async (tx) => {
    // Verrou : deux instances qui démarrent en même temps ne migrent pas deux fois.
    await tx.query("SELECT pg_advisory_xact_lock(727274)")
    await tx.query("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)")
    const { rows } = await tx.query("SELECT version FROM schema_version LIMIT 1")
    let version = rows[0]?.version ?? 0
    if (!rows.length) await tx.query("INSERT INTO schema_version (version) VALUES (0)")

    for (; version < migrations.length; version += 1) {
      // Requêtes multiples sans paramètres : passées une par une (compatibilité pg/PGlite).
      for (const instruction of migrations[version].split(";").map((s) => s.trim()).filter(Boolean)) {
        await tx.query(instruction)
      }
      await tx.query("UPDATE schema_version SET version = $1", [version + 1])
    }

    // Tables idempotentes, hors numérotation : une base déjà migrée plus loin par une
    // autre version du code (schema_version > migrations.length) les reçoit quand même.
    // Modérateurs : mêmes droits que l'admin sur /admin, sauf gérer les modérateurs.
    // Pas de clé étrangère vers users : on peut nommer quelqu'un qui ne s'est jamais connecté.
    await tx.query(`
      CREATE TABLE IF NOT EXISTS moderators (
        user_id TEXT PRIMARY KEY,
        added_by TEXT NOT NULL,
        added_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `)
    // Tableau de bord admin (mêmes règles : idempotent, hors numérotation).
    for (const instruction of TABLES_ADMIN.split(";").map((s) => s.trim()).filter(Boolean)) {
      await tx.query(instruction)
    }
  })
}

// Bans (compte Discord, appareil = cookie visiteur, ou empreinte d'IP), réglages
// du site modifiables depuis /admin, journal des actions de l'équipe, commandes
// envoyées à un lecteur (pause, message), dernière empreinte d'IP de chaque
// visiteur (jamais l'IP en clair) et demandes de titres envoyées depuis le site.
const TABLES_ADMIN = `
  CREATE TABLE IF NOT EXISTS bans (
    id BIGSERIAL PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('compte', 'appareil', 'ip')),
    valeur TEXT NOT NULL,
    motif TEXT NOT NULL DEFAULT '',
    libelle TEXT NOT NULL DEFAULT '',
    fin TIMESTAMPTZ,
    par TEXT NOT NULL,
    cree TIMESTAMPTZ NOT NULL DEFAULT now(),
    leve TIMESTAMPTZ,
    leve_par TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_bans_actifs ON bans(kind, valeur) WHERE leve IS NULL;
  CREATE TABLE IF NOT EXISTS reglages (
    cle TEXT PRIMARY KEY,
    valeur TEXT NOT NULL,
    maj TIMESTAMPTZ NOT NULL DEFAULT now(),
    par TEXT
  );
  CREATE TABLE IF NOT EXISTS journal_admin (
    id BIGSERIAL PRIMARY KEY,
    par TEXT NOT NULL,
    action TEXT NOT NULL,
    cible TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    cree TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_journal_admin_cree ON journal_admin(cree DESC);
  CREATE TABLE IF NOT EXISTS commandes_lecteur (
    visitor TEXT PRIMARY KEY,
    commande TEXT NOT NULL CHECK (commande IN ('pause', 'message')),
    message TEXT NOT NULL DEFAULT '',
    par TEXT NOT NULL,
    cree TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS visiteurs_ip (
    visitor TEXT PRIMARY KEY,
    ip_hash TEXT NOT NULL,
    maj TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_visiteurs_ip_hash ON visiteurs_ip(ip_hash);
  CREATE TABLE IF NOT EXISTS demandes_envoyees (
    id BIGSERIAL PRIMARY KEY,
    visitor TEXT NOT NULL,
    user_id TEXT,
    media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
    tmdb_id INTEGER NOT NULL,
    season INTEGER,
    episode INTEGER,
    statut TEXT NOT NULL DEFAULT '',
    cree TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`

/** Promesse résolue quand la base est prête (à attendre avant d'écouter). */
export const pret = migrer()
export const versionSchema = migrations.length

// --- Utilisateurs -----------------------------------------------------------

export async function enregistrerUtilisateur({
  id,
  username,
  avatar,
  avatarDecoration = null,
  nameplateAsset = null,
  nameplatePalette = null,
  banner = null,
  accentColor = null,
  handle = null,
  publicFlags = null,
  premiumType = null,
  guildTag = null,
  guildId = null,
  guildBadge = null,
}) {
  await query(`
    INSERT INTO users (id, username, avatar, avatar_decoration, nameplate_asset, nameplate_palette, banner, accent_color,
      handle, public_flags, premium_type, guild_tag, guild_id, guild_badge)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
    ON CONFLICT (id) DO UPDATE SET
      username = excluded.username,
      avatar = excluded.avatar,
      avatar_decoration = excluded.avatar_decoration,
      nameplate_asset = excluded.nameplate_asset,
      nameplate_palette = excluded.nameplate_palette,
      banner = excluded.banner,
      accent_color = excluded.accent_color,
      handle = excluded.handle,
      public_flags = excluded.public_flags,
      premium_type = excluded.premium_type,
      guild_tag = excluded.guild_tag,
      guild_id = excluded.guild_id,
      guild_badge = excluded.guild_badge
  `, [id, username, avatar, avatarDecoration, nameplateAsset, nameplatePalette, banner, accentColor,
    handle, publicFlags, premiumType, guildTag, guildId, guildBadge])

  return utilisateur(id)
}

export async function utilisateur(id) {
  const { rows } = await query(`
    SELECT id, username, avatar, avatar_decoration, nameplate_asset, nameplate_palette, banner, accent_color,
      handle, public_flags, premium_type, guild_tag, guild_id, guild_badge, created_at
    FROM users WHERE id = $1
  `, [id])
  return rows[0] ?? null
}

export async function supprimerUtilisateur(id) {
  // Les clés étrangères ON DELETE CASCADE nettoient favoris, liste, historique et vues.
  const { rowCount } = await query("DELETE FROM users WHERE id = $1", [id])
  return rowCount > 0
}

// --- Favoris / liste de lecture --------------------------------------------

function verifierMedia(type, tmdbId) {
  if (!estTypeMedia(type)) throw new Error("Type de média invalide")
  const id = Number(tmdbId)
  if (!Number.isSafeInteger(id) || id <= 0 || id > 2_147_483_647) throw new Error("Identifiant de média invalide")
  return id
}

// Le nom de table vient de cette liste fermée, jamais d'une saisie : les valeurs passent en paramètres.
const TABLES = new Set(["favorites", "watchlist"])
const table = (nom) => {
  if (!TABLES.has(nom)) throw new Error("Table inconnue")
  return nom
}

const ajouter = (t, userId, type, tmdbId) => query(
  `INSERT INTO ${table(t)} (user_id, media_type, tmdb_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
  [userId, type, verifierMedia(type, tmdbId)],
)
const retirer = (t, userId, type, tmdbId) => query(
  `DELETE FROM ${table(t)} WHERE user_id = $1 AND media_type = $2 AND tmdb_id = $3`,
  [userId, type, verifierMedia(type, tmdbId)],
)
const present = async (t, userId, type, tmdbId) => (await query(
  `SELECT 1 FROM ${table(t)} WHERE user_id = $1 AND media_type = $2 AND tmdb_id = $3`,
  [userId, type, verifierMedia(type, tmdbId)],
)).rows.length > 0
const ids = async (t, userId) => new Set(
  (await query(`SELECT media_type, tmdb_id FROM ${table(t)} WHERE user_id = $1`, [userId]))
    .rows.map((ligne) => cleMedia(ligne.media_type, ligne.tmdb_id)),
)
const lister = async (t, userId) => (await query(`
  SELECT media_type, tmdb_id, created_at FROM ${table(t)}
  WHERE user_id = $1
  ORDER BY created_at DESC, tmdb_id DESC
`, [userId])).rows

export const ajouterFavori = (userId, type, tmdbId) => ajouter("favorites", userId, type, tmdbId)
export const retirerFavori = (userId, type, tmdbId) => retirer("favorites", userId, type, tmdbId)
export const estFavori = (userId, type, tmdbId) => present("favorites", userId, type, tmdbId)
export const idsFavoris = (userId) => ids("favorites", userId)
export const listerFavoris = (userId) => lister("favorites", userId)

export const ajouterListe = (userId, type, tmdbId) => ajouter("watchlist", userId, type, tmdbId)
export const retirerListe = (userId, type, tmdbId) => retirer("watchlist", userId, type, tmdbId)
export const estDansListe = (userId, type, tmdbId) => present("watchlist", userId, type, tmdbId)
export const idsListe = (userId) => ids("watchlist", userId)
export const listerListe = (userId) => lister("watchlist", userId)

// --- Historique -------------------------------------------------------------

/**
 * Enregistre la progression réelle du lecteur. Pour une série, `season` et
 * `episode` identifient l'épisode en cours : un seul enregistrement est gardé
 * par titre, avec le dernier épisode regardé.
 */
export async function enregistrerProgression(userId, type, tmdbId, { progress, duration, season = 0, episode = 0 }) {
  const id = verifierMedia(type, tmdbId)
  await moteur.transaction(async (tx) => {
    // Temps réellement regardé depuis la sauvegarde précédente du même épisode :
    // l'avancée de la position, plafonnée par le temps écoulé (un saut en avant ne compte pas).
    const { rows } = await tx.query(`
      SELECT season, episode, progress,
        EXTRACT(EPOCH FROM (clock_timestamp() - updated_at))::float8 AS ecoule
      FROM history WHERE user_id = $1 AND media_type = $2 AND tmdb_id = $3
      FOR UPDATE
    `, [userId, type, id])
    const avant = rows[0]
    let regarde = 0
    if (avant && Number(avant.season) === season && Number(avant.episode) === episode) {
      regarde = Math.min(Number(progress) - Number(avant.progress), Number(avant.ecoule) + 5)
    }

    await tx.query(`
      INSERT INTO history (user_id, media_type, tmdb_id, season, episode, progress, duration, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())
      ON CONFLICT (user_id, media_type, tmdb_id) DO UPDATE SET
        season = excluded.season,
        episode = excluded.episode,
        progress = excluded.progress,
        duration = excluded.duration,
        updated_at = clock_timestamp()
    `, [userId, type, id, season, episode, progress, duration])

    const secondes = Math.floor(regarde)
    if (secondes > 0) {
      await tx.query(`
        INSERT INTO watch_days (user_id, day, media_type, seconds)
        VALUES ($1, (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date, $2, $3)
        ON CONFLICT (user_id, day, media_type) DO UPDATE SET seconds = watch_days.seconds + excluded.seconds
      `, [userId, type, secondes])
    }
  })
}

/** Temps de visionnage par jour (`YYYY-MM-DD`, heure de Paris) et par type. */
export async function joursVisionnage(userId) {
  const { rows } = await query(`
    SELECT to_char(day, 'YYYY-MM-DD') AS jour, media_type, seconds FROM watch_days
    WHERE user_id = $1 ORDER BY day
  `, [userId])
  return rows.map((ligne) => ({ jour: ligne.jour, type: ligne.media_type, secondes: Number(ligne.seconds) || 0 }))
}

export async function progression(userId, type, tmdbId) {
  const { rows } = await query(`
    SELECT season, episode, progress, duration, updated_at FROM history
    WHERE user_id = $1 AND media_type = $2 AND tmdb_id = $3
  `, [userId, type, verifierMedia(type, tmdbId)])
  return rows[0] ?? null
}

/**
 * Les titres commencés mais pas terminés (moins de 95 %), du plus récent au plus ancien.
 * Un historique sans durée connue reste affiché : on ne peut pas calculer de pourcentage.
 */
export async function historiqueContinu(userId, limite = 12) {
  const { rows } = await query(`
    SELECT media_type, tmdb_id, season, episode, progress, duration, updated_at FROM history
    WHERE user_id = $1
      AND (duration <= 0 OR progress < duration * 0.95)
      AND progress > 0
    ORDER BY updated_at DESC
    LIMIT $2
  `, [userId, limite])
  return rows
}

// --- Titres récemment vus ---------------------------------------------------

const VUES_CONSERVEES = 30

/**
 * Enregistre la consultation d'un titre. La liste est dédupliquée par titre et
 * limitée aux 30 dernières entrées : le reste est supprimé à chaque ajout.
 */
export async function enregistrerVue(userId, type, tmdbId) {
  const id = verifierMedia(type, tmdbId)

  await moteur.transaction(async (tx) => {
    await tx.query(`
      INSERT INTO recently_viewed (user_id, media_type, tmdb_id, viewed_at)
      VALUES ($1, $2, $3, clock_timestamp())
      ON CONFLICT (user_id, media_type, tmdb_id) DO UPDATE SET viewed_at = clock_timestamp()
    `, [userId, type, id])

    await tx.query(`
      DELETE FROM recently_viewed
      WHERE user_id = $1
        AND (media_type, tmdb_id) NOT IN (
          SELECT media_type, tmdb_id FROM recently_viewed
          WHERE user_id = $1
          ORDER BY viewed_at DESC, tmdb_id DESC
          LIMIT $2
        )
    `, [userId, VUES_CONSERVEES])
  })
}

export async function listerVues(userId, limite = 12) {
  const nombre = Math.max(1, Math.min(VUES_CONSERVEES, Number(limite) || 12))
  const { rows } = await query(`
    SELECT media_type, tmdb_id, viewed_at FROM recently_viewed
    WHERE user_id = $1
    ORDER BY viewed_at DESC, tmdb_id DESC
    LIMIT $2
  `, [userId, nombre])
  return rows
}

export async function compteurs(userId) {
  const { rows } = await query(`
    SELECT
      (SELECT COUNT(*) FROM favorites WHERE user_id = $1)::int AS favoris,
      (SELECT COUNT(*) FROM watchlist WHERE user_id = $1)::int AS liste,
      -- Un titre est considéré vu à partir de 95 % de sa durée réelle.
      (SELECT COUNT(*) FROM history
        WHERE user_id = $1 AND duration > 0 AND progress >= duration * 0.95)::int AS vus
  `, [userId])
  return rows[0]
}

/** Requête brute pour les tests et la maintenance (toujours paramétrée). */
export const requeteBrute = query

// --- Cache HeiwaStream partagé entre instances ---------------------------------

/** Ligne { valeur, etag, maj } ou null. */
export async function lireCacheHeiwa(cle) {
  const { rows } = await query("SELECT valeur, etag, maj FROM heiwa_cache WHERE cle = $1", [cle])
  return rows[0] ?? null
}

export async function ecrireCacheHeiwa(cle, valeur, etag = null) {
  await query(
    `INSERT INTO heiwa_cache (cle, valeur, etag, maj) VALUES ($1, $2, $3, now())
     ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur, etag = EXCLUDED.etag, maj = now()`,
    [cle, valeur, etag],
  )
}

/** Rend une copie périmée : elle sera rechargée à la prochaine demande. */
export async function perimerCacheHeiwa(cle) {
  await query("UPDATE heiwa_cache SET maj = to_timestamp(0) WHERE cle = $1", [cle])
}

/** Réponse 304 : le contenu gardé reste valable, seule la date avance. */
export async function toucherCacheHeiwa(cle) {
  await query("UPDATE heiwa_cache SET maj = now() WHERE cle = $1", [cle])
}

// --- Sessions de lecture (panneau admin) ---------------------------------------

const CONSERVATION_JOURS = 90
let dernierNettoyage = 0

/**
 * Signal envoyé par le lecteur toutes les 15 s environ. Prolonge la session en
 * cours (même visiteur, même épisode, activité de moins de 10 min) ou en ouvre une.
 * Le temps ajouté est le temps écoulé depuis le signal précédent, plafonné à 30 s.
 */
export async function signalerActivite({ visiteur, userId = null, type, tmdbId, season = 0, episode = 0, position = 0, duration = 0 }) {
  const id = verifierMedia(type, tmdbId)
  if (!/^[a-f0-9]{32,64}$/.test(String(visiteur))) throw new Error("Visiteur invalide")
  await moteur.transaction(async (tx) => {
    const { rows } = await tx.query(`
      SELECT id FROM watch_sessions
      WHERE visitor = $1 AND media_type = $2 AND tmdb_id = $3 AND season = $4 AND episode = $5
        AND last_at > clock_timestamp() - interval '10 minutes'
      ORDER BY last_at DESC LIMIT 1
      FOR UPDATE
    `, [visiteur, type, id, season, episode])
    if (rows[0]) {
      await tx.query(`
        UPDATE watch_sessions SET
          seconds = seconds + LEAST(30, GREATEST(0, EXTRACT(EPOCH FROM (clock_timestamp() - last_at))))::int,
          position = $2, duration = GREATEST(duration, $3), last_at = clock_timestamp(),
          user_id = COALESCE($4, user_id)
        WHERE id = $1
      `, [rows[0].id, position, duration, userId])
    } else {
      await tx.query(`
        INSERT INTO watch_sessions (visitor, user_id, media_type, tmdb_id, season, episode, position, duration)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `, [visiteur, userId, type, id, season, episode, position, duration])
    }
  })

  // Ménage au plus une fois par heure : les sessions de plus de 90 jours sont supprimées.
  if (Date.now() - dernierNettoyage > 3_600_000) {
    dernierNettoyage = Date.now()
    await query(`DELETE FROM watch_sessions WHERE last_at < clock_timestamp() - make_interval(days => $1)`, [CONSERVATION_JOURS]).catch(() => {})
    await query(`DELETE FROM visiteurs_ip WHERE maj < now() - make_interval(days => $1)`, [CONSERVATION_JOURS]).catch(() => {})
    await query(`DELETE FROM demandes_envoyees WHERE cree < now() - make_interval(days => $1)`, [CONSERVATION_JOURS]).catch(() => {})
    await query(`DELETE FROM commandes_lecteur WHERE cree < now() - interval '1 hour'`).catch(() => {})
  }
}

const COLONNES_SESSION = `s.visitor, s.user_id, s.media_type, s.tmdb_id, s.season, s.episode, s.seconds,
  s.position, s.duration, s.started_at, s.last_at, u.username, u.avatar`

export async function resumeActivite() {
  const { rows } = await query(`
    SELECT
      (SELECT COUNT(DISTINCT visitor) FROM watch_sessions WHERE last_at > now() - interval '24 hours')::int AS visiteurs24,
      (SELECT COUNT(DISTINCT user_id) FROM watch_sessions WHERE user_id IS NOT NULL AND last_at > now() - interval '24 hours')::int AS comptes24,
      (SELECT COUNT(DISTINCT visitor) FROM watch_sessions WHERE user_id IS NULL AND last_at > now() - interval '24 hours'
        AND visitor NOT IN (SELECT visitor FROM watch_sessions WHERE user_id IS NOT NULL))::int AS anonymes24,
      (SELECT COALESCE(SUM(seconds), 0) FROM watch_sessions WHERE last_at > now() - interval '24 hours')::int AS secondes24,
      (SELECT COALESCE(SUM(seconds), 0) FROM watch_sessions WHERE last_at > now() - interval '7 days')::int AS secondes7,
      (SELECT COUNT(*) FROM watch_sessions WHERE last_at > now() - interval '7 days')::int AS sessions7
  `)
  return rows[0]
}

/** Lectures actives (signal reçu il y a moins de 90 s), une par visiteur. */
export async function sessionsEnCours() {
  const { rows } = await query(`
    SELECT DISTINCT ON (s.visitor) ${COLONNES_SESSION}
    FROM watch_sessions s LEFT JOIN users u ON u.id = s.user_id
    WHERE s.last_at > clock_timestamp() - interval '90 seconds'
    ORDER BY s.visitor, s.last_at DESC
  `)
  return rows
}

export async function sessionsRecentes({ visiteur = null, limite = 100 } = {}) {
  const { rows } = await query(`
    SELECT ${COLONNES_SESSION}
    FROM watch_sessions s LEFT JOIN users u ON u.id = s.user_id
    WHERE ($1::text IS NULL OR s.visitor = $1)
    ORDER BY s.last_at DESC
    LIMIT $2
  `, [visiteur, Math.max(1, Math.min(500, Number(limite) || 100))])
  return rows
}

/**
 * Lectures regroupées par visiteur pour le panneau admin, avec filtres et pagination.
 * - heures : période (24, 168, 720)
 * - qui : "comptes" | "anonymes" | null
 * - type : "movie" | "tv" | null
 * - nom : texte cherché dans le pseudo Discord ou le prénom d'un visiteur sans compte (src/visiteur.js)
 * - cles : titres trouvés par la recherche ("movie:123"), combinés en OU avec nom
 * - visiteur : un seul visiteur
 * Renvoie { total, visiteurs: [{ visitor, user_id, username, avatar, lectures, secondes, last_at, sessions: [...] }] }.
 */
export async function activiteParVisiteur({ heures = 168, qui = null, type = null, nom = null, cles = [], visiteur = null, page = 1, parPage = 50, parVisiteur = 25 } = {}) {
  const motif = nom ? `%${String(nom).replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null
  const params = [
    Math.max(1, Math.min(24 * 90, Number(heures) || 168)),
    qui === "comptes" || qui === "anonymes" ? qui : null,
    type === "movie" || type === "tv" ? type : null,
    motif,
    cles.join(","),
    visiteur,
    PRENOMS,
  ]
  const filtre = `
    FROM watch_sessions s LEFT JOIN users u ON u.id = s.user_id
    WHERE s.last_at > now() - make_interval(hours => $1)
      AND ($2::text IS NULL OR ($2::text = 'comptes') = (s.user_id IS NOT NULL))
      AND ($3::text IS NULL OR s.media_type = $3::text)
      AND ($6::text IS NULL OR s.visitor = $6::text)
      AND ($4::text IS NULL
        OR u.username ILIKE $4::text
        OR (s.user_id IS NULL AND ($7::text[])[${sqlIndexPrenom("s.visitor")}] ILIKE $4::text)
        OR (s.media_type || ':' || s.tmdb_id) = ANY(string_to_array($5::text, ',')))`

  const taille = Math.max(1, Math.min(100, Number(parPage) || 50))
  const decalage = (Math.max(1, Number(page) || 1) - 1) * taille
  const { rows: groupes } = await query(`
    SELECT g.*, u.username, u.avatar, COUNT(*) OVER()::int AS total
    FROM (
      SELECT s.visitor, MAX(s.user_id) AS user_id, COUNT(*)::int AS lectures,
        COALESCE(SUM(s.seconds), 0)::int AS secondes, MAX(s.last_at) AS last_at
      ${filtre}
      GROUP BY s.visitor
    ) g LEFT JOIN users u ON u.id = g.user_id
    ORDER BY g.last_at DESC
    LIMIT ${taille} OFFSET ${decalage}
  `, params)
  if (!groupes.length) {
    // Page au-delà de la dernière : on renvoie quand même le total pour la navigation.
    if (!decalage) return { total: 0, visiteurs: [] }
    const { rows } = await query(`SELECT COUNT(DISTINCT s.visitor)::int AS total ${filtre}`, params)
    return { total: rows[0]?.total ?? 0, visiteurs: [] }
  }

  // Les lectures des visiteurs de la page (les plus récentes d'abord, plafonnées par visiteur).
  const { rows: lectures } = await query(`
    SELECT * FROM (
      SELECT ${COLONNES_SESSION}, ROW_NUMBER() OVER (PARTITION BY s.visitor ORDER BY s.last_at DESC) AS rang
      ${filtre}
        AND s.visitor = ANY(string_to_array($8::text, ','))
    ) l WHERE l.rang <= ${Math.max(1, Math.min(100, Number(parVisiteur) || 25))}
    ORDER BY l.last_at DESC
  `, [...params, groupes.map((g) => g.visitor).join(",")])

  const parId = new Map(groupes.map((g) => [g.visitor, { ...g, sessions: [] }]))
  for (const l of lectures) parId.get(l.visitor)?.sessions.push(l)
  return { total: groupes[0].total, visiteurs: [...parId.values()] }
}

// --- Modérateurs ------------------------------------------------------------

const idDiscord = (id) => {
  const valeur = String(id ?? "").trim()
  if (!/^\d{5,32}$/.test(valeur)) throw new Error("Identifiant Discord invalide")
  return valeur
}

/** Modérateurs, avec pseudo et avatar s'ils se sont déjà connectés. */
export async function listerModerateurs() {
  const { rows } = await query(`
    SELECT m.user_id, m.added_by, m.added_at, u.username, u.avatar, a.username AS added_by_name
    FROM moderators m
    LEFT JOIN users u ON u.id = m.user_id
    LEFT JOIN users a ON a.id = m.added_by
    ORDER BY m.added_at
  `)
  return rows
}

export async function idsModerateurs() {
  const { rows } = await query("SELECT user_id FROM moderators")
  return rows.map((r) => r.user_id)
}

/** Renvoie false si la personne était déjà modératrice. */
export async function ajouterModerateur(id, par) {
  const { rowCount } = await query(
    "INSERT INTO moderators (user_id, added_by) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    [idDiscord(id), idDiscord(par)],
  )
  return rowCount > 0
}

export async function retirerModerateur(id) {
  const { rowCount } = await query("DELETE FROM moderators WHERE user_id = $1", [idDiscord(id)])
  return rowCount > 0
}

/** Titres (type + id) vus sur la période, pour retrouver un titre par son nom. */
export async function titresVus(heures = 168, limite = 300) {
  const { rows } = await query(`
    SELECT media_type, tmdb_id, MAX(last_at) AS last_at
    FROM watch_sessions
    WHERE last_at > now() - make_interval(hours => $1)
    GROUP BY media_type, tmdb_id
    ORDER BY last_at DESC
    LIMIT $2
  `, [Math.max(1, Math.min(24 * 90, Number(heures) || 168)), Math.max(1, Math.min(1000, Number(limite) || 300))])
  return rows
}

export async function titresPopulaires(jours = 7, limite = 10) {
  const { rows } = await query(`
    SELECT media_type, tmdb_id, SUM(seconds)::int AS secondes, COUNT(DISTINCT visitor)::int AS spectateurs
    FROM watch_sessions
    WHERE last_at > now() - make_interval(days => $1)
    GROUP BY media_type, tmdb_id
    ORDER BY secondes DESC
    LIMIT $2
  `, [jours, limite])
  return rows
}

// --- Tableau de bord admin ----------------------------------------------------

const VISITEUR = /^[a-f0-9]{32,64}$/
const EMPREINTE = /^[a-f0-9]{64}$/

/** Dernière empreinte d'IP connue d'un visiteur (HMAC, jamais l'IP en clair). */
export async function noterIpVisiteur(visiteur, ipHash) {
  if (!VISITEUR.test(String(visiteur)) || !EMPREINTE.test(String(ipHash))) return
  await query(`
    INSERT INTO visiteurs_ip (visitor, ip_hash) VALUES ($1, $2)
    ON CONFLICT (visitor) DO UPDATE SET ip_hash = EXCLUDED.ip_hash, maj = now()
  `, [visiteur, ipHash])
}

export async function ipVisiteur(visiteur) {
  if (!VISITEUR.test(String(visiteur))) return null
  const { rows } = await query("SELECT ip_hash FROM visiteurs_ip WHERE visitor = $1", [visiteur])
  return rows[0]?.ip_hash ?? null
}

/** Nombre d'appareils (visiteurs) vus derrière la même empreinte d'IP. */
export async function appareilsMemeIp(ipHash) {
  if (!EMPREINTE.test(String(ipHash))) return 0
  const { rows } = await query("SELECT COUNT(*)::int AS n FROM visiteurs_ip WHERE ip_hash = $1", [ipHash])
  return rows[0]?.n ?? 0
}

// Bans

const KINDS_BAN = new Set(["compte", "appareil", "ip"])

/** Bans actifs (non levés et non expirés). */
export async function bansActifs() {
  const { rows } = await query(`
    SELECT b.*, u.username AS par_nom
    FROM bans b LEFT JOIN users u ON u.id = b.par
    WHERE b.leve IS NULL AND (b.fin IS NULL OR b.fin > now())
    ORDER BY b.cree DESC
  `)
  return rows
}

export async function historiqueBans(limite = 50) {
  const { rows } = await query(`
    SELECT b.*, u.username AS par_nom, l.username AS leve_par_nom
    FROM bans b LEFT JOIN users u ON u.id = b.par LEFT JOIN users l ON l.id = b.leve_par
    WHERE b.leve IS NOT NULL OR (b.fin IS NOT NULL AND b.fin <= now())
    ORDER BY COALESCE(b.leve, b.fin) DESC
    LIMIT $1
  `, [Math.max(1, Math.min(200, Number(limite) || 50))])
  return rows
}

/** Ajoute un ban ; renvoie son id. `heures` null = définitif. */
export async function bannir({ kind, valeur, motif = "", libelle = "", heures = null, par }) {
  if (!KINDS_BAN.has(kind)) throw new Error("Type de ban invalide")
  const v = String(valeur ?? "")
  if (kind === "compte" && !/^\d{5,32}$/.test(v)) throw new Error("Compte invalide")
  if (kind === "appareil" && !VISITEUR.test(v)) throw new Error("Appareil invalide")
  if (kind === "ip" && !EMPREINTE.test(v)) throw new Error("IP invalide")
  const duree = heures == null ? null : Math.max(1, Math.min(24 * 3650, Number(heures) || 1))
  const { rows } = await query(`
    INSERT INTO bans (kind, valeur, motif, libelle, fin, par)
    VALUES ($1, $2, $3, $4, CASE WHEN $5::int IS NULL THEN NULL ELSE now() + make_interval(hours => $5::int) END, $6)
    RETURNING id
  `, [kind, v, String(motif).slice(0, 300), String(libelle).slice(0, 100), duree, idDiscord(par)])
  return rows[0].id
}

export async function leverBan(id, par) {
  const { rows } = await query(
    "UPDATE bans SET leve = now(), leve_par = $2 WHERE id = $1 AND leve IS NULL RETURNING kind, valeur, libelle",
    [Number(id) || 0, idDiscord(par)],
  )
  return rows[0] ?? null
}

// Réglages

export async function lireReglages() {
  const { rows } = await query("SELECT cle, valeur, maj, par FROM reglages")
  return rows
}

export async function ecrireReglage(cle, valeur, par) {
  await query(`
    INSERT INTO reglages (cle, valeur, par) VALUES ($1, $2, $3)
    ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur, maj = now(), par = EXCLUDED.par
  `, [String(cle).slice(0, 60), String(valeur).slice(0, 2000), idDiscord(par)])
}

// Journal

export async function journaliser(par, action, cible = "", details = "") {
  await query(
    "INSERT INTO journal_admin (par, action, cible, details) VALUES ($1, $2, $3, $4)",
    [idDiscord(par), String(action).slice(0, 60), String(cible).slice(0, 200), String(details).slice(0, 500)],
  )
}

export async function lireJournal({ limite = 50, page = 1 } = {}) {
  const taille = Math.max(1, Math.min(200, Number(limite) || 50))
  const decalage = (Math.max(1, Number(page) || 1) - 1) * taille
  const { rows } = await query(`
    SELECT j.*, u.username AS par_nom, u.avatar AS par_avatar, COUNT(*) OVER()::int AS total
    FROM journal_admin j LEFT JOIN users u ON u.id = j.par
    ORDER BY j.cree DESC
    LIMIT ${taille} OFFSET ${decalage}
  `)
  return { total: rows[0]?.total ?? 0, lignes: rows }
}

// Commandes vers le lecteur d'un visiteur (pause, message), lues au signal suivant.

export async function commanderLecteur(visiteur, commande, message, par) {
  if (!VISITEUR.test(String(visiteur))) throw new Error("Visiteur invalide")
  if (!["pause", "message"].includes(commande)) throw new Error("Commande invalide")
  await query(`
    INSERT INTO commandes_lecteur (visitor, commande, message, par) VALUES ($1, $2, $3, $4)
    ON CONFLICT (visitor) DO UPDATE SET commande = EXCLUDED.commande, message = EXCLUDED.message, par = EXCLUDED.par, cree = now()
  `, [visiteur, commande, String(message ?? "").slice(0, 300), idDiscord(par)])
}

/** Commande en attente pour ce visiteur, retirée de la file (une seule lecture). */
export async function prendreCommande(visiteur) {
  if (!VISITEUR.test(String(visiteur))) return null
  const { rows } = await query(
    "DELETE FROM commandes_lecteur WHERE visitor = $1 AND cree > now() - interval '10 minutes' RETURNING commande, message",
    [visiteur],
  )
  return rows[0] ?? null
}

export async function commandesEnAttente() {
  const { rows } = await query("SELECT visitor, commande, cree FROM commandes_lecteur WHERE cree > now() - interval '10 minutes'")
  return rows
}

// Demandes de titres envoyées depuis le site

export async function noterDemande({ visiteur, userId = null, type, tmdbId, season = null, episode = null, statut = "" }) {
  const id = verifierMedia(type, tmdbId)
  await query(`
    INSERT INTO demandes_envoyees (visitor, user_id, media_type, tmdb_id, season, episode, statut)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
  `, [String(visiteur), userId, type, id, season, episode, String(statut).slice(0, 40)])
}

export async function listerDemandes({ limite = 50, page = 1 } = {}) {
  const taille = Math.max(1, Math.min(200, Number(limite) || 50))
  const decalage = (Math.max(1, Number(page) || 1) - 1) * taille
  const { rows } = await query(`
    SELECT d.*, u.username, u.avatar, COUNT(*) OVER()::int AS total
    FROM demandes_envoyees d LEFT JOIN users u ON u.id = d.user_id
    ORDER BY d.cree DESC
    LIMIT ${taille} OFFSET ${decalage}
  `)
  return { total: rows[0]?.total ?? 0, lignes: rows }
}

/** Titres les plus demandés (30 jours). */
export async function titresDemandes(limite = 10) {
  const { rows } = await query(`
    SELECT media_type, tmdb_id, COUNT(*)::int AS demandes, COUNT(DISTINCT visitor)::int AS personnes, MAX(cree) AS derniere
    FROM demandes_envoyees WHERE cree > now() - interval '30 days'
    GROUP BY media_type, tmdb_id ORDER BY demandes DESC, derniere DESC LIMIT $1
  `, [Math.max(1, Math.min(50, Number(limite) || 10))])
  return rows
}

// Statistiques

/** Une ligne par jour (fuseau Paris) sur `jours` jours : secondes, visiteurs, lectures. */
export async function activiteParJour(jours = 30) {
  const n = Math.max(1, Math.min(90, Number(jours) || 30))
  const { rows } = await query(`
    SELECT to_char((last_at AT TIME ZONE 'Europe/Paris')::date, 'YYYY-MM-DD') AS jour,
      COALESCE(SUM(seconds), 0)::int AS secondes,
      COUNT(DISTINCT visitor)::int AS visiteurs,
      COUNT(*)::int AS lectures
    FROM watch_sessions
    WHERE last_at > now() - make_interval(days => $1)
    GROUP BY 1 ORDER BY 1
  `, [n])
  return rows
}

/** Résumé d'un visiteur : premier et dernier passage, totaux, compte lié. */
export async function resumeVisiteur(visiteur) {
  if (!VISITEUR.test(String(visiteur))) return null
  const { rows } = await query(`
    SELECT s.visitor, MAX(s.user_id) AS user_id, MIN(s.started_at) AS premier, MAX(s.last_at) AS dernier,
      COUNT(*)::int AS lectures, COALESCE(SUM(s.seconds), 0)::int AS secondes,
      COUNT(DISTINCT (s.media_type, s.tmdb_id))::int AS titres
    FROM watch_sessions s WHERE s.visitor = $1 GROUP BY s.visitor
  `, [visiteur])
  if (!rows[0]) return null
  const r = rows[0]
  if (r.user_id) {
    const u = await utilisateur(r.user_id).catch(() => null)
    r.username = u?.username ?? null
    r.avatar = u?.avatar ?? null
  }
  return r
}

/** Appareils (visiteurs) liés à un compte Discord. */
export async function appareilsCompte(userId) {
  const { rows } = await query(
    "SELECT visitor, MAX(last_at) AS dernier FROM watch_sessions WHERE user_id = $1 GROUP BY visitor ORDER BY dernier DESC LIMIT 20",
    [idDiscord(userId)],
  )
  return rows
}

export async function compteursSite() {
  const { rows } = await query(`
    SELECT
      (SELECT COUNT(*) FROM users)::int AS comptes,
      (SELECT COUNT(*) FROM users WHERE created_at > now() - interval '7 days')::int AS comptes7,
      (SELECT COUNT(DISTINCT visitor) FROM watch_sessions WHERE last_at > now() - interval '30 days')::int AS visiteurs30,
      (SELECT COALESCE(SUM(seconds), 0) FROM watch_sessions WHERE last_at > now() - interval '30 days')::bigint AS secondes30
  `)
  return rows[0]
}
