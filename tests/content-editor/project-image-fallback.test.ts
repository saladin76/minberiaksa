import assert from "node:assert/strict";
import { test } from "node:test";
import { selectProjectImages, projectImageAttempts, publicCampaignImage, publicCampaignImages, PUBLIC_CAMPAIGN_IMAGE_PLACEHOLDER } from "../../lib/minbar/project-image-fallback";

test("localized cover keeps the campaign's original cover as a fallback", () => {
  const media = selectProjectImages("https://example.com/tr-cover.jpg", [
    "https://example.com/original.jpg",
    "https://example.com/gallery.jpg",
  ]);
  assert.equal(media.cover, "https://example.com/tr-cover.jpg");
  assert.deepEqual(media.images, [
    "https://example.com/tr-cover.jpg",
    "https://example.com/gallery.jpg",
  ]);
  assert.deepEqual(media.coverFallbacks, [
    "https://example.com/original.jpg",
    "https://example.com/gallery.jpg",
  ]);
});

test("untranslated project keeps cover and gallery without duplicates", () => {
  const media = selectProjectImages(null, [
    " https://example.com/cover.jpg ",
    "https://example.com/cover.jpg",
    "https://example.com/second.jpg",
  ]);
  assert.deepEqual(media.images, ["https://example.com/cover.jpg", "https://example.com/second.jpg"]);
  assert.deepEqual(media.coverFallbacks, ["https://example.com/second.jpg"]);
});

test("an optimized Cloudinary image retries the original before another photo", () => {
  const original = "https://res.cloudinary.com/demo/image/upload/v1/water.jpg";
  const second = "https://example.com/other.jpg";
  const attempts = projectImageAttempts([original, second, original], 360);
  assert.match(attempts[0].src, /f_auto,q_auto,c_limit,w_/);
  assert.equal(attempts[1].src, original);
  assert.equal(attempts[2].src, second);
  assert.equal(attempts.length, 3);
});

test("missing images do not produce broken requests", () => {
  assert.deepEqual(projectImageAttempts([null, "", "   "], 360), []);
  assert.deepEqual(selectProjectImages(null, []), { cover: null, images: [], coverFallbacks: [] });
});


test("retired Cloudinary photos are not exposed as gallery slides or image attempts", () => {
  const old = "https://res.cloudinary.com/idhqsozi/image/upload/v1234/dead.jpg";
  const current = "https://res.cloudinary.com/z9drzccl/image/upload/v9999/recovered.jpg";
  const media = selectProjectImages(old, [old, current]);
  assert.equal(media.cover, current);
  assert.deepEqual(media.images, [current]);
  assert.deepEqual(media.coverFallbacks, []);
  assert.deepEqual(projectImageAttempts([old], 360), []);
  assert.equal(projectImageAttempts([current], 360).length, 2);
});

test("all retired photos render an empty-media state without mutating CMS URLs", () => {
  const old = "https://res.cloudinary.com/idhqsozi/image/upload/v1/old.jpg";
  const originals = [old];
  assert.deepEqual(selectProjectImages(old, originals), {
    cover: null, images: [], coverFallbacks: [],
  });
  assert.deepEqual(originals, [old]);
});


test("legacy campaign cards, cart thumbnails and share previews choose the first usable same-campaign image", () => {
  const old = "https://res.cloudinary.com/idhqsozi/image/upload/v1/lost.jpg";
  const saved = "https://res.cloudinary.com/replacement/image/upload/v2/actual.jpg";
  const urls = [old, saved, saved];
  assert.deepEqual(publicCampaignImages(urls), [saved]);
  assert.equal(publicCampaignImage(urls), saved);
  assert.deepEqual(urls, [old, saved, saved]);
});

test("legacy campaigns with no recoverable image use only the neutral local institution mark", () => {
  const old = "https://res.cloudinary.com/idhqsozi/image/upload/v1/lost.jpg";
  assert.deepEqual(publicCampaignImages([old]), []);
  assert.equal(publicCampaignImage([old]), PUBLIC_CAMPAIGN_IMAGE_PLACEHOLDER);
  assert.equal(publicCampaignImage([]), "/minbar/assets/logo-mark.png");
});

test("an image an editor just uploaded is never hidden by the retired-tenant filter", () => {
  /* The bug this guards against, found 2026-12-22: the filter named the tenant
     `/api/upload` writes to, so every photo an editor added was stripped before
     it could be rendered, while the genuinely disabled tenant's URLs were still
     requested and broke. Both halves showed the same empty gallery, so adding a
     new image looked like it changed nothing.

     These are the three newest campaign photos on the live site, verified to
     answer 200 image/jpeg. Whatever tenant uploads go to must pass through. */
  const justUploaded = [
    "https://res.cloudinary.com/z9drzccl/image/upload/v1797850470/campaigns/oeci53vxo0w9bceikulz.jpg",
    "https://res.cloudinary.com/z9drzccl/image/upload/v1797850498/campaigns/n5ces900ynimmxvzrs8p.jpg",
    "https://res.cloudinary.com/z9drzccl/image/upload/v1797850511/campaigns/a9r9ec5gbiezmzgvcdti.jpg",
  ];
  assert.deepEqual(publicCampaignImages(justUploaded), justUploaded);
  assert.equal(publicCampaignImage(justUploaded), justUploaded[0]);

  const media = selectProjectImages(null, justUploaded);
  assert.equal(media.cover, justUploaded[0]);
  assert.deepEqual(media.images, justUploaded, "all three must be offered as slides");
  assert.ok(projectImageAttempts(justUploaded, 760).length >= justUploaded.length);
});

test("the disabled tenant is the one that is actually disabled", () => {
  /* `idhqsozi` answers 401 "cloud_name idhqsozi is disabled" for every asset.
     Check a tenant with:
       curl -sI https://res.cloudinary.com/<cloud>/image/upload/v1/probe.jpg
     404 means it serves, 401 means it does not. */
  const disabled = "https://res.cloudinary.com/idhqsozi/image/upload/v1794039037/minberiaksa/drive-recovery-20261107/drive-x.jpg";
  assert.deepEqual(publicCampaignImages([disabled]), []);
  assert.deepEqual(projectImageAttempts([disabled], 760), []);
});

test("a project left with nothing but disabled images falls back to the brand mark, not a broken picture", () => {
  /* Eight projects were in this state on 2026-12-22. A donor should see the
     institution's mark rather than a torn-image icon on the hero. */
  const dead = [
    "https://res.cloudinary.com/idhqsozi/image/upload/v1/a.jpg",
    "https://res.cloudinary.com/idhqsozi/image/upload/v1/b.jpg",
  ];
  assert.equal(publicCampaignImage(dead), PUBLIC_CAMPAIGN_IMAGE_PLACEHOLDER);
  assert.deepEqual(selectProjectImages(dead[0], dead), { cover: null, images: [], coverFallbacks: [] });
});

test("a live tenant's images survive alongside dead ones, in order", () => {
  /* gaza-food-parcels on 2026-12-22: four disabled Cloudinary URLs and one
     Google Drive thumbnail that still answers 200. The Drive one must become
     the cover rather than the gallery going empty. */
  const dead = "https://res.cloudinary.com/idhqsozi/image/upload/v1/gone.jpg";
  const drive = "https://drive.google.com/thumbnail?id=1cuaNUr0YAgACFmRPN4PqRe7NqQa8Dn1n&sz=w1600";
  const media = selectProjectImages(null, [dead, dead, drive]);
  assert.equal(media.cover, drive);
  assert.deepEqual(media.images, [drive]);
});
