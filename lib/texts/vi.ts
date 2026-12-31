// The texts of en.ts in Vietnamese. The bot calls itself "mình" and the person "bạn".
import { RESULTS_OUT_AT } from "../lookup.ts";
import type { ExampleDates } from "../tickets.ts";
import type { Texts } from "./index.ts";

const help = ({ tuesday, wednesday }: ExampleDates) => [
  "Gửi mỗi vé một dòng, kèm ngày xổ:",
  `Bến Tre 776550 ${tuesday}`,
  `XSMT Đà Nẵng 123456 ${wednesday}`,
  `XSMB 47422 mã 8 ${tuesday}`,
  `Mega 8 13 16 33 36 43 ${wednesday}`,
  `Power 5 18 19 21 44 45 ${tuesday}`,
  "",
  "Hoặc nhiều vé trên một dòng, cách nhau bằng dấu phẩy:",
  `Bến Tre 776550 ${tuesday}, Đà Nẵng 123456 ${wednesday}`,
  `Bến Tre 776550, 776551, 776552 ${tuesday}`,
  "",
  "Không ghi ngày nghĩa là vé hôm nay. Nếu có nhiều vé giống nhau, ghi thêm x2, x3...",
].join("\n");

export const vi: Texts = {
  language: "vi",
  yes: "có",
  no: "không",
  money: (amount) => `${amount.toLocaleString("vi-VN")} đồng`,
  everyEvening: `Mình dò kết quả mỗi tối lúc ${RESULTS_OUT_AT}.`,
  help,

  problem: {
    noDate: "thiếu ngày xổ, hãy ghi ngày cho vé này hoặc ghi một ngày chung ở cuối dòng",
    severalDates: "có nhiều hơn một ngày",
    notADate: (text) => `${text} không phải là ngày có thật`,
    unreadableDate: "mình không đọc được ngày, hãy ghi như 22/12",
    noQuantity: "số lượng phải từ 1 trở lên",
    unreadable: "mình không đọc được vé này",
    noNumber: "mình không thấy dãy số của vé",
    severalNumbers: "có nhiều hơn một dãy số",
    wrongLength: (place, digits, found) => `vé ${place} có ${digits} chữ số, nhưng ${found} có ${found.length}`,
    north: "miền Bắc",
    codeNotNorth: "ở đây chỉ vé miền Bắc mới có ký hiệu",
    noPlace: "hãy ghi thêm tên đài",
    unknownPlace: "mình không biết đài này",
    severalDraws: (region) => `${region} mỗi ngày có nhiều đài, hãy ghi thêm tên đài`,
    wrongCount: (game, needed, found) => `vé ${game} cần ${needed} số, nhưng mình thấy ${found}`,
    repeatedNumber: "có số bị lặp lại",
    outOfRange: (game, max) => `số của ${game} phải từ 1 đến ${max}`,
    notADrawDay: (date, game, days) => `${date} không phải là ngày quay ${game} (${days})`,
    drawDays: { mega: "thứ Tư, thứ Sáu, Chủ nhật", power: "thứ Ba, thứ Năm, thứ Bảy" },
    otherGame: "mình không dò được loại vé này",
    unreadableNumber: "mình không đọc rõ hết các chữ số, hãy nhập vé này bằng tay",
    unreadableDrawDate: "mình không đọc được ngày xổ, hãy nhập vé này bằng tay",
  },

  prize: {
    DB: "Giải đặc biệt",
    "1": "Giải nhất",
    "2": "Giải nhì",
    "3": "Giải ba",
    "4": "Giải tư",
    "5": "Giải năm",
    "6": "Giải sáu",
    "7": "Giải bảy",
    "8": "Giải tám",
    runnerUp: "Giải phụ đặc biệt",
    consolation: "Giải khuyến khích",
    specialNumber: "Trùng dãy số của giải đặc biệt",
    jackpot: "Jackpot",
    jackpot1: "Jackpot 1",
    jackpot2: "Jackpot 2",
  },
  prizeNote: {
    checkCode: "hãy xem ký hiệu (mã) trên vé: khớp thì được 500.000.000 đồng, không khớp thì được 25.000.000 đồng.",
    winningCodes: (codes) => ` Ký hiệu trúng: ${codes.join(", ")}`,
    jackpot: "số tiền thay đổi theo từng kỳ, xem tại vietlott.vn",
  },

  pending: {
    unpublished: "kết quả chưa được công bố",
    unreachable: "mình không mở được trang kết quả",
    conflict: "các trang kết quả không khớp nhau",
    twoDraws: "nguồn ghi hai kỳ quay trong ngày này",
  },

  report: {
    won: (tickets) => (tickets === 1 ? "🎉 BẠN ĐÃ TRÚNG SỐ" : `🎉 BẠN ĐÃ TRÚNG ${tickets} VÉ`),
    total: (amount) => `Tổng cộng: ${amount}`,
    totalFor: (tickets, amount) => `Tổng cộng ${tickets} vé: ${amount}`,
    plusOpenPrize: ", chưa kể giải không có mức tiền cố định",
    beforeClaim: "Tiền thưởng tính trên mỗi vé 10.000 đồng, chưa trừ thuế. Hãy xác nhận với công ty xổ số trước khi lĩnh thưởng.",
    noPrize: "Không trúng:",
    noDraw: "Không tìm thấy kỳ xổ nào khớp với đài và ngày này. Hãy xem lại vé rồi gửi lại:",
    pending: "Chưa có kết quả, mình sẽ dò lại:",
    oneSite: "⚠️ Chỉ một trang có kết quả của những vé này, bạn nên tự dò lại:",
    links: "🔗 Bạn có thể tự dò lại tại:",
  },

  photo: {
    problem: (position, ticket, problem) => `• Vé ${position}${ticket && ` (${ticket})`}: ${problem}`,
    misread: "Nếu mình đọc sai chữ số hoặc ngày, hãy nhập lại vé đó, ví dụ: Bến Tre 776550 22/12",
    addedAgain: (more, total) => `(thêm ×${more}, tổng cộng ×${total})`,
    won: "🎉 Trúng thưởng:",
    noResultYet: "⏳ Chưa có kết quả:",
    notChecked: "⏳ Chưa dò:",
    compare: "📷 Chưa lưu. Hãy so từng chữ số với vé của bạn:",
    confirm: 'Trả lời "có" để lưu tất cả, hoặc "không" để bỏ và nhập lại bằng tay.',
    unanswered: '⚠️ Chưa lưu, vẫn đang chờ bạn trả lời "có" hoặc "không":',
  },

  answer: {
    busy: "⏳ Hệ thống đang bận. Mình sẽ thử lại sau khoảng một phút.",
    gaveUp: "⚠️ Mình chưa xử lý được tin nhắn này. Bạn hãy gửi lại sau nhé.",
    onlyPictures: "📷 Mình chỉ đọc được hình ảnh. Hãy gửi ảnh, hoặc nhập vé bằng tay.",
    photoLimit: (limit) =>
      `📷 Hôm nay bạn đã gửi ${limit} ảnh, và đó là mức tối đa. Hãy nhập vé bằng tay, hoặc gửi ảnh vào ngày mai.`,
    fullPhoto: (max, found) => `• Mình chỉ đọc ${max} trong số ${found} vé. Hãy gửi các vé còn lại bằng ảnh khác.`,
    photoNumber: (position) => `Ảnh ${position}:`,
    emptyPhoto: "• Mình không thấy vé nào trong ảnh.",
    photoFailed: "• Mình không đọc được ảnh này. Bạn hãy gửi lại nhé.",
    photoOverLimit: (limit) => `• Mình chưa đọc ảnh này, vì mỗi ngày chỉ được gửi tối đa ${limit} ảnh.`,
    onlyFirst: (max) => `• Mình chỉ đọc ${max} vé đầu tiên.`,
    notChecked: "❌ Không dò được:",
    noTicketInPhotos: (photos) =>
      `📷 Mình không đọc được vé nào trong ${photos === 1 ? "ảnh này" : "các ảnh này"}. Hãy nhập vé bằng tay.`,
    nothingToAnswer: "Không có vé nào từ ảnh đang chờ bạn trả lời.",
    again: (answer) => `⚠️ Mình chưa xử lý được những vé này. Hãy trả lời "${answer}" lần nữa:`,
    dropped: "🗑 Đã bỏ:",
    typeInstead: "Hãy nhập lại vé cho đúng, ví dụ: Bến Tre 776550 22/12",
    winSaved: "✅ Đã lưu vé trúng:",
    waiting: "✅ Đang chờ xổ:",
    saved: "✅ Đã lưu:",
    notSaved: "❌ Không lưu được:",
    hadBefore: "🔢 Bạn đã có những vé này từ trước. Bây giờ tổng cộng là:",
  },

  people: {
    someone: "Một người",
    wantsIn: (name, chat) => `👤 ${name} muốn dùng bot của bạn.\n\nCho phép: /allow_${chat}\nChặn: /block_${chat}`,
    ownerAsked:
      "⏳ Đây là bot riêng, nên mình đã hỏi chủ bot xem bạn có được dùng không. Khi chủ bot đồng ý, mình sẽ nhắn cho bạn. " +
      "Hãy gửi vé sau lúc đó: hiện giờ chưa có gì được lưu.",
    goodToKnow: "Bạn nên biết: vé của bạn được lưu trong dữ liệu của chủ bot, và AI của Google sẽ đọc ảnh bạn gửi.",
    stillWaiting: "⏳ Mình vẫn đang chờ chủ bot đồng ý, và sẽ nhắn cho bạn ngay khi được. Những gì bạn gửi lúc này sẽ không được lưu.",
    letIn: "✅ Chủ bot đã cho phép bạn dùng bot!",
    photosADay: (limit) => `Mỗi ngày bạn gửi được tối đa ${limit} ảnh.`,
    unknown: "Mình không biết người này. Gõ /people để xem tất cả những người đã xin dùng bot.",
    nowAllowed: (name) => `✅ Bây giờ ${name} đã dùng được bot. Mình đã báo cho họ.`,
    allowedNotTold: (name) => `✅ Bây giờ ${name} đã dùng được bot, nhưng mình không nhắn được cho họ. Có thể họ đã chặn bot.`,
    nowBlocked: (name, chat) =>
      `🚫 Đã chặn ${name}. Mình không báo cho họ biết. Vé đã lưu của họ vẫn còn, phòng khi bạn đổi ý: /allow_${chat}`,
    nobody: "👥 Chưa có ai xin dùng bot. Hãy gửi đường dẫn của bot này cho mọi người. Khi họ bấm Start, mình sẽ hỏi bạn ở đây.",
    list: "👥 Ai được dùng bot này, ngoài bạn:",
    waiting: (name, chat) => `⏳ ${name} đang chờ bạn: /allow_${chat} hoặc /block_${chat}`,
    allowed: (name, chat) => `✅ ${name} được dùng bot: /block_${chat}`,
    blocked: (name, chat) => `🚫 ${name} đang bị chặn: /allow_${chat}`,
  },

  outage: {
    started: "⚠️ Bot đang gặp sự cố và tạm thời không hoạt động. Vé đã lưu của bạn vẫn an toàn. Mình sẽ nhắn khi bot hoạt động trở lại.",
    over:
      "✅ Bot đã hoạt động trở lại. Tin nhắn bạn gửi trước đó có thể mất đến 15 phút mới được trả lời. " +
      "Nếu sau đó vẫn chưa thấy trả lời, bạn hãy gửi lại tin nhắn đó nhé.",
  },

  guide: {
    introduction: "👋 Xin chào! Mình giúp bạn dò vé số: XSMN, XSMT, XSMB, Mega 6/45 và Power 6/55.",
    howItWorks: [
      "1. Gửi cho mình ảnh chụp vé, hoặc nhập vé bằng tay.",
      "2. Nếu đã xổ, bạn sẽ biết ngay có trúng hay không.",
      `3. Nếu chưa xổ, mỗi tối từ ${RESULTS_OUT_AT} mình sẽ dò và nhắn cho bạn.`,
    ].join("\n"),
    learnMore: "Bấm để xem thêm, ở đây hoặc trong nút Menu:",
    waitingTickets: (count) => `🎫 Số vé của bạn đang chờ xổ: ${count}`,
    help: "👋 Cách dùng bot",
    people: "👥 Ai được dùng bot này",
    otherLanguage: { command: "en", description: "🇬🇧 English" },
    pages: {
      photo: {
        title: "📷 Dò vé bằng ảnh",
        text: [
          "1. Đặt vé phẳng, ở nơi đủ sáng. Một ảnh có thể chụp nhiều vé.",
          "2. Gửi ảnh cho mình, hoặc gửi nhiều ảnh cùng lúc để nhận một câu trả lời chung. Mình sẽ trả lời đã đọc được những gì và vé nào trúng.",
          '3. So từng chữ số với vé của bạn. Sau đó trả lời "có" để lưu, hoặc "không" để bỏ.',
          "",
          "Mình chỉ giữ vé trúng và vé còn đang chờ xổ.",
        ].join("\n"),
      },
      type: { title: "⌨️ Dò vé bằng cách nhập tay", text: help },
      vietlott: {
        title: "🎱 Dò vé Vietlott: Mega 6/45 và Power 6/55",
        text: ({ tuesday, wednesday }: ExampleDates) => [
          "Gửi ảnh vé, hoặc nhập tên trò chơi, 6 số của bạn và ngày quay:",
          `Mega 8 13 16 33 36 43 ${wednesday}`,
          `Power 5 18 19 21 44 45 ${tuesday}`,
          "",
          "• Mỗi dãy 6 số trên vé được tính là một vé. Khi nhập tay, hãy ghi mỗi dãy một dòng.",
          "• Mega quay vào thứ Tư, thứ Sáu và Chủ nhật, Power quay vào thứ Ba, thứ Năm và thứ Bảy.",
          "• Trùng từ 3 số trở lên là trúng thưởng.",
          "• Mình chưa dò được các trò chơi Vietlott khác, và vé có nhiều hoặc ít hơn 6 số trong một dãy (vé Bao).",
          "",
          "Kết quả nào cũng kèm đường dẫn đến vietlott.vn để bạn tự dò lại.",
        ].join("\n"),
      },
      results: {
        title: "🕖 Khi nào bạn nhận kết quả",
        text: [
          "• Đã xổ: nhận ngay.",
          `• Chưa xổ: mỗi tối từ ${RESULTS_OUT_AT} mình sẽ dò, và nhắn cho bạn khi có kết quả.`,
          '• "Chưa có kết quả" không có nghĩa là bạn không trúng. Mình vẫn dò tiếp.',
          "• Một tháng sau ngày xổ, vé đã lưu sẽ bị xóa, kể cả vé trúng.",
          "",
          "Mình có thể đọc sai một chữ số, nên kết quả nào cũng kèm đường dẫn. Hãy dò lại trước khi bỏ vé.",
        ].join("\n"),
      },
    },
  },
};
