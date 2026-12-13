import { writeFileSync } from "node:fs";
writeFileSync(process.env.DEADLINE_DUMP_FILE!, process.env.PANELATOR_STAGE_DEADLINE ?? "");
