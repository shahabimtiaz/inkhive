/**
 * Call this right before a change from the server is applied.
 *
 * Browsers report a moved caret a little later. A change that arrives in between makes the editor
 * restore the selection it still remembers. After "select all, arrow key", the next letter would
 * then replace the whole document. Reporting it now makes the editor look where the caret really is.
 */
export const settleCaret = () => document.dispatchEvent(new Event('selectionchange'))
