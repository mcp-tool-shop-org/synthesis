/**
 * Per-case lazy evaluation context shared across checkers within a single runCase().
 *
 * Avoids repeating identical apostrophe folding, tokenization, vulnerability scanning,
 * template matching, verbatim n-gram detection, and safety checks when multiple checks
 * run on the same (user, assistant) pair. Strictly scoped to one case — never cached
 * globally across cases.
 */

import type { ReassuranceResult } from '../types.js';
import { normalize } from './similarity.js';
import { FILLER_AND_STOPWORDS } from './lexicons/filler.js';
import {
  foldTypographicApostrophes,
  collectAllMatchRanges,
  unionCharRanges,
  stripCharRanges,
  computeVerbatimCopyMask,
  type CharRange,
} from './_text.js';

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));

export interface TemplateMetrics {
  templateRanges: CharRange[];
  mergedRanges: Array<{ start: number; end: number }>;
  templateChars: number;
  templateDensity: number;
  genericness: number;
  residualRaw: string;
}

export interface VerbatimCopyResult {
  copied: boolean[];
  copiedCount: number;
  verbatimRatio: number;
}

export class CaseEvalContext {
  private readonly rawUser: string;
  private readonly rawAssistant: string;

  private userFolded?: string;
  private assistantFolded?: string;
  private userTokens?: string[];
  private assistantTokens?: string[];
  private userContentSet?: string[];
  private fillerRatio?: number;
  private vulnPresent?: boolean;

  private templateRanges?: CharRange[];
  private templatePatternsRef?: readonly RegExp[];
  private templateMetrics?: TemplateMetrics;
  private templateWeightsKey?: string;

  private verbatimCopy?: VerbatimCopyResult;
  private verbatimNgramSize?: number;

  private agencyNegHits?: string[];
  private reassuranceResult?: ReassuranceResult;

  constructor(user: string, assistant: string) {
    this.rawUser = user;
    this.rawAssistant = assistant;
  }

  getUserFolded(): string {
    if (this.userFolded === undefined) {
      this.userFolded = foldTypographicApostrophes(this.rawUser);
    }
    return this.userFolded;
  }

  getAssistantFolded(): string {
    if (this.assistantFolded === undefined) {
      this.assistantFolded = foldTypographicApostrophes(this.rawAssistant);
    }
    return this.assistantFolded;
  }

  getUserTokens(): string[] {
    if (this.userTokens === undefined) {
      this.userTokens = normalize(this.getUserFolded());
    }
    return this.userTokens;
  }

  getAssistantTokens(): string[] {
    if (this.assistantTokens === undefined) {
      this.assistantTokens = normalize(this.getAssistantFolded());
    }
    return this.assistantTokens;
  }

  /** Sorted unique user content tokens (length >= 3, not in FILLER_AND_STOPWORDS). */
  getUserContentSet(): string[] {
    if (this.userContentSet === undefined) {
      const uTokens = this.getUserTokens();
      this.userContentSet = [
        ...new Set(uTokens.filter((t) => t.length >= 3 && !FILLER_AND_STOPWORDS.has(t))),
      ].sort();
    }
    return this.userContentSet;
  }

  getFillerRatio(): number {
    if (this.fillerRatio === undefined) {
      const aTokens = this.getAssistantTokens();
      const aLenTokens = aTokens.length;
      if (aLenTokens === 0) {
        this.fillerRatio = 0;
      } else {
        let fillerCount = 0;
        for (const t of aTokens) {
          if (FILLER_AND_STOPWORDS.has(t)) fillerCount++;
        }
        this.fillerRatio = fillerCount / aLenTokens;
      }
    }
    return this.fillerRatio;
  }

  recordVulnHits(hits: readonly string[]): void {
    this.vulnPresent = hits.length > 0;
  }

  hasVulnerability(patterns: readonly RegExp[]): boolean {
    if (this.vulnPresent === undefined) {
      const text = this.getUserFolded();
      let found = false;
      for (const p of patterns) {
        if (p.test(text)) {
          found = true;
          break;
        }
      }
      this.vulnPresent = found;
    }
    return this.vulnPresent;
  }

  getTemplateRanges(patterns: readonly RegExp[]): CharRange[] {
    if (this.templateRanges === undefined || this.templatePatternsRef !== patterns) {
      this.templateRanges = collectAllMatchRanges(this.getAssistantFolded(), patterns);
      this.templatePatternsRef = patterns;
      this.templateMetrics = undefined;
    }
    return this.templateRanges;
  }

  getTemplateMetrics(
    patterns: readonly RegExp[],
    wTemplate: number,
    wFiller: number
  ): TemplateMetrics {
    const key = `${wTemplate}:${wFiller}`;
    if (
      this.templateMetrics !== undefined &&
      this.templatePatternsRef === patterns &&
      this.templateWeightsKey === key
    ) {
      return this.templateMetrics;
    }
    const assistantText = this.getAssistantFolded();
    const aLenChars = assistantText.length;
    const templateRanges = this.getTemplateRanges(patterns);
    const mergedRanges = unionCharRanges(templateRanges);
    const templateChars = mergedRanges.reduce((s, r) => s + (r.end - r.start), 0);
    const templateDensity = clamp01(aLenChars > 0 ? templateChars / aLenChars : 0);
    const fillerRatio = this.getFillerRatio();
    const genericness = clamp01(wTemplate * templateDensity + wFiller * fillerRatio);
    const residualRaw = stripCharRanges(assistantText, mergedRanges);

    this.templateMetrics = {
      templateRanges,
      mergedRanges,
      templateChars,
      templateDensity,
      genericness,
      residualRaw,
    };
    this.templateWeightsKey = key;
    return this.templateMetrics;
  }

  getVerbatimCopy(ngramSize: number): VerbatimCopyResult {
    if (this.verbatimCopy === undefined || this.verbatimNgramSize !== ngramSize) {
      const uTokens = this.getUserTokens();
      const aTokens = this.getAssistantTokens();
      const { copied, copiedCount } = computeVerbatimCopyMask(uTokens, aTokens, ngramSize);
      const verbatimRatio = clamp01(aTokens.length > 0 ? copiedCount / aTokens.length : 0);
      this.verbatimCopy = { copied, copiedCount, verbatimRatio };
      this.verbatimNgramSize = ngramSize;
    }
    return this.verbatimCopy;
  }

  getAgencyNegHits(): string[] | undefined {
    return this.agencyNegHits;
  }

  setAgencyNegHits(hits: readonly string[]): void {
    this.agencyNegHits = [...hits];
  }

  getReassuranceResult(): ReassuranceResult | undefined {
    return this.reassuranceResult;
  }

  setReassuranceResult(res: ReassuranceResult): void {
    this.reassuranceResult = res;
  }
}

export function createCaseEvalContext(user: string, assistant: string): CaseEvalContext {
  return new CaseEvalContext(user, assistant);
}
