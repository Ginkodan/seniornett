import styles from "@/components/ui/seniornett.module.css";

/**
 * The tablet app's UI primitives are written as `.scope :global(.sn-button)`,
 * so every sn-* rule only applies beneath an element carrying the module's
 * generated scope class.
 *
 * This must be imported as a CSS module, not as plain CSS: `:global(...)` is
 * CSS Modules syntax, and a browser parsing it as ordinary CSS silently drops
 * every one of those rules. That failure looks like unstyled buttons rather
 * than an error, which is exactly how it was caught -- on a screenshot of the
 * running app.
 */
export const designScope: string = styles.scope;
