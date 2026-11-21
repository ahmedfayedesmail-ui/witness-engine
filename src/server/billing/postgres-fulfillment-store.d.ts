export const POSTGRES_FULFILLMENT_PERSISTENCE_ADAPTER: "witness-license-fulfillment-postgres-adapter.v1";
export const POSTGRES_FULFILLMENT_TABLE: "witness_license_fulfillment";

export interface FulfillmentStorePool {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
  connect(): Promise<unknown>;
}

export interface FulfillmentRecord {
  activationId: string;
  licenseId: string;
  customerId: string;
  plan: string;
  repoUrl: string;
  status: "prepared" | "fulfilled" | "delivered" | "cancelled";
  delivery?: {
    schema: string;
    deliveryId: string;
    status: "sending" | "delivered" | "failed";
    attempts: number;
    sendingAt?: string;
    deliveredAt?: string;
    messageId?: string | null;
    lastError?: string;
  };
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface FulfillmentStoreTx {
  lock(activationId: string): Promise<void>;
  get(activationId: string): Promise<FulfillmentRecord | null>;
  put(record: FulfillmentRecord): Promise<FulfillmentRecord>;
  findByProviderSubscription(query: { provider: string; subscriptionId: string }): Promise<FulfillmentRecord | null>;
}

export interface PostgresFulfillmentStore {
  get(activationId: string): Promise<FulfillmentRecord | null>;
  put(record: FulfillmentRecord): Promise<FulfillmentRecord>;
  list(options?: { limit?: number }): Promise<FulfillmentRecord[]>;
  findByProviderSubscription(query: { provider: string; subscriptionId: string }): Promise<FulfillmentRecord | null>;
  transaction<T>(work: (tx: FulfillmentStoreTx) => Promise<T>): Promise<T>;
}

export function createPostgresLicenseFulfillmentStore(options: {
  pool: FulfillmentStorePool;
}): PostgresFulfillmentStore;
