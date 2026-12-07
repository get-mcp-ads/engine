type Row = Record<string, unknown>;
const obj = (v: unknown): Row => v && typeof v === "object" && !Array.isArray(v) ? v as Row : {};
const rows = (v: unknown): Row[] => Array.isArray(v) ? v.map(obj) : [];
const str = (...vs: unknown[]): string | undefined => {
  for (const v of vs) if (typeof v === "string" && v.trim() && !v.includes("{{")) return v.trim();
  return undefined;
};
const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

export type MetaRenderImage = { url: string; width?: number; height?: number };
export type MetaRenderMedia = { kind: "image" | "video"; image?: MetaRenderImage; videoId?: string };
export type MetaRenderCard = { media: MetaRenderMedia; headline?: string; description?: string; link?: string };
export type MetaRender = {
  kind: "meta";
  mediaType: "image" | "video" | "carousel";
  page?: { name?: string; avatar?: string };
  instagram?: { username?: string; avatar?: string };
  primaryText?: string;
  headline?: string;
  description?: string;
  link?: string;
  domain?: string;
  callToAction?: string;
  feed?: MetaRenderMedia;
  vertical?: MetaRenderMedia;
  cards: MetaRenderCard[];
  variants: { primaryTexts: string[]; headlines: string[]; descriptions: string[]; media: number };
};

export const META_RENDER_CREATIVE_FIELDS = "id,body,title,image_url,image_hash,video_id,thumbnail_url,link_url,call_to_action_type,object_story_spec,asset_feed_spec,actor_id,instagram_user_id,product_set_id";

const VERTICAL = /story|reels/i;

export function metaFileImage(url: unknown, width?: unknown, height?: unknown): MetaRenderImage | undefined {
  if (typeof url !== "string") return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !parsed.hostname.endsWith(".fbcdn.net")) return undefined;
    return { url: parsed.toString(), width: num(width), height: num(height) };
  } catch {
    return undefined;
  }
}

export function ctaLabel(value: unknown): string | undefined {
  const raw = str(value);
  if (!raw || /^(NO_BUTTON|UNSPECIFIED|NONE)$/.test(raw)) return undefined;
  return raw.toLowerCase().split("_").join(" ").replace(/^./, (c) => c.toUpperCase());
}

function domainOf(link?: string): string | undefined {
  if (!link) return undefined;
  try { return new URL(link).hostname.replace(/^www\./, ""); } catch { return undefined; }
}

const texts = (list: unknown): string[] => [...new Set(rows(list).map((r) => str(r.text)).filter((t): t is string => !!t))];

export function metaRenderNeeds(creative: Row): { hashes: string[]; videoIds: string[]; pageId?: string; instagramId?: string } {
  const story = obj(creative.object_story_spec), feed = obj(creative.asset_feed_spec);
  const link = obj(story.link_data), video = obj(story.video_data), photo = obj(story.photo_data);
  const hashes = new Set<string>(), videoIds = new Set<string>();
  const add = (r: Row) => {
    const h = str(r.image_hash, r.hash, r.thumbnail_hash); if (h) hashes.add(h);
    const v = str(r.video_id); if (v) videoIds.add(v);
  };
  [creative, link, video, photo].forEach(add);
  rows(link.child_attachments).forEach(add);
  rows(feed.images).forEach(add);
  rows(feed.videos).forEach(add);
  return {
    hashes: [...hashes].slice(0, 10),
    videoIds: [...videoIds].slice(0, 3),
    pageId: str(story.page_id, creative.actor_id),
    instagramId: str(story.instagram_user_id, creative.instagram_user_id),
  };
}

export type MetaRenderLookups = {
  images: Map<string, MetaRenderImage>;
  videos: Map<string, MetaRenderImage>;
  page?: Row | null;
  instagram?: Row | null;
};

