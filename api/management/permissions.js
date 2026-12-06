import { handleRolePermissions } from "../../lib/server/permissions-api.js";

export default function handler(request, response) {
  return handleRolePermissions(request, response);
}
