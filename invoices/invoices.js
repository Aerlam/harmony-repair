const form = document.querySelector("#invoice-form");
const linesElement = document.querySelector("#invoice-lines");
const previewLines = document.querySelector("#preview-lines");
const notice = document.querySelector("#invoice-notice");
const downloadButton = document.querySelector("#download-invoice");
const money = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const SERVICE_CATEGORIES = [
  ["standard", "Prestations et produits du garage"],
  ["group", "Familles et groupes"],
  ["business", "Entreprises"],
];
const MANUAL_OPTION = "__manual__";
let catalogItems = [];
let canManageCatalog = false;
let canGenerate = false;
let refreshTimer;

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("fr-FR").format(date);
}

function formatMoney(value) {
  return `${money.format(Number.isFinite(value) ? value : 0)} $`;
}

function populateServiceSelect(select, selectedValue = select.value) {
  select.replaceChildren();
  const blank = document.createElement("option");
  blank.value = "";
  blank.textContent = "Choisir une option";
  select.append(blank);
  for (const [category, label] of SERVICE_CATEGORIES) {
    const items = catalogItems.filter((item) => item.category === category);
    if (!items.length) continue;
    const group = document.createElement("optgroup");
    group.label = label;
    for (const item of items) {
      const option = document.createElement("option");
      option.value = item.id;
      const unit = item.id.endsWith("-member")
        ? item.category === "group" ? " / membre / semaine" : " / employé / semaine"
        : item.id.includes("-flat-") ? " / forfait" : "";
      const price = item.unitPrice === null ? "Tarif à saisir" : `${formatMoney(item.unitPrice)}${unit}`;
      option.textContent = `${item.name} · ${price}`;
      group.append(option);
    }
    select.append(group);
  }
  const manual = document.createElement("option");
  manual.value = MANUAL_OPTION;
  manual.textContent = "Autre prestation (saisie manuelle)";
  select.append(manual);
  if (selectedValue && ![...select.options].some((option) => option.value === selectedValue)) {
    const removed = document.createElement("option");
    removed.value = selectedValue;
    removed.textContent = "Prestation retirée (ligne déjà en cours)";
    select.append(removed);
  }
  select.value = selectedValue;
}

function createLine() {
  const row = document.createElement("div");
  row.className = "invoice-line-row";

  const option = document.createElement("select");
  option.className = "line-option";
  option.required = true;
  option.setAttribute("aria-label", "Choisir une prestation ou un produit");
  populateServiceSelect(option, "");

  const quantity = document.createElement("input");
  quantity.className = "line-quantity";
  quantity.type = "number";
  quantity.min = "1";
  quantity.max = "9999";
  quantity.step = "1";
  quantity.value = "1";
  quantity.required = true;
  quantity.setAttribute("aria-label", "Quantité");

  const description = document.createElement("input");
  description.className = "line-description";
  description.type = "text";
  description.maxLength = 120;
  description.placeholder = "Désignation";
  description.required = true;
  description.setAttribute("aria-label", "Désignation de la ligne");

  const price = document.createElement("input");
  price.className = "line-price";
  price.type = "number";
  price.min = "0";
  price.max = "1000000000";
  price.step = "0.01";
  price.placeholder = "0";
  price.required = true;
  price.setAttribute("aria-label", "Prix unitaire hors taxes en dollars");

  const remove = document.createElement("button");
  remove.className = "remove-link line-remove";
  remove.type = "button";
  remove.textContent = "Retirer";
  remove.setAttribute("aria-label", "Retirer cette ligne de facture");
  row.append(option, quantity, description, price, remove);
  linesElement.append(row);
  return row;
}

function setNotice(message, error = false) {
  notice.textContent = message;
  notice.classList.toggle("error", error);
  notice.hidden = !message;
}

function readLines() {
  return [...linesElement.querySelectorAll(".invoice-line-row")].map((row) => {
    const quantity = Number(row.querySelector(".line-quantity").value);
    const price = Number(row.querySelector(".line-price").value);
    return {
      option: row.querySelector(".line-option").value,
      quantity,
      description: row.querySelector(".line-description").value.trim(),
      price,
      amount: quantity * price,
    };
  }).filter((line) => line.description && Number.isFinite(line.quantity) && Number.isFinite(line.price));
}

function invoiceData() {
  const values = Object.fromEntries(new FormData(form));
  const lines = readLines();
  const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
  const vatRate = Number(values.vatRate || 0);
  const vatAmount = subtotal * vatRate / 100;
  return { ...values, lines, subtotal, vatRate, vatAmount, total: subtotal + vatAmount };
}

