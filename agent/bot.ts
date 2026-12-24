// What the bot says to one person about their tickets, and what it saves. No network and no clock: everything
// outside comes in through Services.
import { drawIsOver, lookup, RESULTS_OUT_AT } from "../lib/lookup.ts";
import {
  answerOf, confirmMessage, describeAgain, readPhotoItems, reminder, sortPhotoTickets,
  type Checked, type Held, type HeldAgain, type PhotoItem,
} from "../lib/photos.ts";
import { buildReport } from "../lib/results.ts";
import { combine, describeLot, HELP, parseTypedLine, ticketId, vietnamClock, type Lot, type Ticket } from "../lib/tickets.ts";

/**
 * confirm: read from a photo, waiting for "yes" or "no".
 * waiting: typed, waiting for the draw. waiting-photo: the same from a photo, deleted if it does not win.
 */
export type OpenStatus = "confirm" | "waiting" | "waiting-photo";
export type DoneStatus = "won" | "lost" | "no-draw";
export type Status = OpenStatus | DoneStatus;
export type SavedLot = Held & { status: Status };
export type Row = SavedLot & { id: string };

const OPEN: Status[] = ["confirm", "waiting", "waiting-photo"] satisfies OpenStatus[];
export const isOpen = (status: Status) => OPEN.includes(status);

/**
 * A ticket is saved once, with a quantity. Until "yes", what was read from each photo is held apart from that.
 * Every change either happens completely or fails, so a retry never counts a ticket twice.
 */
export type Store = {
  /** Every ticket that is not finished, held ones included. Must include rows added a moment ago. */
  open(): Promise<Row[]>;
  /** How many of this ticket are saved as finished. */
  finished(ticket: Ticket): Promise<number>;
  /** Holds what was read from a photo. Holding the same id again replaces it. */
  hold(rows: Row[]): Promise<void>;
  /** Adds typed tickets to the saved ones. The same message is added only once. */
  addTyped(messageId: string, lots: SavedLot[]): Promise<void>;
  /** Takes rows of one ticket away and adds their quantity to the saved ticket. Fails if a row has changed. */
  move(rows: Row[], status: Status, result: string): Promise<void>;
  /** Fails if the row has changed. */
  remove(row: Row): Promise<void>;
  photoRead(id: string): Promise<PhotoItem[] | null>;
  keepPhotoRead(id: string, items: PhotoItem[]): Promise<void>;
  /** Counts a photo message, once however often it is delivered. False if the day's limit is reached. */
  countPhoto(id: string, allowance: { day: string; limit: number }): Promise<boolean>;
};

/** The connections for one person. */
export type Services = {
  store: Store;
  /** Missing means no limit. */
  photosPerDay?: number;
  /** Opens a Telegram file and lets the AI read it. */
  readPhoto(fileId: string): Promise<PhotoItem[]>;
  send(text: string): Promise<void>;
  /** Returns "" on any failure, so a source that is down never reads as "lost". */
  download(url: string, headers?: Record<string, string>): Promise<string>;
  now(): Date;
};

export type Message = {
  text?: string;
  photo?: { file_id: string }[];
  document?: { file_id: string; mime_type?: string };
};

const MAX_TICKETS = 50;
const EVENING = `I check every evening at ${RESULTS_OUT_AT}.`;

const bullets = (lots: Lot[]) => lots.map((lot) => `• ${describeLot(lot)}`);
const total = (lots: Lot[]) => lots.reduce((sum, { quantity }) => sum + quantity, 0);

type Group = Held & { rows: Row[] };

/** The same ticket can be in several rows, such as from two photos. */
function groupByTicket(rows: Row[]): Group[] {
  const groups = Map.groupBy(rows, (r) => ticketId(r.ticket));
  return [...groups.values()].map((same) => ({
    ticket: same[0].ticket, quantity: total(same), result: same.find((r) => r.result)?.result ?? "", rows: same,
  }));
}

/** What was read from a photo is not saved before the "yes". */
const savedAndOpen = async (store: Store) => (await store.open()).filter((r) => r.status !== "confirm");
export const countWaiting = async (store: Store) => total(await savedAndOpen(store));

async function countSaved<T extends Lot>(lots: T[], store: Store): Promise<(T & { saved: number })[]> {
  const waiting = await savedAndOpen(store);
  return Promise.all(
    lots.map(async (lot) => {
      const same = waiting.filter((r) => ticketId(r.ticket) === ticketId(lot.ticket));
      return { ...lot, saved: total(same) + (await store.finished(lot.ticket)) };
    }),
  );
}
const join = (parts: string[]) => parts.filter(Boolean).join("\n\n");

/** Checks tickets whose draw is over; the others get outcome null. */
async function check(lots: Lot[], services: Services): Promise<Checked[]> {
  const { today, time } = vietnamClock(services.now());
  const over = lots.map(({ ticket }) => drawIsOver(ticket.drawDate, today, time));
  const past = lots.filter((_, i) => over[i]).map(({ ticket }) => ticket);
  const outcomes = past.length > 0 ? await lookup(past, services.download) : [];
  let next = 0;
  return lots.map(({ ticket, quantity }, i) => ({ ticket, quantity, outcome: over[i] ? outcomes[next++] : null }));
}

