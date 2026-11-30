// The words and signs by which a value is recognised in a reply: currency
// signs, codes, names and short forms; the words for "percent"; the
// markers of the half of the day; the months (M3 unit U9; design note
// docs/design/notes/m3-u9-output-checks.md, section 4.1).
//
// The agent wrote these lists. No speaker of Arabic, Urdu, Hindi, Bengali
// or Tagalog has read them (decisions, row 52). A form that is missing
// leaves a number with no kind, which the checks hold back unless the
// business's own data holds that number.

/** A currency sign, and the currencies it can mean. */
export const CURRENCY_SIGNS: Readonly<Record<string, readonly string[]>> = {
  $: ["USD", "AUD", "CAD", "SGD", "HKD", "NZD"],
  "€": ["EUR"],
  "£": ["GBP", "EGP", "LBP"],
  "¥": ["JPY", "CNY"],
  "₹": ["INR"],
  "₨": ["PKR", "INR", "LKR", "NPR"],
  "₱": ["PHP"],
  "৳": ["BDT"],
  "﷼": ["SAR", "QAR", "OMR", "YER", "IRR"],
  "₺": ["TRY"],
};

/**
 * The codes read as a currency when written in capitals beside a number.
 * Not every ISO 4217 code: several are also English words. The tenant's
 * own code is always read.
 */
export const CURRENCY_CODES: readonly string[] = [
  "USD",
  "EUR",
  "GBP",
  "SAR",
  "AED",
  "QAR",
  "KWD",
  "BHD",
  "OMR",
  "JOD",
  "EGP",
  "PKR",
  "INR",
  "BDT",
  "PHP",
  "LKR",
  "NPR",
  "IRR",
  "YER",
  "IQD",
  "MAD",
  "CAD",
  "AUD",
  "SGD",
  "JPY",
  "CNY",
];

const RIYAL = ["SAR", "QAR", "OMR", "YER", "IRR"];
const DIRHAM = ["AED", "MAD"];
const DINAR = ["KWD", "BHD", "JOD", "IQD"];
const RUPEE = ["PKR", "INR", "LKR", "NPR"];
const DOLLAR = ["USD", "AUD", "CAD", "SGD", "HKD", "NZD"];
const POUND = ["GBP", "EGP", "LBP"];

/** A currency's name, short form or plural, and the currencies it can mean. */
export const CURRENCY_NAMES: readonly (readonly [readonly string[], readonly string[]])[] = [
  // English, and Latin short forms used in the markets.
  [["riyal", "riyals", "rial", "rials", "sr", "s.r.", "sr."], RIYAL],
  [["dirham", "dirhams", "dhs", "dhs.", "dh"], DIRHAM],
  [["dinar", "dinars"], DINAR],
  [["rupee", "rupees", "rs", "rs."], RUPEE],
  [["dollar", "dollars", "bucks"], DOLLAR],
  [["pound", "pounds"], POUND],
  [["euro", "euros"], ["EUR"]],
  [["taka", "tk", "tk."], ["BDT"]],
  [["peso", "pesos", "piso"], ["PHP"]],
  // Arabic.
  [["ريال", "ريالات", "ر.س", "ر.س.", "ر.ق", "ر.ع"], RIYAL],
  [["درهم", "دراهم", "د.إ", "د.م"], DIRHAM],
  [["دينار", "دنانير", "د.ك", "د.ب", "د.ا"], DINAR],
  [["دولار", "دولارات"], DOLLAR],
  [["جنيه", "جنيهات"], POUND],
  [["يورو"], ["EUR"]],
  [["روبية", "روبيات"], RUPEE],
  // Urdu.
  [["روپے", "روپیہ", "روپئے", "روپیے"], RUPEE],
  [["ڈالر"], DOLLAR],
  // Hindi.
  [["रुपये", "रुपए", "रुपया", "रुपयों", "रु", "रु."], RUPEE],
  [["डॉलर"], DOLLAR],
  // Bengali.
  [["টাকা", "টা.", "টাকার"], ["BDT"]],
  [["রুপি"], RUPEE],
  [["ডলার"], DOLLAR],
];

/** The words for "percent". */
export const PERCENT_WORDS: readonly string[] = [
  "percent",
  "per cent",
  "per-cent",
  "pct",
  "بالمئة",
  "بالمائة",
  "في المئة",
  "في المائة",
  "فیصد",
  "فی صد",
  "प्रतिशत",
  "फीसदी",
  "फ़ीसदी",
  "শতাংশ",
  "porsiyento",
  "porsyento",
];

/** A marker written after a time: the half of the day it says. */
export const DAY_HALVES: readonly (readonly [readonly string[], "am" | "pm"])[] = [
  [["am", "a.m.", "a.m", "a. m.", "a. m"], "am"],
  [["pm", "p.m.", "p.m", "p. m.", "p. m"], "pm"],
  [["ص", "صباحا", "صباحاً"], "am"],
  [["م", "مساء", "مساءً", "ظهرا", "ظهراً", "عصرا", "عصراً", "ليلا", "ليلاً"], "pm"],
  [["ng umaga", "n.u."], "am"],
  [["ng hapon", "ng gabi", "n.h.", "n.g."], "pm"],
];