function updatePreview() {
  const data = invoiceData();
  const setText = (key, value, fallback = "—") => {
    const element = document.querySelector(`[data-preview="${key}"]`);
    if (element) element.textContent = value || fallback;
  };
  setText("issuer", data.issuer);
  setText("issuerAddress", data.issuerAddress, "4th St., Roxwood");
  setText("billTo", data.billTo, "Nom du client");
  setText("sentTo", data.sentTo, "—");
  setText("invoiceNumber", data.invoiceNumber);
  setText("issueDate", formatDate(data.issueDate));
  setText("dueDate", formatDate(data.dueDate));
  setText("subtotal", formatMoney(data.subtotal));
  setText("vatLabel", `${data.vatRate} %`);
  setText("vatAmount", formatMoney(data.vatAmount));
  setText("total", formatMoney(data.total));
  setText("paymentTerms", data.paymentTerms, "À préciser.");
  setText("paymentDetails", data.paymentDetails, "");

  previewLines.replaceChildren();
  if (!data.lines.length) {
    const empty = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 4;
    cell.textContent = "Ajoute une prestation pour commencer";
    empty.append(cell);
    previewLines.append(empty);
    return;
  }
  for (const line of data.lines) {
    const row = document.createElement("tr");
    for (const value of [String(line.quantity), line.description, formatMoney(line.price), formatMoney(line.amount)]) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    previewLines.append(row);
  }
}

function setOption(row, value) {
  const description = row.querySelector(".line-description");
  const price = row.querySelector(".line-price");
  if (value === MANUAL_OPTION) {
    description.value = "";
    description.readOnly = false;
    price.value = "";
    price.readOnly = false;
    description.classList.remove("readonly-field");
    price.classList.remove("readonly-field");
    description.focus();
    return;
  }
  const selected = catalogItems.find((item) => item.id === value);
  if (!selected) return;
  description.value = selected.name;
  description.readOnly = true;
  description.classList.toggle("readonly-field", description.readOnly);
  price.value = selected.unitPrice === null ? "" : String(selected.unitPrice);
  price.readOnly = false;
  price.classList.remove("readonly-field");
  if (selected.unitPrice === null) price.focus();
}

function setInitialValues() {
  const today = new Date();
  const due = new Date(today);
  due.setDate(due.getDate() + 7);
  form.elements.issueDate.value = localDate(today);
  form.elements.dueDate.value = localDate(due);
  form.elements.invoiceNumber.value = "00001";
  createLine();
  updatePreview();
}

async function requestApi(url, method = "GET", body) {
  const response = await fetch(url, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (response.status === 401) {
    location.assign("/login/?next=%2Finvoices%2F");
    throw new Error("Connexion Discord requise.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const messages = {
      action_access_required: "Ton grade n’a pas l’autorisation d’effectuer cette action.",
      tab_access_required: "Ton grade n’a pas accès à l’onglet Factures.",
      invalid_invoice_catalog: "Vérifie le nom, la catégorie et le tarif de la prestation.",
      invoice_number_limit: "La limite de numérotation des commandes est atteinte.",
      storage_unavailable: "Le stockage partagé est momentanément indisponible.",
      invalid_origin: "La demande a été refusée. Recharge la page et réessaie.",
    };
    throw new Error(messages[data.error] || "Une erreur est survenue. Réessaie.");
  }
  return data;
}

function renderCatalogList() {
  const list = document.querySelector("#service-catalog-list");
  list.replaceChildren();
  if (!catalogItems.length) {
    const empty = document.createElement("li");
    empty.className = "catalog-empty";
    empty.textContent = "Le catalogue est vide. Tu peux toujours saisir une ligne personnalisée sur une facture.";
    list.append(empty);
    return;
  }
  for (const [category, categoryLabel] of SERVICE_CATEGORIES) {
    const items = catalogItems.filter((item) => item.category === category);
    for (const item of items) {
      const row = document.createElement("li");
      row.className = "service-catalog-item";
      const details = document.createElement("span");
      const name = document.createElement("strong");
      name.textContent = item.name;
      const meta = document.createElement("small");
      const unit = item.id.endsWith("-member")
        ? item.category === "group" ? " HT / membre / semaine" : " HT / employé / semaine"
        : item.id.includes("-flat-") ? " HT / forfait" : " HT par unité";
      const price = item.unitPrice === null ? "Tarif à saisir sur la facture" : `${formatMoney(item.unitPrice)}${unit}`;
      meta.textContent = `${categoryLabel} · ${price}`;
      details.append(name, meta);
      row.append(details);
      if (canManageCatalog) {
        const remove = document.createElement("button");
        remove.className = "remove-link";
        remove.type = "button";
        remove.dataset.removeCatalogItem = item.id;
        remove.textContent = "Retirer";
        remove.setAttribute("aria-label", `Retirer ${item.name} du catalogue`);
        row.append(remove);
      }
      list.append(row);
    }
  }
}

function refreshLineOptions() {
  for (const select of linesElement.querySelectorAll(".line-option")) {
    populateServiceSelect(select, select.value);
  }
}

async function loadCatalog({ background = false } = {}) {
  try {
    const data = await requestApi("/api/management/employees?resource=invoice-catalog");
    catalogItems = data.items;
    refreshLineOptions();
    renderCatalogList();
    updatePreview();
    if (canGenerate) downloadButton.disabled = false;
    if (!background) setNotice("");
  } catch (error) {
    if (!background || !catalogItems.length) setNotice(error.message, true);
    if (canGenerate) downloadButton.disabled = true;
  }
}

async function saveCatalog(items) {
  const data = await requestApi("/api/management/employees?resource=invoice-catalog", "PUT", { items });
  catalogItems = data.items;
  refreshLineOptions();
  renderCatalogList();
  updatePreview();
  window.dispatchEvent(new CustomEvent("harmony:refresh", { detail: { source: "local-change" } }));
  return data.items;
}

async function loadNextOrderNumber() {
  const data = await requestApi("/api/management/employees?resource=invoice-number");
  form.elements.invoiceNumber.value = data.orderNumber;
  updatePreview();
}

async function reserveOrderNumber() {
  const data = await requestApi("/api/management/employees?resource=invoice-number", "POST", {});
  form.elements.invoiceNumber.value = data.orderNumber;
  updatePreview();
}

linesElement.addEventListener("change", (event) => {
  if (event.target.matches(".line-option")) setOption(event.target.closest(".invoice-line-row"), event.target.value);
  updatePreview();
});
linesElement.addEventListener("input", updatePreview);
linesElement.addEventListener("click", (event) => {
  const button = event.target.closest(".line-remove");
  if (!button) return;
  button.closest(".invoice-line-row").remove();
  if (!linesElement.children.length) createLine();
  updatePreview();
});
document.querySelector("#add-invoice-line").addEventListener("click", () => {
  createLine().querySelector(".line-option").focus();
});
form.addEventListener("input", updatePreview);
form.addEventListener("change", updatePreview);
form.addEventListener("submit", (event) => event.preventDefault());

downloadButton.addEventListener("click", async () => {
  if (!form.reportValidity()) return;
  const data = invoiceData();
  if (!data.lines.length || data.lines.length !== linesElement.children.length) {
    setNotice("Choisis une option et complète chaque ligne avant de télécharger la facture.", true);
    return;
  }
  downloadButton.disabled = true;
  downloadButton.textContent = "Préparation du PDF…";
  try {
    await reserveOrderNumber();
    await window.HarmonyInvoicePdf.download(invoiceData());
    setNotice("La facture PDF a été téléchargée sur ton appareil.");
  } catch {
    setNotice("Le PDF n’a pas pu être généré. Vérifie les informations et réessaie.", true);
  } finally {
    downloadButton.disabled = false;
    downloadButton.textContent = "Télécharger la facture PDF";
  }
});

document.querySelector("#service-catalog-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const catalogForm = event.currentTarget;
  if (!catalogForm.reportValidity()) return;
  const values = new FormData(catalogForm);
  const name = String(values.get("name") || "").trim();
  const rawPrice = String(values.get("unitPrice") || "").trim();
  const item = {
    id: crypto.randomUUID(),
    category: String(values.get("category") || "standard"),
    name,
    unitPrice: rawPrice ? Number(rawPrice) : null,
  };
  try {
    await saveCatalog([...catalogItems, item]);
    catalogForm.reset();
    setNotice("La prestation a été ajoutée au catalogue partagé.");
  } catch (error) { setNotice(error.message, true); }
});

