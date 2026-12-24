import { useCallback, useEffect, useRef } from 'react';
import useDeduplicatedSubscription from '/imports/ui/core/hooks/useDeduplicatedSubscription';
import { GET_REQUESTED_CAPTION_LOCALES, RequestedCaptionLocalesResponse } from './queries';
import { CaptionTranslator, getTranslationLocales, isCaptionTranslationEnabled } from './service';

type SubmitTranslation = (locale: string, translation: string) => void;

// Translates the captions of the current user, who speaks in the given locale ('' when they are
// not transcribed), to the caption languages the participants chose
const useCaptionTranslation = (locale: string, submit: SubmitTranslation) => {
  const translatorRef = useRef<CaptionTranslator>();
  if (!translatorRef.current) translatorRef.current = new CaptionTranslator();
  // translateCaption is called from handlers set up in earlier renders
  const submitRef = useRef(submit);
  submitRef.current = submit;

  const skip = locale === '' || !isCaptionTranslationEnabled();
  const { data } = useDeduplicatedSubscription<RequestedCaptionLocalesResponse>(
    GET_REQUESTED_CAPTION_LOCALES,
    { skip },
  );
  const translationLocales = getTranslationLocales();
  const targets = skip ? [] : (data?.caption_requestedLocales ?? [])
    .map((requested) => requested.locale)
    .filter((requestedLocale) => translationLocales.includes(requestedLocale));

  useEffect(() => {
    translatorRef.current?.update(locale, targets);
  }, [locale, targets.join()]);

  useEffect(() => () => translatorRef.current?.destroy(), []);

  return useCallback((text: string, source: string) => {
    translatorRef.current?.translate(
      text,
      source,
      (target, translation) => submitRef.current(target, translation),
    );
  }, []);
};

export default useCaptionTranslation;
