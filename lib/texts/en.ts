// Everything the bot writes, in English. vi.ts has the same texts in Vietnamese, and the type check finds a missing one.
import { RESULTS_OUT_AT } from "../lookup.ts";
import type { ExampleDates } from "../tickets.ts";
import type { Language } from "./index.ts";

const help = ({ tuesday, wednesday }: ExampleDates) => [
  "Send one ticket per line, with the draw date:",
  `Bến Tre 776550 ${tuesday}`,
  `XSMT Đà Nẵng 123456 ${wednesday}`,
  `XSMB 47422 mã 8 ${tuesday}`,
  `Mega 8 13 16 33 36 43 ${wednesday}`,
  `Power 5 18 19 21 44 45 ${tuesday}`,
  "",
  "Or several in one line, with commas:",
  `Bến Tre 776550 ${tuesday}, Đà Nẵng 123456 ${wednesday}`,
  `Bến Tre 776550, 776551, 776552 ${tuesday}`,
  "",
  "No date means today. For several identical tickets, add x2, x3...",
].join("\n");

export const en = {
  language: "en" as Language,
  yes: "yes",
  no: "no",
  money: (amount: number) => `${amount.toLocaleString("en-US")} VND`,
  everyEvening: `I check every evening at ${RESULTS_OUT_AT}.`,
  help,

  /** Why a ticket was not accepted. Stands behind the ticket and a colon. */
  problem: {
    noDate: "please add the date, or write one date at the end of the line",
    severalDates: "I found more than one date",
    notADate: (text: string) => `${text} is not a real date`,
    unreadableDate: "I could not read the date, please write it like 22/12",
    noQuantity: "the quantity must be at least 1",
    unreadable: "I could not read this ticket",
    noNumber: "I found no ticket number",
    severalNumbers: "I found more than one number",
    wrongLength: (place: string, digits: number, found: string) => `a ${place} ticket has ${digits} digits, ${found} has ${found.length}`,
    north: "North",
    codeNotNorth: "only North tickets use a serial code here",
    noPlace: "please add the province",
    unknownPlace: "I don't know that province",
    severalDraws: (region: string) => `${region} has several draws a day, please add the province`,
    wrongCount: (game: string, needed: number, found: number) => `a ${game} ticket needs ${needed} numbers, I found ${found}`,
    repeatedNumber: "a number is repeated",
    outOfRange: (game: string, max: number) => `${game} numbers go from 1 to ${max}`,
    notADrawDay: (date: string, game: string, days: string) => `${date} is not a ${game} draw day (${days})`,
    drawDays: { mega: "Wed, Fri, Sun", power: "Tue, Thu, Sat" },
    otherGame: "I can't check this kind of ticket",
    unreadableNumber: "I could not read every digit, please type it",
    unreadableDrawDate: "I could not read the draw date, please type it",
  },

  prize: {
    DB: "Special prize (Đặc biệt)",
    "1": "1st prize (Giải nhất)",
    "2": "2nd prize (Giải nhì)",
    "3": "3rd prize (Giải ba)",
    "4": "4th prize (Giải tư)",
    "5": "5th prize (Giải năm)",
    "6": "6th prize (Giải sáu)",
    "7": "7th prize (Giải bảy)",
    "8": "8th prize (Giải tám)",
    runnerUp: "Special runner-up (Phụ đặc biệt)",
    consolation: "Consolation (Khuyến khích)",
    specialNumber: "Special prize number (Đặc biệt)",
    jackpot: "Jackpot",
    jackpot1: "Jackpot 1",
    jackpot2: "Jackpot 2",
  },
  prizeNote: {
    checkCode: "check the serial code on the ticket: 500,000,000 VND if it matches, 25,000,000 VND if not.",
    winningCodes: (codes: string[]) => ` Winning codes: ${codes.join(", ")}`,
    jackpot: "amount changes every draw, see vietlott.vn",
  },

  /** Why there is no result yet. */
  pending: {
    unpublished: "results not published yet",
    unreachable: "I could not reach the results",
    conflict: "the result sites disagree",
    twoDraws: "the source lists two draws for that date",
  },

  report: {
    won: (tickets: number) => (tickets === 1 ? "🎉 YOU WON" : `🎉 YOU WON on ${tickets} tickets`),
    total: (amount: string) => `Total: ${amount}`,
    totalFor: (tickets: number, amount: string) => `Total for ${tickets} tickets: ${amount}`,
    plusOpenPrize: ", plus the prize without a fixed amount",
    beforeClaim: "Prizes are for each 10,000 VND ticket, before tax. Confirm with the lottery company before you claim.",
    noPrize: "No prize:",
    noDraw: "No draw found for that place and date. Please check the ticket and send it again:",
    pending: "No result yet, I will check again:",
    oneSite: "⚠️ Only one results site had these, so please check them yourself:",
    links: "🔗 Check again yourself:",
  },

  photo: {
    problem: (position: number, ticket: string, problem: string) => `• Ticket ${position}${ticket && ` (${ticket})`}: ${problem}`,
    misread: "If I read a digit or date wrong, please type that ticket, like: Bến Tre 776550 22/12",
    addedAgain: (more: number, total: number) => `(×${more} more, ×${total} in total)`,
    won: "🎉 Won:",
    noResultYet: "⏳ No result yet:",
    notChecked: "⏳ Not checked:",
    compare: "📷 Not saved yet. Please compare every digit with the ticket:",
    confirm: 'Reply "yes" to save all of these, or "no" to drop them and type them instead.',
    unanswered: '⚠️ Not saved, still waiting for your "yes" or "no":',
  },

  answer: {
    busy: "⏳ Something is busy right now. I will try again in about a minute.",
    gaveUp: "⚠️ I could not finish this message. Please send it again later.",
    onlyPictures: "📷 I can only read pictures. Please send a photo, or type the ticket.",
    photoLimit: (limit: number) =>
      `📷 You have sent ${limit} photos today, and that is the limit. Please type your tickets, or send photos again tomorrow.`,
    fullPhoto: (max: number, found: number) => `• I read only ${max} of ${found} tickets. Please send the rest in another photo.`,
    photoNumber: (position: number) => `Photo ${position}:`,
    emptyPhoto: "• I found no ticket in it.",
    photoFailed: "• I could not read this photo. Please send it again.",
    photoOverLimit: (limit: number) => `• Not read, because ${limit} photos a day is the limit.`,
    onlyFirst: (max: number) => `• Only the first ${max} tickets were read.`,
    notChecked: "❌ Not checked:",
    noTicketInPhotos: (photos: number) =>
      `📷 I could not read a ticket in ${photos === 1 ? "this photo" : "these photos"}. Please type it instead.`,
    nothingToAnswer: "There are no photo tickets waiting for your answer.",
    again: (answer: string) => `⚠️ That did not work for these. Please reply "${answer}" again:`,
    dropped: "🗑 Dropped:",
    typeInstead: "Please type the correct ticket, like: Bến Tre 776550 22/12",
    winSaved: "✅ Win saved:",
    waiting: "✅ Waiting for the draw:",
    saved: "✅ Saved:",
    notSaved: "❌ Not saved:",
    hadBefore: "🔢 You had these before. In total you now have:",
  },

  people: {
    someone: "Someone",
    wantsIn: (name: string, chat: string) => `👤 ${name} wants to use your bot.\n\nAllow: /allow_${chat}\nBlock: /block_${chat}`,
    ownerAsked:
      "⏳ This bot is private, so I have asked its owner to let you in. I will write to you when they do. " +
      "Please send your tickets after that: nothing is saved yet.",
    goodToKnow: "Good to know: the owner's bot stores your tickets, and Google's AI reads your photos.",
    stillWaiting: "⏳ I am still waiting for the owner to let you in, and will write to you then. Nothing you send now is saved.",
    letIn: "✅ The owner has let you in!",
    photosADay: (limit: number) => `You can send up to ${limit} photos a day.`,
    unknown: "I don't know this person. /people shows everybody who has asked.",
    nowAllowed: (name: string) => `✅ ${name} can use the bot now. I have told them.`,
    allowedNotTold: (name: string) => `✅ ${name} can use the bot now, but I could not tell them. They may have blocked it.`,
    nowBlocked: (name: string, chat: string) =>
      `🚫 ${name} is blocked now. I have not told them. Their saved tickets stay, in case you change your mind: /allow_${chat}`,
    nobody: "👥 Nobody has asked yet. Send people the link to this bot. When they press Start, I ask you here.",
    list: "👥 Who may use this bot, besides you:",
    waiting: (name: string, chat: string) => `⏳ ${name} is waiting for you: /allow_${chat} or /block_${chat}`,
    allowed: (name: string, chat: string) => `✅ ${name} can use the bot: /block_${chat}`,
    blocked: (name: string, chat: string) => `🚫 ${name} is blocked: /allow_${chat}`,
  },

  outage: {
    started: "⚠️ The bot is not working right now. Your saved tickets are safe. I will write to you when it works again.",
    over:
      "✅ The bot works again. An answer to an earlier message can take up to 15 minutes. " +
      "If there is still none after that, please send the message again.",
  },

  guide: {
    introduction: "👋 Welcome! I check Vietnamese lottery tickets: XSMN, XSMT, XSMB, Mega 6/45 and Power 6/55.",
    howItWorks: [
      "1. Send me a photo of your tickets, or type them.",
      "2. If the draw is over, you hear at once whether you won.",
      `3. If not, I check every evening from ${RESULTS_OUT_AT} and write to you.`,
    ].join("\n"),
    learnMore: "Tap to learn more, here or behind the Menu button:",
    waitingTickets: (count: number) => `🎫 Your tickets waiting for a draw: ${count}`,
    /** What the entries behind the Menu button are called. */
    help: "👋 How to use this bot",
    people: "👥 Who may use this bot",
    otherLanguage: { command: "vi", description: "🇻🇳 Tiếng Việt" },
    pages: {
      photo: {
        title: "📷 Check tickets with a photo",
        text: [
          "1. Lay the tickets flat, in good light. One photo can show several tickets.",
          "2. Send me the photo, or several at once for one answer. I answer with what I read and what has won.",
          '3. Compare every digit with your tickets. Then reply "yes" to save them, or "no" to drop them.',
          "",
          "I keep only wins and tickets that are still waiting for a draw.",
        ].join("\n"),
      },
      type: { title: "⌨️ Check tickets by typing them", text: help },
      vietlott: {
        title: "🎱 Check Vietlott: Mega 6/45 and Power 6/55",
        text: ({ tuesday, wednesday }: ExampleDates) => [
          "Send a photo, or type the game, your 6 numbers and the draw date:",
          `Mega 8 13 16 33 36 43 ${wednesday}`,
          `Power 5 18 19 21 44 45 ${tuesday}`,
          "",
          "• Each line of 6 numbers on a ticket counts as one ticket. When you type, send each one on its own line.",
          "• Mega is drawn on Wed, Fri and Sun, Power on Tue, Thu and Sat.",
          "• You win from 3 matching numbers.",
          "• I can't check other Vietlott games, or tickets with more or fewer than 6 numbers in a line (Bao).",
          "",
          "Every result comes with a link to vietlott.vn, so you can check it again yourself.",
        ].join("\n"),
      },
      results: {
        title: "🕖 When you get results",
        text: [
          "• The draw is over: at once.",
          `• The draw is still to come: I check every evening from ${RESULTS_OUT_AT} and write to you when there is a result.`,
          '• "No result yet" does not mean you lost. I keep checking.',
          "• One month after its draw, a saved ticket is deleted, wins too.",
          "",
          "I can misread a digit, so every result comes with links to check it again. Do that before you throw a ticket away.",
        ].join("\n"),
      },
    },
  },
};
