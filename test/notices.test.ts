// What everybody is told without asking: the news after an upgrade.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filePeople, fileStore } from "../agent/file-store.ts";
import { tellNews } from "../agent/notices.ts";
import { fillMenus, handleUpdate, type Access, type World } from "../agent/people.ts";
import { UnreachableError } from "../agent/telegram.ts";
import type { Language } from "../lib/texts/index.ts";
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
    readPhoto: async () => [], download: async () => "", now: () => new Date("2026-12-25T03:00:00Z"),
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
