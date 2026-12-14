/**
 * The one text for a review whose outcome the page cannot confirm (R5). The BFF route
 * returns it for any failure without a safe message, and the page shows it when an
 * answer carries no message at all. One place, so the two cannot drift.
 */
export const REVIEW_UNCONFIRMED =
  "We couldn't confirm your review was saved. Check the order before trying again.";
