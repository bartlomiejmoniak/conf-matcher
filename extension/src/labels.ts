/**
 * What deadline a piece of text names. Only plain wording counts as a main-track paper deadline:
 * "Short paper submission" or "Artifact submission" keeps the page's own words instead.
 */

/** First match wins, so the order settles "abstract submission" and "paper notification". */
const KINDS: [RegExp, string][] = [
  [/\bopens?\b|opening/i, 'opens'],
  [/rebuttal|author response/i, 'Rebuttal closes'],
  [/\breviews?\s+(?:are\s+)?(?:released|available|sent|out\b|to authors)/i, 'Reviews released'],
  [/camera.?ready|\bfinal\s+(?:versions?|papers?|manuscripts?|submissions?)/i, 'Camera-ready'],
  [/notif|\bdecisions?\b|\bacceptance\b|announcement of accepted|accepted papers? (?:list|announced)/i, 'Notification'],
  [/proposals?\b/i, 'Proposals'],
  [/nominations?\b/i, 'Nominations'],
  [/intent to submit/i, 'Intent to submit'],
  [/supplement|appendi/i, 'Supplementary'],
  [/\babstracts?\b/i, 'Abstract'],
  [/early.?bird|early registration/i, 'Early registration'],
  [/author registration/i, 'Author registration'],
  [/(?:paper|submission|manuscript) registration/i, 'Paper registration'],
  [/registration|\bregister\b/i, 'Registration'],
  [/\bpapers?\b|\bsubmissions?\b|\bsubmit\b|manuscript (?:submission|deadline|due)/i, 'Paper'],
  [/\bdeadline\b|\bdue\b|closing date/i, 'Deadline'],
];

/** Who it is for, when that is not everyone who submits a main-track paper. */
const TRACKS: [RegExp, string][] = [
  [/workshops?/i, 'Workshop'],
  [/tutorials?/i, 'Tutorial'],
  [/\bdemos?\b|demonstrations?/i, 'Demo'],
  [/doctoral(?: consortium| symposium)?|consortium/i, 'Doctoral consortium'],
  [/\bstudents?\b/i, 'Student'],
  [/\bposters?\b/i, 'Poster'],
  [/special sessions?/i, 'Special session'],
  [/challenges?|competitions?/i, 'Competition'],
  [/late.?breaking/i, 'Late-breaking'],
  [/industr(?:y|ial)(?: track)?/i, 'Industry track'],
  [/\bawards?\b/i, 'Award'],
  [/travel(?: grants?)?|scholarships?/i, 'Travel grant'],
  [/\bvisa\b/i, 'Visa letter'],
  [/hotels?|accommodation/i, 'Hotel booking'],
  [/sponsor(?:ship)?s?/i, 'Sponsorship'],
  [/volunteers?/i, 'Volunteer'],
  [/(?:early|desk).?reject/i, 'Early-reject'],
];

const ROUND =
  /\b(cycle|round|phase|wave|batch)\s*#?(\d{1,2}|[ivx]{1,4})\b|\b(first|second|third|spring|summer|fall|autumn|winter)\s+(cycle|round|phase|submission|deadline|paper)\b/i;
export const roundOf = (text: string): string | null => {
  const m = ROUND.exec(text);
  if (!m) return null;
  return (m[1] ? `${m[1]} ${m[2]}` : `${m[3]} ${/cycle|round|phase/i.test(m[4]!) ? m[4] : 'round'}`).toLowerCase();
};
/** Any stage name that belongs to one of several rounds. */
export const namesRound = (stage: string): boolean => /\b(?:cycle|round|phase|wave|batch)\b/i.test(stage);

/** Everything a plain "paper submission deadline" may be made of, apart from names in capitals and numbers. */
const PLAIN = new Set(
  ('full regular long main research conference technical track paper papers manuscript manuscripts article articles contribution contributions ' +
    'submission submissions submit submitting deadline deadlines due date dates closes close closing end ends by of for the a an on at is are will be must to ' +
    'your all original new now extended extension extend postponed has been have was last latest day hard firm strict important authors online electronic ' +
    'via in until till no later than before and from moved monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun am pm ' +
    'anywhere earth time further again').split(' '),
);
const NOT_DUE = /\b(?:starts?|begins?|published|posted|available|presented|assigned|bidding|instructions|eligible|guidelines)\b/i;

/** A deadline the page names only as "deadline". The reader says which it is. */
export const UNNAMED = 'Deadline';
export const AUTHOR_STAGES = ['Abstract', 'Paper', 'Supplementary', 'Reviews released', 'Rebuttal closes', 'Notification', 'Camera-ready', 'Paper registration', 'Author registration'];
/** The rest are real deadlines too, but not ones that decide when to submit a paper. */
export const isForAuthors = (stage: string): boolean => [...AUTHOR_STAGES, 'Intent to submit'].includes(stage.replace(/ \([^)]*\)$/, ''));

