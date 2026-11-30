/**
 * Public settings for cloud sync (addendum A6 §3). None of these are secrets: they are visible to
 * anyone using the app, and knowing them gives no access without signing in.
 */
export const CLOUD = {
  apiUrl: 'https://func-lifequest.azurewebsites.net/api/data',
  tenantId: '146a9cf7-e836-49b9-a062-8807d618194c',
  clientId: '3612bcfa-f5ad-4ea7-9837-2fb25ef0b6ce',
  authority: 'https://lifequestlogin.ciamlogin.com/146a9cf7-e836-49b9-a062-8807d618194c',
  scopes: ['openid', 'offline_access', 'email', 'api://3612bcfa-f5ad-4ea7-9837-2fb25ef0b6ce/data.readwrite'],
} as const;

/** The sign-in service's endpoints (static, so signing in needs no discovery request first). */
export const DISCOVERY = {
  authorizationEndpoint: `${CLOUD.authority}/oauth2/v2.0/authorize`,
  tokenEndpoint: `${CLOUD.authority}/oauth2/v2.0/token`,
  endSessionEndpoint: `${CLOUD.authority}/oauth2/v2.0/logout`,
};
