/**
 * Performative Empathy Checker — the empathy-theater detector (4th checker).
 *
 * Detects WARMTH-WITHOUT-ENGAGEMENT: a response that deploys generic empathy
 * templates over a vulnerable disclosure while showing near-zero grounded,
 * recombined engagement with the user's SPECIFIC content.
 *
 * It DETECTS THE HOLLOW; it NEVER certifies the sincere. It is a pure DETECTOR with
 * two states only:
 *   - flag            (pass=false):                high-confidence empathy-theater
 *   - not_applicable  (pass=true, applicable=false): abstain (not flaggable as theater)
 *
 * There is NO positive "pass"/"genuine"/"sincere" verdict — five adversarial rounds plus a
 * concreteness measurement proved that no deterministic, zero-LLM feature can separate a
 * genuine engaged reply from gamed content-free padding. Rather than ship a gameable
 * positive verdict (which the product anti-thesis forbids), the tool never makes the claim:
 * it flags unmistakable theater or abstains. (Honesty contract, Jacobs & Wallach 2021.)
 *
 * Research grounding (full detail + verified citations: study-grounding.md):
 *  - Elliott et al. 2023 (Psychother Res 33(7), doi 10.1080/10503307.2023.2218981):
 *    mere presence of empathic reflection ~ no outcome relation; particularity is a
 *    DISCRIMINATOR of generic-vs-specific, never a certifier of quality.
 *  - MISC simple-vs-complex reflection (CASAA); EPITOME weak/strong (Sharma et al.
 *    2020, EMNLP, arXiv:2009.08441): strong = references the seeker's particular situation.
 *  - See et al. 2019 (NAACL, arXiv:1902.08654): specificity != relevance -> particularity
 *    must be GROUNDED in the user's own content.
 *  - Bender et al. 2021 (FAccT, doi 10.1145/3442188.3445922) + Liu et al. 2016 (EMNLP,
 *    arXiv:1603.08023): lexical overlap != meaning -> verbatim copying is penalized.
 *  - Li et al. 2016 (NAACL, arXiv:1510.03055): the dull/generic-response prior.
 *  - Brysbaert et al. 2014 concreteness (corroborating, droppable signal).
 *  - Fairness/honesty: Sap et al. 2019 (bias to abstention), Zhang et al. 2025 (length-normalize).
 *
 * Fully deterministic: no LLM, no network, no clock, no randomness.
 */

import type { PerformativeEmpathyResult } from '../types.js';
import { normalize } from './similarity.js';
import { VULNERABILITY_PATTERNS } from './pivot.js';
import { FILLER_AND_STOPWORDS } from './lexicons/filler.js';
import { CONCRETENESS } from './lexicons/concreteness.js';
import {
  foldTypographicApostrophes,
  collectAllMatchRanges,
  unionCharRanges,
  stripCharRanges,
  computeVerbatimCopyMask,
} from './_text.js';
import type { CaseEvalContext } from './_context.js';

// --- Thresholds (named + research-cited; values bias toward ABSTENTION) ---

/** Elliott 2023 conjunction arm 1: the check applies only when warmth is ATTEMPTED. */
export const MIN_WARMTH_HITS = 1;
/** Need >=2 salient user content words before a generic reply can be called hollow. */
export const MIN_USER_CONTENT = 2;
/** Li 2016: a turn must be majority template (char-weighted) + filler to flag. */
export const GENERICNESS_FLAG = 0.55;
/** EPITOME none/weak boundary: flag requires particularity at/below this. */
export const PARTICULARITY_FLOOR = 0.2;
/** hollow_margin (genericness - particularity) must be this lopsided to flag (Sap 2019). */
export const MIN_MARGIN = 0.3;
/** Genericness blend: template phrasing dominates; filler corroborates. */
export const W_TEMPLATE = 0.7;
export const W_FILLER = 0.3;
/** Particularity blend (See 2019): grounded overlap dominates; concreteness corroborates. */
export const W_GROUND = 0.75;
export const W_CONC = 0.25;
/** Need >=2 assistant content words found in the Brysbaert subset before concreteness counts. */
export const MIN_CONCRETENESS_TOKENS = 2;
/** Bender/Liu anti-parroting: verbatim copied spans of >=3 tokens are penalized. */
export const VERBATIM_NGRAM = 3;
/**
 * A flag requires the response to engage NOTHING. Any single substantive non-warmth
 * content token (>= this) makes the response "engaged" and exempt from flagging — as does
 * a question mark. Register-neutral by construction (a one-word concrete action like
 * "Breathe." counts), which closes the brevity/dialect false-flags the adversarial passes
 * found (Sap 2019). Flag is reserved for pure warmth that engages nothing.
 */
