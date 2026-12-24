// What the bot says and saves. No network and no clock: everything outside comes in through Services.
import { drawIsOver, lookup } from "../lib/lookup.ts";
import {
  answerOf, confirmMessage, readPhotoItems, reminder, sortPhotoTickets, type Checked, type Held, type PhotoItem,
} from "../lib/photos.ts";
import { buildReport } from "../lib/results.ts";
import { describeTicket, HELP, parseTicketLine, vietnamClock, type Ticket } from "../lib/tickets.ts";

/**
 * confirm: read from a photo, waiting for "yes" or "no".
 * waiting: typed, waiting for the draw. waiting-photo: the same from a photo, deleted if it does not win.
 */
export type OpenStatus = "confirm" | "waiting" | "waiting-photo";
export type DoneStatus = "won" | "lost" | "no-draw";
export type Status = OpenStatus | DoneStatus;
export type Row = Held & { id: string; status: Status };

const OPEN: Status[] = ["confirm", "waiting", "waiting-photo"] satisfies OpenStatus[];
export const isOpen = (status: Status) => OPEN.includes(status);

export type Store = {
  /** Every ticket that is not finished. Must include rows added a moment ago. */
  open(): Promise<Row[]>;
  /** Saves all rows or none. Saving the same id again replaces it. */
  add(rows: Row[]): Promise<void>;
  /** Fails if the ticket is no longer open. */
  update(row: Row, status: Status, result: string): Promise<void>;
  remove(row: Row): Promise<void>;
  photoRead(id: string): Promise<PhotoItem[] | null>;
  keepPhotoRead(id: string, items: PhotoItem[]): Promise<void>;
};

