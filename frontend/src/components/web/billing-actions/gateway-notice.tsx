import { Banner } from '@/components/web/ui';
import type { BillingConfig } from '@/lib/billing/types';

/**
 * Explains how payment works when a live gateway is unavailable.
 */
export function GatewayNotice({ config }: { config: BillingConfig | null | undefined }) {
  if (!config || config.liveGateway) return null;
  if (config.provider === 'manual') {
    return <Banner tone="info" text="Contact your clinic to pay. The clinic records payments it receives." />;
  }
  return (
    <Banner
      tone="info"
      icon="flask-outline"
      text="No live payment gateway is connected. Payments here are recorded for testing only: no card is charged and no M-PESA money moves."
    />
  );
}
