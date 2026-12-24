// Runs the bot on one computer, without AWS: asks Telegram for messages and keeps tickets in a file.
// Start: node --env-file=.env agent/local.ts
import { eveningCheck, handleMessage, type Message, type Services } from "./bot.ts";
import { download } from "./download.ts";
import { fileStore, type FileStore } from "./file-store.ts";
import { readPhotoWithGemini } from "./gemini.ts";
import { telegram, type Telegram } from "./telegram.ts";

const EVENING_TIMES = ["19:30", "20:30", "21:30"]; // Vietnam time, the same as in the AWS template
const MAX_TRIES = 3;
const MINUTE = 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Update = { update_id: number; message?: Message & { chat?: { id?: number } } };

/**
 * The evening check that is due, or null. A check missed while the computer was off is made up for, but as
 * "last" only on its own evening: the next morning, today's tickets have no result yet and are not overdue.
 */
export function eveningDue(now: Date, done: string | undefined): { slot: string; last: boolean } | null {
  const vietnam = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString();
  const time = vietnam(now.getTime()).slice(11, 16);
  const passed = EVENING_TIMES.filter((t) => t <= time).at(-1);
  const day = vietnam(now.getTime() - (passed ? 0 : 24 * 3_600_000)).slice(0, 10);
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

export function localBot({ bot, ownerChatId, store, services, pause = sleep }: {
  bot: Pick<Telegram, "call">; ownerChatId: string; store: FileStore; services: Services; pause?: (ms: number) => Promise<unknown>;
}) {
  let offset: number | undefined;
  let eveningRetryAt = 0;

  async function evening(): Promise<void> {
    const now = services.now();
    if (now.getTime() < eveningRetryAt) return;
    try {
      const due = eveningDue(now, store.evening());
      if (!due) return;
      await eveningCheck(due.last, services);
      store.setEvening(due.slot);
    } catch (error) {
      eveningRetryAt = now.getTime() + MINUTE;
      console.error("evening check failed, trying again in a minute:", (error as Error).message);
    }
  }

  async function answer({ update_id, message }: Update): Promise<void> {
    if (!message) return;
    const chat = String(message.chat?.id);
    if (!ownerChatId) return console.log(`Message from chat ID ${chat}. If that is you, set OWNER_CHAT_ID=${chat} and start again.`);
    if (chat !== ownerChatId) return console.warn("ignored: not the owner");
    for (let attempt = 1; ; attempt++) {
      try {
        return await handleMessage(String(update_id), message, services);
      } catch (error) {
        console.error("message failed:", (error as Error).message);
        if (attempt === MAX_TRIES) {
          return await services.send("⚠️ I could not finish this message. Please send it again later.").catch(() => {});
        }
        if (attempt === 1) await services.send("⏳ Something is busy right now. I will try again in about a minute.").catch(() => {});
        await pause(MINUTE);
      }
    }
  }

  /** One evening check if it is due, then every message that is waiting. */
  return async function round(): Promise<void> {
    if (ownerChatId) await evening();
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
  const store = fileStore(process.env.DATA_FILE?.trim() || "data/tickets.json");
  await store.open(); // stop now if the file is damaged
  await checkFree(bot);

  const round = localBot({
    bot, ownerChatId, store,
    services: {
      store, download,
      readPhoto: async (fileId) => readPhotoWithGemini(await bot.openFile(fileId), { apiKey, model }),
      send: (text) => bot.send(ownerChatId, text),
      now: () => new Date(),
    },
  });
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
