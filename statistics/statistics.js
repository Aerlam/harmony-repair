const SERVICE_LABELS = { repair: "Réparation", displacement: "Dépannage", impound: "Fourrière" };
const SERVICE_ORDER = ["repair", "displacement", "impound"];
const contractElement = document.querySelector("#contract-statistics");
const employeeElement = document.querySelector("#employee-statistics");
const noticeElement = document.querySelector("#statistics-notice");
const weekElement = document.querySelector("#statistics-week");
let lastSignature = "";
let refreshTimer;

function node(tag, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== "") element.textContent = text;
  return element;
}

function showNotice(message, error = false) {
  noticeElement.textContent = message;
  noticeElement.classList.toggle("error", error);
  noticeElement.hidden = !message;
}

function countRow(counts) {
  const container = node("div", "statistics-service-counts");
  for (const service of SERVICE_ORDER) {
    const item = node("span");
    item.append(document.createTextNode(`${SERVICE_LABELS[service]} `));
    item.append(node("strong", "", String(Number(counts?.[service] || 0))));
    container.append(item);
  }
  return container;
}

function cardSummary(title, subtitle, counts, tag = "") {
  const summary = node("summary");
  const titleBlock = node("span", "statistics-title");
  titleBlock.append(node("strong", "", title));
  if (subtitle) titleBlock.append(node("small", "", subtitle));
  if (tag) titleBlock.append(node("small", "statistics-partner-tag", tag));
  summary.append(titleBlock);
  for (const service of SERVICE_ORDER) {
    const metric = node("span", "statistics-number");
    metric.append(node("small", "", SERVICE_LABELS[service]));
    metric.append(node("strong", "", String(Number(counts?.[service] || 0))));
    summary.append(metric);
  }
  summary.append(node("span", "statistics-chevron", "⌄"));
  return summary;
}

function memberRows(members) {
  if (!members.length) {
    const empty = node("div", "statistics-empty", "Aucun détail nominatif pour cette semaine.");
    return empty;
  }
  const list = node("div", "statistics-details");
  for (const member of members) {
    const row = node("div", "statistics-detail-row");
    const person = node("span", "statistics-detail-person");
    person.append(node("strong", "", member.name || "Membre non renseigné"));
    if (member.employeeNumber) person.append(node("small", "", `ID unique ${member.employeeNumber}`));
    row.append(person, countRow(member.counts));
    list.append(row);
  }
  return list;
}

function renderContracts(contracts) {
  contractElement.replaceChildren();
  if (!contracts.length) {
    contractElement.append(node("div", "statistics-empty", "Aucun contrat partenaire enregistré."));
    return;
  }
  for (const contract of contracts) {
    const card = node("details", "statistics-card");
    card.append(cardSummary(contract.name, "Prestations cette semaine", contract.counts, contract.category === "entreprise" ? "Entreprise" : "Famille / Groupe"));
    card.append(memberRows(contract.members || []));
    contractElement.append(card);
  }
}

function renderEmployeeDetails(details) {
  const container = node("div", "statistics-details");
  if (!details?.length) {
    container.append(node("div", "statistics-empty", "Aucune prestation enregistrée cette semaine."));
    return container;
  }
  for (const partner of details) {
    const row = node("details", "statistics-card");
    row.append(cardSummary(partner.name, "Prestations attribuées à ce contrat", partner.counts));
    const sublist = node("div", "statistics-sublist");
    for (const member of partner.members || []) {
      const detail = node("div", "statistics-detail-row");
      const person = node("span", "statistics-detail-person");
      person.append(node("strong", "", member.name || "Prestation au nom du groupe"));
      if (member.employeeNumber) person.append(node("small", "", `ID unique ${member.employeeNumber}`));
      detail.append(person, countRow(member.counts));
      sublist.append(detail);
    }
    row.append(sublist);
    container.append(row);
  }
  return container;
}

function renderEmployees(employees) {
  employeeElement.replaceChildren();
  document.querySelector("#mechanic-count").textContent = String(employees.length);
  if (!employees.length) {
    employeeElement.append(node("div", "statistics-empty", "Aucun mécanicien n’est enregistré dans l’onglet Employés."));
    return;
  }
  for (const employee of employees) {
    const card = node("details", "statistics-card");
    const subtitle = `${employee.garageRole} · ID ${employee.employeeNumber || "non renseigné"}`;
    card.append(cardSummary(`${employee.firstName} ${employee.lastName}`, subtitle, employee.counts));
    const details = renderEmployeeDetails(employee.details);
    if (!employee.discordLinked) {
      const warning = node("p", "statistics-hint statistics-warning", "Aucun ID Discord lié à cette fiche : les saisies de ce compte ne peuvent pas encore être associées au mécanicien.");
      warning.style.margin = "0 12px 12px";
      details.prepend(warning);
    }
    card.append(details);
    employeeElement.append(card);
  }
}

function renderUnassigned(unassigned) {
  const section = document.querySelector("#unassigned-section");
  section.hidden = !unassigned;
  if (!unassigned) return;
  document.querySelector("#unassigned-title").textContent = unassigned.label;
  document.querySelector("#unassigned-statistics").replaceChildren(renderEmployeeDetails(unassigned.details));
}

async function loadStatistics({ background = false } = {}) {
  try {
    const response = await fetch("/api/management/employees?resource=statistics", {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (response.status === 401) {
      location.assign("/login/?next=%2Fstatistics%2F");
      return;
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (data.error === "tab_access_required" || response.status === 403) throw new Error("Ton rôle n’a pas accès à l’onglet Statistiques. La direction peut modifier les permissions par rôle.");
      throw new Error("Les statistiques sont momentanément indisponibles. Réessaie dans quelques instants.");
    }
    const signature = JSON.stringify(data);
    weekElement.textContent = data.week || "Semaine en cours";
    if (signature !== lastSignature) {
      lastSignature = signature;
      renderContracts(data.contracts || []);
      renderEmployees(data.employees || []);
      renderUnassigned(data.unassigned || null);
    }
    showNotice("");
  } catch (error) {
    if (!background || !lastSignature) showNotice(error.message, true);
  }
}

window.addEventListener("harmony:refresh", (event) => {
  if (document.visibilityState !== "visible" || !["local-change", "another-tab", "tab-visible", "periodic-sync"].includes(event.detail?.source)) return;
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => loadStatistics({ background: true }), 250);
});

Promise.resolve(window.siteAccessReady).then((access) => {
  if (access?.tabs?.includes("statistics")) loadStatistics();
});
