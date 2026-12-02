'use client';
import { createApi } from '@swiftroute/client';
import { supabase } from './supabase';

export { ApiError, type ServerConfig } from '@swiftroute/client';

/** Web: API-routes draaien op hetzelfde domein. */
export const api = createApi({
  baseUrl: '',
  getAccessToken: async () => (await supabase()?.auth.getSession())?.data.session?.access_token,
});
