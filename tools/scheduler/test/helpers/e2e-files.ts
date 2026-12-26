/**
 * The e2e files whose worlds the event-kind check reads. A module of its own that imports nothing, so that
 * the root configuration (through helpers/suite-projects.ts) can read it without loading the test helpers (spec 244 AC-3).
 */
export const E2E_FILES = ["e2e-1", "e2e-2", "e2e-3", "e2e-4", "e2e-5", "e2e-6", "e2e-7", "e2e-8", "e2e-9", "e2e-10", "e2e-firmware", "e2e-plan-wait", "e2e-stack"];
