import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { imageUrl } from "../../lib/minbar/image-url";

const read = (p: string) => readFileSync(p, "utf8");

test("a second save from the same open project page is not mistaken for a colleague's edit", () => {
  const guard = read("components/dashboard/content-editor/SettingsWriteGuard.tsx");
  // The version sent is the latest known one, and a successful save's answer updates it.
  assert.match(guard, /config\.data = \{ \.\.\.config\.data, expectedEditorVersion: current\.current \};/);
  assert.match(guard, /if \(ours\(result\.config\) && typeof next === "string" && next\) current\.current = next;/);
  assert.match(guard, /useEffect\(\(\) => \{ current\.current = version; \}, \[version\]\);/);
  // The project save answers with the new version; the other three editors refresh the page instead.
  assert.match(read("app/api/campaigns/[id]/route.ts"), /select: \{\s*id: true,\s*\/\/[^\n]*\n\s*editorVersion: true,/);
});

test("unsaved edits are protected on reload, close and dashboard links, on the project and category pages too", () => {
  const hook = read("hooks/useDashboardUnsavedChanges.ts");
  assert.match(hook, /document\.addEventListener\("click", leave, true\);/);
  assert.match(hook, /document\.removeEventListener\("click", leave, true\);/);
  assert.match(hook, /if \(!link \|\| link\.target === "_blank" \|\| link\.hasAttribute\("download"\)\) return;/);
  assert.match(hook, /to\.origin !== window\.location\.origin/);
  const project = read("app/(dashboard)/dashboard/campaigns/settings/[id]/page.tsx");
  assert.match(project, /useDashboardUnsavedChanges\(form\.formState\.isDirty\);/);
  assert.match(project, /toast\.success\(dt\("تم تحديث المشروع بنجاح"\)\);\s*\/\/[^\n]*\n\s*form\.reset\(values\);/);
  const category = read("app/(dashboard)/dashboard/categories/settings/[id]/page.tsx");
  assert.match(category, /useDashboardUnsavedChanges\(form\.formState\.isDirty\);/);
  assert.match(category, /form\.reset\(form\.getValues\(\)\);\s*router\.refresh\(\);/);
});

test("list thumbnails ask for a thumbnail, not the original upload", () => {
  // A 64 px thumbnail of a Cloudinary original: 128 px for a sharp 2x screen, automatic format and quality.
  assert.equal(imageUrl("https://res.cloudinary.com/demo/image/upload/v1/folder/photo.jpg", 64), "https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,c_limit,w_128/v1/folder/photo.jpg");
  assert.equal(imageUrl("https://drive.google.com/thumbnail?id=abc_DEF-1&sz=w1600", 64), "https://lh3.googleusercontent.com/d/abc_DEF-1=w128-rw");
  // A host that cannot be resized is left as it is: a large image is better than a broken one.
  assert.equal(imageUrl("https://example.org/a.jpg", 64), "https://example.org/a.jpg");
  assert.match(read("components/dashboard/content-editor/CampaignWorkspaceList.tsx"), /<Image src=\{imageUrl\(row\.image, 64\)\}/);
  assert.match(read("app/(dashboard)/dashboard/categories/page.tsx"), /src=\{imageUrl\(category\.image, 40\)\}/);
  assert.match(read("app/(dashboard)/dashboard/super-categories/page.tsx"), /src=\{imageUrl\(r\.heroImage, 64\)\}/);
});

test("lists do not carry bodies they never draw", () => {
  const posts = read("app/api/posts/route.ts");
  assert.match(posts, /const listOnly = params\.get\('list'\) === '1';/);
  assert.equal(posts.match(/content: !listOnly,/g)?.length, 2);
  assert.match(read("app/(dashboard)/dashboard/blog/page.tsx"), /params: \{ locale: lang, limit: 500, list: 1 \}/);
  const all = read("app/api/campaigns/all/route.ts");
  assert.match(all, /description: !brief,/);
  assert.match(all, /description: brief \? "" : tCampaign\?\.description \|\| campaign\.description,/);
  assert.match(read("app/(dashboard)/dashboard/monthly/page.tsx"), /isActiveFalse=true&brief=1/);
  assert.match(read("app/(dashboard)/dashboard/referrals/[id]/page.tsx"), /isActiveFalse=true&brief=1/);
});

test("a campaign and the super-categories that feature it link to each other", () => {
  const route = read("app/api/campaigns/[id]/route.ts");
  // Only the dashboard's own fresh=1 read pays for the reverse lookup; the cached public
  // response (what most traffic hits) does no extra query and carries an empty array.
  assert.match(route, /wantsFresh\s*\n\s*\? prisma\.superCategoryItem\.findMany\(\{\s*\n\s*where: \{ kind: "CAMPAIGN", refId: realId \},/);
  assert.match(route, /featuredIn: featuredIn\.map\(\(row\) => row\.superCategory\),/);

  const campaignPage = read("app/(dashboard)/dashboard/campaigns/settings/[id]/page.tsx");
  assert.match(campaignPage, /setFeaturedIn\(Array\.isArray\(campaign\.featuredIn\) \? campaign\.featuredIn : \[\]\);/);
  assert.match(campaignPage, /href=\{`\/dashboard\/content\/super-categories\/\$\{row\.id\}`\}/);

  const picker = read("app/(dashboard)/dashboard/super-categories/_components/ContentPicker.tsx");
  assert.match(picker, /editHref\?: \(id: string\) => string;/);
  assert.match(picker, /option && editHref \? \(/);
  const form = read("app/(dashboard)/dashboard/super-categories/_components/SuperCategoryForm.tsx");
  assert.match(form, /editHref=\{kind === 'CAMPAIGN' \? \(id\) => `\/dashboard\/campaigns\/edit\/\$\{id\}` : undefined\}/);
});

test("every mobile tap target on the projects list clears the ~32px floor the live audit flagged", () => {
  const list = read("components/dashboard/content-editor/CampaignWorkspaceList.tsx");
  // Every `btn`-class control (bulk actions, pagination, "edit") is at least 40px tall.
  assert.match(list, /const btn =\s*\n\s*"inline-flex min-h-10 items-center/);
  // The row checkbox stays visually 20px but its tap area is padded out to 40px.
  assert.match(list, /<span className="-ms-2 -mt-2 inline-flex shrink-0 items-center justify-center p-2\.5"><input type="checkbox" className="h-5 w-5"/);
  // The saved-view "load" and "delete" controls had no floor at all before this fix.
  assert.match(list, /className="inline-flex min-h-10 items-center px-3 py-2 text-xs"/);
  assert.match(list, /className="inline-flex min-h-10 min-w-10 items-center justify-center px-2 text-slate-400"/);
});

test("hiding a project names the recurring plans that still charge for it; figures use one digit system", () => {
  const route = read("app/api/admin/content-editor/[kind]/workspace-list/route.ts");
  assert.match(route, /subscription: \{ is: \{ status: \{ in: \["ACTIVE", "PAUSED", "PAYMENT_FAILED"\] \} \} \}/);
  assert.match(route, /activePlans: plansOf\.get\(row\.id\)\?\.size \?\? 0,/);
  const list = read("components/dashboard/content-editor/CampaignWorkspaceList.tsx");
  assert.match(list, /const funded = action === "disable" \|\| action === "archive" \? rows\.filter\(\(row\) => picked\.has\(row\.id\) && \(row\.activePlans \?\? 0\) > 0\) : \[\];/);
  assert.match(read("components/dashboard/content-editor/ContentMetricStrip.tsx"), /item\.value\.toLocaleString\("en-US"\)/);
});

test("the public catalogue bar groups regions, dedicated pages and campaigns instead of one flat row of pills", () => {
  const page = read("components/minbar/projects/ProjectsPage.tsx");
  const css = read("styles/minbar/minbar.css");
  // Regions filter in place inside the segmented control; pages are links on their own row; campaigns are gold chips.
  assert.match(page, /const regions = categories\.filter\(c => !c\.href\)/);
  // In production every major project carries a link to its own page (lib/minbar/project-filters.ts), so the gold chip is a link.
  assert.match(page, /const campaigns = categories\.filter\(c => c\.href && c\.kind === "programme"\)/);
  assert.match(page, /const pages = categories\.filter\(c => c\.href && c\.kind !== "programme"\)/);
  assert.match(read("lib/minbar/project-filters.ts"), /kind: "programme" as const,[^}]*href: miaPath\("projectDetail"/);
  assert.match(page, /id="proj-filters">\s*\{regions\.map\(\(c\) => filterButton\(c, "proj-cat"\)\)\}/);
  assert.match(page, /className="proj-progs">[\s\S]*<Link key=\{c\.key\} href=\{c\.href!\}[\s\S]*className="proj-prog"/);
  assert.match(page, /className="proj-camps">[\s\S]*<Link key=\{c\.key\} href=\{c\.href!\} prefetch=\{false\} data-filter-key=\{c\.key\} className="proj-camp"/);
  // The hero above the bar is untouched by this change.
  assert.match(page, /<ProjectsHero slides=\{slides\} \/>/);
  // Phone: both rows scroll sideways, 44px targets, campaigns full width under the card.
  const bar = css.slice(css.indexOf("Projects catalogue filter bar, restructured"));
  assert.match(bar, /@media \(max-width: 760px\)[\s\S]*\.proj-bar #proj-filters > \.proj-cat \{ height: 44px !important/);
  assert.match(bar, /\.proj-prog \{ flex: 0 0 auto; min-height: 44px/);
  assert.match(bar, /\.proj-camp \{ width: 100%; justify-content: center; height: 44px/);
});
