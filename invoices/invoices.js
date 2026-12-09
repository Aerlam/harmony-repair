const form = document.querySelector("#invoice-form");
const linesElement = document.querySelector("#invoice-lines");
const previewLines = document.querySelector("#preview-lines");
const notice = document.querySelector("#invoice-notice");
const downloadButton = document.querySelector("#download-invoice");
const money = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const serviceOptions = [
  ["service:repair", "Réparation", 750],
  ["service:impound", "Fourrière", 2000],
  ["service:displacement", "Déplacement / dépannage", 750],
  ["product:repair-kit", "Kit de réparation", 3000],
  ["product:fuel", "Bidon d’essence", 250],
  ["product:cloth", "Chiffon", 50],
  ["contract", "Contrat groupe / famille", null],
  ["custom", "Ligne personnalisée", null],
];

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

function createLine() {
  const row = document.createElement("div");
  row.className = "invoice-line-row";

  const option = document.createElement("select");
  option.className = "line-option";
  option.required = true;
  option.setAttribute("aria-label", "Choisir une prestation ou un produit");
  const blank = document.createElement("option");
  blank.value = "";
  blank.textContent = "Choisir une option";
  option.append(blank);
  for (const [value, label] of serviceOptions) {
    const item = document.createElement("option");
    item.value = value;
    item.textContent = label;
    option.append(item);
  }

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
  setText("issuerAddress", data.issuerAddress, "Adresse du garage");
  setText("billTo", data.billTo, "Nom du client");
  setText("clientAddress", data.clientAddress, "");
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
  const selected = serviceOptions.find(([key]) => key === value);
  const description = row.querySelector(".line-description");
  const price = row.querySelector(".line-price");
  if (!selected) return;
  description.value = selected[1];
  description.readOnly = value !== "custom";
  description.classList.toggle("readonly-field", description.readOnly);
  if (selected[2] !== null) {
    price.value = String(selected[2]);
    price.readOnly = false;
    price.classList.remove("readonly-field");
  } else {
    price.value = "";
    price.readOnly = false;
    price.classList.remove("readonly-field");
    price.focus();
  }
}

function setInitialValues() {
  const today = new Date();
  const due = new Date(today);
  due.setDate(due.getDate() + 7);
  form.elements.issueDate.value = localDate(today);
  form.elements.dueDate.value = localDate(due);
  const dayStamp = localDate(today).replaceAll("-", "");
  const timeStamp = [today.getHours(), today.getMinutes(), today.getSeconds()].map((part) => String(part).padStart(2, "0")).join("");
  form.elements.invoiceNumber.value = `HR-${dayStamp}-${timeStamp}`;
  createLine();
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
    await window.HarmonyInvoicePdf.download(data);
    setNotice("La facture PDF a été téléchargée sur ton appareil.");
  } catch {
    setNotice("Le PDF n’a pas pu être généré. Vérifie les informations et réessaie.", true);
  } finally {
    downloadButton.disabled = false;
    downloadButton.textContent = "Télécharger la facture PDF";
  }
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
  const canGenerate = access.kind !== "employee" || access.permissions?.invoices?.generate === true;
  if (!canGenerate) {
    form.hidden = true;
    downloadButton.hidden = true;
    setNotice("Ton grade peut consulter l’onglet, mais ne peut pas générer de facture. Demande à la direction de modifier les permissions.", true);
  }
}

setInitialValues();
Promise.resolve(window.siteAccessReady).then(applyPermissions).catch(() => {
  form.hidden = true;
  downloadButton.hidden = true;
  setNotice("Impossible de vérifier les accès du compte.", true);
});
