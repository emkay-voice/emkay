// Emkay Terminal (#305): About offers it for developers; the first time it
// is turned on (installed like a skill, emkay-voice/terminal), then the panel
// opens with the welcome – the little face – and a prompt; commands run in
// Emkay's own worker (the skills' folders, emkay status); an edit to a skill
// that came with the site (read-only) goes into the terminal's overlay and
// shows in emkay diff, and reset takes it away; exit closes the panel.
//
//   CHROME=... node tools/probes/terminal_browser.mjs [url]
import { spawn } from "child_process";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const port = 9391;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-terminal",
  "--window-size=1100,800", "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream",
  "--use-fake-ui-for-media-stream", "--no-first-run", "--enable-unsafe-swiftshader", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

let target;
for (let i = 0; i < 150 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
};
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression)) return; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}
async function boot() {
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 600, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  await sleep(3000);
}
// what the terminal shows now, as text
const screen = () => js(`window.emkay.terminal.screen()`);
// a check: true or false – and when false, what the terminal showed, to see why in the log
async function check(name, ok) {
  log(`${name}: ${ok}`);
  if (!ok) log(`  ${name} screen: ${JSON.stringify((await screen()).split("\n").slice(-12).join("\n"))}`);
}
// wait until the terminal shows a text (or a regex matches), up to `seconds`
async function shows(what, seconds) {
  const test = what instanceof RegExp ? (t) => what.test(t) : (t) => t.includes(what);
  for (let i = 0; i < seconds * 2; i++) { if (test(await screen())) return true; await sleep(500); }
  return false;
}
// type a line, as the keys xterm.js would send
async function type(line, wait = 2000) {
  await js(`window.emkay.call("term_input", { sid: "1", data: ${JSON.stringify(line + "\r")} }).then(() => true)`);
  await sleep(wait);
}

