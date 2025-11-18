const key = require("./functions/serviceAccountKey.json");

console.log("project_id:", key.project_id);
console.log("client_email:", key.client_email);
console.log("private_key exists:", !!key.private_key);

if (key.private_key) {
  console.log("private_key starts with:", key.private_key.slice(0, 30));
}
