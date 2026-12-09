// Do the sentences of Emkay's skills reach the right skill – with every skill
// Emkay comes with loaded, in Emkay's own pipeline, in one language? (#212)
//
// Boots Emkay in a real (headless) Chromium in PHONE_LANG and asks the worker
// which skills it runs. For each skill its rows are, in order of preference:
//   * its golden utterances (test/end2end/golden_utterances_<lang>.jsonl in its
//     GitHub repository, at the released version's tag, else the default branch),
//   * else the examples of its skill.json in that language.
// Each row goes through dev.test(): one session per row, judged by
// ovos-routing-judge – the same verdict Emkay Blocks, Emkay Code and
// ovos-tui-client give. A row that another skill takes is the point of this
// test: two skills that both want a sentence.
//
//   CHROME=... PHONE_LANG=da-DK node tools/probes/routing_browser.mjs [url] [out.json]
//
// MAX_ROWS (default 8) caps the rows per skill, so one language stays well
// under an hour. tools/routing_report.py turns the results into the report.
import { spawn } from "child_process";
import fs from "fs";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const out = process.argv[3] || "routing.json";
const lang = process.env.PHONE_LANG || "en-US";
const maxRows = Number(process.env.MAX_ROWS || 8);
const port = 9361;
// a fresh Emkay every time: a new profile, nothing kept from an earlier run
const profile = `/tmp/emkay-chrome-routing-${lang}`;
fs.rmSync(profile, { recursive: true, force: true });
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  "--window-size=430,932", "--autoplay-policy=no-user-gesture-required", "--no-first-run",
  `--lang=${lang}`, `--accept-lang=${lang}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

let target;
for (let i = 0; i < 150 && !target; i++) {
  await sleep(200);
  try {
    target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json())
      .find((t) => t.type === "page" && t.url.startsWith("about:blank"));
  } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
async function js(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
}
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression)) return; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}
// window.emkay.call may give the worker's JSON string or the object already
const call = async (name, args) => {
  const v = await js(`window.emkay.call(${JSON.stringify(name)}, ${JSON.stringify(args)})`);
  return typeof v === "string" ? JSON.parse(v) : v;
};

/** Every skill the worker runs: id, package, version, GitHub repo and its examples in `lang`. */
const SKILLS_PY = `
import json, importlib.metadata as md
from emkay_mobile import dev
running = set(json.loads(dev.skills()))
want = ${JSON.stringify(lang.toLowerCase())}
found = []
for d in md.distributions():
    eps = [e for e in d.entry_points if e.group in ("opm.skill", "ovos.plugin.skill")]
    if not eps or eps[0].name not in running:
        continue
    urls = [d.metadata.get("Home-page") or ""] + [u.split(",", 1)[-1].strip() for u in (d.metadata.get_all("Project-URL") or [])]
    repo = next((u.rstrip("/").removesuffix(".git") for u in urls if u.startswith("https://github.com/")), "")
    examples = []
    for f in d.files or []:
        p = str(f).replace("\\\\", "/").lower()
        if p.endswith(f"/locale/{want}/skill.json"):
            try:
                examples = json.loads(d.locate_file(f).read_text()).get("examples") or []
            except Exception:
                pass
    found.append({"skill_id": eps[0].name, "package": d.metadata["Name"], "version": d.version,
                  "repo": "/".join(repo.split("/")[:5]), "examples": [e for e in examples if isinstance(e, str)]})
json.dumps(sorted(found, key=lambda s: s["skill_id"]))
`;

/** The skill's golden rows in `lang`, from its repository (the released tag first). */
async function golden(skill) {
  if (!skill.repo) return null;
  const path = skill.repo.replace("https://github.com/", "");
  for (const ref of [`v${skill.version}`, "HEAD"]) {
    try {
      const r = await fetch(`https://raw.githubusercontent.com/${path}/${ref}/test/end2end/golden_utterances_${lang}.jsonl`);
      if (!r.ok) continue;
      return (await r.text()).split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l))
        .map((row) => ({ ...row, skill_id: row.skill_id || skill.skill_id, lang: row.lang || lang }));
    } catch {}
  }
  return null;
}

const result = { lang, started: new Date().toISOString(), skills: [] };
try {
  await send("Page.enable");
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 400, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  await sleep(45000);   // padatious' first compile
  // the language Emkay actually runs in: a phone language the site has no
  // trained intents for falls back to another, and every row would be skipped
  const speaks = String(await js(`window.emkay.call("python", {code: "from ovos_config import Configuration; Configuration().get('lang', '')"})`));
  result.speaks = speaks;
  log(`Emkay speaks: ${speaks}`);
  if (speaks.split("-")[0].toLowerCase() !== lang.split("-")[0].toLowerCase()) {
    throw new Error(`Emkay runs in ${speaks} on a ${lang} phone: the site has no ${lang} intents, so ${lang} users get ${speaks}`);
  }
  const skills = JSON.parse(await js(`window.emkay.call("python", {code: ${JSON.stringify(SKILLS_PY)}})`));
  log(`skills running: ${skills.length}`);
  for (const skill of skills) {
    const rows = await golden(skill);
    const source = rows?.length ? "golden" : skill.examples.length ? "examples" : "none";
    const use = (rows?.length ? rows : skill.examples.map((utterance) => ({ utterance, lang, skill_id: skill.skill_id })))
      .slice(0, maxRows);
    const entry = { ...skill, source, rows: [] };
    delete entry.examples;
    for (const row of use) {
      const v = await call("dev_test", { row });
      if (!v || !v.status) throw new Error(`dev_test gave ${JSON.stringify(v)}`);
      // the right skill with another intent than the row names reached its
      // skill: "intent", told apart from a sentence another skill took
      const status = v.kind === "wrong_intent" ? "intent" : v.status;
      entry.rows.push({ utterance: row.utterance, intent_label: row.intent_label || "", status,
                        kind: v.kind, detail: v.detail, seconds: v.seconds });
    }
    const reached = entry.rows.filter((r) => r.status === "pass" || r.status === "intent").length;
    log(`${skill.skill_id} [${source}] ${reached}/${entry.rows.length}`);
    for (const r of entry.rows.filter((r) => r.status !== "pass")) log(`  ${r.status} "${r.utterance}": ${r.detail}`);
    result.skills.push(entry);
    // written as it goes: a job stopped at its time limit still leaves the skills it got through
    fs.writeFileSync(out, JSON.stringify({ ...result, error: "stopped before the last skill" }, null, 1));
  }
} catch (e) {
  result.error = e.message;
  log(`FAILED: ${e.message}`);
} finally {
  result.finished = new Date().toISOString();
  fs.writeFileSync(out, JSON.stringify(result, null, 1));
  log(`written ${out}`);
  ws.close();
  chrome.kill();
}
