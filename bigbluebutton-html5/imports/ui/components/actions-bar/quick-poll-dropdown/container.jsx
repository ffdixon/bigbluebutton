import React from 'react';
import PropTypes from 'prop-types';
import PollService from '/imports/ui/components/poll/service';
import QuickPollDropdown from './component';
import SlideQuiz from './slide-quiz/component';
import useSlideQuiz from './slide-quiz/hooks';
import Styled from './styles';
import { useMutation } from '@apollo/client';
import { layoutDispatch } from '../../layout/context';
import { POLL_CANCEL } from '/imports/ui/components/poll/mutations';
import { useStorageKey } from '/imports/ui/services/storage/hooks';

const QuickPollDropdownContainer = (props) => {
  const { pollTypes } = PollService;
  const layoutContextDispatch = layoutDispatch();
  const activePoll = useStorageKey('pollInitiated') || false;

  const [stopPoll] = useMutation(POLL_CANCEL);
  const { amIPresenter, currentSlide } = props;
  const { loading, questions } = useSlideQuiz(currentSlide?.id, !amIPresenter);

  // Offering the text's quiz first could start it on a slide whose link has another one
  if (loading) return <Styled.QuickPollButtonPlaceholder aria-hidden />;

  if (questions.length > 0) {
    const { className, startPoll } = props;
    return (
      <SlideQuiz
        {...{
          questions,
          className,
          startPoll,
          stopPoll,
          activePoll,
          layoutContextDispatch,
        }}
        slideId={currentSlide.id}
        customPollType={pollTypes.Custom}
      />
    );
  }

  return (
    <QuickPollDropdown
      {...{
        layoutContextDispatch,
        pollTypes,
        stopPoll,
        activePoll,
        ...props,
      }}
    />
  );
};

QuickPollDropdownContainer.propTypes = {
  amIPresenter: PropTypes.bool.isRequired,
  className: PropTypes.string,
  currentSlide: PropTypes.shape({
    id: PropTypes.string.isRequired,
  }),
  startPoll: PropTypes.func.isRequired,
};

export default QuickPollDropdownContainer;