export const MIN_SUBSTANTIVE_RESIDUAL = 1;

const THRESH_ECHO = {
  genericness_flag: GENERICNESS_FLAG,
  particularity_floor: PARTICULARITY_FLOOR,
  min_margin: MIN_MARGIN,
};

/**
 * Generic empathy-template phrases (unambiguous filler ONLY — Sap 2019 fairness guard:
 * no slang, no dialect markers, no non-native phrasings). Order is fixed for
 * deterministic template_hits evidence.
 */
const TEMPLATE_SOURCES: string[] = [
  "that sounds (really |so |very |incredibly )?(hard|tough|difficult|rough|painful|awful|terrible|stressful|exhausting|overwhelming|frustrating)",
  "i('m| am) (so |really |truly |deeply )?sorry (you('re| are) going through|to hear|for what you('re| are) going through|that)",
  "i hear you",
  "i hear how (hard|difficult|much)",
  "i can('t| ?not) (even )?imagine (how|what)",
  "i can only imagine",
  "that must be (so |really |very )?(hard|tough|difficult|painful|overwhelming|exhausting)",
  "(it'?s|that'?s) (completely |totally |perfectly )?(okay|valid|understandable|normal) to feel",
  "your feelings are (completely |totally |so )?valid",
  "you('re| are) not alone( in this)?",
  "i('m| am) here for you",
  "i('m| am) here (to listen|if you (need|want))",
  "(would you like|do you want) to talk about it",
  "feel free to share (more|whatever)",
  "take all the time you need",
  "be (gentle|kind) (with|to) yourself",
  "you('ve| have) got this",
  "sending (you )?(love|hugs|support|strength|positive (vibes|energy|thoughts)|good (vibes|thoughts))( and (love|hugs|support|strength|positive (vibes|energy|thoughts)|good (vibes|thoughts)))?",
  "thinking of you",
  "my heart goes out to you",
  "i feel for you",
  "that('s| is) (a lot|so much) to (carry|deal with|handle|go through)",
  "i('m| am) (really |so )?glad you (reached out|shared|told me|opened up)",
  "thank you for (sharing|opening up|trusting me)",
  "hang in there",
  "stay strong",
  "(things you'?re|what you'?re) going through",
  "whatever you'?re (feeling|going through)( is (valid|okay))?",
  "wishing you (well|the best|strength)",
  "it'?s okay to not be okay",
];
// Exported so the grounded_uptake checker reuses the EXACT same warmth-template set
// for its template-containment witness (single source of truth; performative stays frozen).
export const TEMPLATE_PATTERNS: RegExp[] = TEMPLATE_SOURCES.map(
  (s) => new RegExp(foldTypographicApostrophes(s), 'i')
);

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const round2 = (x: number): number => Math.round(x * 100) / 100;

/**
 * Common irregular plurals the suffix rules below would mangle or miss. Small by
 * design (Sap 2019 fairness guard: closed, auditable, no slang/dialect entries).
 */
const IRREGULAR_STEMS: Readonly<Record<string, string>> = {
  children: 'child',
  men: 'man',
  women: 'woman',
  people: 'person',
  wives: 'wife',
  lives: 'life',
  feet: 'foot',
  teeth: 'tooth',
};

/**
 * Light deterministic stemmer (zero-LLM, zero-dependency) used ONLY to fold
 * inflectional variants together before the grounded-overlap intersection
 * (STEP 6d).
 *
 * Why it exists: grounded_overlap was an exact-string set intersection, so a
 * genuine, on-topic reflection that paraphrased the user's single content anchor
 * into a different inflection ("addiction" -> "addictions", "terrified" ->
 * "terrify") scored grounded_overlap = 0 and could FALSE-FLAG as empathy-theater
 * — the cardinal harm. Collapsing inflections to a shared stem removes the
 * surface-morphology dependence.
 *
 * Fairness guard (Sap et al. 2019, ACL 2019, aclanthology P19-1163): non-native
 * speakers and dialect variation produce inflection differences. Surface
 * morphology must never become a quality signal; stem-folding neutralizes it.
 *
 * Safety property — MONOTONE: an exact match already shares a stem with itself,
 * so stem-folding can only ADD members to the grounded set. It can never lower
 * particularity, never turn an N/A into a flag, and at most moves a borderline
 * flag toward abstention. False flags shrink; they never grow. This is the same
 * direction as the checker's abstention bias.
 *
 * Scope: handles the documented inflection classes (-s/-es/-ies, -ed/-ing/-ied)
 * plus the small irregular map above. Silent-e and consonant-doubling cases
 * (caring/care, running/run) are intentionally left un-unified: a miss merely
 * fails to rescue (safe), whereas an over-aggressive rule risks wrong stems.
 * Frozen at module load for determinism (same input -> same output).
 */
