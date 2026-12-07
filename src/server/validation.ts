import { ValidationError } from './errors.ts';

export class InvalidImport extends ValidationError {}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new InvalidImport('Expected a structured draft.');
  return value;
}

export function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function fitsText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= limit;
}

export function readText(value: unknown, limit: number, message: string, required = false): string {
  if (!fitsText(value, limit) || (required && !value.trim())) throw new InvalidImport(message);
  return value;
}

export function readList<T>(value: unknown, limit: number, message: string, readItem: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > limit) throw new InvalidImport(message);
  return value.map(readItem);
}
