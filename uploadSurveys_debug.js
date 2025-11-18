// uploadSurveys_debug.js  (ESM version)
console.log("=== START DEBUG ===");

import fs from "fs";
import {Firestore} from "@google-cloud/firestore";
import {Datastore} from "@google-cloud/datastore";
import path from "path";
import {fileURLToPath} from "url";

// Resolve __dirname in ESM
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ---- 1. Load serviceAccountKey.json ----
console.log("\n[1] Loading serviceAccountKey.json...");
let key;
try {
  const keyPath = path.join(__dirname, "functions", "serviceAccountKey.json");
  const raw = fs.readFileSync(keyPath, "utf8");
  key = JSON.parse(raw);

  console.log("project_id:", key.project_id);
  console.log("client_email:", key.client_email);
  console.log("private_key exists:", !!key.private_key);
  console.log("private_key starts with:", key.private_key.slice(0, 30));
} catch (err) {
  console.error("❌ Cannot load serviceAccountKey.json:", err);
  process.exit(1);
}

// ---- 2. Check ENV overrides ----
console.log("\n[2] Checking environment variables...");
console.log("FIRESTORE_EMULATOR_HOST:", process.env.FIRESTORE_EMULATOR_HOST);
console.log("DATASTORE_EMULATOR_HOST:", process.env.DATASTORE_EMULATOR_HOST);
console.log("GCLOUD_PROJECT:", process.env.GCLOUD_PROJECT);
console.log("GOOGLE_CLOUD_PROJECT:", process.env.GOOGLE_CLOUD_PROJECT);

// ---- 3. Test Firestore Native Mode ----
console.log("\n[3] Testing Firestore Native Mode connection...");

try {
  const firestore = new Firestore({
    projectId: key.project_id,
    credentials: {
      client_email: key.client_email,
      private_key: key.private_key.replace(/\\n/g, "\n"),
    },
  });

  console.log("Firestore instance created.");

  const testDoc = firestore.collection("debug_test").doc("ping");
  await testDoc.set({timestamp: new Date().toISOString()});

  const res = await testDoc.get();
  console.log("✔ Firestore write/read succeeded:", res.exists);
} catch (err) {
  console.error("❌ Firestore error:", err);
}

// ---- 4. Test Datastore API ----
console.log("\n[4] Testing Datastore Mode connection...");

try {
  const datastore = new Datastore({
    projectId: key.project_id,
    credentials: {
      client_email: key.client_email,
      private_key: key.private_key.replace(/\\n/g, "\n"),
    },
  });

  const keyDS = datastore.key(["DebugTest", "ping"]);
  await datastore.save({
    key: keyDS,
    data: {timestamp: new Date().toISOString()},
  });

  console.log("✔ Datastore write succeeded.");

} catch (err) {
  console.error("❌ Datastore error:", err);
}

console.log("\n=== DEBUG FINISHED ===");
