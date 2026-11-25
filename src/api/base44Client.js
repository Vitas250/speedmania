import { createClient } from '@base44/sdk';
import { appParams } from '@/lib/app-params';

const { appId, token, functionsVersion, appBaseUrl } = appParams;

export const base44 = createClient({
  appId,
  token,
  functionsVersion,
  serverUrl: '',
  appBaseUrl,
  // Online races: the dev preview reaches their rooms through the platform's proxy.
  options: { actorsTransport: import.meta.env.DEV ? 'proxy' : 'auto' }
});