export interface Named {
  kind: string;
  track: string | null;
  round: string | null;
  /** The page's words, for a deadline that has no name of ours. */
  own: string | null;
  /** A second deadline named with it: "paper and supplementary material". */
  also: string | null;
  /** Why this cannot be a deadline, although it names something. */
  problem: string | null;
  at: number;
  end: number;
}

export function labelOf(n: Pick<Named, 'kind' | 'track' | 'round' | 'own'>): string {
  const due = n.kind === 'Paper' ? 'submission' : n.kind.toLowerCase();
  const name = n.own ?? (n.track ? `${n.track} ${due}` : n.kind);
  return n.round && !n.own ? `${name} (${n.round})` : name;
}

const blank = (text: string, re: RegExp): string => text.replace(re, (m) => ' '.repeat(m.length));
const first = (list: [RegExp, string][], text: string) => {
  for (const [re, name] of list) {
    const m = re.exec(text);
    if (m) return { name, at: m.index, end: m.index + m[0].length };
  }
  return null;
};

function nameIn(text: string, whole: string): Named | null {
  const kind = first(KINDS, text);
  const track = first(TRACKS, text);
  if (!kind && !track) return null;
  const named: Named = {
    kind: kind?.name ?? '',
    track: track?.name ?? null,
    round: roundOf(whole),
    own: null,
    also: null,
    problem: null,
    at: Math.min(kind?.at ?? Infinity, track?.at ?? Infinity),
    end: Math.max(kind?.end ?? 0, track?.end ?? 0),
  };
  if (kind?.name === 'opens') return { ...named, problem: 'Marks an opening, not a deadline' };
  if (!kind) return { ...named, problem: 'Does not say what is due' };
  if (kind.name !== 'Paper' && kind.name !== UNNAMED) {
    const both = /Supplementary|Abstract/.test(kind.name) && /\band\b|[&/+]/.test(text) && /\bpapers?\b|manuscripts?\b/i.test(text) && !/\btitles?\b/i.test(text);
    return both ? { ...named, kind: 'Paper', also: kind.name } : named;
  }
  if (NOT_DUE.test(text)) return { ...named, problem: 'Does not read as a deadline' };
  if (track || kind.name === UNNAMED) return named;

  const words = blank(text, new RegExp(ROUND, 'gi')).match(/[A-Za-z][\w'’-]*/g) ?? [];
  const shouting = !/[a-z]{2}/.test(text);
  const foreign = words.filter((w) => !PLAIN.has(w.toLowerCase()) && (shouting || !/[A-Z].*[A-Z]|\d/.test(w)));
  if (!foreign.length) return named;
  if (words.length <= 10 && /deadline|\bdue\b|submission|\bsubmit\b/i.test(text)) {
    const own = text.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9)]+$/g, '').replace(/\s+/g, ' ').slice(0, 60);
    return { ...named, own: own[0]!.toUpperCase() + own.slice(1) };
  }
  return { ...named, problem: 'Does not read as a deadline' };
}

/**
 * The deadline that `text` names. `side` is where the date stands, so the sentence next to it is read first.
 * "Call for papers" names a page, and words after "including" name what a deadline covers.
 */
export function classify(text: string, side: 'before' | 'after' = 'before'): Named | null {
  const masked = blank(text, /call for (?:papers|submissions|abstracts|proposals)/gi);
  const core = blank(blank(masked, /\([^)]*(?:\)|$)/g), /\b(?:including|incl\.?|with|plus)\b.*$/i);
  const read = (t: string): Named | null => {
    const sentences: { from: number; text: string }[] = [];
    let from = 0;
    for (const part of t.split(/(?<=[.;!?]\s)/)) {
      sentences.push({ from, text: part });
      from += part.length;
    }
    if (side === 'before') sentences.reverse();
    for (const s of sentences) {
      const found = nameIn(s.text, masked.slice(s.from, s.from + s.text.length));
      if (found) return { ...found, at: found.at + s.from, end: found.end + s.from };
    }
    return null;
  };
  return read(core) ?? (core === masked ? null : read(masked));
}

/** What a recorded stage is, ignoring which round it belongs to. */
export const recordedKind = (stage: string): string | null => {
  const n = classify(stage.replace(/\([^)]*\)/g, ''));
  if (!n || n.problem) return null;
  const label = labelOf({ ...n, round: null });
  return label === 'Registration' ? 'Paper registration' : label;
};

const ownWorkshop = /\bworkshop\s+(?:on|for|in)\b|\b(?:international|annual|\d+(?:st|nd|rd|th)|ieee|acm)\b.*\bworkshop\b(?!s)/i;

/** What a heading says about everything under it. */
export function subjectOf(heading: string): { track: string | null; round: string | null; main: boolean } {
  return {
    // A conference can itself be called a workshop.
    track: ownWorkshop.test(heading) ? null : (first(TRACKS, heading)?.name ?? null),
    round: roundOf(heading),
    main: /main (?:conference|track)|research track|full papers|technical track/i.test(heading),
  };
}
