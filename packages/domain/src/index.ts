/**
 * Shared domain package scaffold.
 * Entity types, enums, and invariants are defined in C002+.
 */

export const DOMAIN_PACKAGE = "@hotel/domain" as const;

/** Opaque branded ID helper — concrete domain IDs arrive with C002. */
export type DomainId<Brand extends string> = string & { readonly __brand: Brand };
