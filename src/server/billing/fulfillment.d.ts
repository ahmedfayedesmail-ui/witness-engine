export const LICENSE_FULFILLMENT_CONTRACT: "witness-billing-fulfillment.v1";
export const REPOSITORY_BINDING_SCHEMA: "witness-repository-binding.v1";
export const LICENSE_DELIVERY_CONTRACT: "witness-license-delivery.v1";
export const DEFAULT_DELIVERY_SENDING_STALE_MS: 60000;

export interface DeliveryResult {
  status: "processed" | "duplicate";
  activation: {
    activationId: string;
    licenseId: string;
    customerId: string;
    plan: string;
    repoUrl: string;
    status: string;
    delivery?: {
      schema: string;
      deliveryId: string;
      status: "sending" | "delivered" | "failed";
      attempts: number;
      sendingAt?: string;
      deliveredAt?: string | null;
      messageId?: string | null;
      lastError?: string;
    };
    updatedAt: string;
    [key: string]: unknown;
  };
  delivery: {
    schema: string;
    deliveryId: string;
    status: "sending" | "delivered" | "failed";
    attempts: number;
    sendingAt?: string;
    deliveredAt?: string | null;
    messageId?: string | null;
    lastError?: string;
  };
}

export interface LicenseDeliveryProvider {
  contract: string;
  send(message: any): Promise<{ status: string; messageId?: string }>;
}

export type LicenseAuthorityContract = import("../../../services/license-authority/core.js").LicenseAuthority;

export interface FulfillmentStoreContract {
  get(activationId: string): Promise<unknown>;
  put(record: unknown): Promise<unknown>;
  transaction<T>(work: (tx: unknown) => Promise<T>): Promise<T>;
}

export interface LicenseFulfillmentService {
  deliveryConfigured: boolean;
  deliverLicense(options: { activationId: string }): Promise<DeliveryResult>;
  prepareActivation(options: unknown): Promise<unknown>;
  fulfillPayment(options: unknown): Promise<unknown>;
  fulfillAndDeliverPayment(options: unknown): Promise<unknown>;
  cancelActivation(options: unknown): Promise<unknown>;
  bindProviderAccount(options: unknown): Promise<unknown>;
  findActivationByProviderSubscription(options: unknown): Promise<unknown>;
  recordRefund(options: unknown): Promise<unknown>;
}

export function createLicenseFulfillmentService(options: {
  authority: LicenseAuthorityContract;
  store?: FulfillmentStoreContract;
  deliveryProvider?: LicenseDeliveryProvider | null;
  variantResolver?: unknown;
  clock?: () => Date;
  deliverySendingStaleMs?: number;
  allowUnavailableOffers?: boolean;
}): LicenseFulfillmentService;

export function assertLicenseDeliveryBoundary(provider: unknown): void;
export function createMemoryLicenseFulfillmentStore(): FulfillmentStoreContract;
export function createMemoryLicenseDeliverySink(): LicenseDeliveryProvider;
