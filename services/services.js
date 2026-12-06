const SERVICE_LABELS = { repair: "Réparation", impound: "Fourrière", displacement: "Dépannage" };
const resultsElement = document.querySelector("#service-results");
const notice = document.querySelector("#service-notice");
const searchInput = document.querySelector("#service-search");
const clearSearchButton = document.querySelector("#service-search-clear");
const suggestionsElement = document.querySelector("#partner-suggestions");
let lastResults = [];
let matchingResults = [];
let highlightedSuggestion = -1;
let selectedContractId = "";
let searchTimer;
let searchSequence = 0;
let lastSuggestionSignature = "";
let lastResultsSignature = "";
let refreshTimer;
function safe(value) {
  const element = document.createElement("span");
  element.textContent = value || "";
  return element.innerHTML;
}

function normalizedSearch(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("fr").trim();
}

function showNotice(message, isError = false) {
  notice.textContent = message;
  notice.classList.toggle("error", isError);
  notice.hidden = !message;
}

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options, headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}) } });
  if (response.status === 401) {
    window.location.assign("/login/?next=%2Fservices%2F");
    throw new Error("Connexion Discord requise.");
  }
  const data = await response.json().catch(() => ({}));
  const errors = {
    employee_access_required: "Ton compte Discord n’a pas accès à cette page. Demande à la direction de vérifier les autorisations de l’onglet Partenaires.",
    member_list_empty: "Aucun membre n’est enregistré sur la fiche de ce partenaire.",
    member_not_found: "Ce membre n’apparaît plus dans la liste du partenaire. Relance la recherche.",
    member_not_authorized: "Ce membre n’est pas autorisé par le contrat.",
    service_not_allowed: "Cette prestation n’est pas comprise dans le contrat.",
    invalid_usage: "La prestation n’a pas pu être enregistrée.",
    invalid_contract: "Vérifie qu’au moins une prestation est autorisée pour ce contrat.",
    contract_not_found: "Ce contrat n’existe plus. Relance la recherche.",
    usage_not_found: "Cette prestation n’est plus dans le compteur de la semaine.",
    usage_already_removed: "Cette prestation a déjà été retirée du compteur.",
    member_required: "Choisis le membre concerné dans la liste du groupe.",
    storage_unavailable: "Le stockage est momentanément indisponible.",
  };
  if (!response.ok) throw new Error(errors[data.error] || "Une erreur est survenue. Réessaie.");
  return data;
}

