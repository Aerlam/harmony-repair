import { get, put } from "@vercel/blob";
import { GARAGE_ROLES } from "./employees.js";

const PATH = "harmony/settings/role-permissions.json";
export const SITE_TABS = ["dashboard", "employees", "contracts", "invoices", "services", "statistics", "accounting"];
export const SITE_TAB_LABELS = {
  dashboard: "Vue d’ensemble",
  employees: "Employés",
  contracts: "Contrats",
  invoices: "Factures",
  services: "Partenaires",
  statistics: "Statistiques",
  accounting: "Compta",
};

export const PERMISSION_ACTIONS = {
  dashboard: [{ key: "view", label: "Ouvrir la vue d’ensemble" }],
  employees: [
    { key: "view", label: "Voir la liste des employés" },
    { key: "viewDocuments", label: "Consulter les pièces des dossiers" },
    { key: "manageRoles", label: "Attribuer ou modifier le grade d’un employé" },
    { key: "create", label: "Créer une fiche" },
    { key: "bulkCreate", label: "Créer des fiches en lot" },
    { key: "edit", label: "Modifier une fiche" },
    { key: "delete", label: "Supprimer une fiche et ses pièces" },
    { key: "manageDocuments", label: "Ajouter ou retirer des pièces" },
  ],
  contracts: [
    { key: "view", label: "Voir les contrats" },
    { key: "viewPdf", label: "Consulter les PDF des contrats" },
    { key: "viewNotes", label: "Consulter les notes internes des contrats" },
    { key: "create", label: "Créer un contrat" },
    { key: "edit", label: "Modifier un contrat" },
    { key: "delete", label: "Supprimer un contrat" },
    { key: "managePdf", label: "Ajouter ou retirer un PDF" },
  ],
  invoices: [
    { key: "view", label: "Ouvrir l’onglet Factures" },
    { key: "generate", label: "Générer et télécharger un PDF" },
    { key: "manageCatalog", label: "Ajouter ou retirer une prestation du catalogue de facturation" },
  ],
  services: [
    { key: "view", label: "Rechercher et consulter les partenaires" },
    { key: "recordUsage", label: "Enregistrer une prestation" },
    { key: "removeUsage", label: "Retirer une prestation du compteur" },
    { key: "manageServices", label: "Modifier les prestations autorisées d’un contrat" },
  ],
  statistics: [{ key: "view", label: "Consulter les statistiques" }],
  accounting: [
    { key: "view", label: "Consulter la comptabilité" },
    { key: "manageLedger", label: "Gérer le journal et le solde bancaire" },
    { key: "managePayroll", label: "Saisir les factures, runs et heures de paie" },
    { key: "manageRules", label: "Configurer les quotas et taux par grade" },
    { key: "viewProfiles", label: "Consulter les coordonnées du personnel" },
    { key: "manageProfiles", label: "Modifier les coordonnées du personnel" },
  ],
};

const MANAGER_ROLES = new Set(["Patron", "Co-patron", "DRH", "RH", "Chef d’atelier"]);
const STAFF_MANAGERS = new Set(["Patron", "Co-patron", "DRH", "RH"]);
const CONTRACT_MANAGERS = new Set(["Patron", "Co-patron"]);

function makeDefaultRolePermissions(role) {
  const canViewManagement = MANAGER_ROLES.has(role);
  const canManageStaff = STAFF_MANAGERS.has(role);
  const canManageContracts = CONTRACT_MANAGERS.has(role);
  return Object.fromEntries(SITE_TABS.map((tab) => {
    const actions = Object.fromEntries(PERMISSION_ACTIONS[tab].map(({ key }) => [key, false]));
    if (tab === "dashboard") actions.view = canViewManagement;
    if (tab === "employees") Object.assign(actions, {
      view: canViewManagement,
      viewDocuments: canManageStaff,
      manageRoles: canManageStaff,
      create: canManageStaff,
      bulkCreate: canManageStaff,
      edit: canManageStaff,
      delete: CONTRACT_MANAGERS.has(role),
      manageDocuments: canManageStaff,
    });
    if (tab === "contracts") Object.assign(actions, {
      view: canViewManagement,
      viewPdf: canViewManagement,
      viewNotes: canManageContracts,
      create: canManageContracts,
      edit: canManageContracts,
      delete: role === "Patron",
      managePdf: canManageContracts,
    });
    if (tab === "invoices") Object.assign(actions, {
      view: canManageContracts,
      generate: canManageContracts,
      manageCatalog: canManageContracts,
    });
    if (tab === "services") Object.assign(actions, {
      view: true,
      recordUsage: true,
      removeUsage: CONTRACT_MANAGERS.has(role),
      manageServices: canManageContracts,
    });
    if (tab === "statistics") actions.view = canViewManagement;
    if (tab === "accounting") Object.assign(actions, {
      view: canManageContracts,
      manageLedger: canManageContracts,
      managePayroll: canManageContracts,
      manageRules: canManageContracts,
      viewProfiles: canManageContracts,
      manageProfiles: canManageContracts,
    });
    return [tab, actions];
  }));
}

export const DEFAULT_ROLE_PERMISSIONS = Object.fromEntries(GARAGE_ROLES.map((role) => [role, makeDefaultRolePermissions(role)]));

function normalizePermissions(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  // Keep the existing private Blob compatible: older versions stored one
  // boolean per tab. Their selected tabs are preserved and new action rights
  // start with the safe role defaults above.
  const normalized = structuredClone(DEFAULT_ROLE_PERMISSIONS);
  for (const role of GARAGE_ROLES) {
    const row = value[role];
    if (row === undefined) continue;
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    for (const tab of SITE_TABS) {
      const savedTab = row[tab];
      if (savedTab === undefined) continue;
      if (typeof savedTab === "boolean") {
        normalized[role][tab].view = savedTab;
        continue;
      }
      if (!savedTab || typeof savedTab !== "object" || Array.isArray(savedTab)) return null;
      for (const { key } of PERMISSION_ACTIONS[tab]) {
        if (savedTab[key] === undefined) continue;
        if (typeof savedTab[key] !== "boolean") return null;
        normalized[role][tab][key] = savedTab[key];
      }
    }
  }
  return normalized;
}

export async function getRolePermissions() {
  const stored = await get(PATH, { access: "private" });
  if (!stored) return structuredClone(DEFAULT_ROLE_PERMISSIONS);
  const parsed = JSON.parse(await new Response(stored.stream).text());
  const normalized = normalizePermissions(parsed);
  if (!normalized) throw new Error("invalid_role_permissions");
  return normalized;
}

export async function saveRolePermissions(value) {
  const normalized = normalizePermissions(value);
  if (!normalized) throw new Error("invalid_role_permissions");
  await put(PATH, JSON.stringify(normalized), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
  });
  return normalized;
}
