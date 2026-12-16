import type { AbstractIntlMessages } from "next-intl";
import {getRequestConfig} from 'next-intl/server';
import { routing } from "./routing.config";
import { messagesFor } from "./locale-messages";
 
export default getRequestConfig(async ({requestLocale}) => {
  // This typically corresponds to the `[locale]` segment.
  let locale = await requestLocale;
 
  // Ensure that a valid locale is used
  if (!locale || !(routing.locales as readonly string[]).includes(locale)) {
    locale = routing.defaultLocale;
  }
 
  return {
    locale,
    /* The normalized catalog (gaps filled from English), the same one the client
       providers use. The raw per-locale JSON made every server-side
       getTranslations() throw MISSING_MESSAGE for a key a locale has not been
       given yet (e.g. Navbar.profile in `ur`) and render the key path instead of text. */
    messages: messagesFor(locale) as unknown as AbstractIntlMessages
  };
});