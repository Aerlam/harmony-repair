const SITE_TABS = [
  { key: "dashboard", label: "Vue d’ensemble", href: "/management/" },
  { key: "employees", label: "Employés", href: "/employees/" },
  { key: "contracts", label: "Contrats", href: "/contracts/" },
  { key: "invoices", label: "Factures", href: "/invoices/" },
  { key: "services", label: "Partenaires", href: "/services/" },
  { key: "statistics", label: "Statistiques", href: "/statistics/" },
  { key: "accounting", label: "Compta", href: "/accounting/" },
  { key: "permissions", label: "Permissions", href: "/permissions/" },
  { key: "directors", label: "Accès", href: "/directors/" },
];
let lastAccessSignature = "";

async function loadSiteAccess() {
  const navs = [...document.querySelectorAll("[data-site-navigation]")];
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    let response;
    try {
      response = await fetch("/api/management/employees?resource=access", {
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    if (response.status === 401) {
      location.assign("/login/?next=" + encodeURIComponent(location.pathname));
      return null;
    }
    if (response.status === 403) {
      for (const nav of navs) if (nav.textContent !== "Accès employé requis") nav.textContent = "Accès employé requis";
      return { unavailable: true, tabs: [] };
    }
    if (!response.ok) throw new Error("site_access_unavailable");
    const access = await response.json();
    const previousAccess = window.siteAccess;
    window.siteAccess = access;
    const allowedTabs = new Set(access.tabs || []);
    const visibleTabs = SITE_TABS.filter((tab) => allowedTabs.has(tab.key));
    const signature = JSON.stringify({ user: access.user?.id || "", role: access.role || "", kind: access.kind || "", tabs: [...allowedTabs].sort() });
    if (signature !== lastAccessSignature) {
      for (const nav of navs) {
        nav.replaceChildren(...visibleTabs.map(({ label, href }) => {
          const link = document.createElement("a");
          link.href = href;
          link.textContent = label;
          const currentPath = location.pathname.replace(/\/+$/, "") || "/";
          if (currentPath === href.replace(/\/+$/, "") || currentPath === "/" && href === "/management/") {
            link.classList.add("active");
            link.setAttribute("aria-current", "page");
          }
          return link;
        }));
      }
      lastAccessSignature = signature;
    }
    if (previousAccess && JSON.stringify(previousAccess.permissions) !== JSON.stringify(access.permissions)) {
      window.dispatchEvent(new CustomEvent("harmony:access-updated", { detail: { at: Date.now() } }));
    }
    document.querySelectorAll("#director-name").forEach((element) => {
      const name = access.user?.name || access.role || "Connecté";
      if (element.textContent !== name) element.textContent = name;
    });
    document.querySelectorAll("#garage-employee-name").forEach((element) => {
      const name = access.user?.name || access.role || "Connecté";
      if (element.textContent !== name) element.textContent = name;
    });
    const currentPath = location.pathname.replace(/\/+$/, "") || "/";
    const currentTab = SITE_TABS.find((tab) => tab.href.replace(/\/+$/, "") === currentPath);
    if (currentTab && !allowedTabs.has(currentTab.key) && visibleTabs.length) location.replace(visibleTabs[0].href);
    return access;
  } catch {
    for (const nav of navs) if (nav.textContent !== "Accès momentanément indisponible") nav.textContent = "Accès momentanément indisponible";
    // Let the page's own API request run so it can show a useful error instead
    // of leaving its loading placeholder on screen forever.
    return { unavailable: true, tabs: [] };
  }
}

window.siteAccessReady = loadSiteAccess();
window.addEventListener("harmony:refresh", (event) => {
  if (["local-change", "another-tab", "tab-visible", "periodic-sync"].includes(event.detail?.source)) loadSiteAccess();
});
