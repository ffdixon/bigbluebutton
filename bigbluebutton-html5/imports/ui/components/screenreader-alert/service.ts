import { uniqueId } from '/imports/utils/string-utils';
import Queue from './queue';

/**
 * @param text - What to read out.
 * @param topic - An alert replaces those with the same topic: only the latest is of interest.
 */
export const addAlert = (text: string, topic?: string) => {
  const alert = {
    id: uniqueId('alert-'),
    text,
    topic,
  };

  Queue.push(alert);
};

export const removeAlert = (id: string) => {
  Queue.remove(id);
};

export default {
  addAlert,
  removeAlert,
};
