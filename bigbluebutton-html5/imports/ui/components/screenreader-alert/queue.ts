import createUseLocalState from '/imports/ui/core/local-states/createUseLocalState';

export interface ScreenReaderAlert {
  id: string;
  text: string;
  topic?: string;
}

type ScreenReaderAlertQueue = Array<ScreenReaderAlert>;

const [
  useScreenReaderAlertState,
  changeScreenReaderAlertQueue,
  readScreenReaderAlertQueue,
] = createUseLocalState<ScreenReaderAlertQueue>([]);

const push = (alert: ScreenReaderAlert) => {
  const queue = readScreenReaderAlertQueue()
    .filter(({ topic }) => !topic || topic !== alert.topic);
  changeScreenReaderAlertQueue([...queue, alert]);
};

const remove = (id: string) => {
  changeScreenReaderAlertQueue(readScreenReaderAlertQueue().filter((alert) => alert.id !== id));
};

const useOlderAlert = () => {
  const state = useScreenReaderAlertState();
  const queue = state[0];
  return queue[0];
};

export {
  push,
  remove,
  useOlderAlert,
};

export default {
  push,
  remove,
  useOlderAlert,
};
