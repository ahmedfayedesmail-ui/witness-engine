/**
 * TypeScript declarations for the Lemon Squeezy checkout client.
 *
 * The client POSTs to the Lemon Squeezy `/checkouts` API and returns a
 * parsed checkout. `custom` carries the WITNESS activation metadata that
 * Lemon Squeezy echoes back on the webhook, binding the purchase to the
 * prepared fulfillment record.
 */

export const LEMON_SQUEEZY_CHECKOUT_CONTRACT: string;

export interface LemonSqueezyCheckout {
  url: string;
  expiresAt: string;
  testMode: boolean;
  [key: string]: unknown;
}

export interface CreateCheckoutOptions {
  plan: string;
  email: string;
  custom: Record<string, string>;
}

export interface LemonSqueezyCheckoutClient {
  contract: string;
  plans: string[];
  testMode: boolean;
  ttlHours: number;
  createCheckout(options: CreateCheckoutOptions): Promise<LemonSqueezyCheckout>;
}

export interface CreateLemonSqueezyCheckoutClientOptions {
  apiKey: string;
  storeId: string;
  variants: Record<string, string>;
  testMode?: boolean;
  ttlHours?: number;
  baseUrl?: string;
  fetchImpl?: typeof globalThis.fetch;
  clock?: () => Date;
  timeoutMs?: number;
}

export interface CreateFromEnvOptions {
  env?: NodeJS.ProcessEnv;
  testMode?: boolean;
  ttlHours?: number;
  baseUrl?: string;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export function createLemonSqueezyCheckoutClient(
  options: CreateLemonSqueezyCheckoutClientOptions,
): LemonSqueezyCheckoutClient;

export function createLemonSqueezyCheckoutClientFromEnv(
  options?: CreateFromEnvOptions,
): LemonSqueezyCheckoutClient | null;