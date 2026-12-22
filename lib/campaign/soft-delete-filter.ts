/**
 * Filter clause that matches campaigns the dashboard hasn't soft-deleted.
 *
 * In Prisma+MongoDB, none of the shorter syntaxes reliably include legacy rows
 * where `isDeleted` was never written:
 *  - `{ isDeleted: false }`          misses null + unset
 *  - `{ isDeleted: null }`           misses unset (Prisma quirk: `null` ≠ "missing")
 *  - `{ NOT: { isDeleted: true } }`  silently drops unset rows in production
 *  - `{ isDeleted: { not: true } }`  same problem; the connector seems to add
 *    an `$exists: true` guard
 *
 * The only form proven to match `false ∪ null ∪ unset` in this app is the
 * comprehensive OR with `isSet: false` (the explicit MongoDB "field absent"
 * check). Use this constant everywhere campaigns are listed publicly or on
 * the dashboard.
 *
 * Mirror for Category.isActive: see `categoryActiveFilter` below.
 */
export const NOT_SOFT_DELETED = {
  OR: [
    { isDeleted: false },
    { isDeleted: null },
    { isDeleted: { isSet: false } },
  ],
};

/**
 * Filter clause for the catalogue: everything except the projects the team
 * writes for a page of their own (the Ramadan pages), which take donations as
 * usual but are not browsed alongside the standing work.
 *
 * Every row written before the field existed has it unset, which is why this
 * matches three ways, exactly as the soft-delete clause above does.
 *
 * This belongs on surfaces people BROWSE. It must never be applied where a
 * project is looked up by name - the basket and the checkout resolve each row
 * against the project list, and filtering there would lose a donor's line.
 */
export const NOT_UNLISTED = {
  OR: [
    { unlisted: false },
    { unlisted: null },
    { unlisted: { isSet: false } },
  ],
};

/**
 * Filter clause that matches categories considered active (or never written 
 * legacy rows). Use everywhere categories are listed without the
 * `includeInactive`/`isActiveFalse` opt-in.
 */
export const CATEGORY_ACTIVE_OR_UNSET = {
  OR: [
    { isActive: true },
    { isActive: null },
    { isActive: { isSet: false } },
  ],
};
