import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InteractiveCurveSimulator from '@/components/simulator/InteractiveCurveSimulator';

let nextFrameId = 1;
let activeFrames = new Map<number, FrameRequestCallback>();

function runFrame(timestamp: number) {
  const callbacks = Array.from(activeFrames.values());
  activeFrames.clear();
  act(() => {
    callbacks.forEach((callback) => callback(timestamp));
  });
}

function getSliders(): HTMLInputElement[] {
  return screen.getAllByRole('slider') as HTMLInputElement[];
}

function getTimeSlider(): HTMLInputElement {
  const slider = getSliders().find((input) => input.getAttribute('max') === '600');
  if (!slider) throw new Error('Time slider not found');
  return slider;
}

function getSlopeSliders(): [HTMLInputElement, HTMLInputElement] {
  const matched = getSliders().filter(
    (input) => input.getAttribute('min') === '-3.0' && input.getAttribute('max') === '3.0'
  );
  if (matched.length !== 2) {
    throw new Error(`Expected 2 slope sliders, found ${matched.length}`);
  }
  return [matched[0], matched[1]];
}

describe('InteractiveCurveSimulator playback', () => {
  beforeEach(() => {
    nextFrameId = 1;
    activeFrames = new Map();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      const id = nextFrameId++;
      activeFrames.set(id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      activeFrames.delete(id);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('restarts from 0 when Play is clicked after reaching the end without a crossing', () => {
    render(<InteractiveCurveSimulator />);

    const [buySlope, sellSlope] = getSlopeSliders();
    fireEvent.change(buySlope, { target: { value: '0' } });
    fireEvent.change(sellSlope, { target: { value: '0' } });

    runFrame(0);
    runFrame(120_000);

    expect(screen.getByText('t = 600s')).toBeTruthy();
    const playButton = screen.getByTitle('Play Simulator');

    fireEvent.click(playButton);

    expect(screen.getByText('t = 0s')).toBeTruthy();
    expect(getTimeSlider().value).toBe('0');
    expect(screen.getByTitle('Pause Simulator')).toBeTruthy();
  });

  it('resumes from the current time when paused before the crossing', () => {
    render(<InteractiveCurveSimulator />);

    fireEvent.click(screen.getByTitle('Pause Simulator'));
    fireEvent.change(getTimeSlider(), { target: { value: '100' } });
    expect(screen.getByText('t = 100s')).toBeTruthy();

    fireEvent.click(screen.getByTitle('Play Simulator'));

    expect(screen.getByText('t = 100s')).toBeTruthy();
    expect(getTimeSlider().value).toBe('100');
    expect(screen.getByTitle('Pause Simulator')).toBeTruthy();
  });

  it('restarts from 0 when replaying after the crossing stop', () => {
    render(<InteractiveCurveSimulator />);

    fireEvent.click(screen.getByTitle('Pause Simulator'));
    fireEvent.change(getTimeSlider(), { target: { value: '600' } });
    fireEvent.click(screen.getByTitle('Play Simulator'));

    expect(screen.getByText('t = 0s')).toBeTruthy();
    expect(getTimeSlider().value).toBe('0');
  });
});