export function metaRender(creative: Row, look: MetaRenderLookups): MetaRender | null {
  const story = obj(creative.object_story_spec), feed = obj(creative.asset_feed_spec);
  const link = obj(story.link_data), video = obj(story.video_data), photo = obj(story.photo_data), template = obj(story.template_data);
  if (creative.product_set_id || link.product_set_id || feed.product_set_id || Object.keys(template).length) return null;
  const thumb = metaFileImage(creative.thumbnail_url) ?? metaFileImage(creative.image_url);
  const media = (r: Row, fallback?: MetaRenderImage): MetaRenderMedia | undefined => {
    const videoId = str(r.video_id);
    const hash = str(r.image_hash, r.hash, videoId ? r.thumbnail_hash : undefined);
    const image = (videoId ? look.videos.get(videoId) : undefined) ?? (hash ? look.images.get(hash) : undefined)
      ?? metaFileImage(r.image_url) ?? metaFileImage(r.picture) ?? metaFileImage(r.thumbnail_url) ?? fallback;
    if (!image) return undefined;
    return videoId ? { kind: "video", image, videoId } : { kind: "image", image };
  };
  const cta = (r: Row) => ctaLabel(obj(r.call_to_action).type);
  const linkOf = (r: Row) => str(r.link, obj(obj(r.call_to_action).value).link);
  const render: MetaRender = { kind: "meta", mediaType: "image", cards: [], variants: { primaryTexts: [], headlines: [], descriptions: [], media: 0 } };

  const children = rows(link.child_attachments);
  if (children.length) {
    render.mediaType = "carousel";
    render.cards = children.slice(0, 10).flatMap((c) => {
      const m = media(c);
      return m ? [{ media: m, headline: str(c.name), description: str(c.description), link: linkOf(c) }] : [];
    });
    render.feed = render.cards[0]?.media;
    render.primaryText = str(link.message, creative.body);
    render.link = str(link.link, creative.link_url);
    render.callToAction = cta(link) ?? ctaLabel(creative.call_to_action_type) ?? cta(children[0]);
  } else if (Object.keys(video).length) {
    render.feed = media(video, thumb);
    render.primaryText = str(video.message, creative.body);
    render.headline = str(video.title, creative.title);
    render.description = str(video.link_description);
    render.link = linkOf(video) ?? str(creative.link_url);
    render.callToAction = cta(video) ?? ctaLabel(creative.call_to_action_type);
  } else if (Object.keys(link).length || Object.keys(photo).length) {
    const base = Object.keys(link).length ? link : photo;
    render.feed = media(base, thumb);
    render.primaryText = str(base.message, base.caption, creative.body);
    render.headline = str(link.name, creative.title);
    render.description = str(link.description);
    render.link = str(link.link, creative.link_url);
    render.callToAction = cta(link) ?? ctaLabel(creative.call_to_action_type);
  } else {
    const images = rows(feed.images), videos = rows(feed.videos);
    const labelled = new Map<string, Row>();
    for (const r of [...images, ...videos]) for (const l of rows(r.adlabels)) { const id = str(l.id); if (id) labelled.set(id, r); }
    const rules = rows(feed.asset_customization_rules).sort((a, b) => (num(a.priority) ?? 99) - (num(b.priority) ?? 99));
    const ruleMedia = (r: Row) => labelled.get(str(obj(r.image_label).id, obj(r.video_label).id) ?? "");
    const isVertical = (r: Row) => {
      const s = obj(r.customization_spec);
      return [s.facebook_positions, s.instagram_positions, s.messenger_positions].some((p) => Array.isArray(p) && p.length > 0 && p.every((x) => VERTICAL.test(String(x))));
    };
    const verticalRule = rules.find(isVertical), feedRule = rules.find((r) => !isVertical(r));
    const feedSource = (feedRule && ruleMedia(feedRule)) ?? videos[0] ?? images[0];
    const verticalSource = verticalRule && ruleMedia(verticalRule);
    render.feed = feedSource ? media(feedSource, thumb) : thumb ? { kind: "image", image: thumb } : undefined;
    render.vertical = verticalSource && verticalSource !== feedSource ? media(verticalSource) : undefined;
    render.variants = {
      primaryTexts: texts(feed.bodies).slice(0, 5),
      headlines: texts(feed.titles).slice(0, 5),
      descriptions: texts(feed.descriptions).slice(0, 5),
      media: images.length + videos.length,
    };
    render.primaryText = render.variants.primaryTexts[0] ?? str(creative.body);
    render.headline = render.variants.headlines[0] ?? str(creative.title);
    render.description = render.variants.descriptions[0];
    render.link = str(...rows(feed.link_urls).map((l) => l.website_url), creative.link_url);
    render.callToAction = ctaLabel(Array.isArray(feed.call_to_action_types) ? feed.call_to_action_types[0] : undefined) ?? ctaLabel(creative.call_to_action_type);
  }
  if (!render.feed && render.cards.length === 0) {
    if (!thumb) return null;
    render.feed = { kind: str(creative.video_id) ? "video" : "image", image: thumb, videoId: str(creative.video_id) };
  }
  if (render.feed?.kind === "video" && render.mediaType !== "carousel") render.mediaType = "video";
  render.domain = domainOf(render.link);
  const page = obj(look.page), ig = obj(look.instagram);
  const pageName = str(page.name), pageAvatar = metaFileImage(obj(obj(page.picture).data).url)?.url;
  if (pageName || pageAvatar) render.page = { name: pageName, avatar: pageAvatar };
  const igName = str(ig.username), igAvatar = metaFileImage(ig.profile_pic)?.url;
  if (igName || igAvatar) render.instagram = { username: igName, avatar: igAvatar };
  return render;
}

export function metaImagesFrom(result: unknown): Map<string, MetaRenderImage> {
  const out = new Map<string, MetaRenderImage>();
  for (const r of rows(obj(result).data)) {
    const hash = str(r.hash), image = metaFileImage(r.url, r.width, r.height) ?? metaFileImage(r.permalink_url, r.width, r.height);
    if (hash && image) out.set(hash, image);
  }
  return out;
}

export function metaVideoCover(result: unknown): MetaRenderImage | undefined {
  const node = obj(result);
  const thumbs = rows(obj(node.thumbnails).data)
    .map((t) => ({ t, image: metaFileImage(t.uri, t.width, t.height) }))
    .filter((x): x is { t: Row; image: MetaRenderImage } => !!x.image)
    .sort((a, b) => Number(b.t.is_preferred === true) - Number(a.t.is_preferred === true) || (b.image.width ?? 0) - (a.image.width ?? 0));
  return thumbs[0]?.image ?? metaFileImage(node.picture);
}
