// CineFlow — JS vanilla, chargé en defer depuis le gabarit serveur.
(() => {
  "use strict"

  const connecte = document.body.dataset.connecte === "1"
  const pageCourante = document.body.dataset.page || ""

  // --- Utilitaires ---------------------------------------------------------

  let minuteurToast = null

  function toast(message) {
    let element = document.querySelector(".toast")
    if (!element) {
      element = document.createElement("div")
      element.className = "toast"
      element.setAttribute("role", "status")
      element.setAttribute("aria-live", "polite")
      document.body.append(element)
    }
    element.textContent = message
    element.classList.add("on")
    clearTimeout(minuteurToast)
    minuteurToast = setTimeout(() => element.classList.remove("on"), 3800)
  }

  function ouvrirConnexion() {
    const retour = location.pathname + location.search
    location.href = `/auth/discord?retour=${encodeURIComponent(retour)}`
  }

  async function appelerApi(url, options = {}) {
    let reponse
    try {
      reponse = await fetch(url, {
        credentials: "same-origin",
        ...options,
        headers: {
          Accept: "application/json",
          ...(options.headers ?? {}),
        },
      })
    } catch {
      throw new Error("Impossible de joindre le serveur. Vérifie ta connexion.")
    }

    if (reponse.status === 401) {
      ouvrirConnexion()
      const erreur = new Error("Connexion requise.")
      erreur.statut = 401
      throw erreur
    }

    const donnees = await reponse.json().catch(() => null)

    if (!reponse.ok) {
      const erreur = new Error(donnees?.erreur ?? "Une erreur est survenue.")
      erreur.statut = reponse.status
      throw erreur
    }

    return donnees
  }

  // --- Favoris / liste de lecture ------------------------------------------

  const libelles = {
    favori: { actif: "Retirer des favoris", inactif: "Ajouter aux favoris", texteActif: "Dans mes favoris", texteInactif: "Favori" },
    liste: { actif: "Retirer de ma liste", inactif: "Ajouter à ma liste", texteActif: "Dans ma liste", texteInactif: "À regarder plus tard" },
  }

  function peindreBouton(bouton, action, actif) {
    bouton.setAttribute("aria-pressed", String(actif))
    const textes = libelles[action]
    const libelle = actif ? textes.actif : textes.inactif
    bouton.setAttribute("aria-label", libelle)
    if (bouton.hasAttribute("title")) bouton.setAttribute("title", libelle)
    const texte = bouton.querySelector("span")
    if (texte) texte.textContent = actif ? textes.texteActif : textes.texteInactif
  }

  function retirerCarteDeLaGrille(media, id) {
    const carte = document.querySelector(`.carte[data-media="${media}"][data-id="${id}"]`)
    if (!carte) return
    const grille = carte.closest(".grille")
    carte.remove()

    const compte = document.querySelector("[data-pl-compte]")
    if (compte && grille) {
      const n = grille.querySelectorAll(".carte").length
      compte.textContent = `${n} titre${n > 1 ? "s" : ""}`
    }

    if (grille && !grille.querySelector(".carte")) {
      const vide = document.createElement("section")
      vide.className = "pl-vide"
      vide.innerHTML = `<span class="pf-croix pf-croix-hg" aria-hidden="true"></span>
        <span class="pf-croix pf-croix-hd" aria-hidden="true"></span>
        <span class="pf-croix pf-croix-bg" aria-hidden="true"></span>
        <span class="pf-croix pf-croix-bd" aria-hidden="true"></span>
        <div class="pl-fantomes" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
        <p class="pl-vide-titre">C'est vide pour l'instant</p>
        <p class="pl-vide-texte">Ajoute un film, une série ou un animé depuis son affiche.</p>
        <a class="play" href="/catalogue">Découvrir des titres</a>`
      grille.replaceWith(vide)
    }
  }

  document.addEventListener("click", async (event) => {
    const bouton = event.target.closest("[data-action]")
    if (!bouton) return

    event.preventDefault()

    if (!connecte) {
      ouvrirConnexion()
      return
    }

    const action = bouton.dataset.action
    const media = bouton.dataset.media
    const id = bouton.dataset.id
    if (!libelles[action] || !media || !id || bouton.disabled) return

    const etaitActif = bouton.getAttribute("aria-pressed") === "true"
    const devientActif = !etaitActif
    const endpoint = action === "favori" ? "favoris" : "liste"

    peindreBouton(bouton, action, devientActif)
    bouton.disabled = true

    try {
      const resultat = await appelerApi(`/api/${endpoint}/${media}/${id}`, {
        method: devientActif ? "POST" : "DELETE",
      })

      const actif = action === "favori" ? resultat.favori : resultat.liste
      peindreBouton(bouton, action, !!actif)
      toast(actif ? "Ajouté." : "Retiré.")

      // Sur /favoris et /liste, retirer une carte la fait disparaître immédiatement.
      if (!actif && ((pageCourante === "favoris" && action === "favori") || (pageCourante === "liste" && action === "liste"))) {
        retirerCarteDeLaGrille(media, id)
      }
    } catch (erreur) {
      peindreBouton(bouton, action, etaitActif)
      if (erreur.statut === 429) toast("Trop de requêtes, réessaie dans un instant.")
      else if (erreur.statut !== 401) toast(erreur.message)
    } finally {
      bouton.disabled = false
    }
  })

  // --- Avis ----------------------------------------------------------------

  document.addEventListener("submit", async (event) => {
    const formulaire = event.target.closest("form[data-avis]")
    if (!formulaire) return

    event.preventDefault()

    if (!connecte) {
      ouvrirConnexion()
      return
    }

    const message = formulaire.querySelector(".form-msg")
    const bouton = formulaire.querySelector('button[type="submit"]')
    const donnees = new FormData(formulaire)
    const note = Number(donnees.get("note"))
    const comment = String(donnees.get("comment") ?? "").trim()
    const spoiler = donnees.get("spoiler") != null

    if (!Number.isInteger(note) || note < 1 || note > 5) {
      message.textContent = "Choisis une note entre 1 et 5 étoiles."
      message.className = "form-msg erreur"
      return
    }

    if (comment.length === 1) {
      message.textContent = "Le commentaire doit faire au moins 2 caractères."
      message.className = "form-msg erreur"
      return
    }

    message.textContent = "Envoi en cours…"
    message.className = "form-msg"
    bouton.disabled = true

    try {
      const resultat = await appelerApi(`/api/avis/${formulaire.dataset.media}/${formulaire.dataset.avis}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note, comment, spoiler }),
      })

      message.textContent = resultat.message ?? "Merci, ton avis est publié."
      message.className = "form-msg ok"
      formulaire.reset()
    } catch (erreur) {
      if (erreur.statut !== 401) {
        message.textContent = erreur.message
        message.className = "form-msg erreur"
      }
    } finally {
      bouton.disabled = false
    }
  })

  // --- Suppression du compte ----------------------------------------------

  document.addEventListener("submit", (event) => {
    const formulaire = event.target.closest("form[data-suppression]")
    if (!formulaire) return

    const confirmation = formulaire.querySelector('input[name="confirmation"]')
    const message = formulaire.querySelector(".form-msg")
    const valeur = confirmation?.value.trim() ?? ""

    if (valeur !== "SUPPRIMER") {
      event.preventDefault()
      message.textContent = "Écris exactement SUPPRIMER pour confirmer."
      message.className = "form-msg erreur"
      return
    }

    if (!window.confirm("Supprimer définitivement ton compte, tes favoris, ta liste, ton historique et tes titres récemment vus ?")) {
      event.preventDefault()
    }
  })

  // --- Titres récemment vus (visiteurs) ------------------------------------

  const CLE_RECENTS = "cineflow:recemment-vus"
  const MAX_RECENTS = 12
  const PREFIXE_AFFICHE = "https://image.tmdb.org/t/p/"

  /**
   * Liste locale, relue à chaque fois : un autre onglet peut l'avoir modifiée.
   * Tout élément inattendu est écarté avant d'être affiché.
   */
  function lireRecentsLocaux() {
    try {
      const liste = JSON.parse(localStorage.getItem(CLE_RECENTS) || "[]")
      if (!Array.isArray(liste)) return []
      return liste
        .filter((item) => item?.type === "movie" || item?.type === "tv")
        .map((item) => ({
          type: item.type,
          id: Number(item.id),
          titre: typeof item.titre === "string" ? item.titre.slice(0, 200) : "Sans titre",
          affiche: typeof item.affiche === "string" ? item.affiche : "",
          kind: typeof item.kind === "string" ? item.kind : "",
        }))
        .filter((item) => Number.isSafeInteger(item.id) && item.id > 0)
        .slice(0, MAX_RECENTS)
    } catch {
      return []
    }
  }

  function enregistrerVueLocale() {
    if (connecte) return
    const zone = document.querySelector("[data-vue-id]")
    if (!zone) return

    const type = zone.dataset.vueType === "tv" ? "tv" : zone.dataset.vueType === "movie" ? "movie" : ""
    const id = Number(zone.dataset.vueId)
    if (!type || !Number.isSafeInteger(id) || id <= 0) return

    // Le titre courant repasse en tête, sans doublon.
    const liste = lireRecentsLocaux().filter((item) => !(item.type === type && item.id === id))
    liste.unshift({
      type,
      id,
      titre: zone.dataset.vueTitre || "Sans titre",
      affiche: zone.dataset.vueAffiche || "",
      kind: zone.dataset.vueKind || "",
      vu: Date.now(),
    })

    try {
      localStorage.setItem(CLE_RECENTS, JSON.stringify(liste.slice(0, MAX_RECENTS)))
    } catch {
      // Stockage plein ou désactivé : la navigation reste possible.
    }
  }

  /**
   * Carte construite avec l'API DOM : aucune donnée locale n'est interprétée en HTML.
   * Même structure que la carte d'affiche du serveur (src/ui/Cartes.tsx).
   */
  function carteRecente(item) {
    const article = document.createElement("article")
    article.className = "carte carte-affiche"
    article.dataset.media = item.type
    article.dataset.id = String(item.id)

    const lien = item.type === "movie" ? `/film/${item.id}` : `/serie/${item.id}`
    const affiche = document.createElement("a")
    affiche.className = "affiche"
    affiche.href = lien

    if (item.affiche.startsWith(PREFIXE_AFFICHE)) {
      const image = document.createElement("img")
      image.loading = "lazy"
      image.src = item.affiche
      image.alt = `Affiche de ${item.titre}`
      image.width = 342
      image.height = 513
      affiche.append(image)
    } else {
      const vide = document.createElement("span")
      vide.className = "sans-affiche"
      const texte = document.createElement("span")
      texte.textContent = item.titre
      vide.append(texte)
      affiche.append(vide)
    }

    const titre = document.createElement("a")
    titre.className = "titre-carte"
    titre.href = lien
    titre.title = item.titre
    titre.textContent = item.titre

    const infos = document.createElement("span")
    infos.className = "sous-titre-carte"
    infos.textContent = item.kind === "anime" ? "Anime" : item.type === "movie" ? "Film" : "Série"

    article.append(affiche, titre, infos)
    return article
  }

  function afficherRecentsLocaux() {
    if (connecte) return
    const section = document.querySelector("[data-recents-locaux]")
    const rangee = section?.querySelector(".rang")
    if (!section || !rangee) return

    const liste = lireRecentsLocaux()
    if (!liste.length) return

    const fragment = document.createDocumentFragment()
    for (const item of liste) fragment.append(carteRecente(item))
    rangee.replaceChildren(fragment)
    section.hidden = false
  }

  // --- Bandeau héros -------------------------------------------------------

  /** Couleur de fond tirée d'une image : moyenne, saturée et ramenée à une clarté sombre. */
  function teinteDepuis(image) {
    const toile = document.createElement("canvas")
    toile.width = 16
    toile.height = 9
    const contexte = toile.getContext("2d", { willReadFrequently: true })
    contexte.drawImage(image, 0, 0, 16, 9)
    const pixels = contexte.getImageData(0, 0, 16, 9).data
    let r = 0
    let v = 0
    let b = 0
    for (let i = 0; i < pixels.length; i += 4) {
      r += pixels[i]
      v += pixels[i + 1]
      b += pixels[i + 2]
    }
    const n = pixels.length / 4
    ;[r, v, b] = [r / n / 255, v / n / 255, b / n / 255]
    // RVB -> TSL, puis saturation renforcée et clarté fixée pour rester lisible.
    const max = Math.max(r, v, b)
    const min = Math.min(r, v, b)
    let teinte = 0
    if (max !== min) {
      const d = max - min
      teinte = max === r ? ((v - b) / d) % 6 : max === v ? (b - r) / d + 2 : (r - v) / d + 4
      teinte *= 60
    }
    const clarteMoyenne = (max + min) / 2
    const saturation = max === min ? 0 : (max - min) / (1 - Math.abs(2 * clarteMoyenne - 1))
    return `hsl(${Math.round((teinte + 360) % 360)} ${Math.round(Math.min(70, saturation * 100 * 1.25))}% 34%)`
  }

  // Teinte d'ambiance d'une page, d'après une image TMDB. Les images TMDB sont
  // lues en CORS ; si le navigateur refuse, la teinte par défaut reste.
  const teintes = new Map()
  function teinter(source, cible, toujoursValable = () => true) {
    if (!cible || !String(source ?? "").startsWith(PREFIXE_AFFICHE)) return
    const petite = source.replace(/\/t\/p\/[^/]+\//, "/t/p/w300/").replace(/\?.*$/, "")
    const appliquer = (couleur) => {
      if (couleur && toujoursValable()) cible.style.setProperty("--ambiance", couleur)
    }
    if (teintes.has(petite)) return appliquer(teintes.get(petite))
    const image = new Image()
    image.crossOrigin = "anonymous"
    image.addEventListener("load", () => {
      try {
        teintes.set(petite, teinteDepuis(image))
        appliquer(teintes.get(petite))
      } catch {
        teintes.set(petite, "")
      }
    }, { once: true })
    image.addEventListener("error", () => teintes.set(petite, ""), { once: true })
    // Paramètre distinct : évite de réutiliser la copie déjà chargée sans CORS.
    image.src = `${petite}?teinte=1`
  }

  function demarrerHeros() {
    const hero = document.querySelector("[data-hero]")
    if (!hero) return
    const slides = [...hero.querySelectorAll(".slide")]
    const vignettes = [...hero.querySelectorAll(".hero-vignette")]
    const boutonPause = hero.querySelector("[data-hero-pause]")
    const accueil = hero.closest(".accueil")
    if (!slides.length) return

    let index = 0
    const teinterDiapo = () => {
      const cible = index
      const source = vignettes[index]?.querySelector("img")?.src ?? slides[index].querySelector(".slide-fond")?.src ?? ""
      teinter(source, accueil, () => cible === index)
    }

    const afficher = (suivant) => {
      const cible = ((suivant % slides.length) + slides.length) % slides.length
      if (cible === index) return
      slides[index].classList.remove("on")
      slides[index].setAttribute("aria-hidden", "true")
      slides[index].inert = true
      vignettes[index]?.classList.remove("on")
      vignettes[index]?.setAttribute("aria-pressed", "false")
      index = cible
      slides[index].classList.add("on")
      slides[index].removeAttribute("aria-hidden")
      slides[index].inert = false
      vignettes[index]?.classList.add("on")
      vignettes[index]?.setAttribute("aria-pressed", "true")
      teinterDiapo()
    }

    for (const [position, vignette] of vignettes.entries()) {
      vignette.addEventListener("click", () => afficher(position))
    }
    teinterDiapo()

    // Défilement automatique : quand la barre de la vignette active est pleine
    // (8 s, animation CSS), la diapo suivante arrive. Pause : bouton, survol des
    // vignettes, focus clavier dans le bandeau, bandeau hors de l'écran.
    if (vignettes.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (boutonPause) boutonPause.hidden = true
      return
    }
    const raisons = new Set()
    const pause = (raison, active) => {
      if (active) raisons.add(raison)
      else raisons.delete(raison)
      hero.classList.toggle("en-pause", raisons.size > 0)
    }
    hero.addEventListener("animationend", (event) => {
      if (event.target.closest?.(".hero-vignette.on") && event.target.classList.contains("hero-vignette-barre")) afficher(index + 1)
    })
    boutonPause?.addEventListener("click", () => {
      const enPause = boutonPause.getAttribute("aria-pressed") !== "true"
      boutonPause.setAttribute("aria-pressed", String(enPause))
      boutonPause.setAttribute("aria-label", enPause ? "Reprendre le défilement" : "Mettre en pause le défilement")
      pause("bouton", enPause)
    })
    const groupe = hero.querySelector(".hero-vignettes")
    groupe?.addEventListener("pointerenter", () => pause("survol", true))
    groupe?.addEventListener("pointerleave", () => pause("survol", false))
    hero.addEventListener("focusin", (event) => pause("focus", event.target.matches(":focus-visible")))
    hero.addEventListener("focusout", (event) => {
      if (!hero.contains(event.relatedTarget)) pause("focus", false)
    })
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(([entree]) => pause("cache", !entree.isIntersecting), { threshold: 0.25 }).observe(hero)
    }
  }

  // --- Fiche d'un titre ---------------------------------------------------------

  const CLE_PROGRESSION = "cineflow:progression:v1"
  const deuxChiffres = (n) => String(n).padStart(2, "0")

  /** Progression gardée par player.js dans ce navigateur (connecté ou non). */
  function progressionsLocales() {
    try {
      const donnees = JSON.parse(localStorage.getItem(CLE_PROGRESSION) || "{}")
      return donnees && typeof donnees === "object" && !Array.isArray(donnees) ? donnees : {}
    } catch {
      return {}
    }
  }

  function demarrerFiche() {
    const page = document.querySelector(".fiche-page")
    if (!page) return
    const fond = page.querySelector("[data-teinte]")
    teinter(fond?.currentSrc || fond?.src, page)

    const type = page.dataset.vueType === "tv" ? "tv" : "movie"
    const id = Number(page.dataset.vueId)
    if (!Number.isSafeInteger(id) || id <= 0) return
    const entrees = Object.values(progressionsLocales())
      .filter((entree) => entree && entree.type === type && Number(entree.id) === id && Number(entree.duration) > 0)
    if (!entrees.length) return

    // Épisodes vus (90 % et plus) ou commencés dans ce navigateur.
    for (const carte of page.querySelectorAll(".episode-carte[data-episode]")) {
      const entree = entrees.find((element) => Number(element.season) === Number(carte.dataset.saison)
        && Number(element.episode) === Number(carte.dataset.episode))
      if (!entree) continue
      const duree = Number(entree.duration)
      const position = Number(entree.position)
      const etat = carte.querySelector("[data-episode-etat]")
      if (position / duree >= 0.9) {
        carte.classList.add("vu")
        if (etat && !etat.textContent) etat.textContent = "Déjà vu"
      } else if (position > 10 && !carte.classList.contains("en-cours")) {
        carte.classList.add("en-cours")
        const barre = carte.querySelector(".barre")
        if (barre) {
          barre.hidden = false
          barre.querySelector("i").style.width = `${Math.round((position / duree) * 100)}%`
        }
        if (etat) etat.textContent = `${Math.max(1, Math.round((duree - position) / 60))} min restantes`
      }
    }

    // Visiteur : le bouton principal reprend la dernière lecture de ce navigateur
    // (un compte connecté a déjà sa reprise calculée par le serveur).
    if (connecte) return
    const bouton = page.querySelector("[data-bouton-lecture]")
    const derniere = entrees.sort((a, b) => Number(b.updated) - Number(a.updated))[0]
    if (!bouton || !derniere) return
    const duree = Number(derniere.duration)
    const position = Number(derniere.position)
    const libelle = bouton.querySelector("span")
    if (type === "tv") {
      const saison = Number(derniere.season)
      const episode = Number(derniere.episode)
      if (!(saison > 0) || !(episode > 0)) return
      bouton.href = `/serie/${id}/${saison}/${episode}`
      if (libelle) libelle.textContent = `Reprendre S${deuxChiffres(saison)}E${deuxChiffres(episode)}`
    } else if (position > 10 && position / duree < 0.95) {
      if (libelle) libelle.textContent = "Reprendre"
    } else {
      return
    }
    const barre = page.querySelector("[data-progression-lecture]")
    if (barre && position / duree < 0.95) {
      barre.hidden = false
      barre.querySelector("i").style.width = `${Math.round((position / duree) * 100)}%`
    }
  }

  // --- Bande-annonce (modale accessible) -----------------------------------------

  function bandeAnnonce() {
    const modale = document.querySelector("[data-modale]")
    const video = modale?.querySelector("[data-video-bande-annonce]")
    if (!modale || !video) return
    let focusAvant = null

    const ouvrir = (cle) => {
      if (!cle) return
      focusAvant = document.activeElement
      video.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(cle)}?autoplay=1&rel=0`
      modale.hidden = false
      document.body.classList.add("modale-ouverte")
      modale.querySelector(".modale-fermer")?.focus()
    }
    const fermer = () => {
      if (modale.hidden) return
      modale.hidden = true
      video.removeAttribute("src")
      document.body.classList.remove("modale-ouverte")
      if (focusAvant instanceof HTMLElement) focusAvant.focus()
      focusAvant = null
    }

    document.addEventListener("click", (event) => {
      const bouton = event.target.closest("[data-bande-annonce]")
      if (bouton) {
        event.preventDefault()
        ouvrir(bouton.dataset.bandeAnnonce)
        return
      }
      if (event.target.closest("[data-fermer]")) {
        event.preventDefault()
        fermer()
      }
    })
    // Tab peut sortir d'une iframe YouTube sans que le keydown remonte ici :
    // on ramène le focus dans la modale dès qu'il atteint l'extérieur.
    document.addEventListener("focusin", (event) => {
      if (!modale.hidden && !modale.contains(event.target)) modale.querySelector(".modale-fermer")?.focus()
    })
    document.addEventListener("keydown", (event) => {
      if (modale.hidden) return
      if (event.key === "Escape") {
        event.preventDefault()
        fermer()
        return
      }
      if (event.key !== "Tab") return
      const focusables = [...modale.querySelectorAll("button, [href], iframe, [tabindex]:not([tabindex=\"-1\"])")]
        .filter((element) => !element.disabled && element.offsetParent !== null)
      if (!focusables.length) return
      const premier = focusables[0]
      const dernier = focusables[focusables.length - 1]
      if (event.shiftKey && document.activeElement === premier) {
        event.preventDefault()
        dernier.focus()
      } else if (!event.shiftKey && document.activeElement === dernier) {
        event.preventDefault()
        premier.focus()
      }
    })
  }

  // --- Demandes de titres manquants (fiche et lecteur) ---------------------------

  document.addEventListener("submit", async (event) => {
    const formulaire = event.target.closest("[data-demande]")
    if (!formulaire) return
    event.preventDefault()

    const message = formulaire.querySelector(".form-msg")
    const bouton = formulaire.querySelector('button[type="submit"]')
    const corps = { type: formulaire.dataset.type, id: Number(formulaire.dataset.id) }
    if (corps.type === "tv") {
      corps.season = Number(formulaire.dataset.saison)
      corps.episode = Number(formulaire.dataset.episode)
    }

    if (bouton) bouton.disabled = true
    if (message) {
      message.textContent = "Envoi en cours…"
      message.className = "form-msg"
    }

    try {
      const reponse = await fetch("/api/demande", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(corps),
      })
      const donnees = await reponse.json().catch(() => null)

      if (!reponse.ok) {
        if (message) {
          message.textContent = donnees?.erreur ?? "Impossible d'envoyer la demande pour le moment."
          message.className = "form-msg erreur"
        }
        return
      }

      if (message) {
        message.textContent = donnees?.message ?? "Demande envoyée."
        message.className = "form-msg ok"
      }
      if (donnees?.recharger) setTimeout(() => location.reload(), 1200)
    } catch {
      if (message) {
        message.textContent = "Impossible de joindre le serveur. Vérifie ta connexion."
        message.className = "form-msg erreur"
      }
    } finally {
      if (bouton) bouton.disabled = false
    }
  })

  // --- Filtres de la recherche : appliqués dès qu'un choix change ---------------

  for (const formulaire of document.querySelectorAll("form[data-auto-filtre]")) {
    formulaire.querySelector(".filtres-ok")?.setAttribute("hidden", "")
    formulaire.addEventListener("change", () => formulaire.requestSubmit())
  }

  // --- Menus ---------------------------------------------------------------

  function fermerMenus() {
    const compte = document.querySelector("details.compte")
    if (!compte) return
    document.addEventListener("click", (event) => {
      if (!compte.contains(event.target)) compte.open = false
    })
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") compte.open = false
    })
  }

  enregistrerVueLocale()
  afficherRecentsLocaux()
  demarrerHeros()
  demarrerFiche()
  bandeAnnonce()
  fermerMenus()
})()
