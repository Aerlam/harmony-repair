import { calculatePayroll } from "./calculations.js";

const $ = (selector) => document.querySelector(selector);
const weekInput = $("#week");
const notice = $("#notice");
const money = (value) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(value) + " $";
const hours = (minutes) => Math.floor(minutes / 60) + "h" + String(minutes % 60).padStart(2, "0");
const TYPES = ["Contrat", "Achat", "Dépense déductible", "Autre recette", "Autre dépense"];
const INCOME = new Set(["Contrat", "Autre recette"]);
let data;
let profiles = null;
let active = "summary";
let dirty = false;
let busy = false;
let refreshTimer;

function node(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") element.className = value;
    else if (key === "text") element.textContent = value;
    else if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
    else if (key in element) element[key] = value;
    else element.setAttribute(key, value);
  }
  element.append(...children.filter((child) => child !== null && child !== undefined));
  return element;
}

function field(label, name, value, options = {}) {
  const input = node("input", { name, value: value ?? "", ...options });
  return node("label", { class: "account-field" }, label, input);
}
function selectField(label, name, values, selected) {
  const select = node("select", { name });
  for (const value of values) select.append(node("option", { value, text: value, selected: value === selected }));
  return node("label", { class: "account-field" }, label, select);
}
function button(label, type = "button", className = "button") {
  return node("button", { type, class: className, text: label });
}
function panel(title, description = "") {
  const box = node("div", { class: "panel account-panel" }, node("h2", { text: title }));
  if (description) box.append(node("p", { text: description }));
  return box;
}
function message(value, error = false) {
  notice.textContent = value;
  notice.classList.toggle("error", error);
  notice.hidden = !value;
}
function weekNow() {
  const date = new Date();
  const day = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  day.setUTCDate(day.getUTCDate() + 3 - ((day.getUTCDay() + 6) % 7));
  const year = day.getUTCFullYear();
  const first = new Date(Date.UTC(year, 0, 4));
  const n = 1 + Math.round(((day - first) / 86400000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  return year + "-W" + String(n).padStart(2, "0");
}
function monday(week) {
  const [year, number] = week.split("-W").map(Number);
  const day = new Date(Date.UTC(year, 0, 4));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7) + (number - 1) * 7);
  return day.toISOString().slice(0, 10);
}
async function api(method = "GET", body, section = "week") {
  const query = new URLSearchParams({ resource: "accounting", week: weekInput.value, section });
  const response = await fetch("/api/management/employees?" + query, {
    method, credentials: "same-origin", cache: "no-store",
    headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (response.status === 401) {
    location.assign("/login/?next=%2Faccounting%2F");
    throw new Error("Connexion Discord requise.");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errors = {
      action_access_required: "Ton grade ne permet pas cette action.",
      tab_access_required: "Ton grade ne permet pas l’accès à Compta.",
      invalid_record: "Vérifie les champs et la semaine sélectionnée.",
      invalid_week: "Semaine invalide.",
      employee_not_found: "Cet employé n’existe plus.",
      storage_unavailable: "Le stockage est momentanément indisponible.",
    };
    throw new Error(errors[result.error] || "Impossible de terminer la demande.");
  }
  return result;
}
async function load() {
  const result = await api();
  data = result;
  dirty = false;
  $("#account-content").hidden = false;
  document.querySelector('[data-tab="profiles"]').hidden = !data.actions.viewProfiles;
  if (active === "profiles" && !data.actions.viewProfiles) active = "summary";
  render();
}
async function save(section, payload, method = "POST") {
  if (busy) return;
  busy = true;
  try {
    await api(method, { section, ...payload });
    profiles = null;
    await load();
    if (active === "profiles") await loadProfiles();
    message("Modifications enregistrées.");
  } catch (error) { message(error.message, true); }
  finally { busy = false; }
}
function totals() {
  const income = data.entries.filter((entry) => INCOME.has(entry.type)).reduce((sum, entry) => sum + entry.amount, 0);
  const expense = data.entries.filter((entry) => !INCOME.has(entry.type)).reduce((sum, entry) => sum + entry.amount, 0);
  const salary = data.rows.reduce((sum, row) => sum + row.salary, 0);
  const bonus = data.rows.reduce((sum, row) => sum + row.bonus, 0);
  return { income, expense, salary, bonus, before: data.bank ? data.bank.opening + income - expense : null };
}
function card(label, value) {
  return node("div", { class: "account-card" }, node("span", { text: label }), node("strong", { text: value }));
}
function renderSummary() {
  const t = totals();
  const section = $("#summary");
  section.replaceChildren(node("div", { class: "account-cards" },
    card("Recettes", money(t.income)), card("Dépenses hors paie", money(t.expense)),
    card("Salaires", money(t.salary)), card("Primes", money(t.bonus)),
    card("Solde avant paie", t.before === null ? "À renseigner" : money(t.before)),
    card("Solde après paie", t.before === null ? "À renseigner" : money(t.before - t.salary - t.bonus))));
  const box = panel("Suivi de la semaine", "Les montants proviennent du journal et des lignes de paie enregistrées. Renseigne le solde d’ouverture dans le journal bancaire pour calculer le solde final.");
  const exportButton = button("Exporter la paie en CSV", "button", "account-secondary");
  exportButton.addEventListener("click", () => downloadCsv("paie", [
    ["Employé", "ID unique", "Grade", "Factures", "Runs", "Total quota", "Part employé", "Minutes", "Heures minimum", "Quota minimum", "% salaire", "% prime", "Salaire", "Prime", "Enregistré"],
    ...data.rows.map((r) => [r.name, r.number, r.role, r.invoices, r.runs, r.total, r.employeeShare, r.minutes, r.rule.minHours, r.rule.quota, r.rule.salaryRate * 100, r.rule.bonusRate * 100, r.salary, r.bonus, r.saved ? "Oui" : "Non"]),
  ]));
  box.append(exportButton);
  section.append(box);
}
function downloadCsv(name, rows) {
  const escape = (value) => {
    let str = String(value ?? "");
    if (/^[=+@\-\t\r]/.test(str)) str = "'" + str;
    return '"' + str.replaceAll('"', '""') + '"';
  };
  const blob = new Blob(["\ufeff" + rows.map((row) => row.map(escape).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = node("a", { href: url, download: name + "-" + weekInput.value + ".csv" });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function renderLedger() {
  const section = $("#ledger");
  section.replaceChildren();
  const bank = panel("Compte bancaire", "Le solde d’ouverture correspond au compte avant les mouvements de cette semaine.");
  const form = node("form", { class: "account-form" },
    field("Compte", "label", data.bank?.label || "21121", { required: true, maxLength: 60 }),
    field("Solde d’ouverture ($)", "opening", data.bank?.opening ?? "", { type: "number", step: "0.01", required: true }));
  if (data.actions.manageLedger) {
    form.append(button("Enregistrer le solde", "submit"));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const values = new FormData(form);
      save("bank", { label: values.get("label"), opening: Number(values.get("opening")) });
    });
  } else for (const input of form.querySelectorAll("input")) input.disabled = true;
  bank.append(form);
  section.append(bank);
  const journal = panel("Journal bancaire", "Les contrats et autres recettes augmentent le solde. Les achats et dépenses le diminuent.");
  if (data.actions.manageLedger) {
    const editor = node("div");
    const add = button("Ajouter un mouvement");
    const openEditor = (entry = {}) => {
      const type = selectField("Type", "type", TYPES, entry.type || "Contrat");
      const category = selectField("Activité", "category", Object.keys(data.config.deductions), entry.category || "Garages");
      const labelInput = field("Libellé", "label", entry.label || "", { required: true, maxLength: 150 });
      const labelSelect = selectField("Dépense autorisée", "deduction", [], "");
      const edit = node("form", { class: "account-form" }, type, category, labelInput, labelSelect,
        field("Montant ($)", "amount", entry.amount || "", { type: "number", min: "0.01", step: "0.01", required: true }),
        field("Date", "date", entry.date || monday(weekInput.value), { type: "date", required: true }),
        button("Enregistrer", "submit"));
      const cancel = button("Annuler", "button", "account-secondary");
      cancel.addEventListener("click", () => { editor.replaceChildren(); add.hidden = false; dirty = false; });
      edit.append(cancel);
      const update = () => {
        const deductible = type.querySelector("select").value === "Dépense déductible";
        category.hidden = !deductible;
        labelInput.hidden = deductible;
        labelInput.querySelector("input").disabled = deductible;
        labelSelect.hidden = !deductible;
        const list = labelSelect.querySelector("select");
        const selected = list.value || entry.label;
        list.replaceChildren(...(data.config.deductions[category.querySelector("select").value] || []).map((name) =>
          node("option", { value: name, text: name, selected: name === selected })));
        list.disabled = !deductible;
        list.required = deductible;
      };
      type.querySelector("select").addEventListener("change", update);
      category.querySelector("select").addEventListener("change", update);
      edit.addEventListener("submit", (event) => {
        event.preventDefault();
        const values = new FormData(edit);
        const deductible = values.get("type") === "Dépense déductible";
        save("ledger", { id: entry.id, type: values.get("type"), label: deductible ? values.get("deduction") : values.get("label"),
          category: deductible ? values.get("category") : "", amount: Number(values.get("amount")), date: values.get("date") });
      });
      update();
      editor.replaceChildren(edit);
      add.hidden = true;
    };
    add.addEventListener("click", () => openEditor());
    journal.append(add, editor);
    journal._openEditor = openEditor;
  }
  const table = node("table", { class: "account-table" });
  const head = node("tr");
  for (const label of ["Date", "Type", "Libellé", "Montant", "Actions"]) head.append(node("th", { text: label }));
  const body = node("tbody");
  for (const entry of data.entries) {
    const actions = node("td");
    if (data.actions.manageLedger) {
      const edit = button("Modifier", "button", "account-secondary");
      edit.addEventListener("click", () => journal._openEditor(entry));
      const remove = button("Retirer", "button", "remove-link");
      remove.addEventListener("click", () => { if (confirm("Retirer ce mouvement ?")) save("ledger", { id: entry.id }, "DELETE"); });
      actions.append(edit, remove);
    }
    body.append(node("tr", {}, ...[entry.date, entry.type, entry.label, (INCOME.has(entry.type) ? "+ " : "− ") + money(entry.amount)].map((value) => node("td", { text: value })), actions));
  }
  table.append(node("thead", {}, head), body);
  journal.append(node("div", { class: "account-table-wrap" }, table));
  if (!data.entries.length) journal.append(node("p", { text: "Aucun mouvement enregistré pour cette semaine." }));
  const exportButton = button("Exporter le journal en CSV", "button", "account-secondary");
  exportButton.addEventListener("click", () => downloadCsv("journal", [["Date", "Type", "Libellé", "Montant", "Activité"],
    ...data.entries.map((e) => [e.date, e.type, e.label, e.amount, e.category])]));
  journal.append(exportButton);
  section.append(journal);
}

function renderPayroll() {
  const section = $("#payroll");
  section.replaceChildren();
  const box = panel("Paie du personnel", "Le total du quota additionne factures et runs. Si le quota est atteint, les taux du grade s’appliquent. Sinon, le taux réduit s’applique au salaire et à la prime. Les heures minimum sont indiquées à titre de suivi.");
  for (const row of data.rows) {
    const detail = node("details", { class: "account-row" });
    const label = node("summary", {}, row.name + " · " + row.role,
      node("small", { text: money(row.total) + " · " + (row.quotaMet ? "Quota atteint" : "Quota non atteint") + (row.saved ? "" : " · À saisir") }));
    detail.append(label);
    const output = node("p", { class: "account-muted" });
    const form = node("form", { class: "account-form" },
      field("Factures ($)", "invoices", row.invoices, { type: "number", min: "0", step: "0.01", required: true }),
      field("Runs ($)", "runs", row.runs, { type: "number", min: "0", step: "0.01", required: true }),
      field("Part employé ($)", "employeeShare", row.employeeShare, { type: "number", min: "0", step: "0.01", required: true }),
      field("Heures de service", "hours", row.minutes / 60, { type: "number", min: "0", max: "168", step: "any", required: true }));
    const update = () => {
      const values = new FormData(form);
      const input = { invoices: Number(values.get("invoices")), runs: Number(values.get("runs")), minutes: Math.round(Number(values.get("hours")) * 60) };
      const current = form.elements.useCurrentRules?.checked;
      const rule = current ? data.config.rules[row.currentRole] || row.rule : row.rule;
      const result = calculatePayroll(input, rule, current ? data.config.belowRate : row.belowRate);
      output.textContent = "Total " + money(result.total) + " · Quota " + money(rule.quota) + " · Salaire " + money(result.salary) + " · Prime " + money(result.bonus)
        + " · Service " + hours(input.minutes) + " / " + rule.minHours + "h " + (result.hoursMet ? "✓" : "");
    };
    if (data.actions.managePayroll) {
      if (row.saved && !row.archived) form.append(node("label", { class: "account-check" },
        node("input", { type: "checkbox", name: "useCurrentRules" }), "Appliquer le barème actuel"));
      form.append(button("Enregistrer la paie", "submit"));
      form.addEventListener("input", update);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const values = new FormData(form);
        save("payroll", { employeeId: row.id, invoices: Number(values.get("invoices")), runs: Number(values.get("runs")), employeeShare: Number(values.get("employeeShare")),
          minutes: Math.round(Number(values.get("hours")) * 60), useCurrentRules: values.has("useCurrentRules") });
      });
    } else for (const input of form.querySelectorAll("input")) input.readOnly = true;
    update();
    detail.append(output, form);
    box.append(detail);
  }
  if (!data.rows.length) box.append(node("p", { text: "Aucun employé enregistré." }));
  section.append(box);
}

async function loadProfiles() {
  if (!data.actions.viewProfiles) return;
  if (!profiles) profiles = (await api("GET", undefined, "profiles")).profiles;
  renderProfiles();
}
function renderProfiles() {
  const box = panel("Coordonnées du personnel", "Les téléphones et RIB sont réservés aux comptes disposant du droit de consultation.");
  const byId = new Map((profiles || []).map((p) => [p.employeeId, p]));
  for (const person of data.rows.filter((row) => !row.archived)) {
    const p = byId.get(person.id) || {};
    const detail = node("details", { class: "account-row" }, node("summary", { text: person.name + " · " + person.number }));
    const form = node("form", { class: "account-form" },
      field("Téléphone", "phone", p.phone || "", { maxLength: 40 }),
      field("RIB", "rib", p.rib || "", { maxLength: 80 }),
      field("Date d’entrée", "hired", p.hired || "", { type: "date" }));
    if (data.actions.manageProfiles) {
      form.append(button("Enregistrer", "submit"));
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(form));
        save("profile", { employeeId: person.id, ...values });
      });
    } else for (const input of form.querySelectorAll("input")) input.readOnly = true;
    detail.append(form);
    box.append(detail);
  }
  $("#profiles").replaceChildren(box);
}
function renderRules() {
  const box = panel("Barème par grade", "Les taux s’appliquent aux nouvelles paies. Une paie déjà enregistrée conserve son barème, sauf si tu choisis de le réappliquer. Le document ne précise pas DRH ni Apprenti CP. Leurs valeurs initiales reprennent celles de RH et Apprenti et restent modifiables.");
  const form = node("form");
  form.append(field("Taux si quota non atteint (%)", "belowRate", data.config.belowRate * 100,
    { type: "number", min: "0", max: "100", step: "0.01", required: true }));
  const grid = node("div", { class: "account-rule-grid" });
  const inputs = new Map();
  for (const [role, rule] of Object.entries(data.config.rules)) {
    const group = node("div", { class: "account-rule" }, node("h3", { text: role }),
      field("Salaire (%)", "salaryRate", rule.salaryRate * 100, { type: "number", min: "0", max: "100", step: "0.01", required: true }),
      field("Prime (%)", "bonusRate", rule.bonusRate * 100, { type: "number", min: "0", max: "100", step: "0.01", required: true }),
      field("Quota ($)", "quota", rule.quota, { type: "number", min: "0", step: "0.01", required: true }),
      field("Heures minimum", "minHours", rule.minHours, { type: "number", min: "0", max: "168", step: "1", required: true }));
    inputs.set(role, group);
    grid.append(group);
  }
  form.append(grid);
  if (data.actions.manageRules) {
    form.append(button("Enregistrer le barème", "submit"));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const config = structuredClone(data.config);
      config.belowRate = Number(form.querySelector('[name="belowRate"]').value) / 100;
      for (const [role, group] of inputs) {
        const value = (key) => Number(group.querySelector('[name="' + key + '"]').value);
        config.rules[role] = { salaryRate: value("salaryRate") / 100, bonusRate: value("bonusRate") / 100, quota: value("quota"), minHours: value("minHours") };
      }
      save("settings", { config });
    });
  } else for (const input of form.querySelectorAll("input")) input.readOnly = true;
  box.append(form);
  $("#rules").replaceChildren(box);
}
function renderDeductions() {
  const box = panel("Dépenses déductibles", "Les libellés proposés dans le journal dépendent de l’activité. Une ligne par dépense autorisée.");
  const form = node("form");
  const grid = node("div", { class: "account-deduction-grid" });
  const fields = new Map();
  for (const [category, items] of Object.entries(data.config.deductions)) {
    const area = node("textarea", { rows: 9, value: items.join("\n"), readOnly: !data.actions.manageRules });
    fields.set(category, area);
    grid.append(node("label", { class: "account-field" }, category, area));
  }
  form.append(grid);
  if (data.actions.manageRules) {
    form.append(button("Enregistrer les dépenses autorisées", "submit"));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const config = structuredClone(data.config);
      for (const [category, area] of fields) config.deductions[category] = area.value.split("\n").map((s) => s.trim()).filter(Boolean);
      save("settings", { config });
    });
  }
  box.append(form);
  $("#deductions").replaceChildren(box);
}
function showTab(tab) {
  active = tab;
  for (const item of document.querySelectorAll("[data-tab]")) {
    item.setAttribute("aria-selected", String(item.dataset.tab === tab));
    $("#" + item.dataset.tab).hidden = item.dataset.tab !== tab;
  }
  if (tab === "profiles") loadProfiles().catch((error) => message(error.message, true));
}
function render() {
  renderSummary();
  renderLedger();
  renderPayroll();
  renderRules();
  renderDeductions();
  showTab(active);
}
document.querySelector(".account-tabs").addEventListener("click", (event) => {
  const tab = event.target.closest("[data-tab]");
  if (!tab || !data || tab.dataset.tab === active) return;
  if (dirty && !confirm("Quitter cette section sans enregistrer les modifications ?")) return;
  if (dirty) { dirty = false; render(); }
  showTab(tab.dataset.tab);
});
$("#account-content").addEventListener("input", () => { dirty = true; });
let previousWeek = weekNow();
weekInput.value = previousWeek;
weekInput.addEventListener("change", async () => {
  if (!weekInput.value || dirty && !confirm("Changer de semaine sans enregistrer ?")) { weekInput.value = previousWeek; return; }
  previousWeek = weekInput.value;
  profiles = null;
  try { await load(); message(""); } catch (error) { message(error.message, true); }
});
window.addEventListener("harmony:refresh", () => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    if (!data || busy || dirty || document.querySelector(".account-row[open]")) return;
    try { profiles = null; await load(); } catch { /* Keep the last displayed data. */ }
  }, 400);
});
Promise.resolve(window.siteAccessReady).then(async (access) => {
  if (!access?.tabs?.includes("accounting")) { message("Ton compte n’a pas accès à Compta.", true); return; }
  $("#garage-employee-name").textContent = access.user?.name || "Connecté";
  await load();
}).catch((error) => message(error.message, true));
