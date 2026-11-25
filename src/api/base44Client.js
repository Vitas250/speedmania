import { createClient } from '@base44/sdk';
import { appParams } from '@/lib/app-params';
import { OFFLINE } from '@/lib/backend';

const { appId, token, functionsVersion, appBaseUrl } = appParams;

export const base44 = createClient({
  appId,
  token,
  functionsVersion,
  serverUrl: '',
  appBaseUrl,
  // With no backend there is nowhere to send usage events.
  analytics: { enabled: !OFFLINE },
  // Online races: the dev preview reaches their rooms through the platform's proxy.
  options: { actorsTransport: import.meta.env.DEV ? 'proxy' : 'auto' }
});