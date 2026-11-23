// Hand-labelled pages for measuring the success/error detectors. Written by the reviewer before the
// static-text and informational-wording rules were changed. "dev" may be used to tune rules; "holdout"
// must not be: it is measured once at the end and reported as is.
//
// Each case is one safe action on a page whose header and footer do not change. Text is joined with
// spaces, as snapshotPage collapses whitespace, so element boundaries carry no punctuation.
//   change:    what the text the action changed means: 'success' | 'error' | 'mixed' | 'neutral'
//   pageError: whether the page after the action visibly reports an actual error
//   network:   'related' (failed first-party write) or 'third-party' (failed analytics read only)

const DEV_HEADER = 'Shop Account Saved items';
const HOLD_HEADER = 'Store Orders Wishlist';
const F1 = 'Help Report an error Privacy';
const F2 = 'Questions? Contact us if a payment failed.';
const F3 = 'All orders saved to your account are kept for 90 days.';
const F4 = 'Error codes are listed in our FAQ.';
const F5 = 'Last updated 2026';
const H1 = 'Having trouble? Learn how to fix failed payments.';
const H2 = 'Saved addresses Approved vendors Updates';
const H3 = 'Troubleshooting: error messages explained';
const H4 = 'Declined cards can be replaced in Settings.';
const H5 = 'Report a failed delivery';

const dev = (id, status, footer, change, pageError, extra = {}) => ({ id, set: 'dev', header: DEV_HEADER, status, footer, change, pageError, network: 'related', ...extra });
const hold = (id, status, footer, change, pageError, extra = {}) => ({ id, set: 'holdout', header: HOLD_HEADER, status, footer, change, pageError, network: 'related', ...extra });

const CASES = [
  dev('d01', 'Payment successful', F1, 'success', false),
  dev('d02', 'Payment unsuccessful', F1, 'error', true),
  dev('d03', 'Not saved. Please retry.', F2, 'error', true),
  dev('d04', 'Order placed successfully', F2, 'success', false),
  dev('d05', 'Upload was not completed', F3, 'error', true),
  dev('d06', 'Changes saved', F4, 'success', false),
  dev('d07', 'Payment failed', F5, 'error', true),
  dev('d08', 'Order summary', F1, 'neutral', false),
  dev('d09', 'Saved, but the receipt could not be sent', F1, 'mixed', true),
  dev('d10', 'No errors found', F5, 'neutral', false),
  dev('d11', 'Payment successful', F1, 'success', false, { network: 'third-party' }),
  dev('d12', 'Card declined', F3, 'error', true),
  dev('d13', 'Declined payments are retried nightly', F1, 'neutral', false),
  dev('d14', 'If your upload failed, try again', F5, 'neutral', false),
  dev('d15', 'Request timed out', F2, 'error', true),
  dev('d16', 'Thank you for your order', F4, 'success', false),
  dev('d17', 'Your profile was not updated', F5, 'error', true),
  dev('d18', 'Message sent', F2, 'success', false),
  dev('d19', 'Processing your request', F1, 'neutral', false),
  dev('d20', 'Something went wrong', F3, 'error', true),
  dev('d21', 'Saved with no errors', F1, 'success', false),
  dev('d22', 'Failed uploads are retried automatically', F3, 'neutral', false),
  dev('d23', 'Invalid card number', F5, 'error', true),
  dev('d24', 'Account created', F4, 'success', false),
  // The success message was already on the page before the action; only a counter changed.
  dev('d25', 'Payment successful Items: 2', F1, 'neutral', false, { before: 'Payment successful Items: 1' }),
  // A widget error is on the page before and after; the action itself shows success.
  dev('d26', 'Payment successful Error: unable to load recommendations', F1, 'success', true, { before: 'Ready Error: unable to load recommendations' }),
  dev('d27', 'Unable to save changes', F1, 'error', true),
  dev('d28', 'Done', F2, 'success', false),
  dev('d29', 'Order confirmed', F1, 'success', false),
  dev('d30', 'Your order could not be completed', F4, 'error', true),

  hold('h01', 'Settings updated successfully', H1, 'success', false),
  hold('h02', "We couldn't save your settings", H2, 'error', true),
  hold('h03', 'Your card was declined', H3, 'error', true),
  hold('h04', 'Profile saved', H4, 'success', false),
  hold('h05', 'Transfer incomplete', H5, 'error', true),
  hold('h06', 'Download complete', H1, 'success', false),
  hold('h07', 'Invoice sent to your email', H2, 'success', false),
  hold('h08', 'Error: session timed out', H3, 'error', true),
  hold('h09', 'Shipping address saved, but billing failed', H4, 'mixed', true),
  hold('h10', 'Recommendations', H5, 'neutral', false),
  hold('h11', 'Subscription updated', H1, 'success', false, { network: 'third-party' }),
  hold('h12', 'Booking was never completed', H2, 'error', true),
  hold('h13', 'Unsaved changes are kept for 24 hours', H3, 'neutral', false),
  hold('h14', 'When a sync fails, we retry it', H4, 'neutral', false),
  hold('h15', 'Verification failed', H5, 'error', true),
  hold('h16', 'Thanks, your feedback was sent', H1, 'success', false),
  hold('h17', 'Search results', H2, 'neutral', false),
  hold('h18', "Couldn't connect. Please retry.", H3, 'error', true),
  hold('h19', 'Password updated', H4, 'success', false),
  hold('h20', 'Approval pending', H5, 'neutral', false),
  hold('h21', 'Order saved Unable to load reviews', H1, 'success', true, { before: 'Ready Unable to load reviews' }),
  hold('h22', 'Your request failed validation', H3, 'error', true),
  hold('h23', 'All set! Changes were saved', H4, 'success', false),
  hold('h24', 'Failed payments are retried every night', H5, 'neutral', false)
];

export const corpus = CASES.map(c => ({
  ...c,
  beforeText: [c.header, c.before ?? 'Ready', c.footer].join(' '),
  afterText: [c.header, c.status, c.footer].join(' ')
}));
