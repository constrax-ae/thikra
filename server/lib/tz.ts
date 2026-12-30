import { isValidTimeZone } from '../../core/review.ts';

/** The zone used when a circle has none (the Gulf, where the first families are). */
export const DEFAULT_TZ = isValidTimeZone(process.env.THIKRA_DEFAULT_TZ) ? process.env.THIKRA_DEFAULT_TZ! : 'Asia/Dubai';
/** A circle's own time zone, or the default when it has none or the stored name is not known to this runtime. */
export const circleTz = (stored: unknown): string => (isValidTimeZone(stored) ? stored : DEFAULT_TZ);
/** The UTC instant of a stored SQLite time ("YYYY-MM-DD HH:MM:SS", UTC). */
export const parseTime = (s: string): number => Date.parse(String(s).replace(' ', 'T') + 'Z');
