/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as analytics from "../analytics.js";
import type * as apiKeys from "../apiKeys.js";
import type * as apiPublic from "../apiPublic.js";
import type * as auth from "../auth.js";
import type * as authCrypto from "../authCrypto.js";
import type * as authImport from "../authImport.js";
import type * as availability from "../availability.js";
import type * as avatars from "../avatars.js";
import type * as billing from "../billing.js";
import type * as bookings from "../bookings.js";
import type * as branding from "../branding.js";
import type * as calendarFeed from "../calendarFeed.js";
import type * as companies from "../companies.js";
import type * as companiesBackfill from "../companiesBackfill.js";
import type * as companyAnalytics from "../companyAnalytics.js";
import type * as companyBranding from "../companyBranding.js";
import type * as companyDomains from "../companyDomains.js";
import type * as contacts from "../contacts.js";
import type * as crons from "../crons.js";
import type * as domains from "../domains.js";
import type * as google from "../google.js";
import type * as http from "../http.js";
import type * as lib_apiAuth from "../lib/apiAuth.js";
import type * as lib_apns from "../lib/apns.js";
import type * as lib_appleIdentity from "../lib/appleIdentity.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_authRedirect from "../lib/authRedirect.js";
import type * as lib_brand from "../lib/brand.js";
import type * as lib_companyNames from "../lib/companyNames.js";
import type * as lib_effects from "../lib/effects.js";
import type * as lib_emails from "../lib/emails.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_googleAccess from "../lib/googleAccess.js";
import type * as lib_googleApi from "../lib/googleApi.js";
import type * as lib_icalFeed from "../lib/icalFeed.js";
import type * as lib_ids from "../lib/ids.js";
import type * as lib_limits from "../lib/limits.js";
import type * as lib_locations from "../lib/locations.js";
import type * as lib_meetingSlugs from "../lib/meetingSlugs.js";
import type * as lib_plan from "../lib/plan.js";
import type * as lib_rateLimit from "../lib/rateLimit.js";
import type * as lib_reminderEmail from "../lib/reminderEmail.js";
import type * as lib_reminderWindow from "../lib/reminderWindow.js";
import type * as lib_rsvpWindow from "../lib/rsvpWindow.js";
import type * as lib_serialize from "../lib/serialize.js";
import type * as lib_serverSecret from "../lib/serverSecret.js";
import type * as lib_videoLink from "../lib/videoLink.js";
import type * as lib_workspaces from "../lib/workspaces.js";
import type * as lib_zoned from "../lib/zoned.js";
import type * as lib_zones from "../lib/zones.js";
import type * as maintenance from "../maintenance.js";
import type * as meetingTypes from "../meetingTypes.js";
import type * as notifications from "../notifications.js";
import type * as platformSettings from "../platformSettings.js";
import type * as profiles from "../profiles.js";
import type * as publicBooking from "../publicBooking.js";
import type * as push from "../push.js";
import type * as pushNode from "../pushNode.js";
import type * as reminders from "../reminders.js";
import type * as rsvp from "../rsvp.js";
import type * as teams from "../teams.js";
import type * as testCleanup from "../testCleanup.js";
import type * as verify from "../verify.js";
import type * as webhooks from "../webhooks.js";
import type * as whoami from "../whoami.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  analytics: typeof analytics;
  apiKeys: typeof apiKeys;
  apiPublic: typeof apiPublic;
  auth: typeof auth;
  authCrypto: typeof authCrypto;
  authImport: typeof authImport;
  availability: typeof availability;
  avatars: typeof avatars;
  billing: typeof billing;
  bookings: typeof bookings;
  branding: typeof branding;
  calendarFeed: typeof calendarFeed;
  companies: typeof companies;
  companiesBackfill: typeof companiesBackfill;
  companyAnalytics: typeof companyAnalytics;
  companyBranding: typeof companyBranding;
  companyDomains: typeof companyDomains;
  contacts: typeof contacts;
  crons: typeof crons;
  domains: typeof domains;
  google: typeof google;
  http: typeof http;
  "lib/apiAuth": typeof lib_apiAuth;
  "lib/apns": typeof lib_apns;
  "lib/appleIdentity": typeof lib_appleIdentity;
  "lib/auth": typeof lib_auth;
  "lib/authRedirect": typeof lib_authRedirect;
  "lib/brand": typeof lib_brand;
  "lib/companyNames": typeof lib_companyNames;
  "lib/effects": typeof lib_effects;
  "lib/emails": typeof lib_emails;
  "lib/errors": typeof lib_errors;
  "lib/googleAccess": typeof lib_googleAccess;
  "lib/googleApi": typeof lib_googleApi;
  "lib/icalFeed": typeof lib_icalFeed;
  "lib/ids": typeof lib_ids;
  "lib/limits": typeof lib_limits;
  "lib/locations": typeof lib_locations;
  "lib/meetingSlugs": typeof lib_meetingSlugs;
  "lib/plan": typeof lib_plan;
  "lib/rateLimit": typeof lib_rateLimit;
  "lib/reminderEmail": typeof lib_reminderEmail;
  "lib/reminderWindow": typeof lib_reminderWindow;
  "lib/rsvpWindow": typeof lib_rsvpWindow;
  "lib/serialize": typeof lib_serialize;
  "lib/serverSecret": typeof lib_serverSecret;
  "lib/videoLink": typeof lib_videoLink;
  "lib/workspaces": typeof lib_workspaces;
  "lib/zoned": typeof lib_zoned;
  "lib/zones": typeof lib_zones;
  maintenance: typeof maintenance;
  meetingTypes: typeof meetingTypes;
  notifications: typeof notifications;
  platformSettings: typeof platformSettings;
  profiles: typeof profiles;
  publicBooking: typeof publicBooking;
  push: typeof push;
  pushNode: typeof pushNode;
  reminders: typeof reminders;
  rsvp: typeof rsvp;
  teams: typeof teams;
  testCleanup: typeof testCleanup;
  verify: typeof verify;
  webhooks: typeof webhooks;
  whoami: typeof whoami;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
