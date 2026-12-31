// Who may use the bot. Everybody writes to the same bot, the owner decides who gets in, and each person has
// their own tickets, answers, evening results and language.
import { languageOfApp, TEXTS, type Language, type Texts } from "../lib/texts/index.ts";
import { NEWS } from "../lib/texts/news.ts";
import { exampleDates, vietnamClock } from "../lib/tickets.ts";
import { countWaiting, eveningCheck, handleMessage, type Message, type Services, type Store } from "./bot.ts";
import { guidePage, menuFor, otherLanguageLine, welcome, type MenuEntry } from "./guide.ts";
import { photoFileIn } from "./photos.ts";
import { UnreachableError } from "./telegram.ts";

/** waiting: has asked, and the owner has not answered yet. */
export type Access = "waiting" | "allowed" | "blocked";
export type Person = { chat: string; name: string; access: Access };
/** What the bot remembers about somebody, the owner included. */
export type Settings = { language?: Language; newsSeen?: string };

export type People = {
  find(chat: string): Promise<Person | null>;
  list(): Promise<Person[]>;
  /** Adds someone new. A person who is known already stays as they are. */
  add(person: Person): Promise<void>;
  /** Null if nobody with this chat ID has asked. */
  decide(chat: string, access: Access): Promise<Person | null>;
  /** Empty for somebody new. */
  settings(chat: string): Promise<Settings>;
  saveSettings(chat: string, changes: Settings): Promise<void>;
};

type Chat = { id: number; type: string; first_name?: string; last_name?: string; username?: string };
type Incoming = Message & { chat: Chat; from?: { language_code?: string } };
export type Update = { update_id: number; message?: Incoming };

/** One person, or everybody without a menu of their own whose app has this language. "" stands for any other. */
export type MenuOwner = { chat: string } | { appLanguage: Language | "" };

export type World = Pick<Services, "readPhoto" | "download" | "now" | "pauseForPhotos"> & {
  ownerChatId: string;
  people: People;
  ticketsOf(chat: string): Store;
  /** Fails with UnreachableError if the person has blocked the bot. */
  send(chat: string, text: string, options?: { silent?: boolean }): Promise<void>;
  /** Telegram keeps a menu until it is replaced. */
  setMenu(menu: MenuEntry[], owner: MenuOwner): Promise<void>;
};

/** The owner pays for the AI that reads the photos. */
export const GUEST_PHOTOS_A_DAY = 20;
export const MAX_TRIES = 3; // the same as maxReceiveCount in the template
const LONGEST_NAME = 40;
const LANGUAGE_COMMANDS: Record<string, Language> = { "/vi": "vi", "/en": "en" };

const servicesFor = (chat: string, texts: Texts, { ownerChatId, ticketsOf, send, readPhoto, download, now, pauseForPhotos }: World): Services => ({
  store: ticketsOf(chat),
  texts,
  photosPerDay: chat === ownerChatId ? undefined : GUEST_PHOTOS_A_DAY,
  send: (text) => send(chat, text),
  readPhoto, download, now, pauseForPhotos,
});

/** Undefined for somebody who has not asked. */
const accessOf = async (chat: string, { ownerChatId, people }: World): Promise<Access | undefined> =>
  chat === ownerChatId ? "allowed" : (await people.find(chat))?.access;

/**
 * Call it as soon as a message arrives, before those in front of it are answered: that is how photos sent together
 * find each other. Never fails, because a photo that is not noted only gets an answer of its own.
 */
export async function noteArrival({ update_id, message }: Update, world: World): Promise<void> {
  const fileId = message && photoFileIn(message);
  if (!fileId) return;
  const chat = String(message.chat.id);
  try {
    if ((await accessOf(chat, world)) !== "allowed") return; // nothing is stored for strangers
    await world.ticketsOf(chat).notePhoto({ id: String(update_id), fileId });
  } catch (error) {
    console.warn("photo not noted, it gets its own answer:", (error as Error).message);
  }
}

/** One message from anybody who writes to the bot. attempt: 1 for the first try. */
export async function handleUpdate({ update_id, message }: Update, world: World, attempt = 1): Promise<void> {
  if (!message) return console.warn("ignored: not a message");
  const chat = String(message.chat.id);
  const isOwner = chat === world.ownerChatId;
  if (!isOwner && message.chat.type !== "private") return console.warn("ignored: not a private chat");
  const access = await accessOf(chat, world);
  if (access === "blocked") return console.warn("ignored: a blocked person");

  const text = message.text?.trim() ?? "";
  const texts = TEXTS[await languageOf(message, world)];
  if (!access) return askOwner(message.chat, texts, world);
  if (access === "waiting") return world.send(chat, texts.people.stillWaiting);
  if (text.startsWith("/")) return world.send(chat, await answerCommand(text, { chat, texts }, world));
  return handleMessage(String(update_id), message, { ...servicesFor(chat, texts, world), isLastTry: attempt >= MAX_TRIES });
}

/** The language of the first message's app, until the person chooses one. */
async function languageOf({ chat, from, text = "" }: Incoming, world: World): Promise<Language> {
  const id = String(chat.id);
  const { language: saved } = await world.people.settings(id);
  const language = LANGUAGE_COMMANDS[text.trim()] ?? saved ?? languageOfApp(from?.language_code);
  if (language !== saved) {
    await showMenu(id, language, world);
    await world.people.saveSettings(id, { language });
  }
  return language;
}

/** English for somebody who has not written since the bot learned languages. */
const savedLanguage = async (chat: string, { people }: World) => (await people.settings(chat)).language ?? "en";

const showMenu = (chat: string, language: Language, { ownerChatId, setMenu }: World) =>
  setMenu(menuFor(TEXTS[language], { isOwner: chat === ownerChatId }), { chat });

