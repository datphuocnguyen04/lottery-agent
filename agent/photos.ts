// Photos that arrive together get one answer. Telegram sends every photo of an album as a message of its own and
// never says how many there are. So each photo is noted when it arrives, before it waits in its person's line, and
// the first one that is answered waits for the others and takes them along.
import { readPhotoItems, type PhotoItem } from "../lib/photos.ts";
import type { Say, Texts } from "../lib/texts/index.ts";
import { vietnamClock, type Ticket } from "../lib/tickets.ts";
import type { Message, Services } from "./bot.ts";

/** id is Telegram's update_id. A later message has a higher one. */
export type Photo = { id: string; fileId: string };
/** answeredWith: the id of the photo whose answer covers this one. Missing until then. */
export type ArrivedPhoto = Photo & { answeredWith?: string };

/** Of one photo. The rest is not checked, and the person is told. */
export const MAX_TICKETS = 50;
/** How long no other photo may arrive before the answer is written. */
export const PHOTO_PAUSE_MS = 3000;
const MAX_PAUSES = 5; // somebody who keeps sending photos must not wait for ever
const MAX_TOGETHER = 20;
/** For all photos of one answer. A Lambda run that takes too long (Timeout in the template) ends without telling anybody. */
const READING_TIME_MS = 80_000;
const READ_AT_ONCE = 5; // pictures sent as files can be 20 MB each, and all of them are in memory

/** The file of a photo, or of a picture sent as a file. */
export function photoFileIn({ photo, document }: Message): string | null {
  if (photo?.length) return photo.at(-1)!.file_id; // sizes go from small to large
  return document?.mime_type?.startsWith("image/") ? document.file_id : null;
}

/** This photo and those that arrived with it, or none if an earlier photo's answer covers it. */
export async function takePhotosTogether(photo: Photo, { store, pauseForPhotos }: Services): Promise<Photo[]> {
  const arrived = await store.arrivedPhotos();
  const answeredWith = arrived.find(({ id }) => id === photo.id)?.answeredWith;
  if (answeredWith === photo.id) return inOrder(arrived.filter((p) => p.answeredWith === photo.id)); // a retry
  if (answeredWith) return [];

  let together = withUnanswered(photo, arrived);
  for (let pauses = 0; pauses < MAX_PAUSES && together.length < MAX_TOGETHER; pauses++) {
    const before = together.length;
    await pauseForPhotos();
    together = withUnanswered(photo, await store.arrivedPhotos());
    if (together.length === before) break;
  }
  together = together.slice(0, MAX_TOGETHER); // the next one takes the rest
  await store.answerTogether(together, photo.id);
  return together;
}

const inOrder = (photos: ArrivedPhoto[]) => photos.toSorted((a, b) => Number(a.id) - Number(b.id));

/** Earlier photos without an answer are left out: their turn is over, and their person was told that it failed. */
function withUnanswered(photo: Photo, arrived: ArrivedPhoto[]): Photo[] {
  // A first try that broke off may have marked some of them already.
  const isFree = ({ answeredWith }: ArrivedPhoto) => answeredWith === undefined || answeredWith === photo.id;
  return [photo, ...inOrder(arrived.filter((p) => Number(p.id) > Number(photo.id) && isFree(p)))];
}

/** overLimit: not read, because the day's limit is reached. */
export type PhotoContent = { tickets: Ticket[]; problems: Say[]; overLimit?: boolean };

/**
 * Fails if a photo could not be read, so that all of them are tried again; those that were read are not read twice.
 * On the last try, a photo that still cannot be read does not keep the others from their answer.
 */
export async function readPhotos(photos: Photo[], services: Services): Promise<PhotoContent[]> {
  const results = await readInTime(photos, services);
  const failure = results.find((r) => r.status === "rejected");
  const someWereRead = results.some((r) => r.status === "fulfilled" && !r.value.overLimit);
  if (failure && !(services.isLastTry && someWereRead)) throw failure.reason;
  return results.map((r) => {
    if (r.status === "fulfilled") return r.value;
    console.error("photo left out of the answer:", (r.reason as Error).message);
    return { tickets: [], problems: [({ answer }) => answer.photoFailed] };
  });
}

/** A photo that is not read when the time is up counts as failed. */
async function readInTime(photos: Photo[], services: Services): Promise<PromiseSettledResult<PhotoContent>[]> {
  const tooLate: PromiseRejectedResult = { status: "rejected", reason: new Error("no time left to read this photo") };
  const results: PromiseSettledResult<PhotoContent>[] = photos.map(() => tooLate);
  let isTimeUp = false;
  let timer: NodeJS.Timeout | undefined;
  const timeUp = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      isTimeUp = true;
      resolve();
    }, services.readingTimeMs ?? READING_TIME_MS);
  });
  const waiting = photos.entries(); // shared, so a slow photo holds up only one of the readers
  const readNext = async () => {
    for (const [i, photo] of waiting) {
      if (isTimeUp) return;
      [results[i]] = await Promise.allSettled([readPhoto(photo, services)]);
    }
  };
  await Promise.race([Promise.all(Array.from({ length: READ_AT_ONCE }, readNext)), timeUp]);
  clearTimeout(timer);
  return [...results]; // a copy, because a late reader may still write to the other one
}

async function readPhoto({ id, fileId }: Photo, services: Services): Promise<PhotoContent> {
  const { store, photosPerDay } = services;
  const { today } = vietnamClock(services.now());
  let items: PhotoItem[] | null = await store.photoRead(id);
  if (!items) {
    if (photosPerDay !== undefined && !(await store.countPhoto(id, { day: today, limit: photosPerDay }))) {
      return { tickets: [], problems: [({ answer }) => answer.photoOverLimit(photosPerDay)], overLimit: true };
    }
    items = await services.readPhoto(fileId);
    await store.keepPhotoRead(id, items); // a retry must not pay for reading the photo again
  }
  const { tickets, problems } = readPhotoItems(items.slice(0, MAX_TICKETS), today);
  const found = items.length;
  if (found > MAX_TICKETS) problems.push(({ answer }) => answer.fullPhoto(MAX_TICKETS, found));
  return { tickets, problems };
}

/** One line per problem. With several photos, a title says which one the lines are about. */
export function describeProblems(photos: PhotoContent[], texts: Texts): string[] {
  if (photos.length === 1) return photos[0].problems.map((problem) => problem(texts));
  return photos.flatMap(({ tickets, problems }, i) => {
    const lines = problems.map((problem) => problem(texts));
    if (tickets.length === 0 && lines.length === 0) lines.push(texts.answer.emptyPhoto);
    return lines.length > 0 ? [texts.answer.photoNumber(i + 1), ...lines] : [];
  });
}
