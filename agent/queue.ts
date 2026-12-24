// One line per person in the queue. A message that fails is tried again later and holds up its line until then,
// so nobody shares one. Telegram's messages all arrive in the same line and are handed on from there.
import { timingSafeEqual } from "node:crypto";
import { reportFailure } from "./bot.ts";
import { chatsToCheck, checkEvening, handleUpdate, type Update, type World } from "./people.ts";

/** The body is an Update from Telegram, or in a person's own line a Task. */
export type QueueRecord = { body: string; attributes: { MessageGroupId?: string; ApproximateReceiveCount: string } };
type Task = { chat: string; update: Update } | { chat: string; evening: { last: boolean } };

export type Queue = {
  /** Only Telegram and this agent know it. A line is named after it, so nobody else can put anything in one. */
  secret: string;
  add(line: string, body: string): Promise<unknown>;
};

const BETWEEN = "."; // never part of the secret: Telegram allows only letters, digits, _ and - in it

const handOn = (task: Task, { secret, add }: Queue) => add(`${secret}${BETWEEN}${task.chat}`, JSON.stringify(task));

function sameSecret(given: string, expected: string): boolean {
  const [a, b] = [Buffer.from(given), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function handleQueued({ body, attributes }: QueueRecord, queue: Queue, world: World): Promise<void> {
  // API Gateway names the line after Telegram's secret header. Anyone else calling the address does not know it.
  const [secret, chat] = (attributes.MessageGroupId ?? "").split(BETWEEN);
  if (!sameSecret(secret, queue.secret)) return console.warn("ignored: not from Telegram");
  if (chat) return doTask(JSON.parse(body) as Task, Number(attributes.ApproximateReceiveCount), world);

  const update = JSON.parse(body) as Update;
  if (!update.message) return console.warn("ignored: not a message");
  await handOn({ chat: String(update.message.chat.id), update }, queue);
}

async function doTask(task: Task, attempt: number, world: World): Promise<void> {
  if ("evening" in task) return checkEvening(task.chat, task.evening, world);
  try {
    await handleUpdate(task.update, world);
  } catch (error) {
    await reportFailure(attempt, { send: (text) => world.send(task.chat, text) });
    throw error;
  }
}

/** One task per person, so trouble with one check neither stops the others nor repeats their results. */
export async function queueEvening(evening: { last: boolean }, queue: Queue, world: World): Promise<void> {
  for (const chat of await chatsToCheck(world)) await handOn({ chat, evening }, queue);
}