/** A new version can have new commands, so it fills every Menu button again. */
export async function fillMenus(world: World): Promise<void> {
  const guest = { isOwner: false };
  await world.setMenu(menuFor(TEXTS.en, guest), { appLanguage: "" });
  await world.setMenu(menuFor(TEXTS.vi, guest), { appLanguage: "vi" });
  await forEverybody("filling the menu", world, async (chat) => showMenu(chat, await savedLanguage(chat, world), world));
}

async function askOwner(chat: Chat, texts: Texts, world: World): Promise<void> {
  const { ownerChatId, people, send } = world;
  const { people: toOwner } = TEXTS[await savedLanguage(ownerChatId, world)];
  const person: Person = { chat: String(chat.id), name: nameOf(chat, toOwner.someone), access: "waiting" };
  // Ask first, save second. The other way round, a failure in between would leave the person waiting for ever.
  await send(ownerChatId, toOwner.wantsIn(person.name, person.chat));
  await people.add(person);
  await send(person.chat, [texts.guide.introduction, texts.people.ownerAsked, texts.people.goodToKnow, otherLanguageLine(texts)].join("\n\n"));
}

/** People choose their own names, so nothing in one may look like a command, a link or another line. */
function nameOf({ first_name = "", last_name = "", username }: Chat, someone: string): string {
  const letters = `${first_name} ${last_name}`.replace(/[^\p{L}\p{M}\p{N}'-]+/gu, " ").trim();
  const name = [...letters].slice(0, LONGEST_NAME).join("") || someone;
  return username ? `${name} (@${username})` : name;
}

type Reader = { chat: string; texts: Texts };

async function answerCommand(text: string, { chat, texts }: Reader, world: World): Promise<string> {
  const isOwner = chat === world.ownerChatId;
  const answer = (isOwner ? await answerOwner(text, texts, world) : null) ?? guidePage(text, texts, exampleDates(vietnamClock(world.now()).today));
  return answer ?? welcome(texts, { isOwner, waitingTickets: await countWaiting(world.ticketsOf(chat)) });
}

/** The answer to the commands that only the owner has, or null for any other. */
async function answerOwner(text: string, texts: Texts, world: World): Promise<string | null> {
  if (text === "/people") return describePeople(await world.people.list(), texts);
  const [, decision, chat] = /^\/(allow|block)_(\d+)$/.exec(text) ?? [];
  if (!decision) return null;

  const person = await world.people.decide(chat, decision === "allow" ? "allowed" : "blocked");
  if (!person) return texts.people.unknown;
  if (decision === "allow") return letIn(person, texts, world);
  return texts.people.nowBlocked(person.name, chat);
}

async function letIn({ chat, name }: Person, { people: toOwner }: Texts, world: World): Promise<string> {
  const language = await savedLanguage(chat, world);
  const texts = TEXTS[language];
  const greeting = [
    texts.people.letIn,
    welcome(texts, { isOwner: false, waitingTickets: await countWaiting(world.ticketsOf(chat)) }),
    texts.people.photosADay(GUEST_PHOTOS_A_DAY),
  ].join("\n\n");
  await world.people.saveSettings(chat, { newsSeen: NEWS.id }); // nothing is new to somebody who starts now
  try {
    await showMenu(chat, language, world);
    await world.send(chat, greeting);
    return toOwner.nowAllowed(name);
  } catch (error) {
    if (!(error instanceof UnreachableError)) throw error;
    return toOwner.allowedNotTold(name);
  }
}

function describePeople(people: Person[], { people: texts }: Texts): string {
  if (people.length === 0) return texts.nobody;
  const lines = (["waiting", "allowed", "blocked"] as const).flatMap((access) =>
    people.filter((p) => p.access === access).map(({ name, chat }) => texts[access](name, chat)),
  );
  return [texts.list, ...lines].join("\n\n");
}

type Users = Pick<World, "ownerChatId" | "people">;

/** Everybody who may use the bot: the owner, and whoever was let in. */
export async function userChats({ ownerChatId, people }: Users): Promise<string[]> {
  const allowed = (await people.list()).filter(({ access }) => access === "allowed");
  return [ownerChatId, ...allowed.map(({ chat }) => chat)];
}

/** Trouble with one person, such as one who has blocked the bot, does not keep the others from it. */
export async function forEverybody(what: string, users: Users, action: (chat: string) => Promise<void>): Promise<void> {
  for (const chat of await userChats(users)) {
    await action(chat).catch((error: Error) => console.warn(`${what} failed for one person:`, error.message));
  }
}

/** Tells the person after the first failure and after the last one. */
export async function reportFailure(attempt: number, { message }: Update, world: World): Promise<void> {
  if (!message || (attempt > 1 && attempt < MAX_TRIES)) return;
  const chat = String(message.chat.id);
  // The database may be what failed, and then the language in it cannot be read either.
  const { language } = await world.people.settings(chat).catch((): Settings => ({}));
  const { answer } = TEXTS[language ?? languageOfApp(message.from?.language_code)];
  try {
    await world.send(chat, attempt === 1 ? answer.busy : answer.gaveUp);
  } catch (error) {
    console.error("could not tell the person about a failure:", (error as Error).message);
  }
}

export async function checkEvening(chat: string, check: { last: boolean }, world: World): Promise<void> {
  try {
    await eveningCheck(check, servicesFor(chat, TEXTS[await savedLanguage(chat, world)], world));
  } catch (error) {
    if (!(error instanceof UnreachableError)) throw error;
    console.warn("evening results kept: this person cannot be reached"); // their tickets stay open until they can
  }
}
