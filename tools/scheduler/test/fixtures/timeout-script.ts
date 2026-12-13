// Prints a tool_use event, sleeps, and on SIGTERM prints its tool_result before exiting.
import { readFileSync } from "node:fs";
const [eventsFile] = process.argv.slice(2);
for (const line of readFileSync(eventsFile, "utf8").split("\n")) if (line.trim()) process.stdout.write(line + "\n");
process.on("SIGTERM", () => {
  process.stdout.write(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: "Exit code 137" }] } }) + "\n", () => process.exit(143));
});
if (process.env.DEADLINE_DUMP_FILE) (await import("node:fs")).writeFileSync(process.env.DEADLINE_DUMP_FILE, process.env.PANELATOR_STAGE_DEADLINE ?? "");
setInterval(() => {}, 1000);
