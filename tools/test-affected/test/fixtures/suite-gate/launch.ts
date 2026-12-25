// Test fixture (spec 460 AC-5): the real launcher with a test-only gate name and a stand-in CLI.
// argv: <gate name> <cli stand-in> [caller args...]; an environment variable FAKE_PLATFORM injects the platform.
import { launch } from "../../../src/full-suite.ts";

const [gateName, cliEntry, ...args] = process.argv.slice(2);
const code = await launch({ gateName, cliEntry, args, platform: process.env.FAKE_PLATFORM || undefined });
if (code !== undefined) process.exit(code);