function renderResults(results) {
  const signature = JSON.stringify({ results, permissions: window.siteAccess?.permissions?.services || null });
  if (signature === lastResultsSignature) return;
  lastResultsSignature = signature;
  lastResults = results;
  if (!results.length) {
    resultsElement.innerHTML = '<div class="empty-row">Aucun contrat ou membre correspondant. Essaie un autre nom.</div>';
    return;
  }
  resultsElement.innerHTML = results.map((result, index) => {
    const rolePermissions = window.siteAccess?.kind === "employee" ? (window.siteAccess.permissions?.services || {}) : null;
    const canRecord = !rolePermissions || rolePermissions.recordUsage === true;
    const canRemove = !rolePermissions || rolePermissions.removeUsage === true;
    const canManageServices = !rolePermissions || rolePermissions.manageServices === true;
    const services = (result.services || []).filter((service) => SERVICE_LABELS[service]);
    const pills = services.map((service) => '<span class="service-pill">' + safe(SERVICE_LABELS[service]) + '</span>').join("");
    const counters = services.map((service) => '<div class="usage-counter"><small>' + safe(SERVICE_LABELS[service]) + '</small><strong>' + Number(result.counts?.[service] || 0) + '</strong></div>').join("");
    const contractNotes = [
      result.contractTypeComment ? '<div class="contract-note"><strong>Note interne — direction</strong><p>' + safe(result.contractTypeComment) + '</p></div>' : '',
      result.vehicleTypesComment ? '<div class="contract-note"><strong>Note complémentaire — usage futur</strong><p>' + safe(result.vehicleTypesComment) + '</p></div>' : '',
    ].join("");
    const invoicePrice = Number.isSafeInteger(result.invoicePrice) ? '<p class="service-invoice-price">Prix de la facture : <strong>' + result.invoicePrice.toLocaleString("fr-FR") + ' $</strong></p>' : '';
    const members = Array.isArray(result.members) ? result.members : [];
    const options = members.map((member) => {
      const memberId = member.id || member.employeeNumber;
      const identity = member.lastName + ' ' + member.firstName + (member.employeeNumber ? ' · ID ' + member.employeeNumber : '');
      return '<option value="' + safe(memberId) + '"' + (result.preselectedMemberId === memberId ? ' selected' : '') + '>' + safe(identity) + '</option>';
    }).join("");
    const matchedMembers = Array.isArray(result.matchingMembers) ? result.matchingMembers : [];
    const matchNotice = matchedMembers.length ? '<p class="service-result-match">Membre trouvé : ' + matchedMembers.map((member) => '<strong>' + safe(member.firstName + ' ' + member.lastName + (member.employeeNumber ? ' · ID ' + member.employeeNumber : '')) + '</strong>').join(", ") + '</p>' : '';
    const target = members.length ? '<details class="usage-target" open><summary>Membres du groupe (' + members.length + ')</summary><label class="usage-member-filter">Rechercher un membre<input class="member-search-filter" type="search" autocomplete="off" placeholder="Nom, prénom ou ID unique"></label><small class="member-search-feedback">' + members.length + ' membre(s) dans cette liste.</small><label>Membre concerné<select name="memberId" required><option value="">Choisir un membre</option>' + options + '</select></label></details>' : result.restricted ? '<p class="restricted-message">Ce contrat est limité à des membres précis. La direction doit ajouter leur liste avant d’enregistrer une prestation.</p>' : '<p class="restricted-message">Aucune liste de membres : les prestations seront comptées au nom du groupe.</p>';
    const canRecordUsage = members.length > 0 || !result.restricted;
    const actions = canRecordUsage ? services.map((service) => '<button class="button usage-add" type="button" data-service="' + service + '" data-result-index="' + index + '">+ ' + safe(SERVICE_LABELS[service]) + '</button>').join("") : '';
    const serviceEditor = canManageServices ? '<details class="partner-service-manager"><summary>Ajouter / enlever des prestations</summary><form class="partner-service-form" data-id="' + safe(result.id) + '"><div>' + Object.entries(SERVICE_LABELS).map(([key, label]) => '<label><input type="checkbox" name="services" value="' + key + '"' + (services.includes(key) ? ' checked' : '') + '><span>' + safe(label) + '</span></label>').join("") + '</div><button class="file-button" type="submit">Enregistrer</button></form></details>' : '';
    const recent = (result.recent || []).length ? '<div class="usage-history"><h3>Prestations enregistrées cette semaine</h3><ul>' + result.recent.map((event) => '<li><strong>' + safe(event.memberName) + '</strong><span>' + (event.employeeNumber ? 'ID ' + safe(event.employeeNumber) + ' · ' : '') + safe(result.name) + ' · ' + safe(SERVICE_LABELS[event.service] || event.service) + '</span><small>' + safe(new Date(event.createdAt).toLocaleString("fr-FR")) + ' · saisi par ' + safe(event.actorName) + '</small>' + (canRemove ? '<button class="remove-link usage-remove" type="button" data-event-id="' + safe(event.id) + '" data-service="' + safe(event.service) + '">Retirer cette prestation</button>' : '') + '</li>').join("") + '</ul></div>' : '';
    return '<article class="service-result-card" data-contract-id="' + safe(result.id) + '"><div class="service-result-heading"><div><div class="contract-kind">' + safe(result.category === "entreprise" ? "Entreprise" : "Famille / Groupe") + '</div><h3>' + safe(result.name) + '</h3></div><span class="usage-week-tag">' + safe(document.querySelector("#usage-week").textContent) + '</span></div>' + matchNotice + invoicePrice + contractNotes + '<div class="contract-services">' + pills + '</div><p class="service-result-intro">Prestations prévues au contrat</p>' + serviceEditor + target + '<div class="usage-counters">' + counters + '</div><div class="usage-actions">' + (canRecord ? actions : '') + '</div>' + recent + '</article>';
  }).join("");
}

