// HARMONY_OWNER_ID can override the bootstrap owner without a source change.
// The fallback is the Discord account the site owner confirmed in this chat.
const BOOTSTRAP_OWNER_ID = "299862663456882691";

export function getSiteOwnerId() {
  const configured = String(process.env.HARMONY_OWNER_ID || "").trim();
  return /^\d{17,20}$/.test(configured) ? configured : BOOTSTRAP_OWNER_ID;
}

export function isSiteOwner(discordId) {
  return Boolean(discordId) && String(discordId) === getSiteOwnerId();
}
