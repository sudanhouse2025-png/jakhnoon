// Payment seam.
// Nothing here charges money. When a provider is connected (a Sudanese mobile
// wallet, a bank API, Stripe/PayPal, or manual transfer review) implement
// createIntent() and verifyWebhook() and the rest of the app keeps working.
//
// createIntent() is called when the customer confirms with "موافق" and the
// admin setting payment_flow is "confirm_then_pay". With "call_first" no intent
// is created. Manual transfer + admin review is the current implementation.

async function createIntent({ agreementId, amount, currency }) {
  return {
    provider: 'manual_transfer',
    status: 'awaiting_transfer',
    agreementId,
    amount: amount || null,
    currency: currency || 'USD'
  };
}

async function verifyWebhook() {
  return { ok: false, reason: 'no_gateway_connected' };
}

module.exports = { createIntent, verifyWebhook };
