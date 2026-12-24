// Where AWS starts the agent: queued Telegram messages, the evening schedule, and setup commands.
import { timingSafeEqual } from "node:crypto";
import { ChangeMessageVisibilityCommand, SQSClient } from "@aws-sdk/client-sqs";
import { GetParametersCommand, SSMClient } from "@aws-sdk/client-ssm";
import { eveningCheck, handleMessage, type Message, type Services } from "./bot.ts";
import { readPhotoWithGemini } from "./gemini.ts";
import { dynamoStore } from "./store.ts";
import { telegram } from "./telegram.ts";

type QueueRecord = {
  messageId: string; receiptHandle: string; body: string;
  attributes: { MessageGroupId?: string; ApproximateReceiveCount: string };
};
type Event = { Records?: QueueRecord[]; evening?: boolean; last?: boolean; setup?: "status" | "connect" | "read"; fileId?: string };

const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`missing setting ${name}`);
  return value;
};

const MAX_TRIES = 3; // the same as maxReceiveCount in the template
const ssm = new SSMClient({});
const sqs = new SQSClient({});

type Keys = { botToken: string; geminiKey: string; webhookSecret: string };
let cached: { keys: Keys; until: number } | undefined;

async function loadKeys(): Promise<Keys> {
  if (cached && Date.now() < cached.until) return cached.keys;
  const prefix = env("KEY_PREFIX");
  const names = { botToken: `${prefix}/telegram-bot-token`, geminiKey: `${prefix}/gemini-api-key`, webhookSecret: `${prefix}/webhook-secret` };
  const found = await ssm.send(new GetParametersCommand({ Names: Object.values(names), WithDecryption: true }));
  const read = (name: string) => {
    const value = found.Parameters?.find((p) => p.Name === name)?.Value?.trim();
    if (!value) throw new Error(`missing key ${name}`);
    return value;
  };
  const keys = { botToken: read(names.botToken), geminiKey: read(names.geminiKey), webhookSecret: read(names.webhookSecret) };
  cached = { keys, until: Date.now() + 5 * 60_000 };
  return keys;
}

async function download(url: string, headers: Record<string, string> = {}): Promise<string> {
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; results-reader/1.0)", ...headers },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) return await response.text();
    console.warn("source failed", url, response.status);
  } catch (error) {
    console.warn("source failed", url, (error as Error).name);
  }
  return "";
}

function services(keys: Keys): Services {
  const bot = telegram(keys.botToken);
  return {
    store: dynamoStore(env("TABLE_NAME")),
    readPhoto: async (fileId) => readPhotoWithGemini(await bot.openFile(fileId), { apiKey: keys.geminiKey, model: env("GEMINI_MODEL") }),
    send: (text) => bot.send(env("OWNER_CHAT_ID"), text),
    download,
    now: () => new Date(),
  };
}

function sameSecret(given: string, expected: string): boolean {
  const [a, b] = [Buffer.from(given), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handleRecord(record: QueueRecord, keys: Keys): Promise<void> {
  // API Gateway puts Telegram's secret header here. Anyone else calling the address does not know it.
  if (!sameSecret(record.attributes.MessageGroupId ?? "", keys.webhookSecret)) return console.warn("ignored: not from Telegram");
  const update = JSON.parse(record.body) as { update_id: number; message?: Message & { chat?: { id?: number } } };
  if (!update.message || String(update.message.chat?.id) !== env("OWNER_CHAT_ID")) return console.warn("ignored: not the owner");

  const run = services(keys);
  try {
    await handleMessage(String(update.update_id), update.message, run);
  } catch (error) {
    const tries = Number(record.attributes.ApproximateReceiveCount);
    if (tries === 1) await run.send("⏳ Something is busy right now. I will try again in about a minute.").catch(() => {});
    if (tries >= MAX_TRIES) await run.send("⚠️ I could not finish this message. Please send it again later.").catch(() => {});
    throw error;
  }
}

/** Runs inside AWS so that the bot token never has to leave it. */
async function setup(command: "status" | "connect", keys: Keys): Promise<object> {
  const bot = telegram(keys.botToken);
  if (command === "connect") {
    await bot.call("setWebhook", {
      url: env("WEBHOOK_URL"), secret_token: keys.webhookSecret, allowed_updates: ["message"], max_connections: 1,
    });
  }
  const [me, hook, ...pages] = await Promise.all([
    bot.call<{ username?: string }>("getMe", {}),
    bot.call<{ url?: string; pending_update_count?: number; last_error_message?: string }>("getWebhookInfo", {}),
    ...["https://www.minhngoc.net/ket-qua-xo-so/mien-nam.html", "https://xskt.com.vn/xsmn", "https://xskt.com.vn/rss-feed/mien-nam-xsmn.rss"].map(
      (url) => download(url),
    ),
  ]);
  return {
    bot: me.username,
    connectedHere: hook.url === env("WEBHOOK_URL"),
    connectedTo: hook.url ? new URL(hook.url).host : "nothing",
    waitingMessages: hook.pending_update_count,
    lastError: hook.last_error_message,
    resultPageSizes: pages.map((p) => p.length),
  };
}

export async function handler(event: Event): Promise<unknown> {
  const keys = await loadKeys();
  // Tries a photo without saving or sending anything.
  if (event.setup === "read") return services(keys).readPhoto(event.fileId ?? "");
  if (event.setup) return setup(event.setup, keys);
  if (event.evening) return eveningCheck(event.last ?? false, services(keys));

  const batchItemFailures: { itemIdentifier: string }[] = [];
  for (const record of event.Records ?? []) {
    try {
      await handleRecord(record, keys);
    } catch (error) {
      console.error("message failed", (error as Error).message);
      batchItemFailures.push({ itemIdentifier: record.messageId });
      const retry = new ChangeMessageVisibilityCommand({ QueueUrl: env("QUEUE_URL"), ReceiptHandle: record.receiptHandle, VisibilityTimeout: 60 });
      await sqs.send(retry).catch(() => {}); // otherwise it is retried later, by the queue's own setting
    }
  }
  return { batchItemFailures };
}
