// Makes a small coordinator database with invented tasks, for staging. node demo.ts NEW_FILE
import { existsSync } from "node:fs";
import { Store } from "./store.ts";

const file = process.argv[2];
if (!file || existsSync(file)) throw new Error("give the path of a new file");
const s = new Store(file);
s.add({ id: "DEMO-1", title: "Sample: finished import page", priority: "P1", scope: ["demo/a"] });
s.add({ id: "DEMO-2", title: "Sample: report layout", priority: "P2", scope: ["demo/b"] });
s.add({ id: "DEMO-3", title: "Sample: waits for the report", priority: "P2", scope: ["demo/c"], depends_on: ["DEMO-2"] });
for (const id of ["DEMO-1", "DEMO-2"]) s.ready(id);
s.startSession("demo", "codex");
const lease = s.claim("DEMO-1", "demo");
const commit = "0".repeat(40);
s.checkpoint(lease, { done: "sample", next: "none", tests: "sample", commit });
s.move(lease, "REVIEW", "sample");
s.review("DEMO-1", "claude", commit, { p0: 0, p1: 0, p2: 0 }, "sample");
s.done(lease, "CLEAN");
s.endSession("demo");
s.close();