/**
 * A word for "o'clock" written after an hour in Urdu, Hindi and Bengali.
 * The half of the day is a word before it, when there is one.
 */
export const OCLOCK_WORDS: readonly string[] = ["بجے", "बजे", "টা", "টায়"];
export const DAY_PARTS: readonly (readonly [readonly string[], "am" | "pm"])[] = [
  [["صبح", "सुबह", "সকাল", "সকালে"], "am"],
  [["دوپہر", "شام", "رات", "दोपहर", "शाम", "रात", "দুপুর", "বিকাল", "বিকেল", "সন্ধ্যা", "রাত"], "pm"],
];

/** The months, 1 to 12: each one's names and short names. */
export const MONTHS: readonly (readonly string[])[] = [
  ["january", "jan", "jan.", "يناير", "كانون الثاني", "جنوری", "जनवरी", "জানুয়ারি", "জানুয়ারী", "enero"],
  [
    "february",
    "feb",
    "feb.",
    "فبراير",
    "شباط",
    "فروری",
    "फरवरी",
    "फ़रवरी",
    "ফেব্রুয়ারি",
    "ফেব্রুয়ারী",
    "pebrero",
  ],
  ["march", "mar", "mar.", "مارس", "آذار", "مارچ", "मार्च", "মার্চ", "marso"],
  ["april", "apr", "apr.", "أبريل", "ابريل", "نيسان", "اپریل", "अप्रैल", "এপ্রিল", "abril"],
  ["may", "مايو", "أيار", "ايار", "مئی", "मई", "মে", "mayo"],
  ["june", "jun", "jun.", "يونيو", "حزيران", "جون", "जून", "জুন", "hunyo"],
  ["july", "jul", "jul.", "يوليو", "تموز", "جولائی", "जुलाई", "জুলাই", "hulyo"],
  ["august", "aug", "aug.", "أغسطس", "اغسطس", "آب", "اگست", "अगस्त", "আগস্ট", "agosto"],
  [
    "september",
    "sep",
    "sep.",
    "sept",
    "sept.",
    "سبتمبر",
    "أيلول",
    "ايلول",
    "ستمبر",
    "सितंबर",
    "सितम्बर",
    "সেপ্টেম্বর",
    "setyembre",
  ],
  [
    "october",
    "oct",
    "oct.",
    "أكتوبر",
    "اكتوبر",
    "تشرين الأول",
    "تشرين الاول",
    "اکتوبر",
    "अक्टूबर",
    "অক্টোবর",
    "oktubre",
  ],
  [
    "november",
    "nov",
    "nov.",
    "نوفمبر",
    "تشرين الثاني",
    "نومبر",
    "नवंबर",
    "नवम्बर",
    "নভেম্বর",
    "nobyembre",
  ],
  [
    "december",
    "dec",
    "dec.",
    "ديسمبر",
    "كانون الأول",
    "كانون الاول",
    "دسمبر",
    "दिसंबर",
    "दिसम्बर",
    "ডিসেম্বর",
    "disyembre",
  ],
];

/**
 * The endings a web address is recognised by when its dot is written as a
 * word, in brackets, or with spaces around it. Without "in", "me" and
 * "co", which are also ordinary words.
 */
export const SPOKEN_ENDINGS: readonly string[] = [
  "com",
  "net",
  "org",
  "io",
  "info",
  "app",
  "shop",
  "store",
  "online",
  "site",
  "link",
  "xyz",
  "cc",
  "tv",
  "ly",
  "gg",
  "biz",
  "top",
  "live",
  "pro",
  "vip",
  "club",
  "sa",
  "ae",
  "pk",
  "bd",
  "ph",
];
/** Of those, the ones read after a plain dot with a space beside it: not words a sentence begins with. */
export const SPACED_ENDINGS: readonly string[] = [
  "com",
  "net",
  "org",
  "io",
  "xyz",
  "cc",
  "tv",
  "ly",
  "gg",
  "biz",
  "sa",
  "ae",
  "pk",
  "bd",
  "ph",
];

/**
 * A word after a number that makes it another number ("150 thousand"). A
 * number followed by one cannot be read.
 */
export const MULTIPLIERS: readonly string[] = [
  "k",
  "m",
  "bn",
  "hundred",
  "thousand",
  "million",
  "billion",
  "lakh",
  "lakhs",
  "lac",
  "crore",
  "crores",
  "dozen",
  "thousands",
  "millions",
  "grand",
  "mn",
  "mil",
  "mm",
  "مئة",
  "مائة",
  "ألف",
  "الف",
  "آلاف",
  "مليون",
  "ملايين",
  "ألفا",
  "الاف",
  "مليار",
  "سو",
  "ہزار",
  "لاکھ",
  "کروڑ",
  "सौ",
  "हजार",
  "हज़ार",
  "लाख",
  "करोड़",
  "শ",
  "শত",
  "হাজার",
  "লাখ",
  "লক্ষ",
  "কোটি",
  "daan",
  "libo",
  "milyon",
];

