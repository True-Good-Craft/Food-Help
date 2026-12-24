// SPDX-License-Identifier: MPL-2.0
// Reads plain statements of hours from a provider's words. It is deliberately narrow: anything it does not
// fully understand counts as unclear, and unclear wording always goes to a person.
import { parse, type DefaultTreeAdapterMap } from 'parse5';
import { validDate } from '../../src/validation.ts';
import { addDays, weekday } from './contract.ts';

export type Interval = { opens: string; closes: string };
export type Verdict = 'supports' | 'contradicts' | 'unclear' | 'absent';
type Statement = { text: string; dates: string[]; loose: boolean; days: { days: number[]; intervals: Interval[] }[]; intervals: Interval[]; closed: boolean; stray: boolean };

const dayNames = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const day = '(?:mon(?:day)?s?|tue(?:s(?:day)?)?s?|wed(?:nesday)?s?|thu(?:rs?(?:day)?)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?)';
const month = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const clock = '(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?';
const calendar = `(?:${month} \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}|\\d{1,2}(?:st|nd|rd|th)? ${month},? \\d{4}|\\d{4}-\\d{2}-\\d{2})`;
const until = '\\s*(?:-|to|through|until|till)\\s*';

/** Words that change what a statement means, or point to something other than the food service. */
const qualified = /\b(?:except|excluding|unless|may|might|tentative|tentatively|usually|typically|generally|sometimes|approximately|about|around|not|no longer|never|reopen\w*|closed to|former\w*|previous\w*|was|were|used to|proposed|if|when|weather|subject to|by appointment|appointments? only|every other|alternate|bi-?weekly|monthly|first|second|third|fourth|last|starting|beginning|effective|as of|until further notice|temporar\w*|holidays?|summer|winter|spring|fall|seasonal|call|to be (?:announced|confirmed)|tb[ac])\b|n't\b|\*/;
const datedQualified = /\b(?:except|excluding|unless|may|might|tentative|tentatively|usually|not|no longer|never|reopen\w*|closed to|was|were|proposed|if|weather|subject to|by appointment|until further notice|indefinite\w*|permanent\w*|to be (?:announced|confirmed)|tb[ac])\b|n't\b|\*/;
const elsewhere = /\b(?:office|administrat\w*|reception|donation\w*|drop-?off|volunteer\w*|clinic|thrift|store|worship|service times|mass|staff|phone lines?|registration)\b/;
export const alarming = /\b(?:permanent\w*|indefinite\w*|until further notice|closing down|no longer (?:offer|operat|provid|run)\w*|discontinued|relocat\w*|moved to|moving to|new (?:address|location))\b/;

export function normalize(text: string): string {
  return text.normalize('NFKC').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim().toLowerCase()
    .replace(/\b([ap])\.\s?m\b\.?/g, '$1m').replace(new RegExp(`\\b(${month}|${day})\\.`, 'g'), '$1').replace(/\b(?:12(?::00)?\s*)?noon\b/g, '12:00pm');
}
const split = (text: string) => text.split(/[\n;!?•|]|\.(?!\d)/).map(item => item.trim()).filter(Boolean);
const two = (value: number) => String(value).padStart(2, '0');
function minutes(hour: string, minute: string | undefined, half: string | undefined): number | undefined {
  const h = Number(hour), m = Number(minute ?? 0);
  if (m > 59 || h > 23 || (half && (h < 1 || h > 12))) return undefined;
  return (half ? h % 12 + (half === 'pm' ? 12 : 0) : h) * 60 + m;
}
/** "10-1 pm" means 10 am: with one half given, take the reading that ends after it starts. */
function interval(match: RegExpMatchArray): Interval | undefined {
  const [, h1, m1, half1, h2, m2, half2] = match;
  if (!half1 && !half2) return undefined;
  const pairs = half1 && half2 ? [[half1, half2]] : half2 ? [[half2, half2], ['am', half2]] : [[half1, half1], [half1, 'pm']];
  for (const [first, last] of pairs) {
    const from = minutes(h1!, m1, first), to = minutes(h2!, m2, last);
    if (from !== undefined && to !== undefined && from < to) return { opens: `${two(Math.floor(from / 60))}:${two(from % 60)}`, closes: `${two(Math.floor(to / 60))}:${two(to % 60)}` };
  }
  return undefined;
}
function dateOf(text: string): string | undefined {
  if (/^\d{4}-/.test(text)) return validDate(text) ? text : undefined;
  const name = new RegExp(month).exec(text)![0], numbers = text.match(/\d+/g)!.map(Number);
  const value = `${numbers[1]}-${two(monthNames.findIndex(item => item.startsWith(name.slice(0, 3))) + 1)}-${two(numbers[0]!)}`;
  return validDate(value) ? value : undefined;
}
const span = (from: string, to: string) => { const dates: string[] = []; for (let date = from; date <= to && dates.length < 32; date = addDays(date, 1)) dates.push(date); return dates; };
const dayNumber = (name: string) => dayNames.findIndex(item => item.startsWith(name.slice(0, 3))) + 1;

