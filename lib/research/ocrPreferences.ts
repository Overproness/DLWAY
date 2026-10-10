// How OCR behaves on this device. A preference of the person using the browser, like the theme, so it
// lives in localStorage and not in a project (a project can be opened on another machine).

export interface OcrPreferences {
  /** Read scanned pages as soon as a source is added. */
  auto: boolean;
  /** Tesseract language codes. English is bundled with the app; any other is downloaded on first use. */
  languages: string[];
}

export const OCR_PREFERENCES_KEY = "dlway:research:ocr";
export const DEFAULT_OCR_PREFERENCES: OcrPreferences = { auto: true, languages: ["eng"] };

const LANGUAGE_CODE = /^[a-z]{3}(?:_[a-z]+)?$/;

export function readOcrPreferences(): OcrPreferences {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(OCR_PREFERENCES_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<OcrPreferences>) : {};
    const languages = Array.isArray(parsed.languages) ? parsed.languages.filter((code): code is string => typeof code === "string" && LANGUAGE_CODE.test(code)).slice(0, 4) : [];
    return { auto: typeof parsed.auto === "boolean" ? parsed.auto : DEFAULT_OCR_PREFERENCES.auto, languages: languages.length ? languages : DEFAULT_OCR_PREFERENCES.languages };
  } catch {
    return DEFAULT_OCR_PREFERENCES;
  }
}

export function writeOcrPreferences(preferences: OcrPreferences): void {
  try {
    localStorage.setItem(OCR_PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // Storage can be blocked or full; the preference then lasts until the page is closed.
  }
}