export type Services = {
  store: Store;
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
const EVENING = "I check every evening at 19:30.";

const bullets = (tickets: Ticket[]) => tickets.map((t) => `• ${describeTicket(t)}`);
const join = (parts: string[]) => parts.filter(Boolean).join("\n\n");

/** Checks tickets whose draw is over; the others get outcome null. */
async function check(tickets: Ticket[], services: Services): Promise<Checked[]> {
  const { today, time } = vietnamClock(services.now());
  const over = tickets.map((t) => drawIsOver(t.drawDate, today, time));
  const past = tickets.filter((_, i) => over[i]);
  const outcomes = past.length > 0 ? await lookup(past, services.download) : [];
  let next = 0;
  return tickets.map((ticket, i) => ({ ticket, outcome: over[i] ? outcomes[next++] : null }));
}

/** Runs one change per row and says which rows worked. */
async function changeEach<T>(items: T[], change: (item: T) => Promise<void>): Promise<boolean[]> {
  const results = await Promise.allSettled(items.map(change));
  for (const r of results) if (r.status === "rejected") console.error("ticket change failed", r.reason);
  return results.map((r) => r.status === "fulfilled");
}

export const MAX_TRIES = 3; // the same as maxReceiveCount in the template

/** Tells the owner after the first failure and after the last one. */
export async function reportFailure(attempt: number, { send }: Pick<Services, "send">): Promise<void> {
  try {
    if (attempt === 1) await send("⏳ Something is busy right now. I will try again in about a minute.");
    if (attempt >= MAX_TRIES) await send("⚠️ I could not finish this message. Please send it again later.");
  } catch (error) {
    console.error("could not tell the owner about a failure:", (error as Error).message);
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
  const { store, send } = services;
  let items = await store.photoRead(id);
  if (!items) {
    items = await services.readPhoto(fileId);
    await store.keepPhotoRead(id, items); // a retry must not pay for reading the photo again
  }

  const { tickets, problems } = readPhotoItems(items.slice(0, MAX_TICKETS), vietnamClock(services.now()).today);
  if (items.length > MAX_TICKETS) {
    problems.push(`• I read only ${MAX_TICKETS} of ${items.length} tickets. Please send the rest in another photo.`);
  }
  const trouble = problems.length > 0 ? ["❌ Not checked:", ...problems].join("\n") : "";
  if (tickets.length === 0) {
    return send(join(["📷 I could not read a ticket in this photo. Please type it instead.", trouble || HELP]));
  }

  const { held, report } = sortPhotoTickets(await check(tickets, services));
  if (held.length === 0) return send(join([report, trouble]));
  await store.add(held.map((h, i) => ({ ...h, id: `${id}-${i}`, status: "confirm" })));
  const unconfirmed = (await store.open()).filter((r) => r.status === "confirm");
  await send(join([report, trouble, confirmMessage(unconfirmed)]));
}

const NOTHING_TO_ANSWER = "There are no photo tickets waiting for your answer.";
const again = (answer: string, failed: Row[]) =>
  failed.length > 0
    ? [`⚠️ That did not work for these. Please reply "${answer}" again:`, ...bullets(failed.map((r) => r.ticket))].join("\n")
    : "";

async function handleNo({ store, send }: Services): Promise<void> {
  const rows = (await store.open()).filter((r) => r.status === "confirm");
  if (rows.length === 0) return send(NOTHING_TO_ANSWER);
  const done = await changeEach(rows, (row) => store.remove(row));
  const dropped = rows.filter((_, i) => done[i]).map((r) => r.ticket);
  await send(
    join([
      dropped.length > 0 ? ["🗑 Dropped:", ...bullets(dropped)].join("\n") : "",
      dropped.length > 0 ? "Please type the correct ticket, like: Bến Tre 776550 22/12" : "",
      again("no", rows.filter((_, i) => !done[i])),
    ]),
  );
}

async function handleYes(services: Services): Promise<void> {
  const { store, send } = services;
  const rows = (await store.open()).filter((r) => r.status === "confirm");
  if (rows.length === 0) return send(NOTHING_TO_ANSWER);

  // A draw may have finished since the photo was sent, so open tickets are checked again.
  const unchecked = rows.filter((r) => !r.result);
  const checked = await check(unchecked.map((r) => r.ticket), services);
  const keep: { row: Row; status: Status; result: string }[] = rows
    .filter((r) => r.result)
    .map((row) => ({ row, status: "won", result: row.result }));
  const noWin: Row[] = [];
  checked.forEach((c, i) => {
    const row = unchecked[i];
    if (c.outcome?.status === "won") keep.push({ row, status: "won", result: sortPhotoTickets([c]).held[0].result });
    else if (c.outcome === null || c.outcome.status === "pending") keep.push({ row, status: "waiting-photo", result: "" });
    else noWin.push(row);
  });

  const done = await changeEach(keep, (k) => store.update(k.row, k.status, k.result));
  const saved = (status: Status) => keep.filter((k, i) => done[i] && k.status === status).map((k) => k.row.ticket);
  const [won, waiting] = [saved("won"), saved("waiting-photo")];
  await send(
    join([
      sortPhotoTickets(checked).report,
      won.length > 0 ? ["✅ Win saved:", ...bullets(won)].join("\n") : "",
      waiting.length > 0 ? ["✅ Waiting for the draw:", ...bullets(waiting)].join("\n") + `\n\n${EVENING}` : "",
      again("yes", keep.filter((_, i) => !done[i]).map((k) => k.row)),
    ]),
  );
  // Deleted only after the owner has seen the result.
  await changeEach(noWin, (row) => store.remove(row));
}

/** Typed tickets are all kept, with their result. */
async function handleTyped(id: string, text: string, services: Services): Promise<void> {
  const { today } = vietnamClock(services.now());
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const tickets: Ticket[] = [];
  const problems: string[] = [];
  if (!lines[0]?.startsWith("/")) {
    for (const line of lines.slice(0, MAX_TICKETS)) {
      const parsed = parseTicketLine(line, today);
      if ("ticket" in parsed) tickets.push(parsed.ticket);
      else problems.push(`• ${line.slice(0, 80)}: ${parsed.error}`);
    }
    if (lines.length > MAX_TICKETS) problems.push(`• Only the first ${MAX_TICKETS} lines were read.`);
  }
  const trouble = problems.length > 0 ? ["❌ Not saved:", ...problems].join("\n") : "";
  if (tickets.length === 0) return services.send(join([trouble, HELP]));

  const all = await check(tickets, services);
  const checked = all.flatMap((c) => (c.outcome ? [{ ticket: c.ticket, outcome: c.outcome }] : []));
  const later = all.filter((c) => c.outcome === null).map((c) => c.ticket);
  await services.store.add(
    all.map(({ ticket, outcome }, i): Row => {
      const settled = outcome !== null && outcome.status !== "pending";
      return {
        id: `${id}-${i}`,
        ticket,
        status: settled ? outcome.status : "waiting",
        result: settled ? buildReport([{ ticket, outcome }]) : "",
      };
    }),
  );
  await services.send(
    join([
      checked.length > 0 ? buildReport(checked) : "",
      later.length > 0 ? ["✅ Saved:", ...bullets(later)].join("\n") + `\n\n${EVENING}` : "",
      trouble,
    ]),
  );
}

/**
 * Runs at 19:30, 20:30 and 21:30. Each run reports what has been settled since the one before;
 * only the last one also mentions tickets that still have no result or no answer.
 */
export async function eveningCheck({ last }: { last: boolean }, { store, send, download, now }: Services): Promise<void> {
  const { today } = vietnamClock(now());
  const rows = (await store.open()).filter((r) => r.ticket.drawDate <= today);
  const due = rows.filter((r) => r.status !== "confirm");
  const forgotten = rows.filter((r) => r.status === "confirm");

  const outcomes = due.length > 0 ? await lookup(due.map((r) => r.ticket), download) : [];
  const items = due.map((row, i) => ({ row, ticket: row.ticket, outcome: outcomes[i] }));
  const settled = items.filter((i) => i.outcome.status !== "pending");
  const shown = last ? items : settled;
  const report = join([shown.length > 0 ? buildReport(shown) : "", last && forgotten.length > 0 ? reminder(forgotten) : ""]);
  if (!report) return;

  // Send first, then close the tickets: if closing fails you may hear twice, but never miss a win.
  await send(report);
  await changeEach(settled, ({ row, ticket, outcome }) => {
    if (outcome.status === "pending") return Promise.resolve();
    if (row.status === "waiting-photo" && outcome.status !== "won") return store.remove(row);
    return store.update(row, outcome.status, buildReport([{ ticket, outcome }]));
  });
}
