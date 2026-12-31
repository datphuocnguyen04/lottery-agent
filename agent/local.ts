// Runs the bot on one computer, without AWS: asks Telegram for messages and keeps tickets in files.
// Start: node --env-file=.env agent/local.ts
import { dirname, join } from "node:path";
import { RESULTS_OUT_AT } from "../lib/lookup.ts";
import { addDays, vietnamClock } from "../lib/tickets.ts";
import { download } from "./download.ts";
import { filePeople, fileStore, type FileStore } from "./file-store.ts";
import { readPhotoWithGemini } from "./gemini.ts";
import { tellNews } from "./notices.ts";
import { checkEvening, fillMenus, handleUpdate, MAX_TRIES, noteArrival, reportFailure, userChats, type Update, type World } from "./people.ts";
import { PHOTO_PAUSE_MS, photoFileIn } from "./photos.ts";
import { telegram, type Telegram } from "./telegram.ts";

const EVENING_TIMES = [RESULTS_OUT_AT, "20:00", "21:30"]; // Vietnam time, the same as in the AWS template
const MINUTE = 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The evening check that is due, or null. A check missed while the computer was off is made up for, but as
 * "last" only on its own evening: the next morning, today's tickets have no result yet and are not overdue.
 */
export function eveningDue(now: Date, done: string | undefined): { slot: string; last: boolean } | null {
  const { today, time } = vietnamClock(now);
  const passed = EVENING_TIMES.filter((t) => t <= time).at(-1);
  const day = passed ? today : addDays(today, -1);
  const slot = `${day} ${passed ?? EVENING_TIMES.at(-1)}`;
  return done !== undefined && done >= slot ? null : { slot, last: passed === EVENING_TIMES.at(-1) };
}

/** Telegram gives messages either to one web address or to a program that asks. Never take a connected bot away. */
export async function checkFree(bot: Pick<Telegram, "call">): Promise<void> {
  const hook = await bot.call<{ url?: string }>("getWebhookInfo", {});
  if (hook.url) {
    throw new Error(`this Telegram bot is already connected to ${new URL(hook.url).host}. Create another bot with @BotFather and use its token here.`);
  }
}

type LocalWorld = Omit<World, "ticketsOf"> & { ticketsOf(chat: string): FileStore };

export function localBot({ bot, world, pause = sleep }: {
  bot: Pick<Telegram, "call">; world: LocalWorld; pause?: (ms: number) => Promise<unknown>;
}) {
  let offset: number | undefined;
  const eveningRetryAt = new Map<string, number>();

  async function evening(chat: string): Promise<void> {
    const now = world.now();
    if (now.getTime() < (eveningRetryAt.get(chat) ?? 0)) return;
    try {
      const store = world.ticketsOf(chat);
      const due = eveningDue(now, store.evening());
      if (!due) return;
      await checkEvening(chat, { last: due.last }, world);
      store.setEvening(due.slot);
    } catch (error) {
      eveningRetryAt.set(chat, now.getTime() + MINUTE);
      console.error("evening check failed, trying again in a minute:", (error as Error).message);
    }
  }

  async function answer(update: Update): Promise<void> {
    if (!update.message) return;
    const chat = String(update.message.chat.id);
    if (!world.ownerChatId) return console.log(`Message from chat ID ${chat}. If that is you, set OWNER_CHAT_ID=${chat} and start again.`);
    for (let attempt = 1; ; attempt++) {
      try {
        return await handleUpdate(update, world, attempt);
      } catch (error) {
        console.error("message failed:", (error as Error).message);
        await reportFailure(attempt, update, world);
        if (attempt === MAX_TRIES) return;
        await pause(MINUTE);
      }
    }
  }

  /** Every message that is waiting. Telegram may answer with the first photo of several, so those get a moment. */
  async function waitingMessages(): Promise<Update[]> {
    const ask = (timeout: number) => bot.call<Update[]>("getUpdates", { offset, timeout, allowed_updates: ["message"] });
    const updates = await ask(15);
    if (!updates.some(({ message }) => message && photoFileIn(message))) return updates;
    await pause(PHOTO_PAUSE_MS);
    return ask(0); // the same ones again, and what has arrived since
  }

  /** The evening checks that are due, then every message that is waiting. */
  return async function round(): Promise<void> {
    if (world.ownerChatId) for (const chat of await userChats(world)) await evening(chat);
    const updates = await waitingMessages();
    for (const update of updates) await noteArrival(update, world);
    for (const update of updates) {
      await answer(update);
      offset = update.update_id + 1; // tells Telegram, on the next call, that this one is done
    }
  };
}

async function main(): Promise<void> {
  const setting = (name: string): string => {
    const value = process.env[name]?.trim();
    if (!value) throw new Error(`missing setting ${name}. Copy .env.example to .env and fill it in.`);
    return value;
  };
  const bot = telegram(setting("TELEGRAM_BOT_TOKEN"));
  const apiKey = setting("GEMINI_API_KEY");
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
  const ownerChatId = process.env.OWNER_CHAT_ID?.trim() ?? "";
  const ownerFile = process.env.DATA_FILE?.trim() || "data/tickets.json";
  const besideIt = (name: string) => join(dirname(ownerFile), name);
  const world: LocalWorld = {
    ownerChatId, download,
    people: filePeople(besideIt("people.json")),
    ticketsOf: (chat) => fileStore(chat === ownerChatId ? ownerFile : besideIt(`tickets-${chat}.json`)),
    readPhoto: async (fileId) => readPhotoWithGemini(await bot.openFile(fileId), { apiKey, model }),
    send: bot.send,
    setMenu: bot.setMenu,
    now: () => new Date(),
    pauseForPhotos: async () => {}, // each round has waited for them already
  };
  for (const chat of await userChats(world)) await world.ticketsOf(chat).open(); // stop now if a file is damaged
  await checkFree(bot);
  if (ownerChatId) {
    // The bot works without these, so a problem here must not stop it.
    await fillMenus(world).catch((problem: Error) => console.warn("The Menu button could not be filled:", problem.message));
    await tellNews(world);
  }

  const round = localBot({ bot, world });
  const me = await bot.call<{ username?: string }>("getMe", {});
  console.log(`@${me.username} is running. Stop it with Ctrl+C.`);
  if (!ownerChatId) console.log("OWNER_CHAT_ID is empty. Send the bot any message to see your chat ID here.");
  for (;;) {
    await round().catch(async (error: Error) => {
      console.error(error.message);
      await sleep(5000);
    });
  }
}

if (import.meta.main) {
  main().catch((error: Error) => {
    console.error(`Could not start: ${error.message}`);
    process.exitCode = 1;
  });
}