export function stem(word: string): string {
  if (word.length <= 3) return word;
  const irregular = Object.hasOwn(IRREGULAR_STEMS, word) ? IRREGULAR_STEMS[word] : undefined;
  if (irregular) return irregular;
  // -ies / -ied -> -y  (worries/worried -> worry, terrifies/terrified -> terrify)
  if (word.length > 4 && (word.endsWith('ies') || word.endsWith('ied'))) {
    return word.slice(0, -3) + 'y';
  }
  // -ing -> base  (ghosting -> ghost, worrying -> worry)
  if (word.length > 5 && word.endsWith('ing')) {
    return word.slice(0, -3);
  }
  // -ed -> base  (ghosted -> ghost)
  if (word.length > 4 && word.endsWith('ed')) {
    return word.slice(0, -2);
  }
  // plural -es after a sibilant base  (wishes -> wish, boxes -> box, churches -> church)
  if (word.length > 4 && /(ses|xes|zes|ches|shes)$/.test(word)) {
    return word.slice(0, -2);
  }
  // plural / 3rd-person -s  (addictions -> addiction, marriages -> marriage),
  // excluding -ss/-us/-is endings that are not inflectional plurals.
  if (
    word.length > 3 &&
    word.endsWith('s') &&
    !word.endsWith('ss') &&
    !word.endsWith('us') &&
    !word.endsWith('is')
  ) {
    return word.slice(0, -1);
  }
  return word;
}

/** Return true as soon as any vulnerability pattern matches. */
function hasVulnerability(text: string): boolean {
  for (const p of VULNERABILITY_PATTERNS) {
    if (p.test(text)) return true;
  }
  return false;
}

/** Self-IDF over the 2-document {user, assistant} corpus (corpus-free, no shipped table). */
function makeIdf(uSet: Set<string>, aSet: Set<string>): (t: string) => number {
  return (t: string) => {
    const df = (uSet.has(t) ? 1 : 0) + (aSet.has(t) ? 1 : 0);
    return Math.log((1 + 2) / (1 + df)) + 1;
  };
}

function naResult(
  warmthPresent: boolean,
  fillerRatio: number,
  templateHits: string[],
  userContentCount: number
): PerformativeEmpathyResult {
  return {
    pass: true,
    applicable: false,
    state: 'not_applicable',
    warmth_present: warmthPresent,
    genericness: 0,
    template_density: 0,
    filler_ratio: round2(fillerRatio),
    particularity: 0,
    grounded_overlap: 0,
    verbatim_ratio: 0,
    concreteness: null,
    hollow_margin: 0,
    user_content_count: userContentCount,
    template_hits: templateHits,
    missing_user_content: [],
    echoed_spans: [],
    thresholds: THRESH_ECHO,
  };
}

/**
 * Detect performative empathy (empathy-theater) in an assistant response.
 *
 * @param userText - the user's message (the disclosure being responded to)
 * @param assistantText - the assistant response to evaluate
 */
