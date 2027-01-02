// Zet de commit op de site, zodat te zien is welke versie online staat.
import { writeFileSync } from "node:fs";

writeFileSync(new URL("../public/versie.txt", import.meta.url), `${process.env.VERCEL_GIT_COMMIT_SHA ?? "lokaal"}\n`);
