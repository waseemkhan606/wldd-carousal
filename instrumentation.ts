export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { bootstrapAuth } = await import("./lib/auth/store");
    bootstrapAuth();
    // An ingest runs inside this process. If the process restarted (deploy, crash, out of memory), no job is running any
    // more, so anything still marked "ingesting" is dead: mark it failed so the UI stops waiting and "Ingest" resumes
    // from the stored spec/kit instead of showing a spinner forever.
    try {
      const { db } = await import("./lib/db");
      const r = db().prepare("UPDATE lookbooks SET status='failed' WHERE status='ingesting'").run();
      if (r.changes) console.warn(`[boot] ${r.changes} interrupted ingest(s) marked failed; re-run Ingest to resume (the paid spec is reused).`);
    } catch (e) { console.error("[boot] could not reset interrupted ingests:", e); }
  }
}
