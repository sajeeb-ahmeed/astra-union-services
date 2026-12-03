import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Load `.env` from the current working directory outside `NODE_ENV=test` without
 * overriding variables already injected by the host (e.g. cPanel Node.js UI).
 */
export function loadLocalDotEnvIfPresent(customPath?: string, forceLoad = false): void {
  if (!forceLoad && process.env.NODE_ENV === "test") return;
  const envPath = customPath ?? path.resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  try {
    const content = readFileSync(envPath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim().replace(/^export\s+/, "");
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      if (Object.prototype.hasOwnProperty.call(process.env, key) && String(process.env[key] ?? "").length > 0) {
        continue;
      }
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
        (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
      ) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  } catch {
    // Host-injected environment variables remain authoritative.
  }
}

loadLocalDotEnvIfPresent();
