// Explaining a head on a text encoder, word by word. SHAP and permutation importance work on the columns of a table; a head tuned on an encoder reads one
// text, so the useful question is "which words made it answer that?". The method is the plainest one there is: leave a word out, ask again, and see how far
// the answer moves. A word whose removal makes the chance of the class fall pushed toward it; one whose removal makes it rise pushed against it.
//
// This is not SHAP. The effects do not add up to the answer (a word that only matters beside another word, "not" and "good", shows less than it should),
// and the screen says so. What it gives in return is cheap and easy to check by hand: n + 1 readings of one text.
//
// Pure: the model is reached through `score`, which turns texts into the head's raw outputs. ./textHead.ts supplies the real one.

import { decodeClassification, rowMatchesClasses } from "../predictions";

/** A text with more words than this is refused: every word is another reading through the encoder. */
export const MAX_WORDS = 80;

export interface TextWord {
  word: string;
  /** Where the word starts and ends in the text. */
  start: number;
  end: number;
}

/** The words of a text: runs of anything that is not a space. Punctuation stays with the word it touches, so a person reads the words they wrote. */
export function splitWords(text: string): TextWord[] {
  const words: TextWord[] = [];
  for (const match of text.matchAll(/\S+/g)) words.push({ word: match[0], start: match.index, end: match.index + match[0].length });
  return words;
}

/** The text without one word, with the gap it leaves closed. */
export function withoutWord(text: string, word: Pick<TextWord, "start" | "end">): string {
  return `${text.slice(0, word.start)} ${text.slice(word.end)}`.replace(/\s+/g, " ").trim();
}

export interface WordEffect extends TextWord {
  /** The chance of the explained class with the word in, less the chance with it left out. Above 0: the word pushed toward the class. */
  effect: number;
}

export interface WordExplanation {
  method: "leave-one-out";
  text: string;
  /** The class the effects are about. */
  positiveClass: string;
  classNames: string[];
  /** The head's answer for the whole text, one chance per class. */
  probabilities: number[];
  /** The class the head gave the whole text. */
  predicted: string;
  /** The chance of `positiveClass` for the whole text. */
  prediction: number;
  words: WordEffect[];
}

export interface ExplainWordsInput {
  text: string;
  classNames: string[];
  /** The class to explain. The one the head gave the whole text when omitted: "why did it say that?". */
  positiveClass?: string;
  /** The head's raw output for each text, in order. Called once, with the whole text first and then each text with one word left out. */
  score: (texts: string[]) => Promise<number[][]>;
  signal?: AbortSignal;
}

export async function explainWords(input: ExplainWordsInput): Promise<WordExplanation> {
  const text = input.text.replace(/\s+/g, " ").trim();
  const words = splitWords(text);
  if (words.length < 2) throw new Error("Write at least two words: with one, leaving a word out leaves nothing to read.");
  if (words.length > MAX_WORDS) throw new Error(`This text has ${words.length} words. Each word is another reading through the encoder, so up to ${MAX_WORDS} are read at once: use a shorter passage, a sentence or two.`);
  if (input.positiveClass !== undefined && !input.classNames.includes(input.positiveClass)) throw new Error(`The model has no class "${input.positiveClass}".`);
  if (input.signal?.aborted) throw new DOMException("Cancelled.", "AbortError");

  // A text that is the same with two different words left out (a word said twice in a row) is read once.
  const variants = words.map((word) => withoutWord(text, word));
  const unique = [...new Set([text, ...variants])];
  const rows = await input.score(unique);
  if (rows.length !== unique.length) throw new Error(`The model answered ${rows.length} time(s) for ${unique.length} text(s).`);
  if (!rows.every((row) => rowMatchesClasses(row, input.classNames))) throw new Error(`The model gave ${rows[0]?.length ?? 0} output value(s) per text, but it records ${input.classNames.length} classes.`);
  const decoded = new Map(unique.map((t, i) => [t, decodeClassification(rows[i], input.classNames)]));

  const whole = decoded.get(text)!;
  const positiveClass = input.positiveClass ?? whole.label;
  const column = input.classNames.indexOf(positiveClass);
  const chance = (t: string) => decoded.get(t)!.probabilities[column];
  const prediction = chance(text);
  return {
    method: "leave-one-out",
    text,
    positiveClass,
    classNames: input.classNames,
    probabilities: whole.probabilities,
    predicted: whole.label,
    prediction,
    words: words.map((word, i) => ({ ...word, effect: prediction - chance(variants[i]) })),
  };
}

/** The words that mattered most, by how far they moved the answer either way. */
export function strongestWords(explanation: Pick<WordExplanation, "words">, count = 5): WordEffect[] {
  return [...explanation.words].sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)).slice(0, count);
}
