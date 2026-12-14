import { one } from '../db.ts';

// ---- who may see a person's photo and about line, and who may add them to a group ----------------------------
// The rule is written once, as SQL, so a list of people and a single person are judged the same way.
// "Family" means a family circle both are really in: an unanswered invitation shares nothing.

/** SQL that is true when `viewer` may see what `column` protects on the users row called `alias`. */
export function allowedSql(column: 'photo_privacy' | 'about_privacy' | 'group_add_privacy', viewer: number, alias = 'users'): string {
  const me = Math.trunc(Number(viewer));
  if (!Number.isSafeInteger(me)) throw new Error('viewer must be a user id');
  return `(${alias}.id = ${me} OR ${alias}.${column} = 'everyone' OR (${alias}.${column} = 'family' AND EXISTS (
    SELECT 1 FROM circle_members fa JOIN circle_members fb ON fb.circle_id = fa.circle_id JOIN circles fc ON fc.id = fa.circle_id
     WHERE fa.user_id = ${me} AND fb.user_id = ${alias}.id AND fa.request = 0 AND fb.request = 0 AND fc.kind = 'circle' AND fc.deleted_at IS NULL)))`;
}
/** The photo's timestamp as `viewer` may know it: null (so initials are drawn) when the photo is not for them. */
export const photoSql = (viewer: number, alias = 'users') => `CASE WHEN ${allowedSql('photo_privacy', viewer, alias)} THEN ${alias}.avatar_at END`;
/** The about line as `viewer` may read it. Someone who blocked them shows them none of it. */
export const aboutSql = (viewer: number, alias = 'users') =>
  `CASE WHEN ${allowedSql('about_privacy', viewer, alias)} AND NOT EXISTS (SELECT 1 FROM blocks bl WHERE bl.user_id = ${alias}.id AND bl.blocked_id = ${Math.trunc(Number(viewer))}) THEN ${alias}.about END`;

export const maySeePhoto = (viewer: number, target: number) => !!one(`SELECT 1 FROM users WHERE id = ? AND ${allowedSql('photo_privacy', viewer)}`, target);
/** May `adder` put this person straight into a group? If not, they are sent an invitation they can refuse. */
export const mayAddToGroup = (adder: number, target: number) => !!one(`SELECT 1 FROM users WHERE id = ? AND ${allowedSql('group_add_privacy', adder)}`, target);
