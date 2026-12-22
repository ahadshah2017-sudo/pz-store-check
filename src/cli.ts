import { scanStore } from "./scan.ts";
for (const s of process.argv.slice(2)) console.log(JSON.stringify(await scanStore(s), null, 2));
