// Tickets in one file, for running the bot without AWS. Every change is read, made and written without a
// pause in between, so changes that run at the same time cannot overwrite each other.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PhotoItem } from "../lib/photos.ts";
import { ticketId } from "../lib/tickets.ts";
import { isOpen, type Row, type SavedLot, type Status, type Store } from "./bot.ts";

const ONE_DAY = 86_400_000;

type Data = {
  rows: Row[];
  photos: Record<string, { items: PhotoItem[]; until: number }>;
  /** Typed messages that were added already, and until when to remember them. */
  typed: Record<string, number>;
  /** The last evening check that was finished. */
  evening?: string;
};

export type FileStore = Store & { evening(): string | undefined; setEvening(slot: string): void };

export function fileStore(path: string, now = () => Date.now()): FileStore {
  function read(): Data {
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { rows: [], photos: {}, typed: {} };
      throw error;
    }
    const data = JSON.parse(text) as Partial<Data>; // a damaged file is an error, never "no tickets"
    // Files from before quantities have an object of rows, each for one ticket.
    const rows = Object.values(data.rows ?? {}).map((row) => ({ ...row, quantity: row.quantity ?? 1 }));
    return { ...data, rows, photos: data.photos ?? {}, typed: data.typed ?? {} };
  }
  function change(edit: (data: Data) => void): void {
    const data = read();
    edit(data);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.new`, JSON.stringify(data, null, 1));
    renameSync(`${path}.new`, path); // the old file stays whole until the new one is complete
  }

  const isSame = (a: { id: string; status: Status }, b: { id: string; status: Status }) =>
    a.id === b.id && isOpen(a.status) === isOpen(b.status);

  function takeOut(data: Data, row: Row): void {
    const index = data.rows.findIndex((r) => isSame(r, row) && r.quantity === row.quantity);
    if (index < 0) throw new Error("ticket has changed");
    data.rows.splice(index, 1);
  }
  /** Creates the saved ticket or adds to its quantity. */
  function addTo(data: Data, { ticket, quantity, status, result }: SavedLot): void {
    const added = { id: ticketId(ticket), status, ticket, quantity, result };
    const saved = data.rows.find((r) => isSame(r, added));
    if (!saved) return void data.rows.push(added);
    saved.quantity += quantity;
    saved.result = result;
    // A typed ticket stays "waiting" when a photo adds to it: typed tickets are kept even if they lose.
    if (status !== "waiting-photo") saved.status = status;
  }

  return {
    open: async () => read().rows.filter((r) => isOpen(r.status)),
    finished: async (ticket) => read().rows.find((r) => r.id === ticketId(ticket) && !isOpen(r.status))?.quantity ?? 0,
    hold: async (rows) =>
      change((data) => {
        data.rows = data.rows.filter((old) => !rows.some((row) => isSame(old, row)));
        for (const { id, status, ticket, quantity, result } of rows) data.rows.push({ id, status, ticket, quantity, result });
      }),
    addTyped: async (messageId, lots) =>
      change((data) => {
        if (messageId in data.typed) return;
        for (const [old, until] of Object.entries(data.typed)) if (until < now()) delete data.typed[old];
        data.typed[messageId] = now() + ONE_DAY;
        for (const lot of lots) addTo(data, lot);
      }),
    move: async (rows, status, result) =>
      change((data) => {
        for (const row of rows) takeOut(data, row);
        addTo(data, { ticket: rows[0].ticket, quantity: rows.reduce((sum, row) => sum + row.quantity, 0), status, result });
      }),
    remove: async (row) => change((data) => takeOut(data, row)),
    photoRead: async (id) => read().photos[id]?.items ?? null,
    keepPhotoRead: async (id, items) =>
      change((data) => {
        for (const [old, { until }] of Object.entries(data.photos)) if (until < now()) delete data.photos[old];
        data.photos[id] = { items, until: now() + ONE_DAY };
      }),
    evening: () => read().evening,
    setEvening: (slot) => change((data) => void (data.evening = slot)),
  };
}