function closeSuggestions() {
  suggestionsElement.hidden = true;
  searchInput.setAttribute("aria-expanded", "false");
  searchInput.removeAttribute("aria-activedescendant");
  highlightedSuggestion = -1;
  matchingResults = [];
}

function renderSuggestions(results, { open = true } = {}) {
  matchingResults = results;
  const signature = JSON.stringify(results.map((result) => ({
    id: result.id,
    name: result.name,
    category: result.category,
    services: result.services,
    members: result.members,
    matchingMembers: result.matchingMembers,
  })));
  if (signature !== lastSuggestionSignature) {
    highlightedSuggestion = -1;
    searchInput.removeAttribute("aria-activedescendant");
    if (!results.length) {
      suggestionsElement.innerHTML = '<div class="partner-suggestion-empty">Aucun contrat ni membre correspondant.</div>';
    } else {
      suggestionsElement.innerHTML = results.map((result, index) => {
        const members = Array.isArray(result.members) ? result.members : [];
        const matchedMembers = Array.isArray(result.matchingMembers) ? result.matchingMembers : [];
        const serviceSummary = (result.services || []).map((service) => SERVICE_LABELS[service]).filter(Boolean).join(" · ");
        const memberHint = matchedMembers.length ? '<span class="partner-suggestion-match">Membre : ' + matchedMembers.map((member) => safe(member.firstName + ' ' + member.lastName + (member.employeeNumber ? ' · ID ' + member.employeeNumber : ''))).join(", ") + '</span>' : '<span class="partner-suggestion-match">' + (members.length ? members.length + ' membre(s) inscrit(s)' : 'Aucune liste nominative') + '</span>';
        return '<button id="partner-suggestion-' + index + '" class="partner-suggestion" type="button" role="option" aria-selected="false" data-index="' + index + '"><strong>' + safe(result.name) + '</strong><small>' + safe(result.category === "entreprise" ? "Entreprise" : "Famille / Groupe") + (serviceSummary ? ' · ' + safe(serviceSummary) : '') + '</small>' + memberHint + '</button>';
      }).join("");
    }
    lastSuggestionSignature = signature;
  }
  suggestionsElement.hidden = !open;
  searchInput.setAttribute("aria-expanded", String(open));
}

function selectSuggestion(index) {
  const result = matchingResults[index];
  if (!result) return;
  selectedContractId = result.id;
  clearSearchButton.hidden = !searchInput.value;
  closeSuggestions();
  renderResults([result]);
  showNotice("");
}

function moveSuggestionHighlight(direction) {
  if (!matchingResults.length) return;
  highlightedSuggestion = (highlightedSuggestion + direction + matchingResults.length) % matchingResults.length;
  suggestionsElement.querySelectorAll(".partner-suggestion").forEach((option, index) => {
    const active = index === highlightedSuggestion;
    option.classList.toggle("active", active);
    option.setAttribute("aria-selected", String(active));
  });
  searchInput.setAttribute("aria-activedescendant", "partner-suggestion-" + highlightedSuggestion);
}

