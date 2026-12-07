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
export type MetaRenderProduct = { name?: string; price?: string; image: MetaRenderImage; link?: string };
export type MetaRender = {
  kind: "meta";
  mediaType: "image" | "video" | "carousel" | "collection";
  catalog?: boolean;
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
  verticalCards?: MetaRenderCard[];
  products?: MetaRenderProduct[];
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

const CANVAS = /^https?:\/\/(www\.)?(fb\.com|facebook\.com)\/canvas_doc\//i;

function productSetOf(creative: Row): string | undefined {
  const story = obj(creative.object_story_spec), feed = obj(creative.asset_feed_spec);
  return str(creative.product_set_id, obj(story.link_data).product_set_id, obj(story.template_data).product_set_id, feed.product_set_id);
}

export function metaRenderNeeds(creative: Row): { hashes: string[]; videoIds: string[]; pageId?: string; instagramId?: string; productSetId?: string } {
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
    videoIds: [...videoIds].slice(0, 10),
    pageId: str(story.page_id, creative.actor_id),
    instagramId: str(story.instagram_user_id, creative.instagram_user_id),
    productSetId: productSetOf(creative),
  };
}

export type MetaRenderLookups = {
  products?: MetaRenderProduct[];
  images: Map<string, MetaRenderImage>;
  videos: Map<string, MetaRenderImage>;
  page?: Row | null;
  instagram?: Row | null;
};

export function metaRender(creative: Row, look: MetaRenderLookups): MetaRender | null {
  const story = obj(creative.object_story_spec), feed = obj(creative.asset_feed_spec);
  const link = obj(story.link_data), video = obj(story.video_data), photo = obj(story.photo_data), template = obj(story.template_data);
  const products = (look.products ?? []).slice(0, 10);
  const collection = [link, video].some((r) => Array.isArray(r.retailer_item_ids) || CANVAS.test(str(r.link, obj(obj(r.call_to_action).value).link) ?? ""));
  if (Object.keys(template).length || link.product_set_id || feed.product_set_id || (creative.product_set_id && !collection)) return catalogRender(creative, template, feed, products, look);
  const thumb = metaFileImage(creative.thumbnail_url) ?? metaFileImage(creative.image_url);
  const media = (r: Row, fallback?: MetaRenderImage): MetaRenderMedia | undefined => {
    const videoId = str(r.video_id);
    const hash = str(r.image_hash, r.hash, videoId ? r.thumbnail_hash : undefined);
    const image = (videoId ? look.videos.get(videoId) : undefined) ?? (hash ? look.images.get(hash) : undefined)
      ?? metaFileImage(r.image_url) ?? metaFileImage(r.picture) ?? metaFileImage(r.thumbnail_url) ?? fallback;
    if (!image) return undefined;
    return videoId ? { kind: "video", image, videoId } : { kind: "image", image };
  };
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
    const byLabel = (list: unknown) => {
      const out = new Map<string, Row>();
      for (const r of rows(list)) for (const l of rows(r.adlabels)) { const id = str(l.id); if (id) out.set(id, r); }
      return out;
    };
    const titles = byLabel(feed.titles), descriptions = byLabel(feed.descriptions), links = byLabel(feed.link_urls);
    const labelOf = (r: unknown) => str(obj(r).id) ?? "";
    const verticalRule = rules.find(isVertical), feedRule = rules.find((r) => !isVertical(r));
    const carousels = byLabel(feed.carousels);
    const carouselOf = (r?: Row) => r ? carousels.get(labelOf(r.carousel_label)) : undefined;
    const formats = Array.isArray(feed.ad_formats) ? feed.ad_formats.map(String) : [];
    const cardsOf = (carousel: Row | undefined, fallback: boolean): MetaRenderCard[] => {
      const children = rows(carousel?.child_attachments);
      const parts = children.length
        ? children.map((c) => ({ source: labelled.get(labelOf(c.video_label)) ?? labelled.get(labelOf(c.image_label)), title: titles.get(labelOf(c.title_label)), description: descriptions.get(labelOf(c.description_label)), link: links.get(labelOf(c.link_url_label)) }))
        : fallback ? [...videos, ...images].map((source) => ({ source, title: undefined, description: undefined, link: undefined })) : [];
      return parts.slice(0, 10).flatMap((p) => {
        const m = p.source ? media(p.source) : undefined;
        return m ? [{ media: m, headline: str(p.title?.text), description: str(p.description?.text), link: str(p.link?.website_url) }] : [];
      });
    };
    const feedCarousel = carouselOf(rules.find((r) => !isVertical(r) && carouselOf(r))) ?? rows(feed.carousels)[0];
    if (feedCarousel || formats.includes("CAROUSEL")) {
      render.mediaType = "carousel";
      render.cards = cardsOf(feedCarousel, true);
      const verticalCarousel = carouselOf(rules.find((r) => isVertical(r) && carouselOf(r)));
      const vertical = verticalCarousel && verticalCarousel !== feedCarousel ? cardsOf(verticalCarousel, false) : [];
      if (vertical.length > 1) render.verticalCards = vertical;
    }
    const feedSource = (feedRule && ruleMedia(feedRule)) ?? videos[0] ?? images[0];
    const verticalSource = verticalRule && ruleMedia(verticalRule);
    render.feed = render.cards[0]?.media ?? (feedSource ? media(feedSource, thumb) : thumb ? { kind: "image", image: thumb } : undefined);
    render.vertical = render.cards.length ? undefined : verticalSource && verticalSource !== feedSource ? media(verticalSource) : undefined;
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
  if (render.mediaType === "carousel" && render.cards.length < 2) render.mediaType = "image";
  if (render.feed?.kind === "video" && render.mediaType !== "carousel") render.mediaType = "video";
  if (collection) {
    render.mediaType = "collection";
    if (products.length) render.products = products.slice(0, 4);
    if (render.link && CANVAS.test(render.link)) render.link = undefined;
  }
  return withIdentity(render, look);
}

