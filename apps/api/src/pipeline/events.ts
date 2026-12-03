import { EventEmitter } from 'events';

export const bus = new EventEmitter();
bus.setMaxListeners(200);

export type RunEvent =
  | { type: 'step'; step: any }
  | { type: 'trace'; trace: any }
  | { type: 'run'; status: string; decision?: any }
  | { type: 'done' };

export const emit = (runId: number, e: RunEvent) => bus.emit(`run:${runId}`, e);