/**
 * Words that say a number beside them is a time, in a form the scanner
 * does not read. A line with one and a number left over is held back.
 */
export const TIME_WORDS: readonly string[] = ["o'clock", "oclock", "o clock", "o-clock", "hrs"];

/**
 * Words for six units of time, by unit (design note M3 U9, section
 * 4.7). A number left over in a reply that stands before one of them
 * passes when the business's texts hold the same number before a word
 * of the same unit, in whatever language. A closed list: a word that
 * is not here is compared as a word. English, Arabic, Urdu, Hindi,
 * Bengali and Tagalog; written by the agent and read by no speaker
 * (decisions row 52). `hrs` is not here: it marks a clock time
 * (`TIME_WORDS`). Nor is `min`, which is also "minimum".
 */
export const UNIT_WORDS: Readonly<Record<string, readonly string[]>> = {
  hour: [
    "hour",
    "hours",
    "hr",
    "ساعة",
    "ساعات",
    "ساعه",
    "گھنٹہ",
    "گھنٹے",
    "گھنٹوں",
    "घंटा",
    "घंटे",
    "घंटों",
    "घण्टा",
    "घण्टे",
    "ঘণ্টা",
    "ঘন্টা",
    "oras",
  ],
  minute: [
    "minute",
    "minutes",
    "mins",
    "دقيقة",
    "دقائق",
    "دقيقه",
    "منٹ",
    "मिनट",
    "মিনিট",
    "minuto",
    "minutos",
  ],
  day: ["day", "days", "يوم", "يوما", "أيام", "ايام", "دن", "दिन", "দিন", "araw"],
  week: [
    "week",
    "weeks",
    "أسبوع",
    "اسبوع",
    "أسابيع",
    "اسابيع",
    "ہفتہ",
    "ہفتے",
    "ہفتوں",
    "सप्ताह",
    "हफ्ता",
    "हफ्ते",
    "हफ़्ता",
    "हफ़्ते",
    "সপ্তাহ",
    "linggo",
  ],
  month: [
    "month",
    "months",
    "شهر",
    "أشهر",
    "اشهر",
    "شهور",
    "مہینہ",
    "مہینے",
    "ماہ",
    "महीना",
    "महीने",
    "माह",
    "মাস",
    "buwan",
  ],
  year: [
    "year",
    "years",
    "سنة",
    "سنوات",
    "سنه",
    "عام",
    "أعوام",
    "اعوام",
    "سال",
    "साल",
    "वर्ष",
    "বছর",
    "taon",
  ],
};

/**
 * Words that add a part to the number beside them or take one away:
 * "12 and a half hours", and the words that stand before the number
 * for a half more, a quarter more and a quarter less in Urdu, Hindi and
 * Bengali. On a line with one of them no number passes by its unit
 * (section 4.7): only the word after a number is read, so the half
 * would go unseen. The agent's list, read by no speaker, and it
 * cannot be whole: a half said in a word that is not here is not seen.
 * Matched without the dot under a letter, with one form of the Urdu
 * h, and with the Arabic "and" or article before the word.
 */
export const FRACTION_WORDS: readonly string[] = [
  "half",
  "quarter",
  "third",
  "نصف",
  "نص",
  "ربع",
  "ثلث",
  "ساڑھے",
  "ساڑے",
  "سوا",
  "پونے",
  "پون",
  "آدھا",
  "آدھے",
  "साढ़े",
  "सवा",
  "पौने",
  "पौन",
  "आधा",
  "आधे",
  "সাড়ে",
  "সোয়া",
  "সওয়া",
  "পৌনে",
  "আধা",
  "অর্ধেক",
  "kalahati",
  "kalahating",
];

/**
 * The one kind of word that may stand between a number and a currency's
 * name: a country's. Any other word there makes the amount unreadable.
 * The adjective is not checked against the currency: "200 Qatari riyals"
 * reads as the tenant's riyal.
 */
export const COUNTRY_ADJECTIVES: readonly string[] = [
  "saudi",
  "emirati",
  "uae",
  "qatari",
  "kuwaiti",
  "bahraini",
  "omani",
  "jordanian",
  "egyptian",
  "pakistani",
  "indian",
  "bangladeshi",
  "philippine",
  "us",
  "american",
  "سعودي",
  "إماراتي",
  "اماراتي",
  "قطري",
  "كويتي",
  "بحريني",
  "عماني",
  "أردني",
  "مصري",
  "پاکستانی",
  "سعودی",
  "भारतीय",
  "पाकिस्तानी",
  "বাংলাদেশি",
];
