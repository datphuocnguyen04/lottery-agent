// Runs the bot on one computer, without AWS: asks Telegram for messages and keeps tickets in files.
// Start: node --env-file=.env agent/local.ts
import { dirname, join } from "node:path";
import { RESULTS_OUT_AT } from "../lib/lookup.ts";
import { addDays, vietnamClock } from "../lib/tickets.ts";
import { MAX_TRIES, reportFailure } from "./bot.ts";
import { download } from "./download.ts";
import { filePeople, fileStore, type FileStore } from "./file-store.ts";
import { readPhotoWithGemini } from "./gemini.ts";
import { setMenu } from "./guide.ts";
import { chatsToCheck, checkEvening, handleUpdate, type Update, type World } from "./people.ts";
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
        return await handleUpdate(update, world);
      } catch (error) {
        console.error("message failed:", (error as Error).message);
        await reportFailure(attempt, { send: (text) => world.send(chat, text) });
        if (attempt === MAX_TRIES) return;
        await pause(MINUTE);
      }
    }
  }

  /** The evening checks that are due, then every message that is waiting. */
  return async function round(): Promise<void> {
    if (world.ownerChatId) for (const chat of await chatsToCheck(world)) await evening(chat);
    const updates = await bot.call<Update[]>("getUpdates", { offset, timeout: 15, allowed_updates: ["message"] });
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
    now: () => new Date(),
  };
  for (const chat of await chatsToCheck(world)) await world.ticketsOf(chat).open(); // stop now if a file is damaged
  await checkFree(bot);
  if (ownerChatId) {
    // The bot works without it, so a problem here must not stop it.
    await setMenu(bot, ownerChatId).catch((problem: Error) =>
      console.warn("The Menu button could not be filled. Press Start in the chat with your bot, then start this again.", problem.message),
    );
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
