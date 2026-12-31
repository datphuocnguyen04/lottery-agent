// What the bot says to one person about their tickets, and what it saves. No network and no clock: everything
// outside comes in through Services.
import { drawIsOver, lookup } from "../lib/lookup.ts";
import {
  answerOf, confirmMessage, describeAgain, reminder, sortPhotoTickets,
  type Checked, type Held, type HeldAgain, type PhotoItem,
} from "../lib/photos.ts";
import { buildReport } from "../lib/results.ts";
import type { Texts } from "../lib/texts/index.ts";
import { combine, describeLot, exampleDates, parseTypedLine, ticketId, vietnamClock, type Lot, type Ticket } from "../lib/tickets.ts";
import { describeProblems, MAX_TICKETS, photoFileIn, readPhotos, takePhotosTogether, type ArrivedPhoto, type Photo } from "./photos.ts";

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
  /** Notes a photo before its turn. One that is known already stays as it is. */
  notePhoto(photo: Photo): Promise<void>;
  /** The photos of the last day, in any order. Must include one noted a moment ago. */
  arrivedPhotos(): Promise<ArrivedPhoto[]>;
  /** Marks photos as covered by the answer to the photo with this id, noted before or not. */
  answerTogether(photos: Photo[], id: string): Promise<void>;
  photoRead(id: string): Promise<PhotoItem[] | null>;
  keepPhotoRead(id: string, items: PhotoItem[]): Promise<void>;
  /** Counts a photo message, once however often it is delivered. False if the day's limit is reached. */
  countPhoto(id: string, allowance: { day: string; limit: number }): Promise<boolean>;
};

