export function instagramInsightMetrics(media: Record<string, unknown>): string[] {
  const type = media.media_type;
  const product = media.media_product_type;
  if (product === "STORY") return ["views", "reach"];
  const feed = ["views", "reach", "likes", "comments", "saved", "shares", "total_interactions"];
  if (product === "REELS" && type === "VIDEO") {
    return [...feed, "ig_reels_video_view_total_time", "ig_reels_avg_watch_time"];
  }
  if (type === "IMAGE" || type === "CAROUSEL_ALBUM") return feed;
  return ["reach"];
}
