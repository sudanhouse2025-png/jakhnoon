// Detects phone numbers in chat text so they can be blocked before delivery.
// Handles Arabic-Indic and Persian digits, separators, Arabic number words,
// and common obfuscation (spaces, dashes, dots, mixed scripts).

const DIGIT_MAP = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  'O': '0', 'o': '0'
};

const WORD_MAP = {
  'صفر': '0', 'زيرو': '0',
  'واحد': '1', 'واحدة': '1', 'وحدة': '1',
  'اتنين': '2', 'اثنين': '2', 'إتنين': '2', 'تنتين': '2',
  'تلاتة': '3', 'ثلاثة': '3', 'تلاته': '3', 'ثلاثه': '3',
  'اربعة': '4', 'أربعة': '4', 'اربعه': '4',
  'خمسة': '5', 'خمسه': '5',
  'ستة': '6', 'سته': '6',
  'سبعة': '7', 'سبعه': '7',
  'تمانية': '8', 'ثمانية': '8', 'تمانيه': '8',
  'تسعة': '9', 'تسعه': '9',
  'عشرة': '10', 'عشره': '10'
};

const CONTEXT_WORDS = ['رقم', 'تلفون', 'تليفون', 'موبايل', 'جوال', 'واتس', 'واتساب', 'whatsapp', 'phone', 'call me', 'كلمني', 'اتصل', 'زين', 'mtn', 'سوداني', 'فودافون', 'اورنج', 'اتصالات'];

function normalize(text) {
  let out = String(text || '');
  out = out.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (ch) => DIGIT_MAP[ch] || ch);
  out = out.replace(/[\u064B-\u0652\u0670\u0640]/g, ''); // diacritics + tatweel
  out = out.replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
  return out;
}

// Replace Arabic number words with digits so "صفر تسعة تسعة..." is caught.
function wordsToDigits(text) {
  let out = text;
  for (const [word, digit] of Object.entries(WORD_MAP)) {
    const re = new RegExp(`(^|[^\\p{L}])${word}(?=$|[^\\p{L}])`, 'gu');
    out = out.replace(re, `$1${digit}`);
  }
  return out;
}

// A run of digits counts when separators sit between them; anything else breaks it.
const SEPARATORS = /[\s\-_.·•,،/\\|()+*#~]/;

function longestDigitRun(text) {
  let best = 0;
  let current = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch >= '0' && ch <= '9') {
      current += 1;
      if (current > best) best = current;
    } else if (SEPARATORS.test(ch)) {
      // keep the run alive across a separator, but do not count the separator
    } else {
      current = 0;
    }
  }
  return best;
}

function checkMessage(text) {
  const normalized = normalize(text);
  const withWords = wordsToDigits(normalized);
  const run = longestDigitRun(withWords);
  const hasContext = CONTEXT_WORDS.some((w) => normalized.toLowerCase().includes(w));

  if (run >= 7) return { blocked: true, reason: 'phone_number', digits: run };
  if (hasContext && run >= 5) return { blocked: true, reason: 'phone_number_with_context', digits: run };
  if (run >= 5 && /(\+\s*\d|\d\s*\+\s*\d)/.test(withWords)) return { blocked: true, reason: 'phone_number', digits: run };
  return { blocked: false };
}

module.exports = { checkMessage, normalize, longestDigitRun };