function read(text: string): Statement {
  const dates: string[] = []; let loose = false, rest = text;
  const add = (from: string | undefined, to: string | undefined, name?: string) => {
    if (!from || !to || from > to || (name && dayNumber(name) !== weekday(from)) || span(from, to).length > 31) loose = true; else dates.push(...span(from, to));
    return ' # ';
  };
  // Full dates only. A date without a year is never completed by assumption.
  rest = rest.replace(new RegExp(`(?:\\b(${day}),? )?(${calendar})${until}(?:${day},? )?(${calendar})`, 'g'), (_, name, from, to) => add(dateOf(from), dateOf(to), name));
  rest = rest.replace(new RegExp(`\\b(${month}) (\\d{1,2})\\s*-\\s*(\\d{1,2}),? (\\d{4})\\b`, 'g'), (_, name, from, to, year) => add(dateOf(`${name} ${from} ${year}`), dateOf(`${name} ${to} ${year}`)));
  rest = rest.replace(new RegExp(`(?:\\b(${day}),? )?(${calendar})`, 'g'), (_, name, date) => add(dateOf(date), dateOf(date), name));
  if (new RegExp(`\\b${month} \\d{1,2}\\b|\\b\\d{1,2}(?:st|nd|rd|th)? ${month}\\b|\\b\\d{1,2}/\\d{1,2}\\b`).test(rest)) loose = true;

  const intervals: Interval[] = [], days: Statement['days'] = [];
  const token = new RegExp(`(?<![\\d:$#])${clock}${until}${clock}(?![\\d:])|\\b(?:(weekdays)|(weekends)|(daily|every day|seven days a week|7 days a week)|(${day})(?:${until}(${day}))?)\\b`, 'g');
  let timed = true, stray = false;
  rest = rest.replace(token, (...match) => {
    const [, , , , , , , weekdays, weekends, daily, first, last] = match as string[];
    if (!weekdays && !weekends && !daily && !first) {
      const value = interval(match as unknown as RegExpMatchArray);
      if (!value) stray = true; else { intervals.push(value); if (days.length) days.at(-1)!.intervals.push(value); }
      timed = true; return ' ';
    }
    const from = first ? dayNumber(first) : 0, to = last ? dayNumber(last) : from;
    const named = weekdays ? [1, 2, 3, 4, 5] : weekends ? [6, 7] : daily ? [1, 2, 3, 4, 5, 6, 7] : from <= to ? Array.from({ length: to - from + 1 }, (_, index) => from + index) : [...Array.from({ length: 8 - from }, (_, index) => from + index), ...Array.from({ length: to }, (_, index) => index + 1)];
    if (timed) days.push({ days: [], intervals: [] });
    days.at(-1)!.days.push(...named); timed = false; return ' ';
  });
  // "10-1 pm Tuesdays": times first is clear only when there is a single group of days.
  if (intervals.length && days.length === 1 && !days[0]!.intervals.length) days[0]!.intervals.push(...intervals);
  if (/\d\s*(?:am|pm)\b|\d:\d{2}|\bmidnight\b/.test(rest) || days.reduce((sum, item) => sum + item.intervals.length, 0) < (days.length ? intervals.length : 0)) stray = true;
  return { text, dates, loose, days, intervals, closed: /\b(?:closed|no service|cancell?ed)\b/.test(text), stray };
}
const statements = (text: string) => split(normalize(text)).map(read);
const same = (left: Interval[], right: Interval[]) => { const key = (items: Interval[]) => items.map(item => `${item.opens}-${item.closes}`).sort().join(); return key(left) === key(right); };
const judge = (found: Verdict[]): Verdict => !found.length ? 'absent' : found.includes('contradicts') ? 'contradicts' : found.includes('unclear') ? 'unclear' : 'supports';

