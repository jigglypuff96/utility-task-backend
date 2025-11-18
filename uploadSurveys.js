// uploadSurveys_firestore.js — Firestore Native Mode 版本
const admin = require("firebase-admin");
const fs = require("fs");
const path = require("path");

const key = require("./functions/serviceAccountKey.json");
key.private_key = key.private_key.replace(/\\n/g, "\n");

admin.initializeApp({
  credential: admin.credential.cert(key)
});

const db = admin.firestore();

async function uploadAllSurveys(dir) {

  const files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl"));

  for (const file of files) {
    const fullPath = path.join(dir, file);
    const lines = fs.readFileSync(fullPath, "utf8").trim().split("\n");

    const surveyID = file.replace(".jsonl", "");
    console.log(`Uploading ${surveyID}...`);

    const tasks = lines.map((line, idx) => {
      const obj = JSON.parse(line);
      // console.log (`user_message = ${obj.item.original_message}`)
      return {
        idx: obj.dataset + "+" + obj.model + "+" + obj.message_idx,
        user_message: obj.item.original_message ?? "",
        gold_answer: obj.item.original_response ?? "",
        model_answer: obj.item.restored_response ?? "",
        gpt_4o_decision: obj.item.passed
      };
    });

    await db.collection("utility_surveys").doc(surveyID).set({
      surveyID,
      tasks,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });

    console.log(`✔️ Uploaded ${surveyID} (${tasks.length} tasks)`);
  }

  console.log("🎉 All surveys uploaded to Firestore Native Mode!");
}

uploadAllSurveys("./utility_evaluate_surveys");