async function searchPartners({ refreshSelected = false, showSuggestions = true, background = false } = {}) {
  const query = searchInput.value.trim();
  const requestSequence = ++searchSequence;
  if (query.length < 2) {
    matchingResults = [];
    closeSuggestions();
    renderResults([]);
    resultsElement.innerHTML = '<div class="empty-row">Saisis au moins deux caractères pour rechercher un partenaire.</div>';
    return;
  }
  if (!background && !refreshSelected) resultsElement.innerHTML = '<div class="empty-row">Sélectionne un partenaire dans les suggestions.</div>';
  try {
    const data = await api("/api/management/employees?resource=usage&q=" + encodeURIComponent(query));
    if (requestSequence !== searchSequence || query !== searchInput.value.trim()) return;
    const displayName = data.employee.name || [data.employee.firstName, data.employee.lastName].filter(Boolean).join(" ") || "Compte connecté";
    const accountName = document.querySelector("#garage-employee-name");
    if (accountName.textContent !== displayName) accountName.textContent = displayName;
    document.querySelector("#usage-week").textContent = data.week;
    if (refreshSelected && selectedContractId) {
      const selected = data.results.find((result) => result.id === selectedContractId);
      if (selected) {
        const previous = lastResults.find((result) => result.id === selected.id);
        if (previous?.preselectedMemberId && selected.members.some((member) => (member.id || member.employeeNumber) === previous.preselectedMemberId)) {
          selected.preselectedMemberId = previous.preselectedMemberId;
          selected.matchingMembers = previous.matchingMembers || [];
        }
        closeSuggestions();
        renderResults([selected]);
      } else {
        selectedContractId = "";
        renderResults([]);
      }
    } else renderSuggestions(data.results, { open: showSuggestions });
    showNotice("");
  } catch (error) {
    if (requestSequence !== searchSequence) return;
    closeSuggestions();
    resultsElement.innerHTML = '<div class="empty-row">' + safe(error.message) + '</div>';
    showNotice(error.message, true);
  }
}

document.querySelector("#service-search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  clearTimeout(searchTimer);
  if (matchingResults.length) selectSuggestion(highlightedSuggestion >= 0 ? highlightedSuggestion : 0);
  else searchPartners();
});
searchInput.addEventListener("input", () => {
  selectedContractId = "";
  clearSearchButton.hidden = !searchInput.value;
  lastResults = [];
  lastResultsSignature = "";
  lastSuggestionSignature = "";
  closeSuggestions();
  resultsElement.innerHTML = searchInput.value.trim().length >= 2
    ? '<div class="empty-row">Recherche des contrats et des membres…</div>'
    : '<div class="empty-row">Saisis au moins deux caractères pour rechercher un partenaire.</div>';
  clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => searchPartners(), 250);
});
clearSearchButton.addEventListener("click", () => {
  searchInput.value = "";
  selectedContractId = "";
  lastResults = [];
  lastResultsSignature = "";
  lastSuggestionSignature = "";
  clearSearchButton.hidden = true;
  closeSuggestions();
  renderResults([]);
  resultsElement.innerHTML = '<div class="empty-row">Saisis au moins deux caractères pour rechercher un partenaire.</div>';
  showNotice("");
  searchInput.focus();
});
searchInput.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown") { event.preventDefault(); moveSuggestionHighlight(1); }
  else if (event.key === "ArrowUp") { event.preventDefault(); moveSuggestionHighlight(-1); }
  else if (event.key === "Escape") closeSuggestions();
});
suggestionsElement.addEventListener("click", (event) => {
  const option = event.target.closest(".partner-suggestion");
  if (option) selectSuggestion(Number(option.dataset.index));
});
document.addEventListener("pointerdown", (event) => {
  if (!event.target.closest(".service-search-form")) closeSuggestions();
});
resultsElement.addEventListener("click", async (event) => {
  const removeButton = event.target.closest(".usage-remove");
  if (removeButton) {
    const card = removeButton.closest(".service-result-card");
    if (!card || !confirm("Retirer cette prestation du compteur hebdomadaire ?")) return;
    removeButton.disabled = true;
    try {
      await api("/api/management/employees?resource=usage", { method: "DELETE", body: JSON.stringify({ contractId: card.dataset.contractId, eventId: removeButton.dataset.eventId }) });
      showNotice(SERVICE_LABELS[removeButton.dataset.service] + " retirée du compteur de " + card.querySelector(".service-result-heading h3").textContent + ".");
      await searchPartners({ refreshSelected: true });
    } catch (error) { showNotice(error.message, true); removeButton.disabled = false; }
    return;
  }
  const button = event.target.closest(".usage-add");
  if (!button) return;
  const result = lastResults[Number(button.dataset.resultIndex)];
  if (!result) return;
  const card = button.closest(".service-result-card");
  const memberId = card.querySelector('[name="memberId"]')?.value;
  const member = memberId ? result.members.find((item) => (item.id || item.employeeNumber) === memberId) : null;
  if (result.members.length && !member) { showNotice("Choisis un membre dans la liste du partenaire.", true); return; }
  button.disabled = true;
  try {
    await api("/api/management/employees?resource=usage", { method: "POST", body: JSON.stringify({ contractId: result.id, service: button.dataset.service, memberId: memberId || "" }) });
    showNotice(SERVICE_LABELS[button.dataset.service] + " enregistrée pour " + (member ? member.firstName + " " + member.lastName + (member.employeeNumber ? " (ID " + member.employeeNumber + ")" : "") : result.name) + ".");
    await searchPartners({ refreshSelected: true });
  } catch (error) { showNotice(error.message, true); }
  finally { button.disabled = false; }
});

