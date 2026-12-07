import { attributionText, resolveDonationSourceSignals } from "./source-signals";

/**
 * Where a Meta-ad donation sits in Ads Manager: campaign, ad set and ad, each with
 * the name the link carried and — when the link carried one — its numeric id.
 *
 * The ad accounts use several URL-parameter templates. Some put the ad set id in
 * utm_term, some put ids where a name belongs, and several write the ad set's name
 * into utm_campaign, so the "campaign" shown beside a donation is not always a
 * campaign in Ads Manager. Ids are exact whatever the template, so they are what
 * the dashboard offers for the search. Display only: nothing here changes how a
 * donation is attributed or which conversions are sent.
 */
export interface MetaAdLevel { id: string | null; name: string | null }
export interface MetaAdReference { campaign: MetaAdLevel; adset: MetaAdLevel; ad: MetaAdLevel }

/** Meta object ids are long decimal numbers; a campaign called "2026" is not one. */
const META_ID = /^\d{14,20}$/;
const MARKS = /[‎‏‪-‮⁦-⁩]/g;

function level(attr: Record<string, unknown>, idKeys: string[], nameKeys: string[], utmKey: string): MetaAdLevel {
  const read = (key: string) => attributionText(attr[key])?.replace(MARKS, "").trim() || null;
  const utm = read(utmKey);
  const id = [...idKeys.map(read), utm].find((value): value is string => !!value && META_ID.test(value)) ?? null;
  const name = [...nameKeys.map(read), utm].find((value): value is string => !!value && !META_ID.test(value)) ?? null;
  return { id, name };
}

export function metaAdReference(attribution: Record<string, unknown> | null | undefined): MetaAdReference | null {
  const attr = attribution ?? {};
  if (resolveDonationSourceSignals(attr).platform !== "meta") return null;
  const reference: MetaAdReference = {
    campaign: level(attr, ["campaign_id"], ["campaign_name"], "utm_campaign"),
    adset: level(attr, ["adset_id", "ad_group_id"], ["adset_name", "ad_group_name"], "utm_term"),
    ad: level(attr, ["ad_id"], ["ad_name"], "utm_content"),
  };
  // Without an id there is nothing exact to search for; the plain fields already show the names.
  return reference.campaign.id || reference.adset.id || reference.ad.id ? reference : null;
}
