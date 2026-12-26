import React from 'react';
import PropTypes from 'prop-types';
import * as tldraw from '@bigbluebutton/tldraw';
import Storage from '/imports/ui/services/storage/session';
import Styled from './styles';

const STORAGE_KEY = 'whiteboardMinimapIsCollapsed';
const ID = 'whiteboard-minimap';
// Not in @bigbluebutton/tldraw 2.0.0-alpha.37 and earlier: there is no minimap then.
const { Minimap: TldrawMinimap } = tldraw;

const isSlide = (shapeId) => shapeId.startsWith('shape:BG-');

/**
 * Where the slide and the drawings are, and which part of it all is on the screen. A click or a
 * drag goes there. Has to be a child of Tldraw.
 */
const Minimap = ({ intl }) => {
  const [isCollapsed, setIsCollapsed] = React.useState(
    () => Storage.getItem(STORAGE_KEY) === true,
  );
  if (!TldrawMinimap) return null;

  const toggle = () => {
    Storage.setItem(STORAGE_KEY, !isCollapsed);
    setIsCollapsed(!isCollapsed);
  };
  const label = intl.messages[isCollapsed
    ? 'app.whiteboard.minimap.show' : 'app.whiteboard.minimap.hide'];

  return (
    <Styled.Container data-test="whiteboardMinimap">
      {!isCollapsed && (
        // For the mouse and touch only: zooming and panning work without it.
        <Styled.Overview id={ID} aria-hidden="true">
          <TldrawMinimap
            shapeFill="--color-text-1"
            selectFill="--color-selected"
            viewportFill="--color-muted-1"
            backgroundFill="--color-divider"
            isBackground={isSlide}
          />
        </Styled.Overview>
      )}
      <Styled.Toggle
        type="button"
        onClick={toggle}
        aria-expanded={!isCollapsed}
        aria-label={label}
        title={label}
        data-test="toggleWhiteboardMinimap"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {isCollapsed ? (
            <>
              <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
              <rect x="7.5" y="7.5" width="5" height="4" />
            </>
          ) : <path d="M4 6l4 4 4-4" />}
        </svg>
      </Styled.Toggle>
    </Styled.Container>
  );
};

Minimap.propTypes = {
  intl: PropTypes.shape({
    messages: PropTypes.objectOf(PropTypes.string).isRequired,
  }).isRequired,
};

export default Minimap;