resultsElement.addEventListener("input", (event) => {
  const filter = event.target.closest(".member-search-filter");
  if (!filter) return;
  const target = filter.closest(".usage-target");
  const select = target.querySelector('[name="memberId"]');
  const feedback = target.querySelector(".member-search-feedback");
  const tokens = normalizedSearch(filter.value).split(/\s+/).filter(Boolean);
  const options = [...select.options].slice(1);
  let visibleCount = 0;
  for (const option of options) {
    const text = normalizedSearch(option.textContent);
    const matches = tokens.every((token) => text.includes(token));
    option.hidden = !matches;
    if (matches) visibleCount += 1;
  }
  if (select.selectedOptions[0]?.hidden) select.value = "";
  feedback.textContent = visibleCount
    ? visibleCount + " membre(s) correspondant(s)."
    : "Aucun membre trouvé. Vérifie l’orthographe ou efface le filtre.";
});

resultsElement.addEventListener("submit", async (event) => {
  const form = event.target.closest(".partner-service-form");
  if (!form) return;
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  const contract = lastResults.find((result) => result.id === form.dataset.id);
  const services = [...form.querySelectorAll('input[name="services"]:checked')].map((input) => input.value);
  if (!contract || !services.length) { showNotice("Garde au moins une prestation autorisée.", true); return; }
  button.disabled = true;
  try {
    const data = await api("/api/management/employees/" + encodeURIComponent(contract.id) + "?resource=service-options", { method: "PATCH", body: JSON.stringify({ services }) });
    lastResults = lastResults.map((result) => result.id === contract.id ? { ...result, services: data.contract.services } : result);
    renderResults(lastResults);
    showNotice("Prestations autorisées mises à jour pour " + data.contract.name + ".");
  } catch (error) { showNotice(error.message, true); button.disabled = false; }
});

window.addEventListener("harmony:refresh", () => {
  if (document.visibilityState !== "visible" || searchInput.value.trim().length < 2) return;
  if (!selectedContractId && suggestionsElement.hidden) return;
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => searchPartners({ refreshSelected: Boolean(selectedContractId), showSuggestions: !suggestionsElement.hidden, background: true }), 200);
});

window.addEventListener("harmony:access-updated", () => renderResults(lastResults));

Promise.resolve(window.siteAccessReady).then((access) => {
  if (access?.tabs?.includes("services")) searchPartners();
});

