/**
 * Mock Resend provider for tests.
 *
 * Behaviour is driven by `globalThis.__resendHandler`, which each test sets.
 * It receives the outbound payload and returns the shape the real SDK returns:
 * `{ data: { id }, error: null }` or `{ data: null, error: { message } }`.
 *
 * Never contacts the real Resend API and never sends email.
 */

export class Resend {
  constructor(apiKey) {
    this.apiKey = apiKey;
  }

  get emails() {
    return {
      send: async (payload) => {
        const handler = globalThis.__resendHandler;
        if (typeof handler !== "function") {
          throw new Error(
            "Test harness error: globalThis.__resendHandler is not set",
          );
        }
        return handler(payload, this.apiKey);
      },
    };
  }
}

export default Resend;