/** Runs one change per row and says which rows worked. */
async function changeEach<T>(items: T[], change: (item: T) => Promise<void>): Promise<boolean[]> {
  const results = await Promise.allSettled(items.map(change));
  for (const r of results) if (r.status === "rejected") console.error("ticket change failed", r.reason);
  return results.map((r) => r.status === "fulfilled");
}

export const MAX_TRIES = 3; // the same as maxReceiveCount in the template

/** Tells the person after the first failure and after the last one. */
export async function reportFailure(attempt: number, { send }: Pick<Services, "send">): Promise<void> {
  try {
    if (attempt === 1) await send("⏳ Something is busy right now. I will try again in about a minute.");
    if (attempt >= MAX_TRIES) await send("⚠️ I could not finish this message. Please send it again later.");
  } catch (error) {
    console.error("could not tell the person about a failure:", (error as Error).message);
  }
}

/** id must be the same when the same message is delivered twice, so nothing is saved twice. */
export async function handleMessage(id: string, message: Message, services: Services): Promise<void> {
  if (message.photo?.length) return handlePhoto(id, message.photo.at(-1)!.file_id, services); // sizes go from small to large
  if (message.document) {
    if (message.document.mime_type?.startsWith("image/")) return handlePhoto(id, message.document.file_id, services);
    return services.send(`📷 I can only read pictures. Please send a photo, or type the ticket.\n\n${HELP}`);
  }
  const answer = answerOf(message.text ?? "");
  if (answer === "yes") return handleYes(services);
  if (answer === "no") return handleNo(services);
  return handleTyped(id, message.text ?? "", services);
}

/** Checks finished draws at once, holds wins and open tickets, and asks before saving. */
async function handlePhoto(id: string, fileId: string, services: Services): Promise<void> {
  const { store, send, photosPerDay } = services;
  const { today } = vietnamClock(services.now());
  let items = await store.photoRead(id);
  if (!items) {
    if (photosPerDay !== undefined && !(await store.countPhoto(id, { day: today, limit: photosPerDay }))) {
      return send(`📷 You have sent ${photosPerDay} photos today, and that is the limit. Please type your tickets, or send this photo again tomorrow.\n\n${HELP}`);
    }
    items = await services.readPhoto(fileId);
    await store.keepPhotoRead(id, items); // a retry must not pay for reading the photo again
  }

  const { tickets, problems } = readPhotoItems(items.slice(0, MAX_TICKETS), today);
  if (items.length > MAX_TICKETS) {
    problems.push(`• I read only ${MAX_TICKETS} of ${items.length} tickets. Please send the rest in another photo.`);
  }
  const trouble = problems.length > 0 ? ["❌ Not checked:", ...problems].join("\n") : "";
  if (tickets.length === 0) {
    return send(join(["📷 I could not read a ticket in this photo. Please type it instead.", trouble || HELP]));
  }

  const { held, report } = sortPhotoTickets(await check(combine(tickets.map((ticket) => ({ ticket, quantity: 1 }))), services));
  if (held.length === 0) return send(join([report, trouble]));
  await store.hold(held.map((h, i) => ({ ...h, id: `${id}-${i}`, status: "confirm" })));
  const unconfirmed = (await store.open()).filter((r) => r.status === "confirm");
  await send(join([report, trouble, confirmMessage(await countSaved(groupByTicket(unconfirmed), store))]));
}

const NOTHING_TO_ANSWER = "There are no photo tickets waiting for your answer.";
const again = (answer: string, failed: Lot[]) =>
  failed.length > 0 ? [`⚠️ That did not work for these. Please reply "${answer}" again:`, ...bullets(failed)].join("\n") : "";

async function handleNo({ store, send }: Services): Promise<void> {
  const rows = (await store.open()).filter((r) => r.status === "confirm");
  if (rows.length === 0) return send(NOTHING_TO_ANSWER);
  const done = await changeEach(rows, (row) => store.remove(row));
  const dropped = combine(rows.filter((_, i) => done[i]));
  await send(
    join([
      dropped.length > 0 ? ["🗑 Dropped:", ...bullets(dropped)].join("\n") : "",
      dropped.length > 0 ? "Please type the correct ticket, like: Bến Tre 776550 22/12" : "",
      again("no", combine(rows.filter((_, i) => !done[i]))),
    ]),
  );
}

type Decision = { group: Group & HeldAgain; status: Status; result: string };

