// Spec 426: a fake rig reader for the driver's dependency sets, so no scheduler test starts the real command.
export const FAKE_RIG_TEXT = "Rig evidence (panelator-hardware-evidence version 1), generated_at 2026-12-24T12:00:00.000Z: fake.";
export function fakeRigReader(text: string = FAKE_RIG_TEXT) {
  const calls: number[] = [];
  const read = async (issue: number): Promise<string> => { calls.push(issue); return text; };
  return Object.assign(read, { calls });
}
