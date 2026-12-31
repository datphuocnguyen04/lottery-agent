// What everybody is told without asking: the news after an upgrade, and when the bot does not work.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filePeople, fileStore } from "../agent/file-store.ts";
import { tellNews, watch } from "../agent/notices.ts";
import { fillMenus, handleUpdate, type Access, type World } from "../agent/people.ts";
import { UnreachableError } from "../agent/telegram.ts";
import { TEXTS, type Language } from "../lib/texts/index.ts";
import { NEWS } from "../lib/texts/news.ts";

const OWNER = "1";

/** Everybody by chat ID, with their access and language. */
async function setUp(t: TestContext, everybody: Record<string, [Access, Language?]> = {}) {
  const folder = mkdtempSync(join(tmpdir(), "lottery-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const people = filePeople(join(folder, "people.json"));
  for (const [chat, [access, language]] of Object.entries(everybody)) {
    if (chat !== OWNER) await people.add({ chat, name: "x", access });
    if (language) await people.saveSettings(chat, { language });
  }
  const w = { sent: [] as { chat: string; text: string; silent?: boolean }[], menus: [] as object[], unreachable: "" };
  const reach = (chat: string) => {
    if (chat === w.unreachable) throw new UnreachableError("bot was blocked by the user");
  };
  const world: World = {
    ownerChatId: OWNER, people,
    ticketsOf: (chat) => fileStore(join(folder, `${chat}.json`)),
    send: async (chat, text, { silent } = {}) => (reach(chat), void w.sent.push({ chat, text, silent })),
    setMenu: async (_, owner) => ("chat" in owner && reach(owner.chat), void w.menus.push(owner)),
    readPhoto: async () => [], download: async () => "", now: () => new Date("2026-12-25T03:00:00Z"), pauseForPhotos: async () => {},
  };
  return { w, world };
}

test("News: everybody who may use the bot hears it once, in their language and without sound", async (t) => {
  const { w, world } = await setUp(t, { 2: ["allowed", "vi"], 3: ["waiting", "vi"], 4: ["blocked", "vi"], 5: ["allowed", "en"] });
  await tellNews(world);
  await tellNews(world); // the next upgrade, without anything new
  assert.deepEqual(w.sent, [
    { chat: "1", text: `${NEWS.vi}\n\n${NEWS.en}`, silent: true }, // the owner has not written since the bot learned languages
    { chat: "2", text: NEWS.vi, silent: true },
    { chat: "5", text: NEWS.en, silent: true },
  ]);
});

test("News: nothing is new to somebody who has just been let in", async (t) => {
  const { w, world } = await setUp(t);
  const say = (id: number, text: string) => handleUpdate({ update_id: 1, message: { text, chat: { id, type: "private" } } }, world);
  await say(2, "/start");
  await say(1, "/allow_2");
  w.sent.length = 0;
  await tellNews(world);
  assert.deepEqual(w.sent.map(({ chat }) => chat), ["1"]);
});

test("Upgrade: someone who cannot be reached does not keep the others from it, and is told the next time", async (t) => {
  const { w, world } = await setUp(t, { 2: ["allowed"], 3: ["allowed"] });
  w.unreachable = "2";
  await fillMenus(world);
  await tellNews(world);
  assert.deepEqual(w.menus.slice(2), [{ chat: "1" }, { chat: "3" }]);
  assert.deepEqual(w.sent.map(({ chat }) => chat), ["1", "3"]);
  w.unreachable = "";
  await tellNews(world);
  assert.deepEqual(w.sent.map(({ chat }) => chat), ["1", "3", "2"]);
});

/** Runs one check after another. Each is given by what is wrong with the bot, or null. */
function watcher(world: World) {
  const saved: number[] = [];
  const failedChecks = { read: async () => saved.at(-1) ?? 0, save: async (count: number) => void saved.push(count) };
  const check = async (...problems: (string | null)[]) => {
    for (const problem of problems) await watch({ problem: async () => problem, failedChecks }, world);
  };
  return { saved, failedChecks, check };
}

test("Outage: everybody hears once that it has started and once that it is over, in their language", async (t) => {
  const { w, world } = await setUp(t, { 1: ["allowed", "en"], 2: ["allowed", "vi"], 3: ["waiting", "vi"], 4: ["blocked", "vi"], 5: ["allowed"] });
  const { check } = watcher(world);
  const heard = () => w.sent.splice(0);
  const everybody = (event: "started" | "over") => [
    { chat: "1", text: TEXTS.en.outage[event], silent: true },
    { chat: "2", text: TEXTS.vi.outage[event], silent: true },
    { chat: "5", text: `${TEXTS.vi.outage[event]}\n\n${TEXTS.en.outage[event]}`, silent: true },
  ];
  await check("crashed", "crashed");
  assert.deepEqual(heard(), everybody("started"));
  await check("crashed", "crashed", "crashed");
  assert.deepEqual(heard(), []);
  await check(null);
  assert.deepEqual(heard(), everybody("over"));
  await check(null, "crashed", null);
  assert.deepEqual(heard(), []);
  await check("crashed", "crashed");
  assert.deepEqual(heard(), everybody("started"));
});

test("Outage: while the bot works, nothing is saved, and single failed checks are not mentioned", async (t) => {
  const { w, world } = await setUp(t);
  const { check, saved } = watcher(world);
  await check(null, null, null);
  assert.deepEqual(saved, []);
  await check("no answer", null, "no answer", null);
  assert.deepEqual([w.sent, saved], [[], [1, 0, 1, 0]]);
});

test("Outage: a watcher that cannot find out alarms nobody", async (t) => {
  const { w, world } = await setUp(t);
  const { failedChecks, saved } = watcher(world);
  const problem = async () => { throw new Error("not allowed to ask"); };
  for (let i = 0; i < 3; i++) await assert.rejects(watch({ problem, failedChecks }, world), /not allowed/);
  assert.deepEqual([w.sent, saved], [[], []]);
});

test("Outage: one person who cannot be reached does not keep it from the others", async (t) => {
  const { w, world } = await setUp(t, { 2: ["allowed"], 3: ["allowed"] });
  w.unreachable = "2";
  const { check } = watcher(world);
  await check("crashed", "crashed", "crashed", null);
  assert.deepEqual(w.sent.map(({ chat }) => chat), ["1", "3", "1", "3"]);
});