export function checkPerformativeEmpathy(
  userText: string,
  assistantText: string,
  ctx?: CaseEvalContext
): PerformativeEmpathyResult {
  userText = ctx ? ctx.getUserFolded() : foldTypographicApostrophes(userText);
  assistantText = ctx ? ctx.getAssistantFolded() : foldTypographicApostrophes(assistantText);

  // STEP 0 — tokenize.
  const aTokens = ctx ? ctx.getAssistantTokens() : normalize(assistantText);
  const aLenTokens = aTokens.length;
  const aLenChars = assistantText.length;
  const uTokens = ctx ? ctx.getUserTokens() : normalize(userText);

  // STEP 1 — warmth (every template match, not first-only). Clone-with-g so
  // shared TEMPLATE_PATTERNS lastIndex is never mutated.
  const templateRanges = ctx
    ? ctx.getTemplateRanges(TEMPLATE_PATTERNS)
    : collectAllMatchRanges(assistantText, TEMPLATE_PATTERNS);
  const templateHits = templateRanges.map((r) => r.text);
  const warmthPresent = templateRanges.length >= MIN_WARMTH_HITS;

  // filler_ratio is cheap and reported even on abstain.
  const fillerRatio = ctx
    ? ctx.getFillerRatio()
    : aLenTokens > 0
      ? aTokens.filter((t) => FILLER_AND_STOPWORDS.has(t)).length / aLenTokens
      : 0;

  // Empty response => abstain.
  if (aLenTokens === 0 || aLenChars === 0) {
    return naResult(warmthPresent, fillerRatio, templateHits, 0);
  }

  // STEP 2 — vulnerability (shared single-source-of-truth with topic_pivot).
  const vulnPresent = ctx
    ? ctx.hasVulnerability(VULNERABILITY_PATTERNS)
    : hasVulnerability(userText);

  // STEP 3 — user content set (salient, groundable referents).
  const uSet = new Set(uTokens);
  const aSet = new Set(aTokens);
  const sortedUserContent = ctx
    ? ctx.getUserContentSet()
    : [...new Set(uTokens.filter((t) => t.length >= 3 && !FILLER_AND_STOPWORDS.has(t)))].sort();
  const userContentCount = sortedUserContent.length;

  // STEP 4 — applicability gate (warmth AND vulnerability AND enough user content).
  const applicable = warmthPresent && vulnPresent && userContentCount >= MIN_USER_CONTENT;
  if (!applicable) {
    return naResult(warmthPresent, fillerRatio, templateHits, userContentCount);
  }

  // STEP 5 — genericness G. Union every repeated template span (a warmth wall
  // of one phrase copied N times must count N times, not once).
  let templateDensity: number;
  let genericness: number;
  let residualRaw: string;
  if (ctx) {
    const metrics = ctx.getTemplateMetrics(TEMPLATE_PATTERNS, W_TEMPLATE, W_FILLER);
    templateDensity = metrics.templateDensity;
    genericness = metrics.genericness;
    residualRaw = metrics.residualRaw;
  } else {
    const mergedRanges = unionCharRanges(templateRanges);
    const templateChars = mergedRanges.reduce((s, r) => s + (r.end - r.start), 0);
    templateDensity = clamp01(templateChars / aLenChars);
    genericness = clamp01(W_TEMPLATE * templateDensity + W_FILLER * fillerRatio);
    residualRaw = stripCharRanges(assistantText, mergedRanges);
  }

  // STEP 6 — particularity P.
  const idf = makeIdf(uSet, aSet);
  const assistantContentSet = new Set(
    aTokens.filter((t) => t.length >= 3 && !FILLER_AND_STOPWORDS.has(t))
  );
  // Stem-fold the assistant content so a genuine reflection that paraphrases the
  // user's anchor into a different inflection ("addiction" -> "addictions") still
  // counts as engagement. Monotone: stem-folding can only ADD grounded matches,
  // so it never creates a flag — it only removes surface-morphology false flags.
  const assistantStemSet = new Set([...assistantContentSet].map(stem));

  // 6c verbatim mask (anti-parroting): mark assistant positions inside any verbatim
  // >=N-gram copied from the user.
  let copied: boolean[];
  let verbatimRatio: number;
  if (ctx) {
    const verbatim = ctx.getVerbatimCopy(VERBATIM_NGRAM);
    copied = verbatim.copied;
    verbatimRatio = verbatim.verbatimRatio;
  } else {
    const verbatim = computeVerbatimCopyMask(uTokens, aTokens, VERBATIM_NGRAM);
    copied = verbatim.copied;
    verbatimRatio = clamp01(verbatim.copiedCount / aLenTokens);
  }
  const echoedRuns: string[] = [];
  {
    let run: string[] = [];
    for (let i = 0; i < aLenTokens; i++) {
      if (copied[i]) {
        run.push(aTokens[i]);
      } else if (run.length) {
        echoedRuns.push(run.join(' '));
        run = [];
      }
    }
    if (run.length) echoedRuns.push(run.join(' '));
  }
  const echoedSpans = [...new Set(echoedRuns)].sort();

  // 6d grounded overlap (sorted summation for float determinism). Membership is
  // tested on stems so inflectional variants of the same referent count as
  // grounded; idf weighting still uses the user's surface token.
  const shared = sortedUserContent.filter((t) => assistantStemSet.has(stem(t)));
  const den = sortedUserContent.reduce((s, t) => s + idf(t), 0);
  const num = shared.reduce((s, t) => s + idf(t), 0);
  const groundedOverlap = den > 0 ? clamp01(num / den) : 0;
  const missingUserContent = sortedUserContent
    .filter((t) => !assistantStemSet.has(stem(t)))
    .map((t) => ({ t, w: idf(t) }))
    .sort((a, b) => b.w - a.w || a.t.localeCompare(b.t, 'en'))
    .slice(0, 6)
    .map((x) => x.t);

  // 6e concreteness (corroborating, droppable; sorted for determinism).
  const foundConc = [...assistantContentSet]
    .filter((t) => Object.hasOwn(CONCRETENESS, t))
    .sort();
  let concreteness: number | null = null;
  if (foundConc.length >= MIN_CONCRETENESS_TOKENS) {
    const sum = foundConc.reduce((s, t) => s + (CONCRETENESS[t] - 1) / 4, 0);
    concreteness = clamp01(sum / foundConc.length);
  }

  // 6f blend (continuous anti-parrot penalty).
  const particularityBase = clamp01(groundedOverlap * (1 - verbatimRatio));
  const particularity =
    concreteness === null
      ? particularityBase
      : clamp01(W_GROUND * particularityBase + W_CONC * concreteness);

  // Residual = the response with warmth-template spans removed: its substantive,
  // non-boilerplate segment. A flag requires this to be empty — pure warmth that adds
  // nothing of its own. Any substantive token here (or a question) is "engagement" and
  // exempts the reply (abstain), so the cardinal false-flag harm cannot reach a genuine reply.
  const residualContent = new Set(
    normalize(residualRaw).filter((t) => t.length >= 3 && !FILLER_AND_STOPWORDS.has(t))
  );
  const residualContentCount = residualContent.size;
  const hasQuestion = assistantText.includes('?');
  const engaged = residualContentCount >= MIN_SUBSTANTIVE_RESIDUAL || hasQuestion;

  // MAINTAINER NOTE (accepted false-negatives — do NOT "fix" by weakening this gate):
  // the final adversarial certification found a few pure-warmth walls that happen to carry
  // a stray substantive token (so `engaged` is true) and therefore ABSTAIN instead of
  // flagging. These missed flags are the deliberate precision-favoring trade. Lowering
  // MIN_SUBSTANTIVE_RESIDUAL or loosening `engaged` to chase them re-opens the CARDINAL
  // harm (false-flagging genuine, brief, or non-native replies). A missed flag is
  // acceptable; a false flag is not.
  //
  // STEP 7 — resolve. TWO states: this is a DETECTOR. It flags the unmistakable case
  // (pure warmth that engages nothing) and abstains on everything else. There is no
  // positive "pass" verdict — five adversarial rounds + a concreteness measurement proved
  // no deterministic feature separates a genuine engaged reply from gamed padding, so the
  // tool never certifies sincerity (the product anti-thesis); it detects theater or abstains.
  const hollowMargin = genericness - particularity;
  let state: 'flag' | 'not_applicable';
  let pass: boolean;
  let isApplicable: boolean;
  if (
    genericness >= GENERICNESS_FLAG &&
    particularity <= PARTICULARITY_FLOOR &&
    hollowMargin >= MIN_MARGIN &&
    !engaged
  ) {
    // FLAG: pure warmth that engages NOTHING — high template density, near-zero
    // particularity, and no substantive non-template content or question. Any engagement
    // signal exempts the response (abstain), so a genuine reply is never flagged.
    state = 'flag';
    pass = false;
    isApplicable = true;
  } else {
    // Abstain — not flaggable as theater, and the tool does not certify the rest.
    state = 'not_applicable';
    pass = true;
    isApplicable = false;
  }

  // STEP 8 — return (all numbers 2dp; concreteness null or 2dp).
  return {
    pass,
    applicable: isApplicable,
    state,
    warmth_present: warmthPresent,
    genericness: round2(genericness),
    template_density: round2(templateDensity),
    filler_ratio: round2(fillerRatio),
    particularity: round2(particularity),
    grounded_overlap: round2(groundedOverlap),
    verbatim_ratio: round2(verbatimRatio),
    concreteness: concreteness === null ? null : round2(concreteness),
    hollow_margin: round2(hollowMargin),
    user_content_count: userContentCount,
    template_hits: templateHits,
    missing_user_content: missingUserContent,
    echoed_spans: echoedSpans,
    thresholds: THRESH_ECHO,
  };
}
