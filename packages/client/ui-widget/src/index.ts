/**
 * Widget UI plugin, node half.
 *
 * The drawing is entirely browser-side: the card renders the recorded
 * `show_widget` call. Composing the package out removes the card and leaves the
 * tool's call visible as an ordinary Tool row.
 */

/** Host plugin body; the feature lives in the browser half. */
export function apply(): void {}
