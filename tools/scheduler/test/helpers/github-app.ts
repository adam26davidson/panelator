import { generateKeyPairSync } from "node:crypto";

// Synthetic credentials for local mock-GitHub tests only; importing this helper registers no tests.
export const testKey = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "pkcs1", format: "pem" },
}).privateKey;
export const testApp = { id: 123, installation_id: 456, private_key_path: "/synthetic-app-key", bot_login: "panelator-pipeline[bot]" };
