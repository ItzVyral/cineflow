// Tableau de bord /admin : confirmations avant les actions sensibles et
// rafraîchissement automatique de la page « En direct ».
(() => {
  "use strict"

  // Confirmation : <form data-confirmer="Question ?">.
  document.addEventListener("submit", (event) => {
    const formulaire = event.target.closest("form[data-confirmer]")
    if (formulaire && !window.confirm(formulaire.dataset.confirmer)) event.preventDefault()
  })

  // Choix en cartes (réglages) : la carte cochée prend l'état « on ».
  document.addEventListener("change", (event) => {
    const radio = event.target.closest(".adm-choix input[type=radio]")
    if (!radio) return
    document.querySelectorAll(`.adm-choix input[name="${CSS.escape(radio.name)}"]`).forEach((autre) => {
      autre.closest(".adm-choix")?.classList.toggle("on", autre.checked)
    })
  })

  // Rafraîchissement : <div id="…" data-rafraichir="15"> recharge son contenu
  // (fragment HTML rendu par le serveur), sauf pendant qu'on écrit un message.
  const zone = document.querySelector("[data-rafraichir]")
  if (!zone) return
  const secondes = Math.max(5, Number(zone.dataset.rafraichir) || 15)

  async function recharger() {
    const actif = document.activeElement
    if (document.hidden || (actif && zone.contains(actif) && actif.matches("input, select, textarea"))) return
    if ([...zone.querySelectorAll("input[name=message]")].some((champ) => champ.value.trim())) return
    try {
      const url = new URL(location.href)
      url.searchParams.set("fragment", "1")
      url.searchParams.delete("ok")
      const reponse = await fetch(url, { credentials: "same-origin", headers: { Accept: "text/html" } })
      if (!reponse.ok) return
      const html = await reponse.text()
      const modele = document.createElement("template")
      modele.innerHTML = html
      const nouveau = modele.content.querySelector(`#${CSS.escape(zone.id)}`)
      if (nouveau) zone.replaceChildren(...nouveau.childNodes)
    } catch {
      // Réseau coupé : nouvel essai au prochain tour.
    }
  }

  setInterval(recharger, secondes * 1000)
})()
