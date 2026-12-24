// Tickets in one file, for running the bot without AWS. Every change is read, made and written without a
// pause in between, so changes that run at the same time cannot overwrite each other.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PhotoItem } from "../lib/photos.ts";
import type { Row, Status, Store } from "./bot.ts";

const ONE_DAY = 86_400_000;
const isOpen = (status: Status) => ["confirm", "waiting", "waiting-photo"].includes(status);

type Data = {
  rows: Record<string, Row>;
  photos: Record<string, { items: PhotoItem[]; until: number }>;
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
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { rows: {}, photos: {} };
      throw error;
    }
    return JSON.parse(text) as Data; // a damaged file is an error, never "no tickets"
  }
  function change(edit: (data: Data) => void): void {
    const data = read();
    edit(data);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.new`, JSON.stringify(data, null, 1));
    renameSync(`${path}.new`, path); // the old file stays whole until the new one is complete
  }

  return {
    open: async () => Object.values(read().rows).filter((r) => isOpen(r.status)),
    add: async (rows) =>
      change((data) => {
        for (const { id, status, ticket, result } of rows) data.rows[id] = { id, status, ticket, result };
      }),
    update: async (row, status, result) =>
      change((data) => {
        const saved = data.rows[row.id];
        if (!saved || !isOpen(saved.status)) throw new Error("ticket is no longer open");
        data.rows[row.id] = { ...saved, status, result };
      }),
    remove: async (row) => change((data) => void delete data.rows[row.id]),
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
