const roleLabels = {
  Patron: "Patron",
  "Co-patron": "Co-patronne",
  DRH: "DRH",
  RH: "RH",
  "Chef d’atelier": "Cheffe d’atelier",
  "Mécano confirmé": "Mécano confirmé",
  Mécano: "Mécano",
  "Mécano apprenti": "Apprenti",
  Stagiaire: "Stagiaire",
  "Apprenti CP": "Apprenti CP",
};

const rolePicker = document.querySelector("#permission-role");
const roleTitle = document.querySelector("#permission-role-title");
const cardsElement = document.querySelector("#permission-cards");
const noticeElement = document.querySelector("#permissions-notice");
const saveButton = document.querySelector("#save-permissions");
let roles = [];
let tabs = [];
let permissions = {};
let initialPermissions = "";

function showNotice(message, isError = false) {
  noticeElement.textContent = message;
  noticeElement.classList.toggle("error", isError);
  noticeElement.hidden = !message;
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    ...options,
    headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}) },
  });
  if (response.status === 401) {
    location.assign("/login/?next=%2Fpermissions%2F");
    throw new Error("Connexion Discord requise.");
  }
  const data = await response.json().catch(() => ({}));
  const messages = {
    permission_manager_required: "Cet onglet est réservé à l’owner, au Patron et à la Co-patronne.",
    invalid_role_permissions: "Les permissions envoyées ne sont pas valides.",
    storage_unavailable: "Le stockage est momentanément indisponible.",
  };
  if (!response.ok) throw new Error(messages[data.error] || "Une erreur est survenue. Réessaie.");
  return data;
}

function isDirty() {
  return JSON.stringify(permissions) !== initialPermissions;
}

function updateSaveButton() {
  saveButton.disabled = !isDirty();
  saveButton.textContent = isDirty() ? "Enregistrer les changements" : "Permissions enregistrées";
}

function makeToggle(label, checked, attributes, className) {
  const wrapper = document.createElement("label");
  wrapper.className = className;
  const text = document.createElement("span");
  text.textContent = label;
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked === true;
  for (const [key, value] of Object.entries(attributes)) input.dataset[key] = value;
  wrapper.append(text, input);
  return wrapper;
}

function renderRole() {
  const role = rolePicker.value;
  const label = roleLabels[role] || role;
  roleTitle.textContent = "Permissions · " + label;
  cardsElement.replaceChildren();

  for (const tab of tabs) {
    const tabPermissions = permissions[role]?.[tab.key] || {};
    const card = document.createElement("article");
    card.className = "permission-tab-card";
    const heading = document.createElement("div");
    heading.className = "permission-tab-heading";
    const titleBlock = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = tab.label;
    const hint = document.createElement("small");
    hint.textContent = "L’onglet doit être accessible pour utiliser ses actions.";
    titleBlock.append(title, hint);
    heading.append(titleBlock, makeToggle("Accès à l’onglet", tabPermissions.view, { role, tab: tab.key, action: "view" }, "permission-view-toggle"));

    const actionList = document.createElement("div");
    actionList.className = "permission-actions";
    for (const action of tab.actions) {
      if (action.key === "view") continue;
      actionList.append(makeToggle(action.label, tabPermissions[action.key], { role, tab: tab.key, action: action.key }, "permission-action"));
    }
    card.append(heading, actionList);
    cardsElement.append(card);
  }
  updateSaveButton();
}

function fillRolePicker() {
  rolePicker.replaceChildren();
  for (const role of roles) {
    const option = document.createElement("option");
    option.value = role;
    option.textContent = roleLabels[role] || role;
    rolePicker.append(option);
  }
  rolePicker.disabled = false;
  renderRole();
}

rolePicker.addEventListener("change", renderRole);
cardsElement.addEventListener("change", (event) => {
  const input = event.target.closest("input[data-role][data-tab][data-action]");
  if (!input) return;
  permissions[input.dataset.role][input.dataset.tab][input.dataset.action] = input.checked;
  showNotice("");
  updateSaveButton();
});

saveButton.addEventListener("click", async () => {
  rolePicker.disabled = true;
  const toggles = [...cardsElement.querySelectorAll("input[type=checkbox]")];
  toggles.forEach((input) => { input.disabled = true; });
  saveButton.disabled = true;
  try {
    const data = await api("/api/management/employees?resource=permissions", {
      method: "PUT",
      body: JSON.stringify({ permissions }),
    });
    permissions = data.permissions;
    initialPermissions = JSON.stringify(permissions);
    renderRole();
    showNotice("Les permissions ont été enregistrées et sont actives pour le garage.");
  } catch (error) {
    showNotice(error.message, true);
    updateSaveButton();
  } finally {
    rolePicker.disabled = false;
    toggles.forEach((input) => { input.disabled = false; });
    updateSaveButton();
  }
});

async function loadPermissions() {
  const access = await window.siteAccessReady;
  if (!access?.tabs?.includes("permissions")) {
    cardsElement.textContent = "Accès réservé à l’owner, au Patron et à la Co-patronne.";
    return;
  }
  document.querySelector("#permission-user-name").textContent = access.user?.name || "Direction";
  const data = await api("/api/management/employees?resource=permissions");
  roles = data.roles;
  tabs = data.tabs;
  permissions = data.permissions;
  initialPermissions = JSON.stringify(permissions);
  fillRolePicker();
}

loadPermissions().catch((error) => {
  cardsElement.textContent = error.message || "Impossible de charger les permissions.";
  showNotice(error.message || "Impossible de charger les permissions.", true);
});
