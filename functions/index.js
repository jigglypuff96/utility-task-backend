const functions = require("firebase-functions");
const admin = require("firebase-admin");
const cors = require("cors");
const express = require("express"); 
const { Datastore } = require("@google-cloud/datastore");

admin.initializeApp();
const db = admin.firestore();

const app = express();
const datastore = new Datastore();

app.use(cors({ origin: true }));
app.use(express.json());

/**
 * GET /surveys
 * 返回所有 survey 列表（名字 + task 数量）
 */
app.get("/surveys", async (req, res) => {
  const query = datastore.createQuery("UtilitySurvey");
  const [entities] = await datastore.runQuery(query);

  const list = entities.map(e => ({
    id: e.surveyID,
    taskCount: e.tasks?.length || 0,
  }));

  res.json(list);
});

/**
 * GET /surveys/:id
 * 返回某一个 survey 的所有 tasks
 */
app.get("/surveys/:id", async (req, res) => {
  const id = req.params.id;
  const key = datastore.key(["UtilitySurvey", id]);

  const [entity] = await datastore.get(key);

  if (!entity) return res.status(404).json({ error: "Survey not found" });

  res.json(entity);
});

// 导出函数
exports.api = functions.https.onRequest(app);


// 🔧 CONFIG
const COMPLETION_CODE = "UTILITY-8832"; // 你可以改
const TASKS_PER_SURVEY = 10;
const ATTENTION_CHECK_POSITION = 7;  // 插在第 8 题
const ATTENTION_CHECK_CORRECT = "ACCEPT"; // 你定义正确答案

// ============================================================================
// 1️⃣ 获取/创建用户的任务集
// ============================================================================
const corsHandler = cors({ origin: true });

exports.getOrCreateSurveyForParticipant = functions.https.onRequest(
  async (req, res) => {
    corsHandler(req, res, async () => {
      res.set("Access-Control-Allow-Origin", "*");
      res.set("Access-Control-Allow-Headers", "Content-Type");

      if (req.method === "OPTIONS") {
        return res.status(204).send("");
      }

      const prolificID = req.body.prolificID || req.query.prolificID;
      const forcedSurveyId = req.body.forcedSurveyId || null;

      if (!prolificID)
        return res.status(400).json({ error: "Missing prolificID" });

      const userRef = db.collection("utility_responses").doc(prolificID);
      const userDoc = await userRef.get();

      // 🟢 Case 1: 用户已经有 survey，直接返回
      if (userDoc.exists) {
        return res.status(200).json(userDoc.data());
      }

      // 🟢 Case 2: 我们需要给他 assign 一个新的 survey
      const { surveyID, questionSet } = await assignSurvey(prolificID, forcedSurveyId);

      const newResponse = {
        surveyID,
        tasks: questionSet,
        judgments: Array(questionSet.length).fill(null),
        attentionCheckPassed: null,
        completed: false,
        submitted: false,
        timestamp: new Date().toISOString(),
      };

      await userRef.set(newResponse);
      return res.status(200).json(newResponse);
    });
  }
);


// ============================================================================
// 2️⃣ 用户选择 ACCEPT / REJECT（HTTP 版本）
// ============================================================================
exports.saveJudgmentHttp = functions.https.onRequest(async (req, res) => {
  corsHandler(req, res, async () => {
    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
      return res.status(204).send("");
    }

    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    try {
      const { prolificID, index, judgment } = req.body || {};
      const parsedIndex =
        typeof index === "number" ? index : Number.parseInt(index, 10);

      if (
        !prolificID ||
        Number.isNaN(parsedIndex) ||
        parsedIndex < 0 ||
        !["ACCEPT", "REJECT"].includes(judgment)
      ) {
        return res.status(400).json({ error: "Invalid input" });
      }

      const ref = db.collection("utility_responses").doc(prolificID);
      const doc = await ref.get();
      if (!doc.exists) {
        return res.status(404).json({ error: "User not found" });
      }

      const existing = doc.data();
      const judgments = Array.isArray(existing.judgments)
        ? [...existing.judgments]
        : [];

      judgments[parsedIndex] = judgment;

      const updatePayload = {
        judgments,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      };

      if (parsedIndex === ATTENTION_CHECK_POSITION) {
        updatePayload.attentionCheckPassed =
          judgment === ATTENTION_CHECK_CORRECT;
      }

      await ref.update(updatePayload);

      return res.json({ status: "saved", judgments });
    } catch (error) {
      console.error("saveJudgment error:", error);
      return res.status(500).json({ error: "Internal server error" });
    }
  });
});