/** Does every statement about this date give exactly these hours? No intervals means closed. */
export function aboutDate(text: string, date: string, intervals: Interval[]): Verdict {
  // The same day and month without a year could be about this date, so it is never ignored.
  const name = monthNames[Number(date.slice(5, 7)) - 1]!.slice(0, 3), number = Number(date.slice(8));
  const undated = new RegExp(`\\b${name}[a-z]* ${number}(?:st|nd|rd|th)?\\b|\\b${number}(?:st|nd|rd|th)? ${name}`);
  return judge(statements(text).filter(item => (item.dates.includes(date) || (item.loose && undated.test(item.text))) && (item.closed || item.stray || item.intervals.length || /\b(?:open|hours)\b/.test(item.text))).map(item =>
    item.loose || item.stray || datedQualified.test(item.text) || elsewhere.test(item.text) || item.closed === item.intervals.length > 0 ? 'unclear' : same(item.intervals, intervals) ? 'supports' : 'contradicts'));
}
/** Does every regular statement about this weekday give exactly these hours? */
export function aboutDay(text: string, number: number, intervals: Interval[]): Verdict {
  const all = statements(text);
  return judge(all.flatMap((item, index) => {
    const groups = item.days.filter(group => group.days.includes(number));
    if (!groups.length || (!item.closed && !item.stray && !item.intervals.length)) return [];
    const nearby = all.slice(Math.max(0, index - 3), index + 1).map(entry => entry.text).join('\n');
    if (item.loose || item.stray || item.dates.length || groups.length > 1 || qualified.test(item.text) || elsewhere.test(nearby)) return ['unclear' as const];
    if (item.closed) return [item.intervals.length ? 'unclear' as const : intervals.length ? 'contradicts' as const : 'supports' as const];
    return [groups[0]!.intervals.length && same(groups[0]!.intervals, intervals) ? 'supports' as const : 'contradicts' as const];
  }));
}
/** Does the text say outright that the season starts or ends on this date? */
export function aboutSeason(text: string, edge: 'valid_from' | 'valid_to', date: string): Verdict {
  const word = edge === 'valid_to' ? '(?:until|through|to|ends?(?: on)?|ending|last (?:day|date)(?: is)?)' : '(?:from|starts?(?: on)?|starting|begins?(?: on)?|beginning)';
  const found = [...normalize(text).matchAll(new RegExp(`\\b${word}:? (?:${day},? )?(${calendar})`, 'g'))].map(match => dateOf(match[1]!));
  if (!found.length) return 'absent';
  const lines = split(normalize(text)).filter(line => new RegExp(calendar).test(line));
  if (lines.some(line => datedQualified.test(line) || elsewhere.test(line))) return 'unclear';
  return found.every(item => item === date) ? 'supports' : 'contradicts';
}
/** The excerpt must be on the page and must start and stop where the page's own sentence or line does. */
export function quotedWhole(page: string, excerpt: string): boolean {
  const text = normalize(page), quote = normalize(excerpt).replace(/[.;!?]+$/, '');
  for (let at = text.indexOf(quote); quote && at >= 0; at = text.indexOf(quote, at + 1)) {
    const before = text.slice(0, at).trimEnd(), gap = text.slice(before.length, at), after = text.slice(at + quote.length);
    if ((!before || gap.includes('\n') || /[.;!?•|]$/.test(before)) && (/^\s*(?:$|[;!?•|]|\.(?!\d))/.test(after) || /^ *\n/.test(after))) return true;
  }
  return false;
}
/** Visible text of a page, one line per block and one per table row. */
export function pageText(html: string): string {
  type Node = DefaultTreeAdapterMap['node'];
  const out: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeName === '#text') { out.push((node as DefaultTreeAdapterMap['textNode']).value.replace(/\s+/g, ' ')); return; }
    if (/^(?:script|style|noscript|template|head|svg|#comment|del|s|strike)$/.test(node.nodeName)) return;
    if ('attrs' in node && node.attrs.some(item => item.name === 'hidden' || (item.name === 'aria-hidden' && item.value === 'true') || (item.name === 'style' && /display\s*:\s*none|visibility\s*:\s*hidden/i.test(item.value)))) return;
    const block = /^(?:address|article|aside|blockquote|br|dd|div|dl|dt|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tr|ul)$/.test(node.nodeName);
    if (block) out.push('\n');
    if ('childNodes' in node) node.childNodes.forEach(walk);
    out.push(block ? '\n' : /^t[dh]$/.test(node.nodeName) ? ' ' : '');
  };
  walk(parse(html));
  return out.join('').replace(/[^\S\n]+/g, ' ').replace(/ ?\n[\n ]*/g, '\n').trim();
}
