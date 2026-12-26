import styled from 'styled-components';

// The colors and the layer are tldraw's, which knows about the dark theme.
const Container = styled.div`
  position: absolute;
  left: 8px;
  bottom: 8px;
  z-index: var(--layer-panels);
  overflow: hidden;
  pointer-events: all;
  color: var(--color-text-1);
  background-color: var(--color-panel);
  border-radius: var(--radius-3);
  box-shadow: var(--shadow-2);
`;

const Overview = styled.div`
  width: 180px;

  .tlui-minimap {
    height: 112px;
    padding: 8px;
  }

  .tlui-minimap__canvas {
    cursor: pointer;
    touch-action: none;
  }
`;

const Toggle = styled.button`
  position: absolute;
  top: 0;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-3);
  color: inherit;
  background-color: var(--color-panel);
  cursor: pointer;

  &:only-child {
    position: static;
    width: 36px;
    height: 36px;
  }

  &:focus-visible {
    outline: 2px solid var(--color-selected);
    outline-offset: -2px;
  }
`;

export default {
  Container,
  Overview,
  Toggle,
};
