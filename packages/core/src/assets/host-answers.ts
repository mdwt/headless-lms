import type { VideoStatus, VideoUsage } from '../shared/ports.js';

function atLeastZero(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function wholeNumber(value: unknown): number | null {
  return Number.isSafeInteger(value) ? atLeastZero(value) : null;
}

function percentOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(100, Math.max(0, Math.round(value)))
    : null;
}

export function answerInRange(answer: VideoStatus): VideoStatus {
  if (answer.state !== 'processing' && answer.state !== 'ready') {
    return answer;
  }
  const { key, ...rest } = answer;
  const kept = key?.trim() ? { key } : {};
  if (rest.state === 'processing') {
    const percent = percentOf(rest.percent);
    return { state: 'processing', ...kept, ...(percent !== null && { percent }) };
  }
  const { size: reported, durationSeconds, ...ready } = rest;
  const size = wholeNumber(reported);
  return {
    ...ready,
    ...kept,
    ...(size !== null && { size }),
    durationSeconds: atLeastZero(durationSeconds),
  };
}

export function usageInRange(usage: VideoUsage | undefined): VideoUsage {
  return {
    deliveredSeconds: atLeastZero(usage?.deliveredSeconds),
    storedSeconds: atLeastZero(usage?.storedSeconds),
    storedBytes: wholeNumber(usage?.storedBytes),
  };
}
