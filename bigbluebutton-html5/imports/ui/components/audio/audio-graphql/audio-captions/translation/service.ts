import logger from '/imports/startup/client/logger';

// The browser's built-in Translator API (Chrome 138+ and Edge on desktop). It translates on the
// device, with a language model the browser downloads the first time a language pair is used.
// https://developer.mozilla.org/en-US/docs/Web/API/Translator
interface BrowserTranslator {
  translate: (text: string) => Promise<string>;
  destroy: () => void;
}

interface LanguagePair {
  sourceLanguage: string;
  targetLanguage: string;
}

interface BrowserTranslatorAPI {
  availability: (pair: LanguagePair) => Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>;
  create: (pair: LanguagePair) => Promise<BrowserTranslator>;
}

const getTranslatorAPI = () => (
  window as unknown as { Translator?: BrowserTranslatorAPI }
).Translator;

const getTranslationSettings = () => {
  const { provider, translation } = window.meetingClientSettings.public.app.audioCaptions;
  // Other providers transcribe on the server, so no browser has the text to translate
  return provider === 'webspeech' && translation?.enabled ? translation : null;
};

export const isCaptionTranslationEnabled = () => getTranslationSettings() !== null;

export const getTranslationLocales = (): string[] => getTranslationSettings()?.languages ?? [];

// The caption languages to offer: the ones already spoken, then the ones they can be translated
// to. Nothing to translate until somebody has transcription on.
export const withTranslationLocales = (activeLocales: string[]): string[] => {
  if (!activeLocales.some((locale) => locale !== '')) return activeLocales;
  return [...new Set([...activeLocales, ...getTranslationLocales()])];
};

// Caption locales have a region (es-ES), the Translator API takes languages (es). Only for
// Chinese does the region change what is written.
export const toTranslatorLanguage = (locale: string): string => {
  const [language, ...subtags] = locale.split('-');
  if (language === 'zh' && subtags.some((subtag) => ['TW', 'HK', 'MO', 'Hant'].includes(subtag))) {
    return 'zh-Hant';
  }
  return language;
};

// Keeps a translator for each language the captions of one speaker are wanted in.
export class CaptionTranslator {
  private source = '';

  private targets: string[] = [];

  private translators = new Map<string, BrowserTranslator>();

  private creating = new Set<string>();

  private unavailable = new Set<string>();

  private lastTranslation = new Map<string, Promise<void>>();

  private waitingForGesture = false;

  update(source: string, targets: string[]) {
    if (source !== this.source) this.reset();
    this.source = source;
    this.targets = targets.filter((target) => target !== source);

    [...this.translators.keys()]
      .filter((language) => !this.wantedLanguages().includes(language))
      .forEach((language) => {
        this.translators.get(language)?.destroy();
        this.translators.delete(language);
      });

    this.createMissing();
  }

  destroy() {
    this.reset();
    this.targets = [];
  }

  // Calls onTranslated for each target language that is ready. The others are skipped, not
  // queued: a live caption is of no use by the time a language model is downloaded.
  translate(text: string, source: string, onTranslated: (locale: string, translation: string) => void) {
    // A last caption in the language the speaker has just changed from
    if (source !== this.source || text.trim() === '') return;

    this.targets.forEach((target) => {
      const language = toTranslatorLanguage(target);
      // Same language in another region, e.g. en-GB for en-US
      if (language === toTranslatorLanguage(source)) {
        onTranslated(target, text);
        return;
      }

      const translator = this.translators.get(language);
      if (!translator) return;

      // One at a time, so that the captions keep the order in which they were spoken
      const previous = this.lastTranslation.get(target) ?? Promise.resolve();
      this.lastTranslation.set(target, previous.then(async () => {
        try {
          const translation = await translator.translate(text);
          if (translation.trim() !== '') onTranslated(target, translation);
        } catch (error) {
          // Destroyed meanwhile: nobody wants this language anymore
          if (this.translators.get(language) !== translator) return;
          logger.error({
            logCode: 'captions_translation_error',
            extraInfo: { source, target, errorMessage: (error as Error)?.message },
          }, 'Could not translate a caption');
          // Chrome can give a translator that fails every time, right after it downloaded the
          // language model: the next captions need another one
          translator.destroy();
          this.translators.delete(language);
          this.createMissing();
        }
      }));
    });
  }

  private wantedLanguages() {
    const source = toTranslatorLanguage(this.source);
    return [...new Set(this.targets.map(toTranslatorLanguage))].filter((language) => language !== source);
  }

  private missingLanguages() {
    return this.wantedLanguages().filter((language) => !this.translators.has(language)
      && !this.creating.has(language)
      && !this.unavailable.has(language));
  }

  private reset() {
    this.translators.forEach((translator) => translator.destroy());
    this.translators.clear();
    this.creating.clear();
    this.unavailable.clear();
    this.lastTranslation.clear();
    this.stopWaitingForGesture();
  }

  private createMissing() {
    const missing = this.missingLanguages();
    if (missing.length === 0) this.stopWaitingForGesture();
    missing.forEach((language) => this.create(language));
  }

  private async create(language: string) {
    const api = getTranslatorAPI();
    if (!api) return;

    const { source } = this;
    const isObsolete = () => source !== this.source || !this.wantedLanguages().includes(language);
    const pair = { sourceLanguage: toTranslatorLanguage(source), targetLanguage: language };
    this.creating.add(language);
    try {
      const translator = await api.create(pair);
      if (isObsolete()) {
        translator.destroy();
        return;
      }
      this.translators.set(language, translator);
      logger.info({
        logCode: 'captions_translation_ready',
        extraInfo: { source, language },
      }, 'Ready to translate captions');
    } catch (error) {
      const availability = await api.availability(pair).catch(() => 'unavailable');
      if (isObsolete()) return;
      if (availability === 'unavailable') this.unavailable.add(language);
      // The browser downloads a language model only in response to a click or a key press, and
      // one model for each: the speaker's next ones will do. They also try again what failed for
      // now, as anything does in a Chrome that has just been installed
      else this.waitForGesture();
      if ((error as Error)?.name === 'NotAllowedError') return;
      logger.warn({
        logCode: 'captions_translation_not_ready',
        extraInfo: {
          source,
          language,
          availability,
          errorName: (error as Error)?.name,
          errorMessage: (error as Error)?.message,
        },
      }, 'Could not get ready to translate captions');
    } finally {
      if (source === this.source) this.creating.delete(language);
    }
  }

  private onGesture = () => {
    const [language] = this.missingLanguages();
    if (language) this.create(language);
    if (this.missingLanguages().length === 0) this.stopWaitingForGesture();
  };

  private waitForGesture() {
    if (this.waitingForGesture) return;
    this.waitingForGesture = true;
    window.addEventListener('click', this.onGesture, true);
    window.addEventListener('keydown', this.onGesture, true);
  }

  private stopWaitingForGesture() {
    this.waitingForGesture = false;
    window.removeEventListener('click', this.onGesture, true);
    window.removeEventListener('keydown', this.onGesture, true);
  }
}

export default {
  CaptionTranslator,
  getTranslationLocales,
  isCaptionTranslationEnabled,
  toTranslatorLanguage,
  withTranslationLocales,
};
