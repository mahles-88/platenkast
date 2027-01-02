// Start de app met een nagebootste Discogs: geen sleutels of internet nodig.
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startMock } from "./mock-discogs.js";
import { hashPassword } from "../src/security.js";

const server = fileURLToPath(new URL("dev.js", import.meta.url));

export async function startApp({ port = 8787, mockPort = 8788, pageSize, adminPassword = "demo-beheerwachtwoord" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "platenkast-"));
  const mock = await startMock(mockPort, { pageSize });
  const env = {
    ...process.env, PORT: port, TURSO_DATABASE_URL: `file:${join(dir, "demo.db")}`, TURSO_AUTH_TOKEN: "",
    DISCOGS_API: `http://127.0.0.1:${mockPort}`, DISCOGS_WEB: `http://127.0.0.1:${mockPort}`,
    CRON_SECRET: "demo-cron", ADMIN_PASSWORD_HASH: adminPassword ? await hashPassword(adminPassword) : "", ADMIN_CODE_HASH: createHash("sha256").update("demo-code").digest("hex"), ANTHROPIC_API_KEY: "demo-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${mockPort}`,
    DISCOGS_KEY: "demo-key", DISCOGS_SECRET: "demo-secret", TOKEN_KEY: Buffer.alloc(32, 7).toString("base64"),
  };
  const child = spawn(process.execPath, [server], { env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const url = `http://localhost:${port}`;
  const stop = async () => {
    mock.close();
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((r) => child.once("exit", r));
    }
    rmSync(dir, { recursive: true, force: true });
  };
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 200) {
      await stop();
      throw new Error(`De app startte niet:\n${log}`);
    }
    if (await fetch(`${url}/api/me`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  return { url, mock, stop, log: () => log };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = await startApp();
  console.log(`Demo draait op ${app.url} (Ctrl+C om te stoppen)`);
  process.on("SIGINT", async () => { await app.stop(); process.exit(0); });
}
