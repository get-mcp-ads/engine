import { redirect } from "next/navigation";

export default function MicrosoftPreviewRedirect() {
  redirect("/dashboard/sources?source=bing_ads");
}
