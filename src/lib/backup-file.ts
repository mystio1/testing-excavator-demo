/** Shared by the browser and the server. */
export const BACKUP_FORMAT = "trackmarg-backup";

/** Must stay below `proxyClientMaxBodySize` in next.config.ts: above that Next.js silently cuts the
 * upload short. A backup over this size is refused when it is made, not when it is needed. */
export const BACKUP_MAX_BYTES = 50 * 1024 * 1024;
