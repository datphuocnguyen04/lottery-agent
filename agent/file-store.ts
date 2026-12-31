// Tickets and people in files, for running the bot without AWS. Each person's tickets have their own file.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PhotoItem } from "../lib/photos.ts";
import { keepUntil, ticketId } from "../lib/tickets.ts";
import { isOpen, type Row, type SavedLot, type Status, type Store } from "./bot.ts";
import type { People, Person, Settings } from "./people.ts";
import type { ArrivedPhoto } from "./photos.ts";

const ONE_DAY = 86_400_000;

/**
 * Every change is read, made and written without a pause in between, so changes that run at the same time
 * cannot overwrite each other. complete fills in what a missing or older file does not have.
 */
function jsonFile<T>(path: string, complete: (saved: Partial<T>) => T) {
  function read(): T {
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return complete({});
      throw error;
    }
    return complete(JSON.parse(text) as Partial<T>); // a damaged file is an error, never "no tickets"
  }
  function change<R>(edit: (data: T) => R): R {
    const data = read();
    const result = edit(data);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.new`, JSON.stringify(data, null, 1));
    renameSync(`${path}.new`, path); // the old file stays whole until the new one is complete
    return result;
  }
  return { read, change };
}

type Data = {
  rows: Row[];
  photos: Record<string, { items: PhotoItem[]; until: number }>;
  arrived: (ArrivedPhoto & { until: number })[];
  /** Typed messages that were added already, and until when to remember them. */
  typed: Record<string, number>;
  /** The messages with photos of the last day that had any. */
  photoDay: { day: string; ids: string[] };
  /** The last evening check that was finished. */
  evening?: string;
};

export type FileStore = Store & { evening(): string | undefined; setEvening(slot: string): void };

export function fileStore(path: string, now = () => Date.now()): FileStore {
  const { read, change } = jsonFile<Data>(path, (saved) => ({
    ...saved,
    // Files from before quantities have an object of rows, each for one ticket.
    // Old tickets are left out here, so the next change deletes them from the file.
    rows: Object.values(saved.rows ?? {})
      .map((row) => ({ ...row, quantity: row.quantity ?? 1 }))
      .filter((row) => keepUntil(row.ticket) > now()),
    photos: saved.photos ?? {},
    arrived: (saved.arrived ?? []).filter(({ until }) => until > now()),
    typed: saved.typed ?? {},
    photoDay: saved.photoDay ?? { day: "", ids: [] },
  }));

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
    notePhoto: async (photo) =>
      change(({ arrived }) => {
        if (!arrived.some(({ id }) => id === photo.id)) arrived.push({ ...photo, until: now() + ONE_DAY });
      }),
    arrivedPhotos: async () => read().arrived.map(({ until, ...photo }) => photo),
    answerTogether: async (photos, answeredWith) =>
      change((data) => {
        const marked = photos.map(({ id, fileId }) => ({ id, fileId, answeredWith, until: now() + ONE_DAY }));
        data.arrived = [...data.arrived.filter((old) => !photos.some(({ id }) => id === old.id)), ...marked];
      }),
    photoRead: async (id) => read().photos[id]?.items ?? null,
    keepPhotoRead: async (id, items) =>
      change((data) => {
        for (const [old, { until }] of Object.entries(data.photos)) if (until < now()) delete data.photos[old];
        data.photos[id] = { items, until: now() + ONE_DAY };
      }),
    countPhoto: async (id, { day, limit }) =>
      change((data) => {
        if (data.photoDay.day !== day) data.photoDay = { day, ids: [] };
        const { ids } = data.photoDay;
        if (ids.includes(id)) return true;
        if (ids.length >= limit) return false;
        ids.push(id);
        return true;
      }),
    evening: () => read().evening,
    setEvening: (slot) => change((data) => void (data.evening = slot)),
  };
}

export function filePeople(path: string): People {
  type Data = { people: Person[]; settings: Record<string, Settings> };
  const { read, change } = jsonFile<Data>(path, ({ people = [], settings = {} }) => ({ people, settings }));
  const find = (people: Person[], chat: string) => people.find((p) => p.chat === chat) ?? null;

  return {
    find: async (chat) => find(read().people, chat),
    list: async () => read().people,
    add: async (person) =>
      change(({ people }) => {
        if (!find(people, person.chat)) people.push(person);
      }),
    decide: async (chat, access) =>
      change(({ people }) => {
        const person = find(people, chat);
        if (person) person.access = access;
        return person;
      }),
    settings: async (chat) => read().settings[chat] ?? {},
    saveSettings: async (chat, changes) => change(({ settings }) => void (settings[chat] = { ...settings[chat], ...changes })),
  };
}