/** The connections for one person. */
export type Services = {
  store: Store;
  /** In this person's language. */
  texts: Texts;
  /** Missing means no limit. */
  photosPerDay?: number;
  /** The message is not tried again after this. */
  isLastTry?: boolean;
  /** How long reading all photos of one answer may take. Missing means the usual time. */
  readingTimeMs?: number;
  /** Gives other photos, sent at the same time, a moment to arrive. */
  pauseForPhotos(): Promise<unknown>;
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
/** The lines under their title, or nothing if there are none. */
const titled = (title: string, lines: string[]) => (lines.length > 0 ? [title, ...lines].join("\n") : "");

const helpFrom = ({ texts, now }: Services) => texts.help(exampleDates(vietnamClock(now()).today));

/** Checks tickets whose draw is over; the others get outcome null. */
async function check(lots: Lot[], services: Services): Promise<Checked[]> {
  const { today, time } = vietnamClock(services.now());
  const over = lots.map(({ ticket }) => drawIsOver(ticket.drawDate, today, time));
  const past = lots.filter((_, i) => over[i]).map(({ ticket }) => ticket);
  const outcomes = past.length > 0 ? await lookup(past, services.download) : [];
  let next = 0;
  return lots.map(({ ticket, quantity }, i) => ({ ticket, quantity, outcome: over[i] ? outcomes[next++] : null }));
}

/** waiting: rows of the same ticket, sent earlier, that this result settles too. Empty if there is no result yet. */
type CheckedWithWaiting = Checked & { waiting: Row[] };

async function withWaiting(checked: Checked[], store: Store): Promise<CheckedWithWaiting[]> {
  const open = await savedAndOpen(store);
  return checked.map((c) => {
    const hasResult = c.outcome !== null && c.outcome.status !== "pending";
    return { ...c, waiting: hasResult ? open.filter((r) => ticketId(r.ticket) === ticketId(c.ticket)) : [] };
  });
}

/** For the report: one result for all copies, so the evening check does not repeat it for the earlier ones. */
const countWithWaiting = (checked: CheckedWithWaiting[]): Checked[] =>
  checked.map(({ ticket, quantity, outcome, waiting }) => ({ ticket, quantity: quantity + total(waiting), outcome }));

/**
 * Closes saved tickets that have a result. Call it only after sending that result: if closing fails, the evening
 * check repeats it, but a win is never missed. Copies that came only from photos are deleted if they lose, unless
 * keepLosses says that the ticket has been typed as well.
 */
async function closeSettled(
  items: (Pick<Checked, "ticket" | "outcome"> & { rows: Row[] })[],
  { store, texts }: Services,
  { keepLosses = false } = {},
): Promise<void> {
  await changeEach(items, async ({ rows, ticket, outcome }) => {
    if (rows.length === 0 || outcome === null || outcome.status === "pending") return;
    const onlyFromPhotos = rows.every((r) => r.status === "waiting-photo");
    if (onlyFromPhotos && !keepLosses && outcome.status !== "won") await Promise.all(rows.map((row) => store.remove(row)));
    else await store.move(rows, outcome.status, buildReport([{ ticket, quantity: 1, outcome }], texts));
  });
}
const closeWaiting = (checked: CheckedWithWaiting[], services: Services, options?: { keepLosses: boolean }) =>
  closeSettled(checked.map(({ waiting, ...c }) => ({ ...c, rows: waiting })), services, options);

/** Runs one change per row and says which rows worked. */
async function changeEach<T>(items: T[], change: (item: T) => Promise<void>): Promise<boolean[]> {
  const results = await Promise.allSettled(items.map(change));
  for (const r of results) if (r.status === "rejected") console.error("ticket change failed", r.reason);
  return results.map((r) => r.status === "fulfilled");
}

/** id must be the same when the same message is delivered twice, so nothing is saved twice. */
export async function handleMessage(id: string, message: Message, services: Services): Promise<void> {
  const fileId = photoFileIn(message);
  if (fileId) return handlePhoto({ id, fileId }, services);
  if (message.document) return services.send(join([services.texts.answer.onlyPictures, helpFrom(services)]));
  const answer = answerOf(message.text ?? "");
  if (answer === "yes") return handleYes(services);
  if (answer === "no") return handleNo(services);
  return handleTyped(id, message.text ?? "", services);
}

/** Checks finished draws at once, holds wins and open tickets, and asks before saving. */
async function handlePhoto(photo: Photo, services: Services): Promise<void> {
  const { store, send, photosPerDay, texts } = services;
  const together = await takePhotosTogether(photo, services);
  if (together.length === 0) return; // answered with an earlier photo

  const photos = await readPhotos(together, services);
  if (photosPerDay !== undefined && photos.every((p) => p.overLimit)) {
    return send(join([texts.answer.photoLimit(photosPerDay), helpFrom(services)]));
  }
  const tickets = photos.flatMap((p) => p.tickets);
  const trouble = titled(texts.answer.notChecked, describeProblems(photos, texts));
  if (tickets.length === 0) return send(join([texts.answer.noTicketInPhotos(photos.length), trouble || helpFrom(services)]));

  const lots = combine(tickets.map((ticket) => ({ ticket, quantity: 1 })));
  const checked = await withWaiting(await check(lots, services), store);
  const { held } = sortPhotoTickets(checked, texts); // only what these photos show needs a "yes"
  const { report } = sortPhotoTickets(countWithWaiting(checked), texts);
  if (held.length === 0) {
    await send(join([report, trouble]));
    return closeWaiting(checked, services);
  }
  await store.hold(held.map((h, i) => ({ ...h, id: `${photo.id}-${i}`, status: "confirm" })));
  const unconfirmed = (await store.open()).filter((r) => r.status === "confirm");
  await send(join([report, trouble, confirmMessage(await countSaved(groupByTicket(unconfirmed), store), texts)]));
  await closeWaiting(checked, services);
}

async function handleNo({ store, send, texts }: Services): Promise<void> {
  const { answer, no } = texts;
  const rows = (await store.open()).filter((r) => r.status === "confirm");
  if (rows.length === 0) return send(answer.nothingToAnswer);
  const done = await changeEach(rows, (row) => store.remove(row));
  const dropped = combine(rows.filter((_, i) => done[i]));
  await send(
    join([
      titled(answer.dropped, bullets(dropped)),
      dropped.length > 0 ? answer.typeInstead : "",
      titled(answer.again(no), bullets(combine(rows.filter((_, i) => !done[i])))),
    ]),
  );
}

type Decision = { group: Group & HeldAgain; status: Status; result: string };

async function handleYes(services: Services): Promise<void> {
  const { store, send, texts } = services;
  const { answer, yes, everyEvening } = texts;
  const rows = (await store.open()).filter((r) => r.status === "confirm");
  if (rows.length === 0) return send(answer.nothingToAnswer);

  // Counted before saving: after it, a failure here would lose the answer.
  const groups = await countSaved(groupByTicket(rows), services.store);
  // A draw may have finished since the photo was sent, so open tickets are checked again.
  const unchecked = groups.filter((g) => !g.result);
  const checked = await withWaiting(await check(unchecked, services), store);
  const keep: Decision[] = groups.filter((g) => g.result).map((group) => ({ group, status: "won", result: group.result }));
  const noWin: Row[] = [];
  checked.forEach((c, i) => {
    const group = unchecked[i];
    if (c.outcome?.status === "won") keep.push({ group, status: "won", result: sortPhotoTickets([c], texts).held[0].result });
    else if (c.outcome === null || c.outcome.status === "pending") keep.push({ group, status: "waiting-photo", result: "" });
    else noWin.push(...group.rows);
  });

  // Sent before anything changes: if sending fails, the tickets still wait for a "yes" and the retry finds them.
  const { report } = sortPhotoTickets(countWithWaiting(checked), texts);
  if (report) await send(report);

  const done = await changeEach(keep, (k) => store.move(k.group.rows, k.status, k.result));
  await changeEach(noWin, (row) => store.remove(row));
  await closeWaiting(checked, services);

  const saved = (status: Status) =>
    keep.filter((k, i) => done[i] && k.status === status).map((k) => `• ${describeAgain(k.group, texts)}`);
  const waiting = saved("waiting-photo");
  const whatWasSaved = join([
    titled(answer.winSaved, saved("won")),
    titled(answer.waiting, waiting),
    waiting.length > 0 ? everyEvening : "",
    titled(answer.again(yes), bullets(keep.filter((_, i) => !done[i]).map((k) => k.group))),
  ]);
  if (whatWasSaved) await send(whatWasSaved);
}

/** Typed tickets are all kept, with their result. */
async function handleTyped(id: string, text: string, services: Services): Promise<void> {
  const { store, send, texts } = services;
  const { answer, everyEvening } = texts;
  const { today } = vietnamClock(services.now());
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const typed = lines.flatMap((line) => parseTypedLine(line, today));
  const lots: Lot[] = [];
  const problems: string[] = [];
  for (const { text: ticketText, parsed } of typed.slice(0, MAX_TICKETS)) {
    if ("ticket" in parsed) lots.push(parsed);
    else problems.push(`• ${ticketText.slice(0, 80)}: ${parsed.error(texts)}`);
  }
  if (typed.length > MAX_TICKETS) problems.push(answer.onlyFirst(MAX_TICKETS));
  const trouble = titled(answer.notSaved, problems);
  if (lots.length === 0) return send(join([trouble, helpFrom(services)]));

  const all = await check(combine(lots), services);
  const later = all.filter((c) => c.outcome === null);
  await store.addTyped(id, all.map((c) => typedLot(c, texts)));
  const allWithWaiting = await withWaiting(all, store);
  const nowSaved = (await countSaved(all, store)).map(({ ticket, quantity, saved }) => ({ ticket, added: quantity, quantity: saved }));
  // If a retry finds the result that the first try did not, this message's own tickets are among the waiting ones.
  // They must not count twice, so never more than what is saved.
  const checked = countWithWaiting(allWithWaiting).flatMap(({ ticket, quantity, outcome }, i) =>
    outcome ? [{ ticket, quantity: Math.min(quantity, nowSaved[i].quantity), outcome }] : [],
  );
  const hadBefore = nowSaved.filter(({ added, quantity }) => quantity > added);
  await send(
    join([
      checked.length > 0 ? buildReport(checked, texts) : "",
      titled(answer.saved, bullets(later)),
      later.length > 0 ? everyEvening : "",
      titled(answer.hadBefore, bullets(hadBefore)),
      trouble,
    ]),
  );
  await closeWaiting(allWithWaiting, services, { keepLosses: true });
}

function typedLot({ ticket, quantity, outcome }: Checked, texts: Texts): SavedLot {
  if (outcome === null || outcome.status === "pending") return { ticket, quantity, status: "waiting", result: "" };
  return { ticket, quantity, status: outcome.status, result: buildReport([{ ticket, quantity: 1, outcome }], texts) };
}

/**
 * Runs at 19:00, 20:00 and 21:30. Each run reports what has been settled since the one before;
 * only the last one also mentions tickets that still have no result or no answer.
 */
export async function eveningCheck({ last }: { last: boolean }, services: Services): Promise<void> {
  const { store, texts, send, download, now } = services;
  const { today } = vietnamClock(now());
  const rows = (await store.open()).filter((r) => r.ticket.drawDate <= today);
  const due = groupByTicket(rows.filter((r) => r.status !== "confirm"));
  const forgotten = groupByTicket(rows.filter((r) => r.status === "confirm")).map((g) => ({ ...g, saved: 0 }));

  const outcomes = due.length > 0 ? await lookup(due.map((g) => g.ticket), download) : [];
  const items = due.map((group, i) => ({ ...group, outcome: outcomes[i] }));
  const settled = items.filter((i) => i.outcome.status !== "pending");
  const shown = last ? items : settled;
  const report = join([shown.length > 0 ? buildReport(shown, texts) : "", last && forgotten.length > 0 ? reminder(forgotten, texts) : ""]);
  if (!report) return;

  await send(report);
  await closeSettled(settled, services);
}
