// Where AWS starts the agent: queued work, the evening schedule, and setup commands.
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { ChangeMessageVisibilityCommand, SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { GetParametersCommand, SSMClient } from "@aws-sdk/client-ssm";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { download } from "./download.ts";
import { readPhotoWithGemini } from "./gemini.ts";
import { tellNews } from "./notices.ts";
import { fillMenus, type World } from "./people.ts";
import { handleQueued, queueEvening, type Queue, type QueueRecord } from "./queue.ts";
import { dynamoPeople, dynamoStore } from "./store.ts";
import { telegram } from "./telegram.ts";

type SetupCommand = "status" | "upgraded" | "connect";
type Event = {
  Records?: (QueueRecord & { messageId: string; receiptHandle: string })[];
  evening?: boolean; last?: boolean;
  setup?: SetupCommand | "read"; fileId?: string;
};

const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`missing setting ${name}`);
  return value;
};

const RETRY_AFTER_SECONDS = 60;
const ssm = new SSMClient({});
const sqs = new SQSClient({});
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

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

function connectWorld({ botToken, geminiKey }: Keys): World {
  const bot = telegram(botToken);
  const table = env("TABLE_NAME");
  const ownerChatId = env("OWNER_CHAT_ID");
  return {
    ownerChatId,
    people: dynamoPeople(table, db),
    ticketsOf: (chat) => dynamoStore(table, db, chat === ownerChatId ? undefined : chat),
    readPhoto: async (fileId) => readPhotoWithGemini(await bot.openFile(fileId), { apiKey: geminiKey, model: env("GEMINI_MODEL") }),
    send: bot.send,
    setMenu: bot.setMenu,
    download,
    now: () => new Date(),
  };
}

const connectQueue = ({ webhookSecret }: Keys): Queue => ({
  secret: webhookSecret,
  add: (line, body) => sqs.send(new SendMessageCommand({ QueueUrl: env("QUEUE_URL"), MessageGroupId: line, MessageBody: body })),
});

/** Runs inside AWS so that the bot token never has to leave it. */
async function setup(command: SetupCommand, keys: Keys, world: World): Promise<object> {
  const bot = telegram(keys.botToken);
  if (command === "connect") {
    await bot.call("setWebhook", {
      url: env("WEBHOOK_URL"), secret_token: keys.webhookSecret, allowed_updates: ["message"], max_connections: 1,
    });
  }
  if (command !== "status") await fillMenus(world);
  if (command === "upgraded") await tellNews(world);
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
  const world = connectWorld(keys);
  // Tries a photo without saving or sending anything.
  if (event.setup === "read") return world.readPhoto(event.fileId ?? "");
  if (event.setup) return setup(event.setup, keys, world);

  const queue = connectQueue(keys);
  if (event.evening) return queueEvening({ last: event.last ?? false }, queue, world);

  const batchItemFailures: { itemIdentifier: string }[] = [];
  for (const record of event.Records ?? []) {
    try {
      await handleQueued(record, queue, world);
    } catch (error) {
      console.error("message failed", (error as Error).message);
      batchItemFailures.push({ itemIdentifier: record.messageId });
      const retry = new ChangeMessageVisibilityCommand({ QueueUrl: env("QUEUE_URL"), ReceiptHandle: record.receiptHandle, VisibilityTimeout: RETRY_AFTER_SECONDS });
      // If this fails, the message is still retried, but later: after the queue's own waiting time.
      await sqs.send(retry).catch((problem: Error) => console.warn("could not set the retry time:", problem.message));
    }
  }
  return { batchItemFailures };
}
