// Where to read the results of a draw. lookup downloads from here, and people get the links to check again themselves.
import { describeDraw, isVietlott, type Region, type Ticket, type VietlottGame } from "./tickets.ts";

const MINH_NGOC = "https://www.minhngoc.net/ket-qua-xo-so";
const XSKT = "https://xskt.com.vn";
const VIETLOTT = "https://vietlott.vn/vi/san-pham";

const REGION: Record<Region, { minhNgoc: string; page: string; feed: string }> = {
  north: { minhNgoc: "mien-bac", page: "xsmb", feed: "mien-bac-xsmb" },
  central: { minhNgoc: "mien-trung", page: "xsmt", feed: "mien-trung-xsmt" },
  south: { minhNgoc: "mien-nam", page: "xsmn", feed: "mien-nam-xsmn" },
};
const VIETLOTT_GAME: Record<VietlottGame, { minhNgoc: string; official: string; list: string }> = {
  mega: { minhNgoc: "dien-toan-vietlott/mega-6x45", official: "mega-6-45", list: "power645" },
  power: { minhNgoc: "dien-toan-vietlott/power-6x55", official: "power-6-55", list: "power655" },
};

function minhNgocPage(path: string, drawDate: string): string {
  const [year, month, day] = drawDate.split("-");
  return `${MINH_NGOC}/${path}/${day}-${month}-${year}.html`;
}

/** Two websites: Minh Ngọc, and xskt.com.vn as a page and as a feed. */
export function regionSources(region: Region, drawDate: string): { minhNgoc: string; page: string; feed: string } {
  const { minhNgoc, page, feed } = REGION[region];
  const [year, month, day] = drawDate.split("-").map(Number); // xskt.com.vn writes 2-1-2027, without zeros in front
  return {
    minhNgoc: minhNgocPage(minhNgoc, drawDate),
    page: `${XSKT}/${page}/ngay-${day}-${month}-${year}`,
    feed: `${XSKT}/rss-feed/${feed}.rss`,
  };
}

/** Every draw of Mega or Power in one file. */
export const vietlottList = (game: VietlottGame) =>
  `https://raw.githubusercontent.com/vietvudanh/vietlott-data/main/data/${VIETLOTT_GAME[game].list}.jsonl`;

/** Pages made for reading. So for Mega and Power not the file above, but Vietlott's own list of the last draws. */
function pagesFor({ game, drawDate }: Ticket): string[] {
  if (isVietlott(game)) {
    const { minhNgoc, official } = VIETLOTT_GAME[game];
    return [minhNgocPage(minhNgoc, drawDate), `${VIETLOTT}/${official}/ket-qua.html`];
  }
  const { minhNgoc, page } = regionSources(game, drawDate);
  return [minhNgoc, page];
}

/** Every draw of these tickets once: its name, then the links to its results. */
export function linksFor(tickets: Ticket[]): string[] {
  const draws = new Map(tickets.map((ticket) => [describeDraw(ticket), pagesFor(ticket)]));
  return [...draws].flatMap(([name, pages]) => [name, ...pages]);
}
