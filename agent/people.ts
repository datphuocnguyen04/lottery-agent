// Who may use the bot. Everybody writes to the same bot, the owner decides who gets in, and each person has
// their own tickets, answers and evening results.
import { countWaiting, eveningCheck, handleMessage, type Message, type Services, type Store } from "./bot.ts";
import { GUIDE, guidePage, INTRODUCTION, OWNER_GUIDE, welcome } from "./guide.ts";
import { UnreachableError } from "./telegram.ts";

/** waiting: has asked, and the owner has not answered yet. */
export type Access = "waiting" | "allowed" | "blocked";
export type Person = { chat: string; name: string; access: Access };

export type People = {
  find(chat: string): Promise<Person | null>;
  list(): Promise<Person[]>;
  /** Adds someone new. A person who is known already stays as they are. */
  add(person: Person): Promise<void>;
  /** Null if nobody with this chat ID has asked. */
  decide(chat: string, access: Access): Promise<Person | null>;
};

type Chat = { id: number; type: string; first_name?: string; last_name?: string; username?: string };
export type Update = { update_id: number; message?: Message & { chat: Chat } };

export type World = Pick<Services, "readPhoto" | "download" | "now"> & {
  ownerChatId: string;
  people: People;
  ticketsOf(chat: string): Store;
  /** Fails with UnreachableError if the person has blocked the bot. */
  send(chat: string, text: string): Promise<void>;
};

/** The owner pays for the AI that reads the photos. */
export const GUEST_PHOTOS_A_DAY = 20;
const LONGEST_NAME = 40;

const servicesFor = (chat: string, { ownerChatId, ticketsOf, send, readPhoto, download, now }: World): Services => ({
  store: ticketsOf(chat),
  photosPerDay: chat === ownerChatId ? undefined : GUEST_PHOTOS_A_DAY,
  send: (text) => send(chat, text),
  readPhoto, download, now,
});

/** One message from anybody who writes to the bot. */
export async function handleUpdate({ update_id, message }: Update, world: World): Promise<void> {
  if (!message) return console.warn("ignored: not a message");
  const chat = String(message.chat.id);

  if (chat !== world.ownerChatId) {
    if (message.chat.type !== "private") return console.warn("ignored: not a private chat");
    const person = await world.people.find(chat);
    if (!person) return askOwner(message.chat, world);
    if (person.access === "blocked") return console.warn("ignored: a blocked person");
    if (person.access === "waiting") return world.send(chat, STILL_WAITING);
  }

  const text = message.text?.trim() ?? "";
  if (text.startsWith("/")) return world.send(chat, await answerCommand(text, chat, world));
  return handleMessage(String(update_id), message, servicesFor(chat, world));
}

const ASKED = [
  INTRODUCTION,
  "⏳ This bot is private, so I have asked its owner to let you in. I will write to you when they do. " +
    "Please send your tickets after that: nothing is saved yet.",
  "Good to know: the owner's bot stores your tickets, and Google's AI reads your photos.",
].join("\n\n");
const STILL_WAITING = "⏳ I am still waiting for the owner to let you in, and will write to you then. Nothing you send now is saved.";

async function askOwner(chat: Chat, { ownerChatId, people, send }: World): Promise<void> {
  const person: Person = { chat: String(chat.id), name: nameOf(chat), access: "waiting" };
  // Ask first, save second. The other way round, a failure in between would leave the person waiting for ever.
  await send(ownerChatId, `👤 ${person.name} wants to use your bot.\n\nAllow: /allow_${person.chat}\nBlock: /block_${person.chat}`);
  await people.add(person);
  await send(person.chat, ASKED);
}

/** People choose their own names, so nothing in one may look like a command, a link or another line. */
function nameOf({ first_name = "", last_name = "", username }: Chat): string {
  const letters = `${first_name} ${last_name}`.replace(/[^\p{L}\p{M}\p{N}'-]+/gu, " ").trim();
  const name = [...letters].slice(0, LONGEST_NAME).join("") || "Someone";
  return username ? `${name} (@${username})` : name;
}

async function answerCommand(text: string, chat: string, world: World): Promise<string> {
  const isOwner = chat === world.ownerChatId;
  const answer = (isOwner ? await answerOwner(text, world) : null) ?? guidePage(text);
  return answer ?? welcome(isOwner ? OWNER_GUIDE : GUIDE, await countWaiting(world.ticketsOf(chat)));
}

/** The answer to the commands that only the owner has, or null for any other. */
async function answerOwner(text: string, world: World): Promise<string | null> {
  if (text === "/people") return describePeople(await world.people.list());
  const [, decision, chat] = /^\/(allow|block)_(\d+)$/.exec(text) ?? [];
  if (!decision) return null;

  const person = await world.people.decide(chat, decision === "allow" ? "allowed" : "blocked");
  if (!person) return "I don't know this person. /people shows everybody who has asked.";
  if (decision === "allow") return letIn(person, world);
  return `🚫 ${person.name} is blocked now. I have not told them. Their saved tickets stay, in case you change your mind: /allow_${chat}`;
}

async function letIn({ chat, name }: Person, { ticketsOf, send }: World): Promise<string> {
  const greeting = [
    "✅ The owner has let you in!",
    welcome(GUIDE, await countWaiting(ticketsOf(chat))),
    `You can send up to ${GUEST_PHOTOS_A_DAY} photos a day.`,
  ].join("\n\n");
  try {
    await send(chat, greeting);
    return `✅ ${name} can use the bot now. I have told them.`;
  } catch (error) {
    if (!(error instanceof UnreachableError)) throw error;
    return `✅ ${name} can use the bot now, but I could not tell them. They may have blocked it.`;
  }
}

const ACCESS_LINE: Record<Access, (person: Person) => string> = {
  waiting: ({ name, chat }) => `⏳ ${name} is waiting for you: /allow_${chat} or /block_${chat}`,
  allowed: ({ name, chat }) => `✅ ${name} can use the bot: /block_${chat}`,
  blocked: ({ name, chat }) => `🚫 ${name} is blocked: /allow_${chat}`,
};

function describePeople(people: Person[]): string {
  if (people.length === 0) return "👥 Nobody has asked yet. Send people the link to this bot. When they press Start, I ask you here.";
  const lines = (["waiting", "allowed", "blocked"] as const).flatMap((access) =>
    people.filter((p) => p.access === access).map(ACCESS_LINE[access]),
  );
  return ["👥 Who may use this bot, besides you:", ...lines].join("\n\n");
}

/** The chats to check every evening: the owner's, and everybody's who was let in. */
export async function chatsToCheck({ ownerChatId, people }: World): Promise<string[]> {
  const allowed = (await people.list()).filter(({ access }) => access === "allowed");
  return [ownerChatId, ...allowed.map(({ chat }) => chat)];
}

export async function checkEvening(chat: string, check: { last: boolean }, world: World): Promise<void> {
  try {
    await eveningCheck(check, servicesFor(chat, world));
  } catch (error) {
    if (!(error instanceof UnreachableError)) throw error;
    console.warn("evening results kept: this person cannot be reached"); // their tickets stay open until they can
  }
}
