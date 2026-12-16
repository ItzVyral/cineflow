// CineFlow : thème de Noël (neige, guirlande lumineuse, compte à rebours).
// Chargé seulement pendant la saison (THEME_NOEL, voir src/render.js).
// Purement décoratif : sans ce script, le site reste complet et utilisable.
// Rien ne bouge si le visiteur demande moins d'animations (prefers-reduced-motion).
(() => {
  const calme = window.matchMedia("(prefers-reduced-motion: reduce)")
  const pageLecture = document.body.dataset.page === "lecture"
  const CLE_NEIGE = "cineflow_neige"
  const CLE_GUIRLANDE = "cineflow_guirlande"

  // Le stockage peut être refusé (navigation privée stricte) : jamais bloquant.
  const lire = (type, cle) => {
    try {
      return window[type].getItem(cle)
    } catch {
      return null
    }
  }
  const ecrire = (type, cle, valeur) => {
    try {
      window[type].setItem(cle, valeur)
    } catch {
      // Préférence non mémorisée : tant pis.
    }
  }

  // --- Guirlande lumineuse accrochée sous l'en-tête ---------------------------
  const TEINTES = ["rouge", "or", "blanc", "vert", "or", "bleu"]
  const SVG = "http://www.w3.org/2000/svg"

  function guirlande() {
    const header = document.querySelector("body > header")
    if (!header || header.querySelector(".noel-guirlande")) return

    const fil = document.createElement("div")
    fil.className = "noel-guirlande"
    fil.setAttribute("aria-hidden", "true")
    header.append(fil)

    let nombre = 0
    const construire = () => {
      const n = Math.max(7, Math.min(40, Math.round(fil.clientWidth / 58)))
      if (n === nombre) return
      nombre = n

      // Le fil : une courbe par ampoule, étirée sur toute la largeur.
      const svg = document.createElementNS(SVG, "svg")
      svg.setAttribute("viewBox", `0 0 ${n * 100} 20`)
      svg.setAttribute("preserveAspectRatio", "none")
      const courbe = document.createElementNS(SVG, "path")
      let d = "M0 2"
      for (let k = 0; k < n; k += 1) d += ` Q${k * 100 + 50} 22 ${(k + 1) * 100} 2`
      courbe.setAttribute("d", d)
      svg.append(courbe)

      // Une ampoule au point le plus bas de chaque courbe.
      const ampoules = Array.from({ length: n }, (_, k) => {
        const ampoule = document.createElement("i")
        ampoule.dataset.teinte = TEINTES[k % TEINTES.length]
        ampoule.style.left = `${((k + 0.5) / n) * 100}%`
        ampoule.style.setProperty("--k", String(k))
        return ampoule
      })
      fil.replaceChildren(svg, ...ampoules)
    }

    construire()
    let attente = 0
    window.addEventListener("resize", () => {
      clearTimeout(attente)
      attente = setTimeout(construire, 150)
    })

    // Allumage en cascade, une seule fois par visite (pas à chaque page).
    if (!lire("sessionStorage", CLE_GUIRLANDE)) {
      fil.classList.add("allumage")
      ecrire("sessionStorage", CLE_GUIRLANDE, "1")
    }
  }

  // --- Neige : trois plans de flocons sur un canvas ---------------------------
  // Loin : petits et lents. Milieu : nets. Premier plan : gros, flous, rares.
  function creerNeige() {
    const toile = document.createElement("canvas")
    toile.className = "noel-neige"
    toile.setAttribute("aria-hidden", "true")
    document.body.append(toile)
    const ctx = toile.getContext("2d")
    if (!ctx) {
      toile.remove()
      return null
    }

    // Flocons pré-dessinés une fois, puis simplement copiés à chaque image.
    const flocon = (plein) => {
      const c = document.createElement("canvas")
      c.width = 64
      c.height = 64
      const g = c.getContext("2d")
      const degrade = g.createRadialGradient(32, 32, 0, 32, 32, 32)
      degrade.addColorStop(0, "rgba(255,255,255,1)")
      degrade.addColorStop(plein, "rgba(236,246,255,.8)")
      degrade.addColorStop(1, "rgba(236,246,255,0)")
      g.fillStyle = degrade
      g.beginPath()
      g.arc(32, 32, 32, 0, Math.PI * 2)
      g.fill()
      return c
    }
    const net = flocon(0.45)
    const flou = flocon(0.1)

    const PLANS = [
      { part: 0.56, r: [0.6, 1.5], v: [16, 34], a: [0.35, 0.65], prof: 0.3, image: net },
      { part: 0.34, r: [1.5, 2.6], v: [32, 58], a: [0.55, 0.85], prof: 0.6, image: net },
      { part: 0.1, r: [3.8, 7], v: [55, 90], a: [0.14, 0.3], prof: 1, image: flou },
    ]
    const hasard = ([min, max]) => min + Math.random() * (max - min)
    const tirerPlan = () => {
      const tirage = Math.random()
      let cumul = 0
      return PLANS.find((plan) => (cumul += plan.part) >= tirage) ?? PLANS[0]
    }

    let w = 0
    let h = 0
    let flocons = []
    let image = 0
    let actif = false
    let precedent = 0
    let temps = 0
    let vent = 0
    let souffle = 0
    let dernierY = window.scrollY

    const nouveau = (partout) => {
      const plan = tirerPlan()
      return {
        plan,
        x: Math.random() * w,
        y: partout ? Math.random() * h : -10,
        r: hasard(plan.r),
        v: hasard(plan.v),
        a: hasard(plan.a),
        phase: Math.random() * Math.PI * 2,
        freq: hasard([0.4, 1.1]),
        amp: 4 + hasard([6, 22]) * plan.prof,
      }
    }

    const dimensionner = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
      w = toile.clientWidth || window.innerWidth
      h = toile.clientHeight || window.innerHeight
      toile.width = Math.round(w * dpr)
      toile.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // Densité selon la surface ; plus légère derrière le lecteur.
      const voulu = Math.round(pageLecture ? Math.min(70, (w * h) / 16000) : Math.min(200, (w * h) / 7500))
      while (flocons.length < voulu) flocons.push(nouveau(true))
      flocons = flocons.slice(0, voulu)
    }

    const dessiner = (maintenant) => {
      image = requestAnimationFrame(dessiner)
      const dt = Math.min(0.05, (maintenant - (precedent || maintenant)) / 1000)
      precedent = maintenant
      temps += dt

      // Vent : rafales lentes, plus un léger souffle vers le pointeur.
      const rafale = Math.sin(temps * 0.13) * 10 + Math.sin(temps * 0.051 + 1.7) * 7
      vent += (rafale + souffle - vent) * Math.min(1, dt * 0.8)

      // Les flocons suivent un peu le défilement : effet de profondeur.
      const y = window.scrollY
      const defilement = y - dernierY
      dernierY = y

      ctx.clearRect(0, 0, w, h)
      for (const f of flocons) {
        const prof = f.plan.prof
        f.y += f.v * dt - defilement * prof * 0.35
        f.x += (vent * prof + Math.cos(temps * f.freq + f.phase) * f.amp) * dt
        if (f.y > h + 12) {
          f.y = -12
          f.x = Math.random() * w
        } else if (f.y < -14) {
          f.y = h + 10
          f.x = Math.random() * w
        }
        if (f.x > w + 12) f.x = -12
        else if (f.x < -12) f.x = w + 12
        const taille = f.r * 2.4
        ctx.globalAlpha = f.a
        ctx.drawImage(f.plan.image, f.x - taille / 2, f.y - taille / 2, taille, taille)
      }
      ctx.globalAlpha = 1
    }

    const relancer = () => {
      cancelAnimationFrame(image)
      if (!actif || document.hidden || document.fullscreenElement) return
      precedent = 0
      dernierY = window.scrollY
      image = requestAnimationFrame(dessiner)
    }

    dimensionner()
    let attente = 0
    window.addEventListener("resize", () => {
      clearTimeout(attente)
      attente = setTimeout(dimensionner, 150)
    })
    window.addEventListener("pointermove", (event) => {
      if (event.pointerType === "mouse") souffle = (event.clientX / Math.max(1, w) - 0.5) * 26
    }, { passive: true })
    // Onglet caché ou vidéo en plein écran : plus aucun calcul.
    document.addEventListener("visibilitychange", relancer)
    document.addEventListener("fullscreenchange", relancer)

    return {
      demarrer() {
        actif = true
        toile.classList.add("on")
        relancer()
      },
      arreter() {
        actif = false
        toile.classList.remove("on")
        cancelAnimationFrame(image)
      },
    }
  }

  // --- Bouton flocon de l'en-tête : couper ou relancer la neige --------------
  function neige() {
    const bouton = document.querySelector("[data-neige]")
    let moteur = null
    const voulue = () => lire("localStorage", CLE_NEIGE) !== "0"

    const appliquer = () => {
      const active = voulue()
      if (bouton) {
        bouton.setAttribute("aria-pressed", String(active))
        bouton.title = active ? "Couper la neige" : "Faire tomber la neige"
      }
      if (active && !calme.matches) {
        moteur ??= creerNeige()
        moteur?.demarrer()
      } else {
        moteur?.arreter()
      }
    }

    bouton?.addEventListener("click", () => {
      ecrire("localStorage", CLE_NEIGE, voulue() ? "0" : "1")
      appliquer()
    })
    calme.addEventListener?.("change", appliquer)
    appliquer()
  }

  // --- Compte à rebours du pied de page --------------------------------------
  const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? "s" : ""}`

  /** Même phrase que côté serveur : « Noël dans 8 jours et 14 heures ». */
  function resteLisible(libelle, ms) {
    const minutes = Math.floor(ms / 60000)
    const j = Math.floor(minutes / 1440)
    const h = Math.floor(minutes / 60) % 24
    const m = minutes % 60
    const morceaux = j > 0
      ? [pluriel(j, "jour"), h ? pluriel(h, "heure") : ""]
      : h > 0
        ? [pluriel(h, "heure"), m ? pluriel(m, "minute") : ""]
        : [m > 0 ? pluriel(m, "minute") : "moins d'une minute"]
    return `${libelle} ${morceaux.filter(Boolean).join(" et ")}`
  }

  function decompte() {
    const zone = document.querySelector("[data-noel-decompte]")
    const cible = Number(zone?.dataset.cible)
    if (!zone || !Number.isFinite(cible)) return

    const chiffres = ["j", "h", "m", "s"].map((u) => [u, zone.querySelector(`[data-u="${u}"]`)])
    const libelle = zone.querySelector("[data-noel-libelle]")
    const lisible = zone.querySelector("[data-noel-lisible]")
    let minuteur = 0

    const maj = () => {
      const reste = Math.max(0, cible - Date.now())
      const secondes = Math.floor(reste / 1000)
      const valeurs = {
        j: Math.floor(secondes / 86400),
        h: Math.floor(secondes / 3600) % 24,
        m: Math.floor(secondes / 60) % 60,
        s: secondes % 60,
      }
      for (const [u, el] of chiffres) {
        const texte = String(valeurs[u]).padStart(2, "0")
        if (!el || el.textContent === texte) continue
        el.textContent = texte
        if (!calme.matches) {
          el.animate?.([
            { transform: "translateY(-40%)", opacity: 0 },
            { transform: "none", opacity: 1 },
          ], { duration: 420, easing: "cubic-bezier(.16,1,.3,1)" })
        }
      }

      const phrase = reste > 0 ? resteLisible(zone.dataset.libelle ?? "", reste) : zone.dataset.fin ?? ""
      if (lisible && lisible.textContent !== phrase) lisible.textContent = phrase

      // C'est l'heure : le message remplace les chiffres.
      if (reste === 0) {
        clearInterval(minuteur)
        zone.classList.add("fini")
        if (libelle && zone.dataset.fin) libelle.textContent = zone.dataset.fin
      }
    }

    maj()
    // Moins d'animations : secondes masquées (CSS), mise à jour plus rare.
    minuteur = setInterval(maj, calme.matches ? 30000 : 1000)
  }

  // --- Démarrage --------------------------------------------------------------
  const demarrer = () => {
    guirlande()
    neige()
    decompte()
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", demarrer)
  else demarrer()
})()
