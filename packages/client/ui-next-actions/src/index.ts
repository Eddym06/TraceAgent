/**
 * Next-actions UI plugin, node half.
 *
 * The suggestion card is entirely browser-side: it renders the recorded
 * `propose_next_actions` call and turns a chosen action into an ordinary user
 * message. The Host contributes nothing here, so composing the package out
 * removes the card and leaves the tool working as plain model output.
 */

/** Host plugin body; the feature lives in the browser half. */
export function apply(): void {}
