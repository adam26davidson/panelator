import type { Board } from "../board.ts";
import { bootBanner } from "./boot-banner.ts";
import { assetTests } from "./assets.ts";
import { callBudget } from "./call-budget.ts";
import { declarationImports } from "./declaration-imports.ts";
import { internalRam } from "./internal-ram.ts";
import { frameRate } from "./frame-rate.ts";
import { goldenFrames } from "./golden-frames.ts";
import { netCores, relayConnect, relayReconnect, relayTraffic, wifiJoin } from "./network.ts";
import { panelBoot } from "./panel-boot.ts";
import { runtimeBoot } from "./runtime-boot.ts";
import { runtimeSteady } from "./runtime-steady.ts";
import { provisioningTests } from "./provisioning.ts";
import { portalJoinTests } from "./portal-join.ts";
import { portalScreenTests } from "./portal-screen.ts";
import { provisionClaimPushTests } from "./provision-claim-push.ts";
import { screenTests } from "./screens.ts";
import { spikeLoad } from "./spike-load.ts";
import { timeTests } from "./time.ts";

export type TestOutcome =
  | { status: "pass"; message?: string }
  | { status: "fail"; message: string; /** the board printed no banner at all */ noBanner?: boolean; /** the rig's link explains the failure (spec 276) */ cause?: "link" }
  | { status: "skip"; message?: string };

export interface HilTest {
  name: string;
  run(board: Board): Promise<TestOutcome>;
}

/** The suite: one module per test. Every later firmware child adds its tests here. */
export const suite: HilTest[] = [bootBanner, panelBoot, runtimeBoot, goldenFrames, callBudget, declarationImports, frameRate, runtimeSteady, wifiJoin, netCores, relayConnect, relayTraffic, relayReconnect, spikeLoad, ...screenTests, ...assetTests, ...provisioningTests, ...timeTests, ...portalScreenTests, ...portalJoinTests, ...provisionClaimPushTests, internalRam];