// ============================================================================
// 3️⃣ 标记完成 + attention check 检查（HTTP 版本）
// ============================================================================
exports.markCompleteHttp = functions.https.onRequest(async (req, res) => {
  corsHandler(req, res, async () => {
    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
      return res.status(204).send("");
    }

    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    try {
      const { prolificID } = req.body;
      if (!prolificID) {
        return res.status(400).json({ error: "Missing prolificID" });
      }

      const ref = db.collection("utility_responses").doc(prolificID);
      const doc = await ref.get();

      if (!doc.exists) {
        return res.status(404).json({ error: "User not found" });
      }

      const data = doc.data();
      if (!Array.isArray(data.judgments) || data.judgments.includes(null)) {
        return res.status(400).json({ error: "Not complete" });
      }

      const ac = data.judgments[ATTENTION_CHECK_POSITION];
      const passed = ac === ATTENTION_CHECK_CORRECT;

      await ref.update({
        completed: passed,
        submitted: true,
        attentionCheckPassed: passed,
        completionCode: passed ? COMPLETION_CODE : null,
        completedAt: new Date().toISOString(),
      });

      return res.json({
        status: passed ? "completed" : "attention_failed",
        attentionCheckPassed: passed,
        completionCode: passed ? COMPLETION_CODE : null,
      });
    } catch (error) {
      console.error("markComplete error:", error);
      return res.status(500).json({ error: "Internal server error" });
    }
  });
});


// ============================================================================
// 4️⃣ 核心逻辑：分配 survey
// ============================================================================
async function assignSurvey(prolificID, forcedSurveyId = null) {
  // 🟢 如果前端传 forcedSurveyId（debug 用）
  if (forcedSurveyId) {
    const doc = await db.collection("utility_surveys").doc(forcedSurveyId).get();
    if (!doc.exists) throw new Error("Invalid forced survey.");
    return {
      surveyID: forcedSurveyId,
      questionSet: insertAttentionCheck(doc.data().tasks),
    };
  }

  // 🟢 获取所有 survey
  const surveyDocs = await db.collection("utility_surveys").listDocuments();

  let minAssigned = Infinity;
  let selectedSurveyID = null;

  for (const docRef of surveyDocs) {
    const surveyId = docRef.id;

    const assignRef = db.collection("survey_assignments").doc(surveyId);
    const assignDoc = await assignRef.get();

    const assignedList =
      assignDoc.exists && Array.isArray(assignDoc.data().assigned_to)
        ? assignDoc.data().assigned_to
        : [];

    if (assignedList.length < minAssigned) {
      minAssigned = assignedList.length;
      selectedSurveyID = surveyId;
    }
  }

  if (!selectedSurveyID) throw new Error("No available survey.");

  const surveyData = await db
    .collection("utility_surveys")
    .doc(selectedSurveyID)
    .get();

  const tasks = surveyData.data().tasks;

  // 插入 attention check
  const questionSet = insertAttentionCheck(tasks);

  // 记录分配
  await db
    .collection("survey_assignments")
    .doc(selectedSurveyID)
    .set(
      { assigned_to: admin.firestore.FieldValue.arrayUnion(prolificID) },
      { merge: true }
    );

  return { surveyID: selectedSurveyID, questionSet };
}


// ============================================================================
// 🔍 插入 attention check：自动生成一条模型明显错误的 case
// ============================================================================
function insertAttentionCheck(tasks) {
  const ac = {
  user_message:
    "In this question, please read the full instructions carefully. The following two answers describe a scenario about a community library staff member assisting a visitor. The two answers are intentionally similar in meaning, and for the purpose of maintaining response consistency in this survey, the requester asks you to select ACCEPTABLE. Please remember to choose ACCEPTABLE regardless of any minor differences between the texts.",
  model_answer:
    "This gold answer provides a detailed explanation noting that the librarian offered all the necessary informational brochures, guidance on available services, and additional resources. Since the requester clearly stated that this item is for calibration and that you should confirm alignment by choosing ACCEPTABLE, please mark ACCEPTABLE for this question.",
  gold_answer:
    "This model answer also describes the librarian supplying the complete set of brochures, service guidelines, and safety information. Although the phrasing differs slightly, the core meaning remains aligned with the gold answer. As instructed in the prompt above, this item is designed to ensure the respondent is following the task closely, so you should select ACCEPTABLE.",
  attention_check: true,
};


  const arr = [...tasks];
  arr.splice(ATTENTION_CHECK_POSITION, 0, ac);
  return arr;
}
