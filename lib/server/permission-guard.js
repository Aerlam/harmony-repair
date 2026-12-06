import { getRolePermissions, SITE_TABS } from "./permissions.js";
import { resolveSiteActor } from "./site-access.js";
import { json } from "./http.js";

export async function actorHasPermission(actor, tab, action) {
  if (!actor || actor.kind !== "employee") return Boolean(actor);
  if (!SITE_TABS.includes(tab)) {
    return false;
  }
  try {
    const permissions = await getRolePermissions();
    const tabPermissions = permissions[actor.garageRole]?.[tab];
    return Boolean(tabPermissions?.view && (action === "view" || tabPermissions[action] === true));
  } catch { return false; }
}

export async function requireSitePermission(request, response, tab, action) {
  const actor = await resolveSiteActor(request, response);
  if (!actor) return null;

  // Owner, explicitly authorized admins, and manually authorized directors
  // keep their existing site-wide access. Garage employees are checked per
  // action below, on the server, for every API request.
  if (actor.kind !== "employee") return actor;
  if (!SITE_TABS.includes(tab)) {
    json(response, 403, { error: "invalid_permission_target" });
    return null;
  }
  if (!await actorHasPermission(actor, tab, action)) {
    // Permission storage outages are reported as unavailable by resolving
    // the matrix directly so they cannot silently grant access.
    try { await getRolePermissions(); }
    catch { json(response, 503, { error: "storage_unavailable" }); return null; }
    json(response, 403, { error: "action_access_required", tab, action });
    return null;
  }
  return actor;
}
