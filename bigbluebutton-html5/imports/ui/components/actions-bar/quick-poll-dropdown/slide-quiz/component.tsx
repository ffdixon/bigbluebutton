import React from 'react';
import { defineMessages, useIntl } from 'react-intl';
import Dropdown from '/imports/ui/components/dropdown/component';
import { ACTIONS, PANELS } from '/imports/ui/components/layout/enums';
import Session from '/imports/ui/services/storage/in-memory';
import deviceInfo from '/imports/utils/deviceInfo';
import Styled from '../styles';
import { SlideQuizQuestion } from './decoder';

// JS components, without types
const DropdownMenu = Dropdown as unknown as React.ElementType;
const {
  DropdownTrigger, DropdownContent, DropdownList, DropdownListItem,
} = Dropdown as unknown as Record<string, React.ElementType>;

const intlMessages = defineMessages({
  quickPollLabel: {
    id: 'app.poll.quickPollTitle',
    description: 'Quick poll button title',
  },
});

const CANCELED_POLL_DELAY = 250;

interface SlideQuizProps {
  questions: SlideQuizQuestion[];
  slideId: string;
  customPollType: string;
  activePoll: boolean;
  className?: string;
  startPoll: (
    pollType: string,
    pollId: string,
    answers: string[],
    question: string,
    multipleResponse: boolean,
    isQuiz: boolean,
    correctAnswer: string,
  ) => void;
  stopPoll: () => void;
  layoutContextDispatch: (action: { type: string; value: unknown }) => void;
}

const SlideQuiz: React.FC<SlideQuizProps> = ({
  questions,
  slideId,
  customPollType,
  activePoll,
  className = '',
  startPoll,
  stopPoll,
  layoutContextDispatch,
}) => {
  const intl = useIntl();
  const title = intl.formatMessage(intlMessages.quickPollLabel);

  const start = ({ question, answers, correctAnswer }: SlideQuizQuestion) => {
    if (activePoll) stopPoll();
    setTimeout(() => {
      layoutContextDispatch({ type: ACTIONS.SET_SIDEBAR_CONTENT_IS_OPEN, value: true });
      layoutContextDispatch({ type: ACTIONS.SET_SIDEBAR_CONTENT_PANEL, value: PANELS.POLL });
      Session.setItem('forcePollOpen', true);
      Session.setItem('pollInitiated', true);
      startPoll(customPollType, slideId, answers, question, false, true, correctAnswer);
    }, CANCELED_POLL_DELAY);
  };

  const single = questions.length === 1;
  // As for a quiz in the slide's text: "A/B/C/D"
  const label = single ? questions[0].answers.map((answer) => answer.charAt(0)).join('/') : title;
  const button = (
    <Styled.QuickPollButton
      aria-label={single ? `${label} – ${title}` : title}
      label={label}
      tooltipLabel={title}
      onClick={single ? () => start(questions[0]) : () => null}
      size={deviceInfo.isMobile ? 'md' : 'lg'}
      data-test={single ? 'quickPollBtn' : 'slideQuizDropdown'}
      data-quiz-source="link"
      color="primary"
    />
  );
  if (single) return button;

  return (
    <DropdownMenu className={className}>
      <DropdownTrigger tabIndex={0}>
        {button}
      </DropdownTrigger>
      <DropdownContent>
        <DropdownList>
          {questions.map((question, index) => (
            <DropdownListItem
              // The list of a slide never changes order, and two questions can have the same text
              // eslint-disable-next-line react/no-array-index-key
              key={`${slideId}-${index}`}
              label={question.question}
              data-test="slideQuizQuestion"
              onClick={() => start(question)}
            >
              <Styled.QuestionLabel title={question.question}>{question.question}</Styled.QuestionLabel>
            </DropdownListItem>
          ))}
        </DropdownList>
      </DropdownContent>
    </DropdownMenu>
  );
};

export default SlideQuiz;