async function handleYes(services: Services): Promise<void> {
  const { store, send } = services;
  const rows = (await store.open()).filter((r) => r.status === "confirm");
  if (rows.length === 0) return send(NOTHING_TO_ANSWER);

  // Counted before saving: after it, a failure here would lose the answer.
  const groups = await countSaved(groupByTicket(rows), services.store);
  // A draw may have finished since the photo was sent, so open tickets are checked again.
  const unchecked = groups.filter((g) => !g.result);
  const checked = await check(unchecked, services);
  const keep: Decision[] = groups.filter((g) => g.result).map((group) => ({ group, status: "won", result: group.result }));
  const noWin: Row[] = [];
  checked.forEach((c, i) => {
    const group = unchecked[i];
    if (c.outcome?.status === "won") keep.push({ group, status: "won", result: sortPhotoTickets([c]).held[0].result });
    else if (c.outcome === null || c.outcome.status === "pending") keep.push({ group, status: "waiting-photo", result: "" });
    else noWin.push(...group.rows);
  });

  const done = await changeEach(keep, (k) => store.move(k.group.rows, k.status, k.result));
  const saved = (status: Status) =>
    keep.filter((k, i) => done[i] && k.status === status).map((k) => `• ${describeAgain(k.group)}`);
  const [won, waiting] = [saved("won"), saved("waiting-photo")];
  await send(
    join([
      sortPhotoTickets(checked).report,
      won.length > 0 ? ["✅ Win saved:", ...won].join("\n") : "",
      waiting.length > 0 ? ["✅ Waiting for the draw:", ...waiting].join("\n") + `\n\n${EVENING}` : "",
      again("yes", keep.filter((_, i) => !done[i]).map((k) => k.group)),
    ]),
  );
  // Deleted only after the person has seen the result.
  await changeEach(noWin, (row) => store.remove(row));
}

/** Typed tickets are all kept, with their result. */
async function handleTyped(id: string, text: string, services: Services): Promise<void> {
  const { today } = vietnamClock(services.now());
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const typed = lines.flatMap((line) => parseTypedLine(line, today));
  const lots: Lot[] = [];
  const problems: string[] = [];
  for (const { text: ticketText, parsed } of typed.slice(0, MAX_TICKETS)) {
    if ("ticket" in parsed) lots.push(parsed);
    else problems.push(`• ${ticketText.slice(0, 80)}: ${parsed.error}`);
  }
  if (typed.length > MAX_TICKETS) problems.push(`• Only the first ${MAX_TICKETS} tickets were read.`);
  const trouble = problems.length > 0 ? ["❌ Not saved:", ...problems].join("\n") : "";
  if (lots.length === 0) return services.send(join([trouble, HELP]));

  const all = await check(combine(lots), services);
  const checked = all.flatMap((c) => (c.outcome ? [{ ...c, outcome: c.outcome }] : []));
  const later = all.filter((c) => c.outcome === null);
  await services.store.addTyped(id, all.map(typedLot));
  const nowSaved = (await countSaved(all, services.store)).map(({ ticket, quantity, saved }) => ({ ticket, added: quantity, quantity: saved }));
  const hadBefore = nowSaved.filter(({ added, quantity }) => quantity > added);
  await services.send(
    join([
      checked.length > 0 ? buildReport(checked) : "",
      later.length > 0 ? ["✅ Saved:", ...bullets(later)].join("\n") + `\n\n${EVENING}` : "",
      hadBefore.length > 0 ? ["🔢 You had these before. In total you now have:", ...bullets(hadBefore)].join("\n") : "",
      trouble,
    ]),
  );
}

function typedLot({ ticket, quantity, outcome }: Checked): SavedLot {
  if (outcome === null || outcome.status === "pending") return { ticket, quantity, status: "waiting", result: "" };
  return { ticket, quantity, status: outcome.status, result: buildReport([{ ticket, quantity: 1, outcome }]) };
}

/**
 * Runs at 19:00, 20:00 and 21:30. Each run reports what has been settled since the one before;
 * only the last one also mentions tickets that still have no result or no answer.
 */
export async function eveningCheck({ last }: { last: boolean }, { store, send, download, now }: Services): Promise<void> {
  const { today } = vietnamClock(now());
  const rows = (await store.open()).filter((r) => r.ticket.drawDate <= today);
  const due = groupByTicket(rows.filter((r) => r.status !== "confirm"));
  const forgotten = groupByTicket(rows.filter((r) => r.status === "confirm")).map((g) => ({ ...g, saved: 0 }));

  const outcomes = due.length > 0 ? await lookup(due.map((g) => g.ticket), download) : [];
  const items = due.map((group, i) => ({ ...group, outcome: outcomes[i] }));
  const settled = items.filter((i) => i.outcome.status !== "pending");
  const shown = last ? items : settled;
  const report = join([shown.length > 0 ? buildReport(shown) : "", last && forgotten.length > 0 ? reminder(forgotten) : ""]);
  if (!report) return;

  // Send first, then close the tickets: if closing fails you may hear twice, but never miss a win.
  await send(report);
  await changeEach(settled, async ({ rows: same, ticket, outcome }) => {
    if (outcome.status === "pending") return;
    const onlyFromPhotos = same.every((r) => r.status === "waiting-photo");
    if (onlyFromPhotos && outcome.status !== "won") await Promise.all(same.map((row) => store.remove(row)));
    else await store.move(same, outcome.status, buildReport([{ ticket, quantity: 1, outcome }]));
  });
}