try {
  await send("Runtime.enable");
  await send("Page.navigate", { url });
  await boot();
  await js(`document.getElementById("menu-button").click(); true`);
  await sleep(800);
  // Emkay Dev switched on in About (#339), then its ⚙ entry
  await js(`document.getElementById("menu-about").click(); true`);
  await sleep(500);
  await js(`(() => { const c = document.getElementById("about-dev"); if (!c.checked) c.click(); document.getElementById("about-close").click(); return true; })()`);
  await sleep(500);
  await js(`document.getElementById("menu-emkay-dev").click(); true`);
  // Emkay Dev opens as a page on the screen a moment later: its entry is there once it shows
  await until(`!!document.getElementById("menu-terminal") && document.getElementById("menu-terminal").isConnected && !document.getElementById("menu-terminal").hidden`, 30, "the offer in Emkay Dev").catch(() => {});
  log(`offered: ${await js(`!document.getElementById("menu-terminal").hidden`)}`);
  await js(`document.getElementById("menu-terminal").click(); true`);
  await until(`!!document.querySelector(".menu .card-title img[src='menu/terminal.svg']")`, 20, "the offer");
  log(`offer: ${await js(`document.querySelector(".menu .card-title img[src='menu/terminal.svg']").closest(".menu-card").querySelector("button").textContent`)}`);
  await js(`document.querySelector(".menu .card-title img[src='menu/terminal.svg']").closest(".menu-card").querySelector("button").click(); true`);
  await until(`!!document.getElementById("terminal") && !document.getElementById("terminal").hidden`, 600, "the panel");
  await until(`window.emkay.terminal.screen().includes("emkay@app")`, 60, "the prompt");
  const welcome = await screen();
  log(`welcome: face=${welcome.includes("◉   ◉")} title=${welcome.includes("E M K A Y   T E R M I N A L")}`);
  // a wide window (1100 px): the terminal on the left, Emkay's face in a phone-wide column on the right (#311)
  const sides = await js(`(() => { const p = document.getElementById("terminal").getBoundingClientRect();
    const f = document.querySelector("#gui-web, body").getBoundingClientRect();
    return JSON.stringify({ beside: window.emkay.terminal.beside, term: [Math.round(p.left), Math.round(p.right)],
      face: [Math.round(f.left), Math.round(f.right)] }); })()`);
  log(`beside: ${sides}`);
  const s = JSON.parse(sides);
  if (!s.beside || s.face[0] < s.term[1] - 2 || s.face[1] - s.face[0] > 470) throw new Error("not beside Emkay");
  await js(`document.querySelector("#terminal .terminal-side").click(); true`);
  await sleep(300);
  if (await js(`window.emkay.terminal.beside`)) throw new Error("the switch didn't put it over Emkay");
  await js(`document.querySelector("#terminal .terminal-side").click(); true`);
  await sleep(300);
  log(`switch: ${await js(`window.emkay.terminal.beside`)}`);
  await type("ls -1 /opt/emkay/skills | grep -c emkay-voice");
  const count = Number((await screen()).split("\n").filter((l) => /^\d+$/.test(l.trim())).pop());
  log(`skills listed: ${count > 5}`);
  await type("emkay status");
  log(`status: ${/Terminal\s+\S+/.test(await screen())}`);
  // OVOS' own tools: a sentence through the pipeline, as raspOVOS' ovos-say-to
  await type("clear");
  await type('ovos-say-to "what time is it"', 500);
  await check("say-to", await shows("» ", 60));   // the first answer in a browser can take half a minute
  await type("clear");
  await type("df -h; free -h", 3000);
  const sys = await screen();
  log(`df/free: ${sys.includes("Emkay") && sys.includes("Python")}`);
  // what was in a sentence: ovos-sentence comes with the site and brings its own command
  await type("clear");
  await type('apart "set a timer for ten minutes"', 500);
  await check("apart", await shows(/how long\s+10 min/, 60));
  // the dev loop: a skill from GitHub, loaded from its folder without installing it
  await type("clear");
  await type("git clone github.com/emkay-voice/ovos-skill-hello-example ~/hello", 20000);
  const cloneScreen = await screen();
  // the runners share GitHub's limit for calls without a token: that is GitHub's day, not
  // a fault here – said as skipped rather than failing the deploy
  if (cloneScreen.includes("limit for calls without a token")) {
    log("cloned: skipped (GitHub's limit without a token)");
    log("loaded: skipped");
  } else {
    log(`cloned: ${cloneScreen.includes("Cloned emkay-voice/ovos-skill-hello-example")}`);
    await type("emkay skills load ~/hello", 500);
    await check("loaded", await shows(/loaded in [\d.]+ s/, 60));
  }
  // an edit to a skill that came with the site: into the overlay, in emkay diff
  await type("clear");
  await type("echo 'Probe was here' >> /opt/emkay/skills/ovos-skill-hygge.emkay-voice/locale/en-US/probe.dialog", 500);
  await shows(/\$ *$/, 60);   // the first write copies the skill into the overlay
  await type("cat /opt/emkay/skills/ovos-skill-hygge.emkay-voice/locale/en-US/probe.dialog");
  await check("edited", (await screen()).includes("\nProbe was here"));
  await type("emkay diff ovos-skill-hygge.emkay-voice");
  await check("diff", (await screen()).includes("+Probe was here"));
  await type("emkay reset ovos-skill-hygge.emkay-voice");
  log(`reset: ${/1 change/.test(await screen())}`);
  // Python in Emkay's own process, with the skills there
  await type("clear");
  await type('python -c "print(6*7, len(skills) > 5)"', 4000);
  log(`python: ${/42 True/.test(await screen())}`);
  // an almost real system (terminal#52): /etc, mount, dmesg, OVOS' logs where they are expected
  await type("clear");
  await type("cat /etc/os-release", 1500);
  await check("os-release", (await screen()).includes("NAME=Emkay"));
  await type("clear");
  await type("mount", 1500);
  await check("mounts", /IDBFS on \S+\/\.local type idbfs/.test(await screen()));
  await type("clear");
  await type("dmesg | tail -3", 1500);
  await check("dmesg", /\[\s*\d+\.\d+\] /.test(await screen()));
  await type("clear");
  await type("ls ~/.local/state/mycroft; journalctl -n 3 | wc -l", 2000);
  await check("journal", (await screen()).includes("skills.log") && !(await screen()).includes("no logs"));
  // an installed program, a Textual app, in the terminal (emkay#319): ovos-tui-client
  await type("clear");
  await type("pip install ovos-tui-client", 500);
  await check("tui installed", await shows(/Done\.|didn't install/, 180) && (await screen()).includes("Done."));
  await type("clear");
  await type("ovos-tui", 500);
  await check("tui ready", await shows("OK ready.", 90));
  await check("tui logs", (await screen()).includes("Logs found and loaded: skills"));
  await js(`window.emkay.call("term_input", { sid: "1", data: "what time is it" }).then(() => true)`);
  await sleep(800);
  await js(`window.emkay.call("term_input", { sid: "1", data: "\\r" }).then(() => true)`);
  await check("tui answered", await shows("OVOS: ", 60));
  await js(`window.emkay.call("term_input", { sid: "1", data: "\\x11" }).then(() => true)`);   // Ctrl+Q
  await check("tui quit", await shows(/emkay@app:~\$ *$/, 20));
  await type("exit");
  log(`closed: ${await js(`document.getElementById("terminal").hidden`)}`);
} catch (e) {
  log(`FAILED: ${e.message}`);
  log(`screen: ${await screen().catch(() => "")}`);
  // why: is the terminal installed, and does it start in the worker?
  log(`worker: ${await js(`window.emkay.call("python", { code: ${JSON.stringify(
    "import importlib, traceback\ntry:\n    importlib.invalidate_caches()\n    import emkay_terminal\n    r = 'emkay_terminal ' + emkay_terminal.__version__\nexcept Exception:\n    r = traceback.format_exc()[-600:]\nr")} }).catch((e) => String(e))`).catch((e) => String(e))}`);
  log(`received: ${await js(`window.emkay.terminal.received`).catch((e) => String(e))}`);
  log(`sessions: ${await js(`window.emkay.call("python", { code: "import emkay_mobile.terminal as t\\nstr(list(t._sessions)) + ' post=' + str(t._post)" }).catch((e) => String(e))`).catch((e) => String(e))}`);
  log(`dom rows: ${await js(`document.querySelectorAll("#terminal .xterm-rows > div").length + " " + (document.querySelector("#terminal .xterm-screen")?.className || "no xterm-screen")`).catch((e) => String(e))}`);
  log(`panel error: ${await js(`document.querySelector("#terminal .terminal-error")?.textContent || ""`).catch(() => "")}`);
} finally {
  ws.close();
  chrome.kill();
}
