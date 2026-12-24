import { useEffect, useState } from 'react';
import logger from '/imports/startup/client/logger';
import useDeduplicatedSubscription from '/imports/ui/core/hooks/useDeduplicatedSubscription';
import { SlideQuizQuestion, decodeSlideLinks, getUsableQuestions } from './decoder';
import { CURRENT_PAGE_LINKS_SUBSCRIPTION, CurrentPageLinksResponse } from './queries';

// How long Quick Poll waits for a slide's links before it offers what the text has
const LINKS_WAIT_MS = 1500;
// The defaults of public.poll.maxQuestionLength and maxOptionLength in 4.0, which 4.1 does not have yet
const MAX_QUESTION_LENGTH = 500;
const MAX_OPTION_LENGTH = 100;

interface SlideQuiz {
  // True while it is not yet known whether the slide has an embedded quiz
  loading: boolean;
  questions: SlideQuizQuestion[];
}

const report = (reason: string) => logger.debug({ logCode: 'slide_quiz_ignored' }, `Slide quiz: ${reason}`);

const useSlideQuiz = (slideId: string, skip: boolean): SlideQuiz => {
  const { data } = useDeduplicatedSubscription<CurrentPageLinksResponse>(
    CURRENT_PAGE_LINKS_SUBSCRIPTION,
    { skip },
  );
  // Both results name their slide, so that one slide's quiz is never offered on another
  const [decoded, setDecoded] = useState<{ slideId: string; questions: SlideQuizQuestion[] } | null>(null);
  const [expiredSlideId, setExpiredSlideId] = useState<string | null>(null);

  const page = data?.pres_page_links?.find(({ pageId }) => pageId === slideId);
  const linksKey = page ? JSON.stringify(page.linksJson ?? []) : null;

  useEffect(() => {
    if (linksKey === null) return undefined;
    let current = true;
    const { maxCustom } = window.meetingClientSettings.public.poll;
    decodeSlideLinks(JSON.parse(linksKey), report)
      .then((entries) => getUsableQuestions(entries, {
        maxOptions: maxCustom,
        maxQuestionLength: MAX_QUESTION_LENGTH,
        maxOptionLength: MAX_OPTION_LENGTH,
      }, report))
      .catch((error) => {
        report(String(error));
        return [];
      })
      .then((questions) => {
        if (current) setDecoded({ slideId, questions });
      });
    return () => { current = false; };
  }, [slideId, linksKey]);

  useEffect(() => {
    const timer = setTimeout(() => setExpiredSlideId(slideId), LINKS_WAIT_MS);
    return () => {
      clearTimeout(timer);
      setExpiredSlideId(null); // coming back to this slide waits again
    };
  }, [slideId]);

  if (decoded?.slideId === slideId) return { loading: false, questions: decoded.questions };
  return { loading: !skip && expiredSlideId !== slideId, questions: [] };
};

export default useSlideQuiz;