document.querySelector("#service-catalog-list").addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-remove-catalog-item]");
  if (!button || !canManageCatalog) return;
  const item = catalogItems.find((entry) => entry.id === button.dataset.removeCatalogItem);
  if (!item || !window.confirm(`Retirer « ${item.name} » du catalogue ?`)) return;
  button.disabled = true;
  try {
    await saveCatalog(catalogItems.filter((entry) => entry.id !== item.id));
    setNotice("La prestation a été retirée du catalogue partagé.");
  } catch (error) { setNotice(error.message, true); }
});

async function applyPermissions() {
  const access = await window.siteAccessReady;
  if (!access?.tabs?.includes("invoices")) {
    form.hidden = true;
    downloadButton.hidden = true;
    setNotice("Ton compte n’a pas accès à l’onglet Factures.", true);
    return;
  }
  document.querySelector("#invoice-user-name").textContent = access.user?.name || access.role || "Connecté";
  canGenerate = access.kind !== "employee" || access.permissions?.invoices?.generate === true;
  canManageCatalog = access.kind !== "employee" || access.permissions?.invoices?.manageCatalog === true;
  document.querySelector("#service-catalog-panel").hidden = !canManageCatalog;
  await loadCatalog();
  if (!canGenerate) {
    form.hidden = true;
    downloadButton.hidden = true;
    if (!canManageCatalog) setNotice("Ton grade peut consulter l’onglet, mais ne peut pas générer de facture. Demande à la direction de modifier les permissions.", true);
    return;
  }
  try { await loadNextOrderNumber(); }
  catch (error) { downloadButton.disabled = true; setNotice(error.message, true); }
}

window.addEventListener("harmony:refresh", (event) => {
  if (document.visibilityState !== "visible" || !["local-change", "another-tab", "tab-visible", "periodic-sync"].includes(event.detail?.source)) return;
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => loadCatalog({ background: true }), 250);
});

setInitialValues();
Promise.resolve(window.siteAccessReady).then(applyPermissions).catch(() => {
  form.hidden = true;
  downloadButton.hidden = true;
  setNotice("Impossible de vérifier les accès du compte.", true);
});