function withIdentity(render: MetaRender, look: MetaRenderLookups): MetaRender {
  render.domain = domainOf(render.link);
  const page = obj(look.page), ig = obj(look.instagram);
  const pageName = str(page.name), pageAvatar = metaFileImage(obj(obj(page.picture).data).url)?.url;
  if (pageName || pageAvatar) render.page = { name: pageName, avatar: pageAvatar };
  const igName = str(ig.username), igAvatar = metaFileImage(ig.profile_pic)?.url;
  if (igName || igAvatar) render.instagram = { username: igName, avatar: igAvatar };
  return render;
}

function catalogRender(creative: Row, template: Row, feed: Row, products: MetaRenderProduct[], look: MetaRenderLookups): MetaRender | null {
  if (!products.length) return null;
  const render: MetaRender = {
    kind: "meta", mediaType: products.length > 1 ? "carousel" : "image", catalog: true,
    cards: products.map((p) => ({ media: { kind: "image", image: p.image }, headline: p.name, description: p.price, link: p.link })),
    variants: { primaryTexts: texts(feed.bodies).slice(0, 5), headlines: [], descriptions: [], media: products.length },
  };
  render.feed = render.cards[0].media;
  render.primaryText = str(template.message, creative.body, render.variants.primaryTexts[0]);
  render.headline = products[0].name;
  render.description = products[0].price;
  render.link = str(template.link, creative.link_url, products[0].link);
  render.callToAction = cta(template) ?? ctaLabel(creative.call_to_action_type);
  return withIdentity(render, look);
}

const cta = (r: Row) => ctaLabel(obj(r.call_to_action).type);

export const META_PRODUCT_FIELDS = "id,name,price,sale_price,url,image_cdn_urls";

export function metaProductsFrom(result: unknown): MetaRenderProduct[] {
  return rows(obj(result).data).flatMap((r) => {
    const urls = Object.values(obj(r.image_cdn_urls)).filter((u): u is string => typeof u === "string");
    const image = urls.map((u) => metaFileImage(u)).find((i): i is MetaRenderImage => !!i);
    if (!image) return [];
    const link = str(r.url);
    return [{ name: str(r.name), price: str(r.sale_price, r.price), image, ...(link && /^https?:/i.test(link) ? { link } : {}) }];
  }).slice(0, 10);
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
