/** A repair turn only rewrites JSON it already has; the cap also keeps a session-lost fresh run from a full investigation. */
export const REPAIR_MAX_TURNS = 5;
export const REPAIR_MAX_ERRORS = 40;

/** The opening both repair prompts share: the validation errors, at most REPAIR_MAX_ERRORS. */
const errorList = (errors: string[]): string =>
  `Your result failed validation:\n${errors.slice(0, REPAIR_MAX_ERRORS).map((e) => `- ${e}`).join("\n")}${errors.length > REPAIR_MAX_ERRORS ? `\n- and ${errors.length - REPAIR_MAX_ERRORS} more` : ""}`;

/** Spec 025 AC-3: a standing agent's repair prompt. */
export const repairPrompt = (errors: string[]): string =>
  `${errorList(errors)}\n\nDo not investigate further and call no tools. Return the complete corrected result JSON as your final message, every decision included, changing only what these errors name. Keep your decisions as they are.`;

/** Spec 407 AC-3: the review's repair prompt; `resultPath` is the repair run's own result file. */
export const reviewRepairPrompt = (errors: string[], resultPath: string): string =>
  `${errorList(errors)}

The result is the review result object the stage prompt describes. An error that names \`conversation\` or \`decision\`, or that calls one of that object's own fields an additional property, comes from another shape the schema allows: ignore it.

Write the complete corrected result to ${resultPath}. If you have no tool that can write it, return the JSON object alone as your final message.

Read nothing again and investigate nothing further. Keep the verdict, every finding and every judgement as they are, and change only what these errors name.`;
