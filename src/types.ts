// Shared types and the one copy of each mood's name and colour.

export type UiMood = 'frustrated' | 'confused' | 'lost' | 'waiting';
export type Mood = UiMood | 'away';
export type ModelClass = 'none' | 'blocked' | 'lost' | 'confused' | 'waiting' | 'frustrated';
export type AppSignal = 'progress' | 'nav' | 'blocked' | 'error' | 'busy' | 'idle';

export type MoodEvent =
  | { type: 'move'; t: number; x: number; y: number; c: number; n?: number }
  | { type: 'press'; t: number; x: number; y: number; k: 'ok' | 'nothing' | 'disabled'; near: boolean }
  | { type: 'wheel'; t: number; dy: number }
  | { type: 'key'; t: number; k: 'char' | 'del' | 'enter' | 'find' }
  | { type: 'app'; t: number; s: AppSignal; u?: number; auto?: boolean }
  | { type: 'invalid' | 'resubmit' | 'leave' | 'enter' | 'hidden' | 'visible'; t: number };

export type EventOf<T extends MoodEvent['type']> = Extract<MoodEvent, { type: T }>;

export interface Tree { c: number; f: Int32Array; t: Float64Array; l: Int32Array; r: Int32Array; v: Float64Array }

export interface Model {
  format: 'mm-gbdt-1';
  classes: ModelClass[];
  features?: string[];
  base: number[];
  trees: Tree[];
  temp?: number;
  thresholds?: Partial<Record<ModelClass, number>>;
  _remapped?: boolean;
}

export interface Reading {
  t: number;
  mood: Mood | null;
  score: number;
  alert: boolean;
  reason: string;
  source: string;
  probs: Record<string, number> | null;
  features: Float64Array | null;
}

export const LABEL: Record<Mood | 'none', string> = { none: 'Neutral', frustrated: 'Frustrated', confused: 'Confused', lost: 'Lost', waiting: 'Waiting', away: 'Away' };
export const COLOR: Record<Mood | 'none', string> = { none: '#26251e', frustrated: '#c2361f', confused: '#b7791f', lost: '#6b4fbb', waiting: '#2456d6', away: '#8a877e' };
export const UI_MOOD: Record<ModelClass, UiMood | null> = { none: null, blocked: 'frustrated', lost: 'lost', confused: 'confused', waiting: 'waiting', frustrated: 'frustrated' };
