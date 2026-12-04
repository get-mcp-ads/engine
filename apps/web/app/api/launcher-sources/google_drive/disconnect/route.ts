import { disconnectComposioDrive } from '@/lib/launcher/composio-drive';
export async function POST(request: Request) {
  return disconnectComposioDrive(request);
}
