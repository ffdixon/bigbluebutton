import { useEffect, useRef, useState } from 'react';
import { useMutation, useSubscription } from '@apollo/client';
import { PRES_STROKE_SUBMIT } from '/imports/ui/components/presentation/mutations';
import { LIVE_STROKE_STREAM } from '../queries';
import { sanitizeShape } from '../service';
import LiveStrokeSender from './sender';
import LiveStrokeViewer from './viewer';

const DEFAULT_INTERVAL = 150;
const MIN_INTERVAL = 50;

/**
 * Strokes shown to others while they are being drawn (public.whiteboard.liveStrokes).
 * @returns {{sender: LiveStrokeSender, viewer: LiveStrokeViewer}|null} null when disabled
 */
const useLiveStrokes = (editor, pageId) => {
  const { enabled = false, interval } = window.meetingClientSettings.public
    .whiteboard.liveStrokes || {};
  const [submitStroke] = useMutation(PRES_STROKE_SUBMIT);
  const editorRef = useRef(null);
  const pageIdRef = useRef(null);
  editorRef.current = editor;
  pageIdRef.current = pageId;

  const [liveStrokes] = useState(() => enabled && {
    sender: new LiveStrokeSender(async (stroke) => {
      const { data } = await submitStroke({ variables: { pageId: pageIdRef.current, stroke } });
      return Boolean(data?.presStrokeSubmit);
    }, Math.max(MIN_INTERVAL, interval || DEFAULT_INTERVAL)),
    viewer: new LiveStrokeViewer(() => editorRef.current, sanitizeShape),
  });

  // A subscription's data goes through onData and not through state, which would keep only the
  // last of several messages that arrive before a render.
  // It starts with the strokes being drawn at the moment, so there must be a place for them.
  useSubscription(LIVE_STROKE_STREAM, {
    skip: !enabled || !editor || !pageId,
    fetchPolicy: 'no-cache',
    ignoreResults: true,
    onData: ({ data: { data } }) => {
      data?.pres_live_stroke_stream?.forEach((row) => liveStrokes.viewer.receive(row));
    },
  });

  useEffect(() => {
    if (!liveStrokes) return;
    liveStrokes.sender.finish('cancelled');
    liveStrokes.viewer.setPage(pageId);
  }, [liveStrokes, pageId]);

  useEffect(() => () => {
    if (!liveStrokes) return;
    liveStrokes.sender.finish('cancelled');
    liveStrokes.viewer.stop();
  }, [liveStrokes]);

  return liveStrokes || null;
};

export default useLiveStrokes;
